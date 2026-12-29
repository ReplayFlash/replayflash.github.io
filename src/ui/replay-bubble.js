// @ts-check

import "@ui5/webcomponents/dist/Icon.js";
import "@ui5/webcomponents-icons/dist/history.js";
import { BUBBLE_POSITION_KEY } from "../config/constants.js";
import { wantsTagBar } from "../core/settings.js";
import { t } from "../i18n/i18n.js";
import { emit, h, setVisible } from "./dom.js";

/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {{ side: "left" | "right", fraction: number }} BubblePosition */
/** @typedef {{ minLeft: number, maxLeft: number, minTop: number, maxTop: number }} BubbleRange */
/**
 * @typedef {{ pointerId: number, startX: number, startY: number, startLeft: number, startTop: number,
 *   range: BubbleRange, moved: boolean, left: number, top: number }} DragState
 */
/** @typedef {{ ctx: AppContext, area: HTMLElement }} ReplayBubbleOptions */
/** @typedef {{ element: HTMLElement, setRoute: (route: string) => void }} ReplayBubble */

const BUBBLE_SIZE_PX = 64;
const EDGE_MARGIN_PX = 16;
const DRAG_THRESHOLD_PX = 8;
const TAG_VISIBLE_MS = 6000;
const TEXT_FIELD_SELECTOR = "input, textarea, ui5-input, ui5-textarea, ui5-combobox";
/** @type {BubblePosition} */
const DEFAULT_POSITION = { side: "right", fraction: 1 };

/**
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

/**
 * Valida a posição lida do armazenamento; dado inválido vira o canto inferior direito.
 * @param {unknown} raw
 * @returns {BubblePosition}
 */
function parsePosition(raw) {
    if (typeof raw !== "object" || raw === null) {
        return DEFAULT_POSITION;
    }
    const { side, fraction } = /** @type {{ side?: unknown, fraction?: unknown }} */ (raw);
    if ((side !== "left" && side !== "right") || typeof fraction !== "number" || !Number.isFinite(fraction)) {
        return DEFAULT_POSITION;
    }
    return { side, fraction: clamp(fraction, 0, 1) };
}

/**
 * @returns {BubblePosition}
 */
function loadPosition() {
    try {
        return parsePosition(JSON.parse(localStorage.getItem(BUBBLE_POSITION_KEY) ?? "null"));
    } catch {
        return DEFAULT_POSITION;
    }
}

/**
 * @param {BubblePosition} position
 * @returns {void}
 */
function savePosition(position) {
    try {
        localStorage.setItem(BUBBLE_POSITION_KEY, JSON.stringify(position));
    } catch {
        // Sem armazenamento disponível, a posição vale só nesta sessão.
    }
}

/**
 * Área segura da tela (insets do sistema), medida por um elemento fixo temporário.
 * @returns {DOMRect}
 */
function safeAreaRect() {
    const probe = h("div", { class: "replay-bubble-safe" });
    document.body.append(probe);
    const rect = probe.getBoundingClientRect();
    probe.remove();
    return rect;
}

/**
 * Faixa onde o canto da bolinha pode ficar: dentro da área de conteúdo e da área segura, com margem.
 * @param {HTMLElement} area
 * @param {DOMRect} safe área segura medida (em cache)
 * @returns {BubbleRange}
 */
function bubbleRange(area, safe) {
    const box = area.getBoundingClientRect();
    const minLeft = Math.max(box.left, safe.left) + EDGE_MARGIN_PX;
    const maxLeft = Math.min(box.right, safe.right) - EDGE_MARGIN_PX - BUBBLE_SIZE_PX;
    const minTop = Math.max(box.top, safe.top) + EDGE_MARGIN_PX;
    const maxTop = Math.min(box.bottom, safe.bottom) - EDGE_MARGIN_PX - BUBBLE_SIZE_PX;
    return { minLeft, maxLeft, minTop, maxTop: Math.max(minTop, maxTop) };
}

/**
 * Canto superior esquerdo da bolinha para a posição guardada, dentro da faixa.
 * @param {BubblePosition} position
 * @param {BubbleRange} range
 * @returns {{ left: number, top: number }}
 */
