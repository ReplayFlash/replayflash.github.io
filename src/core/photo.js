// @ts-check
import { saveReplay } from "./replay-store.js";
import { createCanvasThumbnail } from "./thumbnail.js";
import { drawCropped } from "./zoom.js";
import { drawRotated, orientedSize } from "./orientation.js";

/** @typedef {import("./replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {{ blob: Blob, mimeType: string, width: number, height: number, thumbnail: Blob | null }} CapturedPhoto */

const PHOTO_MIME_TYPE = "image/jpeg";
const PHOTO_QUALITY = 0.92;

/**
 * @param {HTMLCanvasElement} canvas
 * @returns {Promise<Blob>}
 */
function encodeCanvas(canvas) {
    return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("encodeFailed"))), PHOTO_MIME_TYPE, PHOTO_QUALITY);
    });
}

/**
 * Desenha o quadro atual do vídeo na resolução nativa e codifica em JPEG, junto com a miniatura.
 * Com `digitalZoom` maior que 1, a foto sai ampliada a partir do recorte central.
 * Com `rotation` (cw) a foto já sai na orientação final: 90 e 270 trocam largura e altura.
 * O buffer de vídeo não é tocado.
 * @param {HTMLVideoElement} video
 * @param {number} [digitalZoom]
 * @param {import("./orientation.js").Rotation} [rotation]
 * @returns {Promise<CapturedPhoto>}
 */
export async function capturePhoto(video, digitalZoom = 1, rotation = 0) {
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (width === 0 || height === 0) {
        throw new Error("noFrame");
    }
    const size = orientedSize(width, height, rotation);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    try {
        const context = canvas.getContext("2d");
        if (!context) {
            throw new Error("canvasUnavailable");
        }
        drawRotated(context, width, height, rotation, () => drawCropped(context, video, width, height, digitalZoom));
        const blob = await encodeCanvas(canvas);
        const thumbnail = await createCanvasThumbnail(canvas);
        return { blob, mimeType: PHOTO_MIME_TYPE, width: size.width, height: size.height, thumbnail };
    } finally {
        canvas.width = 0;
        canvas.height = 0;
    }
}

/**
 * Captura o quadro atual e salva como foto na mesma lista dos replays.
 * @param {HTMLVideoElement} video
 * @param {number} [digitalZoom]
 * @param {import("./orientation.js").Rotation} [rotation]
 * @returns {Promise<ReplaySummary>}
 */
export async function savePhoto(video, digitalZoom = 1, rotation = 0) {
    const photo = await capturePhoto(video, digitalZoom, rotation);
    return saveReplay({
        kind: "photo",
        blob: photo.blob,
        mimeType: photo.mimeType,
        durationMs: 0,
        targetDurationMs: 0,
        width: photo.width,
        height: photo.height,
        thumbnail: photo.thumbnail
    });
}
