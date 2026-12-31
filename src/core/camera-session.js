// @ts-check

/**
 * @typedef {{ stream: MediaStream, engine: "webcodecs" | "mediarecorder", zoom: { readonly mode: "native" | "digital", getStats(): import("./zoom.js").ZoomStats } }} CameraSession
 */

/** @type {CameraSession | null} */
let session = null;
/** @type {Set<() => void>} */
const changeListeners = new Set();

/**
 * Avisa todos os ouvintes que a câmera em uso mudou (ligou, reiniciou ou parou).
 * @returns {void}
 */
function notifyChange() {
    for (const listener of changeListeners) {
        listener();
    }
}

/**
 * Guarda a câmera em uso (stream, motor do buffer e controlador de zoom) para diagnóstico e capacidades.
 * Avisa os ouvintes de onCameraSessionChange depois de guardar.
 * @param {CameraSession} next
 * @returns {void}
 */
export function setCameraSession(next) {
    session = next;
    notifyChange();
}

/**
 * Esquece a câmera em uso; chamado quando a câmera para. Avisa os ouvintes de onCameraSessionChange.
 * @returns {void}
 */
export function clearCameraSession() {
    session = null;
    notifyChange();
}

/**
 * Registra um ouvinte para quando a câmera em uso muda (stream novo ou câmera desligada), por exemplo
 * ao reiniciar a câmera depois de mudar uma configuração.
 * @param {() => void} listener
 * @returns {() => void} função que remove o ouvinte
 */
export function onCameraSessionChange(listener) {
    changeListeners.add(listener);
    return () => {
        changeListeners.delete(listener);
    };
}

/**
 * Câmera em uso agora, ou null com a câmera desligada.
 * @returns {CameraSession | null}
 */
export function getCameraSession() {
    return session;
}

/**
 * Maior fps que a câmera em uso informa em getCapabilities(); 0 com a câmera desligada ou sem a informação.
 * @returns {number}
 */
export function cameraMaxFrameRate() {
    const track = session?.stream.getVideoTracks()[0];
    const capabilities = /** @type {{ frameRate?: { max?: number } }} */ (/** @type {unknown} */ (track?.getCapabilities?.() ?? {}));
    return capabilities.frameRate?.max ?? 0;
}