function placeAt(position, range) {
    return {
        left: position.side === "left" ? range.minLeft : range.maxLeft,
        top: range.minTop + position.fraction * (range.maxTop - range.minTop)
    };
}

/**
 * Posição guardada a partir do ponto onde a bolinha foi solta: lado mais próximo e fração vertical.
 * @param {number} left
 * @param {number} top
 * @param {BubbleRange} range
 * @returns {BubblePosition}
 */
function positionFromDrop(left, top, range) {
    const side = left < (range.minLeft + range.maxLeft) / 2 ? "left" : "right";
    const span = range.maxTop - range.minTop;
    const fraction = span > 0 ? clamp((top - range.minTop) / span, 0, 1) : 0;
    return { side, fraction };
}

/**
 * Campo de texto com foco: o teclado está aberto e a bolinha sai de cena.
 * @returns {boolean}
 */
function isTypingNow() {
    const active = document.activeElement;
    return active instanceof HTMLElement && active.matches(TEXT_FIELD_SELECTOR);
}

/**
 * Bolinha flutuante de REPLAY: salva o replay sem sair da aba, com a câmera ligada e fora da aba da câmera.
 * Arrastável pelas laterais da área de conteúdo (guarda a posição); após salvar, mostra "Anotar" por um tempo.
 * @param {ReplayBubbleOptions} options
 * @returns {ReplayBubble}
 */
