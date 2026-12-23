// @ts-check

const LONG_PRESS_MS = 500;
const MOVE_TOLERANCE_PX = 10;

/**
 * @typedef {{ onLongPress: () => void, onTap: () => void, isEnabled: () => boolean }} LongPressHandlers
 */

/**
 * Segurar o ponteiro parado por 500 ms dispara `onLongPress`; mover mais de 10px ou soltar antes cancela.
 * O clique que vem depois de um long press é engolido; os demais cliques chamam `onTap`.
 * @param {HTMLElement} element
 * @param {LongPressHandlers} handlers
 * @returns {void}
 */
export function bindLongPress(element, handlers) {
    let timer = 0;
    let startX = 0;
    let startY = 0;
    let firedLongPress = false;

    /**
     * @returns {void}
     */
    const cancel = () => {
        window.clearTimeout(timer);
        timer = 0;
    };

    element.addEventListener("pointerdown", (event) => {
        cancel();
        firedLongPress = false;
        if (event.button !== 0 || !handlers.isEnabled()) {
            return;
        }
        startX = event.clientX;
        startY = event.clientY;
        timer = window.setTimeout(() => {
            timer = 0;
            firedLongPress = true;
            handlers.onLongPress();
        }, LONG_PRESS_MS);
    });
    element.addEventListener("pointermove", (event) => {
        if (Math.hypot(event.clientX - startX, event.clientY - startY) > MOVE_TOLERANCE_PX) {
            cancel();
        }
    });
    element.addEventListener("pointerup", cancel);
    element.addEventListener("pointerleave", cancel);
    element.addEventListener("pointercancel", () => {
        cancel();
        firedLongPress = false;
    });
    element.addEventListener("click", (event) => {
        if (firedLongPress) {
            event.preventDefault();
            firedLongPress = false;
            return;
        }
        handlers.onTap();
    });
    element.addEventListener("contextmenu", (event) => event.preventDefault());
}
