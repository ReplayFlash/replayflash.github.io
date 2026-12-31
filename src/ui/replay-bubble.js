// @ts-check

import "@ui5/webcomponents/dist/Icon.js";
import "@ui5/webcomponents-icons/dist/camera.js";
import "@ui5/webcomponents-icons/dist/history.js";
import { BUBBLE_POSITION_KEY } from "../config/constants.js";
import { getCameraSession, onCameraSessionChange } from "../core/camera-session.js";
import { wantsTagBar } from "../core/settings.js";
import { t } from "../i18n/i18n.js";
import { emit, h, setVisible } from "./dom.js";
import { bindLongPress } from "./long-press.js";
import { createBubblePreview } from "./replay-bubble-preview.js";

/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {import("../core/settings.js").Settings} Settings */
/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {"window" | "bubble"} FloatingStyle */
/** @typedef {{ side: "left" | "right", fraction: number }} BubblePosition */
/** @typedef {{ minLeft: number, maxLeft: number, minTop: number, maxTop: number }} BubbleRange */
/** @typedef {{ width: number, height: number }} FaceSize */
/** @typedef {{ left: number, top: number, right: number, bottom: number }} UsableBox */
/**
 * @typedef {{ pointerId: number, startX: number, startY: number, startLeft: number, startTop: number,
 *   range: BubbleRange, moved: boolean, left: number, top: number }} DragState
 */
/** @typedef {{ ctx: AppContext, area: HTMLElement }} ReplayBubbleOptions */
/** @typedef {{ element: HTMLElement, setRoute: (route: string) => void }} ReplayBubble */

const BUBBLE_SIZE_PX = 64;
const WINDOW_WIDTH_PX = 144;
const WINDOW_NARROW_WIDTH_PX = 128;
const NARROW_VIEWPORT_PX = 360;
const EDGE_MARGIN_PX = 16;
const DRAG_THRESHOLD_PX = 8;
const TAG_VISIBLE_MS = 6000;
const DONE_FLASH_MS = 400;
const TEXT_FIELD_SELECTOR = "input, textarea, ui5-input, ui5-textarea, ui5-combobox";
const MINIMIZE_MARK = "–";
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
 * Área útil para o botão: a área de conteúdo cortada pela área segura.
 * @param {HTMLElement} area
 * @param {DOMRect} safe
 * @returns {UsableBox}
 */
function usableBox(area, safe) {
    const box = area.getBoundingClientRect();
    return {
        left: Math.max(box.left, safe.left),
        top: Math.max(box.top, safe.top),
        right: Math.min(box.right, safe.right),
        bottom: Math.min(box.bottom, safe.bottom)
    };
}

/**
 * Tamanho do botão: a bolinha é fixa; a mini janela segue a proporção da câmera (16:9 deitada, 9:16 em pé)
 * e encolhe se a altura não couber na área útil.
 * @param {FloatingStyle} style
 * @param {boolean} portrait
 * @param {number} maxHeight altura disponível
 * @param {number} viewportWidth
 * @returns {FaceSize}
 */
function faceSize(style, portrait, maxHeight, viewportWidth) {
    if (style === "bubble") {
        return { width: BUBBLE_SIZE_PX, height: BUBBLE_SIZE_PX };
    }
    const heightPerWidth = portrait ? 16 / 9 : 9 / 16;
    const preferred = viewportWidth < NARROW_VIEWPORT_PX ? WINDOW_NARROW_WIDTH_PX : WINDOW_WIDTH_PX;
    const width = Math.max(0, Math.min(preferred, maxHeight / heightPerWidth));
    return { width, height: width * heightPerWidth };
}

/**
 * Faixa onde o canto do botão pode ficar: dentro da área útil, com margem.
 * @param {UsableBox} box
 * @param {FaceSize} size
 * @returns {BubbleRange}
 */
function bubbleRange(box, size) {
    const minLeft = box.left + EDGE_MARGIN_PX;
    const minTop = box.top + EDGE_MARGIN_PX;
    return {
        minLeft,
        maxLeft: Math.max(minLeft, box.right - EDGE_MARGIN_PX - size.width),
        minTop,
        maxTop: Math.max(minTop, box.bottom - EDGE_MARGIN_PX - size.height)
    };
}