export function createReplayBubble(options) {
    const { ctx, area } = options;
    let position = loadPosition();
    let route = "";
    let running = false;
    let capturing = false;
    let typing = false;
    let savedId = "";
    let tagTimer = 0;
    /** Área segura medida na criação e em resize/orientationchange (medir a cada chamada força layout). */
    let safe = safeAreaRect();
    /** @type {DragState | null} */
    let drag = null;
    let suppressClick = false;

    const icon = h("ui5-icon", { name: "history" });
    const button = h("button", {
        class: "replay-bubble-button",
        type: "button",
        "aria-label": t("bubble.replay"),
        "aria-busy": "false"
    }, [icon]);
    const tagButton = h("button", { class: "replay-bubble-tag", type: "button" }, [t("bubble.tag")]);
    const element = h("div", { class: "replay-bubble" }, [tagButton, button]);
    setVisible(tagButton, false);
    setVisible(element, false);

    /**
     * @returns {boolean}
     */
    function shouldShow() {
        return running && route !== "camera" && !typing;
    }

    /**
     * Aplica a posição guardada (canto e lado) dentro da área atual.
     * @returns {void}
     */
    function place() {
        const { left, top } = placeAt(position, bubbleRange(area, safe));
        element.style.left = `${left}px`;
        element.style.top = `${top}px`;
        element.classList.toggle("replay-bubble--right", position.side === "right");
        element.classList.toggle("replay-bubble--left", position.side === "left");
    }

    /**
     * @returns {void}
     */
    function hideTag() {
        window.clearTimeout(tagTimer);
        tagTimer = 0;
        setVisible(tagButton, false);
    }

    /**
     * Recalcula a posição e mostra ou esconde a bolinha conforme câmera, rota e campo de texto.
     * @returns {void}
     */
    function refresh() {
        if (drag === null) {
            place();
        }
        const shown = shouldShow();
        setVisible(element, shown);
        if (!shown) {
            hideTag();
        }
    }

    /**
     * @param {boolean} busy
     * @returns {void}
     */
    function setBusy(busy) {
        button.setAttribute("aria-busy", String(busy));
        button.classList.toggle("is-busy", busy);
    }

    /**
     * Vídeo salvo com a bolinha visível: mostra "Anotar" por alguns segundos, se a anotação estiver ligada.
     * Foto não é anotada pela bolinha.
     * @param {ReplaySummary} summary
     * @returns {void}
     */
    function onReplaySaved(summary) {
        if (!shouldShow() || summary.kind !== "video" || !wantsTagBar(ctx.getSettings())) {
            return;
        }
        savedId = summary.id;
        setVisible(tagButton, true);
        window.clearTimeout(tagTimer);
        tagTimer = window.setTimeout(hideTag, TAG_VISIBLE_MS);
    }

    /**
     * @param {PointerEvent} event
     * @returns {void}
     */
    function onPointerDown(event) {
        if (event.button !== 0 || drag !== null) {
            return;
        }
        const rect = element.getBoundingClientRect();
        drag = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            startLeft: rect.left,
            startTop: rect.top,
            range: bubbleRange(area, safe),
            moved: false,
            left: rect.left,
            top: rect.top
        };
        suppressClick = false;
        element.classList.remove("is-snapping");
        capturePointer(event.pointerId);
    }

    /**
     * Prende o ponteiro à bolinha; se o navegador recusar, o arrasto só funciona enquanto o dedo fica sobre ela.
     * @param {number} pointerId
     * @returns {void}
     */
    function capturePointer(pointerId) {
        try {
            button.setPointerCapture(pointerId);
        } catch {
            // Sem captura, o arrasto continua enquanto os eventos chegam à bolinha.
        }
    }

    /**
     * Acima de DRAG_THRESHOLD_PX a bolinha acompanha o dedo; abaixo disso ainda é toque.
     * @param {PointerEvent} event
     * @returns {void}
     */
    function onPointerMove(event) {
        if (drag === null || event.pointerId !== drag.pointerId) {
            return;
        }
        const dx = event.clientX - drag.startX;
        const dy = event.clientY - drag.startY;
        if (!drag.moved && Math.hypot(dx, dy) <= DRAG_THRESHOLD_PX) {
            return;
        }
        drag.moved = true;
        drag.left = clamp(drag.startLeft + dx, drag.range.minLeft, drag.range.maxLeft);
        drag.top = clamp(drag.startTop + dy, drag.range.minTop, drag.range.maxTop);
        element.style.left = `${drag.left}px`;
        element.style.top = `${drag.top}px`;
    }

    /**
     * Soltou: se houve arrasto, encaixa na lateral mais próxima e guarda a posição; toque segue pelo clique.
     * @param {PointerEvent} event
     * @returns {void}
     */
    function onPointerEnd(event) {
        if (drag === null || event.pointerId !== drag.pointerId) {
            return;
        }
        const finished = drag;
        drag = null;
        if (!finished.moved) {
            return;
        }
        suppressClick = true;
        position = positionFromDrop(finished.left, finished.top, finished.range);
        savePosition(position);
        element.classList.add("is-snapping");
        place();
    }

    /**
     * @returns {void}
     */
    function onButtonClick() {
        if (suppressClick) {
            suppressClick = false;
            return;
        }
        if (!capturing) {
            emit(ctx.events, "trigger", "bubble");
        }
    }

    /**
     * @returns {void}
     */
    function onTagClick() {
        if (savedId === "") {
            return;
        }
        const id = savedId;
        hideTag();
        emit(ctx.events, "replay-tag-request", { id, returnHash: window.location.hash });
    }

    /**
     * @returns {void}
     */
    function onFocusChange() {
        typing = isTypingNow();
        refresh();
    }

    /**
     * Girou a tela ou mudou o tamanho: reaplica a posição guardada na área nova.
     * @returns {void}
     */
    function reposition() {
        if (drag !== null) {
            return;
        }
        element.classList.remove("is-snapping");
        safe = safeAreaRect();
        place();
    }

    ctx.events.addEventListener("camera-state", (event) => {
        running = /** @type {CustomEvent<{ running: boolean, live: boolean }>} */ (event).detail.live;
        refresh();
    });
    ctx.events.addEventListener("capture-state", (event) => {
        capturing = /** @type {CustomEvent<{ capturing: boolean }>} */ (event).detail.capturing;
        setBusy(capturing);
    });
    ctx.events.addEventListener("replay-saved", (event) => onReplaySaved(/** @type {CustomEvent<ReplaySummary>} */ (event).detail));
    button.addEventListener("pointerdown", onPointerDown);
    button.addEventListener("pointermove", onPointerMove);
    button.addEventListener("pointerup", onPointerEnd);
    button.addEventListener("pointercancel", onPointerEnd);
    button.addEventListener("click", onButtonClick);
    tagButton.addEventListener("click", onTagClick);
    document.addEventListener("focusin", onFocusChange);
    document.addEventListener("focusout", () => window.setTimeout(onFocusChange));
    window.addEventListener("resize", reposition);
    window.addEventListener("orientationchange", reposition);

    return {
        element,
        setRoute(next) {
            route = next;
            refresh();
        }
    };
}
