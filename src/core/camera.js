// @ts-check
import { RESOLUTIONS } from "../config/constants.js";

/**
 * @typedef {"insecure" | "unsupported" | "notAllowed" | "notFound" | "busy" | "unknown"} CameraErrorCode
 */

/**
 * Erro de câmera com código estável para a UI traduzir (ex.: `camera.error.<code>`).
 */
export class CameraError extends Error {
    /**
     * @param {CameraErrorCode} code
     * @param {string} [message]
     */
    constructor(code, message = code) {
        super(message);
        this.name = "CameraError";
        /** @type {CameraErrorCode} */
        this.code = code;
    }
}

/**
 * @param {unknown} error
 * @returns {CameraErrorCode}
 */
function classifyError(error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "NotAllowedError" || name === "SecurityError") {
        return "notAllowed";
    }
    if (name === "NotFoundError" || name === "OverconstrainedError") {
        return "notFound";
    }
    if (name === "NotReadableError" || name === "AbortError") {
        return "busy";
    }
    return "unknown";
}

const AUDIO_CONSTRAINTS = Object.freeze({
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: true
});
const MICROPHONE_ERRORS = Object.freeze(["NotAllowedError", "NotFoundError", "NotReadableError", "OverconstrainedError"]);

/**
 * @param {unknown} error
 * @returns {CameraError}
 */
function toCameraError(error) {
    return new CameraError(classifyError(error), error instanceof Error ? error.message : undefined);
}

/**
 * @param {unknown} error
 * @returns {boolean}
 */
function isMicrophoneError(error) {
    return error instanceof Error && MICROPHONE_ERRORS.includes(error.name);
}

/**
 * @param {{ facingMode: "environment" | "user", resolution: "480p" | "720p" | "1080p", frameRate: number }} options
 * @returns {MediaTrackConstraints}
 */
function videoConstraints({ facingMode, resolution, frameRate }) {
    const { width, height } = RESOLUTIONS[resolution];
    return {
        facingMode: { ideal: facingMode },
        width: { ideal: width },
        height: { ideal: height },
        frameRate: { ideal: frameRate }
    };
}

/**
 * @param {MediaTrackConstraints} video
 * @returns {Promise<MediaStream | null>} null quando o microfone falhou e vale tentar só com vídeo
 */
async function tryAudioStream(video) {
    try {
        return await navigator.mediaDevices.getUserMedia({ audio: AUDIO_CONSTRAINTS, video });
    } catch (error) {
        if (isMicrophoneError(error)) {
            return null;
        }
        throw toCameraError(error);
    }
}

/**
 * @param {MediaTrackConstraints} video
 * @returns {Promise<MediaStream>}
 */
async function videoOnlyStream(video) {
    try {
        return await navigator.mediaDevices.getUserMedia({ audio: false, video });
    } catch (error) {
        throw toCameraError(error);
    }
}

/**
 * Abre a câmera; com `audioEnabled` tenta também o microfone e, se ele for negado ou indisponível, usa só o vídeo.
 * @param {{ facingMode: "environment" | "user", resolution: "480p" | "720p" | "1080p", frameRate: number, audioEnabled?: boolean }} options
 * @returns {Promise<MediaStream>}
 */
export async function openCamera(options) {
    if (!window.isSecureContext) {
        throw new CameraError("insecure");
    }
    if (!navigator.mediaDevices?.getUserMedia) {
        throw new CameraError("unsupported");
    }
    const video = videoConstraints(options);
    if (options.audioEnabled) {
        const stream = await tryAudioStream(video);
        if (stream) {
            return stream;
        }
    }
    return videoOnlyStream(video);
}

/**
 * @param {MediaStream | null} stream
 * @returns {void}
 */
export function closeCamera(stream) {
    stream?.getTracks().forEach((track) => track.stop());
}
