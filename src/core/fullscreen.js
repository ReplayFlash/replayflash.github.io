// @ts-check

/**
 * @typedef {{
 *   webkitFullscreenEnabled?: boolean,
 *   webkitFullscreenElement?: Element | null,
 *   webkitExitFullscreen?: () => void
 * }} PrefixedDocument
 */

/**
 * @typedef {HTMLElement & { webkitRequestFullscreen?: () => void }} PrefixedElement
 */

const PSEUDO_FULLSCREEN_CLASS = "pseudo-fullscreen";

/**
 * @returns {Document & PrefixedDocument}
 */
function prefixedDocument() {
    return /** @type {Document & PrefixedDocument} */ (document);
}

/**
 * @returns {boolean}
 */
function nativeFullscreenSupported() {
    const doc = prefixedDocument();
    return Boolean(doc.fullscreenEnabled || doc.webkitFullscreenEnabled);
}

/**
 * @returns {Element | null}
 */
function currentFullscreenElement() {
    const doc = prefixedDocument();
    return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

/**
 * @param {HTMLElement} element
 * @returns {Promise<void>}
 */
async function requestNative(element) {
    const target = /** @type {PrefixedElement} */ (element);
    if (target.requestFullscreen) {
        await target.requestFullscreen();
    } else {
        target.webkitRequestFullscreen?.();
    }
}

/**
 * @returns {Promise<void>}
 */
async function exitNative() {
    const doc = prefixedDocument();
    if (doc.exitFullscreen) {
        await doc.exitFullscreen();
    } else {
        doc.webkitExitFullscreen?.();
    }
}

/**
 * @param {HTMLElement} element
 * @returns {Promise<boolean>} novo estado (true = em tela cheia)
 */
export async function toggleFullscreen(element) {
    if (!nativeFullscreenSupported()) {
        element.classList.toggle(PSEUDO_FULLSCREEN_CLASS);
        return element.classList.contains(PSEUDO_FULLSCREEN_CLASS);
    }
    if (isFullscreen(element)) {
        await exitNative();
        return false;
    }
    await requestNative(element);
    return isFullscreen(element);
}

/**
 * @param {HTMLElement} element
 * @returns {boolean}
 */
export function isFullscreen(element) {
    return element.classList.contains(PSEUDO_FULLSCREEN_CLASS) || currentFullscreenElement() === element;
}

/**
 * @param {() => void} callback
 * @returns {() => void} função que remove a escuta
 */
export function onFullscreenChange(callback) {
    document.addEventListener("fullscreenchange", callback);
    document.addEventListener("webkitfullscreenchange", callback);
    return () => {
        document.removeEventListener("fullscreenchange", callback);
        document.removeEventListener("webkitfullscreenchange", callback);
    };
}
