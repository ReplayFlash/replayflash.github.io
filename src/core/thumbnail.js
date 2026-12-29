// @ts-check
import { cropRect } from "./zoom.js";
import { drawRotated, orientedSize } from "./orientation.js";

const THUMBNAIL_WIDTH = 320;
const THUMBNAIL_QUALITY = 0.7;
const THUMBNAIL_TIMEOUT_MS = 5000;
const MAX_SEEK_SECONDS = 1;
const HAVE_CURRENT_DATA = 2;

/**
 * Espera um evento do elemento; o `signal` remove os listeners pendentes quando a miniatura termina.
 * @param {HTMLMediaElement} target
 * @param {"loadeddata" | "seeked"} event
 * @param {AbortSignal} signal
 * @returns {Promise<void>}
 */
function once(target, event, signal) {
    return new Promise((resolve, reject) => {
        target.addEventListener(event, () => resolve(), { once: true, signal });
        target.addEventListener("error", () => reject(new Error("mediaError")), { once: true, signal });
    });
}

/**
 * Desenha o recorte da fonte reduzido para a largura de miniatura (girado se preciso) e codifica em JPEG.
 * @param {CanvasImageSource} source
 * @param {{ sx: number, sy: number, sw: number, sh: number }} crop
 * @param {import("./orientation.js").Rotation} [rotation]
 * @returns {Promise<Blob | null>}
 */
function encodeThumbnail(source, { sx, sy, sw, sh }, rotation = 0) {
    const width = THUMBNAIL_WIDTH;
    const height = Math.round(THUMBNAIL_WIDTH * sh / sw);
    const size = orientedSize(width, height, rotation);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (context) {
        drawRotated(context, width, height, rotation, () => context.drawImage(source, sx, sy, sw, sh, 0, 0, width, height));
    }
    return new Promise((resolve) => canvas.toBlob((blob) => {
        canvas.width = 0;
        canvas.height = 0;
        resolve(blob);
    }, "image/jpeg", THUMBNAIL_QUALITY));
}

/**
 * @param {HTMLVideoElement} video
 * @param {string} url
 * @param {AbortSignal} signal
 * @returns {Promise<Blob | null>}
 */
async function renderThumbnail(video, url, signal) {
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.src = url;
    await once(video, "loadeddata", signal);
    if (Number.isFinite(video.duration)) {
        video.currentTime = Math.min(MAX_SEEK_SECONDS, video.duration / 2);
        await once(video, "seeked", signal);
    }
    if (video.videoWidth === 0) {
        return null;
    }
    return encodeThumbnail(video, cropRect(video.videoWidth, video.videoHeight, 1));
}

/**
 * Devolve o elemento de vídeo ao estado vazio, liberando a mídia carregada.
 * @param {HTMLVideoElement} video
 * @returns {void}
 */
function releaseVideo(video) {
    video.removeAttribute("src");
    video.load();
}

/**
 * @param {Blob} blob
 * @returns {Promise<Blob | null>}
 */
export async function createThumbnail(blob) {
    const url = URL.createObjectURL(blob);
    const video = document.createElement("video");
    const controller = new AbortController();
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    try {
        const timeout = new Promise((resolve) => {
            timer = setTimeout(() => resolve(null), THUMBNAIL_TIMEOUT_MS);
        });
        return await Promise.race([renderThumbnail(video, url, controller.signal), timeout]);
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
        controller.abort();
        releaseVideo(video);
        URL.revokeObjectURL(url);
    }
}

/**
 * Miniatura a partir de um canvas já desenhado (ex.: a foto capturada), sem decodificar a imagem de novo.
 * @param {HTMLCanvasElement} canvas
 * @returns {Promise<Blob | null>}
 */
export function createCanvasThumbnail(canvas) {
    if (canvas.width === 0 || canvas.height === 0) {
        return Promise.resolve(null);
    }
    return encodeThumbnail(canvas, cropRect(canvas.width, canvas.height, 1));
}

/**
 * Miniatura do quadro atual da prévia, sem decodificar o clipe gravado. O recorte segue o zoom digital da gravação.
 * Com `rotation` (cw) a miniatura sai na orientação do replay: a prévia mostra o quadro sem a correção.
 * @param {HTMLVideoElement} video
 * @param {number} [digitalZoom]
 * @param {import("./orientation.js").Rotation} [rotation]
 * @returns {Promise<Blob | null>}
 */
export function createVideoFrameThumbnail(video, digitalZoom = 1, rotation = 0) {
    if (video.videoWidth === 0 || video.readyState < HAVE_CURRENT_DATA) {
        return Promise.resolve(null);
    }
    return encodeThumbnail(video, cropRect(video.videoWidth, video.videoHeight, digitalZoom), rotation);
}