/**
 * Canto superior esquerdo do botão para a posição guardada, dentro da faixa.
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
 * Posição guardada a partir do ponto onde o botão foi solto: lado mais próximo e fração vertical.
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
 * Campo de texto com foco: o teclado está aberto e o botão sai de cena.
 * @returns {boolean}
 */
function isTypingNow() {
    const active = document.activeElement;
    return active instanceof HTMLElement && active.matches(TEXT_FIELD_SELECTOR);
}

/**
 * Botão flutuante de REPLAY: salva o replay sem sair da aba, com a câmera ligada e fora da aba da câmera.
 * Estilo "window": mini janela com a câmera ao vivo; "bubble": só a bolinha. Toque salva o replay; arraste
 * encaixa na parede mais próxima (guarda a posição); "–" recolhe para a bolinha e a bolinha volta à janela
 * com o ícone da câmera ou com toque longo. Após salvar, mostra "Anotar" por um tempo.
 * @param {ReplayBubbleOptions} options
 * @returns {ReplayBubble}
 */
export function createReplayBubble(options) {
    const { ctx, area } = options;
    let position = loadPosition();
    let style = /** @type {FloatingStyle} */ (ctx.getSettings().floatingStyle);
    let portrait = false;
    let route = "";
    let running = false;
    let capturing = false;
    let typing = false;
    let savedId = "";
    let tagTimer = 0;
    let flashTimer = 0;
    /** Área segura medida na criação e em resize/orientationchange (medir a cada chamada força layout). */
    let safe = safeAreaRect();
    /** @type {DragState | null} */
    let drag = null;
    let suppressClick = false;

    const preview = createBubblePreview(onFrameOrientation);
    const icon = h("ui5-icon", { name: "history" });
    const button = h("button", {
        class: "replay-bubble-button",
        type: "button",
        "aria-label": t("bubble.replay"),
        "aria-busy": "false"
    }, [preview.element, icon]);
    const badge = h("span", { class: "replay-bubble-badge" }, [h("ui5-icon", { name: "history" }), t("camera.replayLabel")]);
    const cornerButton = h("button", { class: "replay-bubble-corner", type: "button" }, [
        h("span", { class: "replay-bubble-corner-text" }, [MINIMIZE_MARK]),
        h("ui5-icon", { name: "camera" })
    ]);
    const tagButton = h("button", { class: "replay-bubble-tag", type: "button" }, [t("bubble.tag")]);
    const element = h("div", { class: "replay-bubble" }, [tagButton, button, badge, cornerButton]);
    setVisible(tagButton, false);
    setVisible(element, false);

    /**
     * @returns {boolean}
     */
    function shouldShow() {
        return running && route !== "camera" && !typing;
    }

    /**
     * Tamanho e faixa de posição agora, na área de conteúdo atual.
     * @returns {{ size: FaceSize, range: BubbleRange }}
     */
    function layoutNow() {
        const box = usableBox(area, safe);
        const size = faceSize(style, portrait, box.bottom - box.top - 2 * EDGE_MARGIN_PX, window.innerWidth);
        return { size, range: bubbleRange(box, size) };
    }

    /**
     * Aplica tamanho, posição guardada (canto e lado) e lado da etiqueta "Anotar".
     * @returns {void}
     */
    function place() {
        const { size, range } = layoutNow();
        const { left, top } = placeAt(position, range);
        element.style.width = `${size.width}px`;
        element.style.height = `${size.height}px`;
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
     * Liga a prévia ao stream da câmera só quando a mini janela aparece; fora disso solta o stream.
     * @param {boolean} shown
     * @returns {void}
     */
    function syncPreview(shown) {
        const session = getCameraSession();
        preview.show(shown && style === "window" && session !== null ? session.stream : null);
    }

    /**
     * Recalcula a posição e mostra ou esconde o botão conforme câmera, rota e campo de texto.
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
        syncPreview(shown);
    }

    /**
     * Aplica o estilo do botão flutuante (mini janela ou bolinha).
     * @param {FloatingStyle} next
     * @returns {void}
     */
    function applyStyle(next) {
        style = next;
        element.classList.toggle("replay-bubble--window", style === "window");
        element.classList.toggle("replay-bubble--bubble", style === "bubble");
        cornerButton.setAttribute("aria-label", style === "window" ? t("bubble.minimize") : t("bubble.restore"));
        refresh();
    }

    /**
     * Alterna entre mini janela e bolinha; a escolha vai para as configurações e fica guardada.
     * @returns {void}
     */
    function onCornerClick() {
        ctx.updateSettings({ floatingStyle: style === "window" ? "bubble" : "window" });
    }

    /**
     * Quadro da câmera em pé ou deitado: a mini janela acompanha a proporção.
     * @param {boolean} next
     * @returns {void}
     */
    function onFrameOrientation(next) {
        if (next === portrait) {
            return;
        }
        portrait = next;
        if (drag === null) {
            place();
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
     * Confirmação curta (400 ms) ao fim de um salvamento, ou quando o toque foi ignorado.
     * @returns {void}
     */
    function flashDone() {
        window.clearTimeout(flashTimer);
        button.classList.add("is-done");
        flashTimer = window.setTimeout(() => {
            flashTimer = 0;
            button.classList.remove("is-done");
        }, DONE_FLASH_MS);
    }

    /**
     * Vídeo salvo com o botão visível: mostra "Anotar" por alguns segundos, se a anotação estiver ligada.
     * Foto não é anotada pelo botão.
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
            range: layoutNow().range,
            moved: false,
            left: rect.left,
            top: rect.top
        };
        suppressClick = false;
        element.classList.remove("is-snapping");
        capturePointer(event.pointerId);
    }

    /**
     * Prende o ponteiro ao botão; se o navegador recusar, o arrasto só funciona enquanto o dedo fica sobre ele.
     * @param {number} pointerId
     * @returns {void}
     */
    function capturePointer(pointerId) {
        try {
            button.setPointerCapture(pointerId);
        } catch {
            // Sem captura, o arrasto continua enquanto os eventos chegam ao botão.
        }
    }

    /**
     * Acima de DRAG_THRESHOLD_PX o botão acompanha o dedo; abaixo disso ainda é toque.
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
     * Toque no botão (ou na janela inteira) salva o replay; depois de arrastar, o clique é ignorado.
     * @returns {void}
     */
    function onButtonClick() {
        if (suppressClick) {
            suppressClick = false;
            return;
        }
        if (capturing) {
            flashDone();
            return;
        }
        setBusy(true);
        emit(ctx.events, "trigger", "bubble");
        if (!capturing) {
            setBusy(false);
            flashDone();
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
        if (!capturing) {
            flashDone();
        }
    });
    ctx.events.addEventListener("replay-saved", (event) => onReplaySaved(/** @type {CustomEvent<ReplaySummary>} */ (event).detail));
    ctx.events.addEventListener("settings-changed", (event) => applyStyle(/** @type {CustomEvent<Settings>} */ (event).detail.floatingStyle));
    onCameraSessionChange(refresh);
    button.addEventListener("pointerdown", onPointerDown);
    button.addEventListener("pointermove", onPointerMove);
    button.addEventListener("pointerup", onPointerEnd);
    button.addEventListener("pointercancel", onPointerEnd);
    bindLongPress(button, {
        onLongPress: () => ctx.updateSettings({ floatingStyle: "window" }),
        onTap: onButtonClick,
        isEnabled: () => style === "bubble"
    });
    cornerButton.addEventListener("click", onCornerClick);
    tagButton.addEventListener("click", onTagClick);
    document.addEventListener("focusin", onFocusChange);
    document.addEventListener("focusout", () => window.setTimeout(onFocusChange));
    window.addEventListener("resize", reposition);
    window.addEventListener("orientationchange", reposition);
    applyStyle(style);

    return {
        element,
        setRoute(next) {
            route = next;
            refresh();
        }
    };
}
