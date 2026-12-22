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

/**
 * @param {{ facingMode: "environment" | "user", resolution: "480p" | "720p" | "1080p", frameRate: number }} options
 * @returns {Promise<MediaStream>}
 */
export async function openCamera({ facingMode, resolution, frameRate }) {
    if (!window.isSecureContext) {
        throw new CameraError("insecure");
    }
    if (!navigator.mediaDevices?.getUserMedia) {
        throw new CameraError("unsupported");
    }
    const { width, height } = RESOLUTIONS[resolution];
    try {
        return await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
                facingMode: { ideal: facingMode },
                width: { ideal: width },
                height: { ideal: height },
                frameRate: { ideal: frameRate }
            }
        });
    } catch (error) {
        throw new CameraError(classifyError(error), error instanceof Error ? error.message : undefined);
    }
}

/**
 * @param {MediaStream | null} stream
 * @returns {void}
 */
export function closeCamera(stream) {
    stream?.getTracks().forEach((track) => track.stop());
}
