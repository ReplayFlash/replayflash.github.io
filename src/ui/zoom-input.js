// @ts-check

/** @typedef {import("../core/zoom.js").ZoomRange} ZoomRange */
/**
 * Ponte entre a tela e o zoom: a tela decide o estado; os gestos e teclas só leem e pedem valores.
 * @typedef {{
 *   getRange: () => ZoomRange | null,
 *   getValue: () => number,
 *   request: (value: number) => void
 * }} ZoomSource
 */
/** @typedef {{ x: number, y: number, startX: number, startY: number, moved: boolean }} TrackedPointer */
/** @typedef {{ start: (a: Point, b: Point) => void, move: (a: Point, b: Point) => void }} PinchZoom */
/** @typedef {{ x: number, y: number }} Point */

const TAP_SLOP_PX = 10;
const DOUBLE_TAP_MS = 300;

/**
 * Ponteiros que começam em botão, campo ou componente UI5 não viram gesto de zoom.
 * @param {EventTarget | null} target
 * @returns {boolean}
 */
function isControlTarget(target) {
    for (let node = target instanceof Element ? target : null; node; node = node.parentElement) {
        if (node.localName === "button" || node.localName === "input" || node.localName.startsWith("ui5-")) {
            return true;
        }
        if (node.classList.contains("zoom-control")) {
            return true;
        }
    }
    return false;
}

/**
 * @param {number} value
 * @param {ZoomRange} range
 * @returns {number}
 */
function clampZoom(value, range) {
    return Math.min(range.max, Math.max(range.min, value));
}

/**
 * @param {Point} a
 * @param {Point} b
 * @returns {number}
 */
function distanceBetween(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Pinça: a distância entre os dois ponteiros define o zoom; envia no máximo um pedido por frame.
 * @param {ZoomSource} source
 * @returns {PinchZoom}
 */
function createPinchZoom(source) {
    let startDistance = 0;
    let startZoom = 1;
    let pendingValue = 1;
    let frame = 0;

    /** @returns {void} */
    function flush() {
        frame = 0;
        source.request(pendingValue);
    }

    return {
        start(a, b) {
            startDistance = distanceBetween(a, b);
            startZoom = source.getValue();
        },
        move(a, b) {
            const range = source.getRange();
            if (!range || startDistance <= 0) {
                return;
            }
            pendingValue = clampZoom(startZoom * (distanceBetween(a, b) / startDistance), range);
            if (frame === 0) {
                frame = requestAnimationFrame(flush);
            }
        }
    };
}

/**
 * Toque duplo: dois toques válidos em menos de 300 ms voltam para o zoom mínimo.
 * @param {ZoomSource} source
 * @returns {(now: number) => void} recebe o instante de cada toque válido
 */
function createDoubleTap(source) {
    let lastTapAt = -Infinity;
    return (now) => {
        if (now - lastTapAt >= DOUBLE_TAP_MS) {
            lastTapAt = now;
            return;
        }
        lastTapAt = -Infinity;
        const range = source.getRange();
        if (range) {
            source.request(range.min);
        }
    };
}

/**
 * Pinça com dois ponteiros e toque duplo no palco. Bloqueia o zoom de página do Safari (gesturestart).
 * @param {HTMLElement} stage
 * @param {ZoomSource} source
 * @returns {void}
 */
export function attachZoomGestures(stage, source) {
    /** @type {Map<number, TrackedPointer>} */
    const pointers = new Map();
    const pinch = createPinchZoom(source);
    const registerTap = createDoubleTap(source);
    let multiTouch = false;

    /**
     * @returns {[TrackedPointer, TrackedPointer] | null}
     */
    function firstTwoPointers() {
        const [first, second] = pointers.values();
        return first && second ? [first, second] : null;
    }

    /**
     * @param {PointerEvent} event
     * @returns {void}
     */
    function onPointerDown(event) {
        if (isControlTarget(event.target) || source.getRange() === null) {
            return;
        }
        pointers.set(event.pointerId, {
            x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, moved: false
        });
        stage.setPointerCapture(event.pointerId);
        const pair = firstTwoPointers();
        if (pointers.size === 2 && pair) {
            multiTouch = true;
            pinch.start(pair[0], pair[1]);
        }
    }

    /**
     * @param {PointerEvent} event
     * @returns {void}
     */
    function onPointerMove(event) {
        const point = pointers.get(event.pointerId);
        if (!point) {
            return;
        }
        point.x = event.clientX;
        point.y = event.clientY;
        if (distanceBetween(point, { x: point.startX, y: point.startY }) > TAP_SLOP_PX) {
            point.moved = true;
        }
        const pair = firstTwoPointers();
        if (multiTouch && pair) {
            pinch.move(pair[0], pair[1]);
        }
    }

    /**
     * Fim de um ponteiro. Só conta como toque se ele for o último, sozinho e sem arrastar.
     * @param {PointerEvent} event
     * @param {boolean} tapped
     * @returns {void}
     */
    function release(event, tapped) {
        const point = pointers.get(event.pointerId);
        if (!point) {
            return;
        }
        pointers.delete(event.pointerId);
        if (pointers.size > 0) {
            return;
        }
        if (tapped && !multiTouch && !point.moved) {
            registerTap(performance.now());
        }
        multiTouch = false;
    }

    stage.addEventListener("pointerdown", onPointerDown);
    stage.addEventListener("pointermove", onPointerMove);
    stage.addEventListener("pointerup", (event) => release(event, true));
    stage.addEventListener("pointercancel", (event) => release(event, false));
    stage.addEventListener("gesturestart", (event) => event.preventDefault(), { passive: false });
    stage.addEventListener("gesturechange", (event) => event.preventDefault(), { passive: false });
}

/**
 * @param {string} key
 * @returns {number} 1 para "+", -1 para "-" e 0 para as demais teclas.
 */
function keyDirection(key) {
    if (key === "+") {
        return 1;
    }
    return key === "-" ? -1 : 0;
}

/**
 * Campos de texto (e não o controle deslizante de zoom) continuam recebendo + e -.
 * @param {EventTarget | null} target
 * @returns {boolean}
 */
function isTextTarget(target) {
    if (!(target instanceof HTMLElement)) {
        return false;
    }
    if (target.isContentEditable) {
        return true;
    }
    if (target instanceof HTMLInputElement) {
        return target.type !== "range";
    }
    return target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}

/**
 * Teclas + e - mudam o zoom em um passo. Ctrl, Alt e Meta são do navegador e ficam de fora.
 * @param {ZoomSource} source
 * @param {() => boolean} isActive true enquanto a tela da câmera está visível
 * @returns {void}
 */
export function attachZoomKeys(source, isActive) {
    window.addEventListener("keydown", (event) => {
        const direction = keyDirection(event.key);
        const range = source.getRange();
        if (direction === 0 || range === null || !isActive()) {
            return;
        }
        if (event.ctrlKey || event.altKey || event.metaKey || isTextTarget(event.target)) {
            return;
        }
        event.preventDefault();
        source.request(clampZoom(source.getValue() + direction * range.step, range));
    });
}
