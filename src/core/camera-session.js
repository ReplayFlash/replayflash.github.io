// @ts-check

/**
 * @typedef {{ stream: MediaStream, engine: "webcodecs" | "mediarecorder", zoom: { readonly mode: "native" | "digital", getStats(): import("./zoom.js").ZoomStats } }} CameraSession
 */

/** @type {CameraSession | null} */
let session = null;

/**
 * Guarda a câmera em uso (stream, motor do buffer e controlador de zoom) para diagnóstico e capacidades.
 * @param {CameraSession} next
 * @returns {void}
 */
export function setCameraSession(next) {
    session = next;
}

/**
 * Esquece a câmera em uso; chamado quando a câmera para.
 * @returns {void}
 */
export function clearCameraSession() {
    session = null;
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
