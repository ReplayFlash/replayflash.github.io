// @ts-check

const THUMBNAIL_WIDTH = 320;
const THUMBNAIL_QUALITY = 0.7;
const THUMBNAIL_TIMEOUT_MS = 5000;
const MAX_SEEK_SECONDS = 1;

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
 * Desenha a fonte reduzida para a largura de miniatura e codifica em JPEG.
 * @param {CanvasImageSource} source
 * @param {number} sourceWidth
 * @param {number} sourceHeight
 * @returns {Promise<Blob | null>}
 */
function encodeThumbnail(source, sourceWidth, sourceHeight) {
    const canvas = document.createElement("canvas");
    canvas.width = THUMBNAIL_WIDTH;
    canvas.height = Math.round(THUMBNAIL_WIDTH * sourceHeight / sourceWidth);
    canvas.getContext("2d")?.drawImage(source, 0, 0, canvas.width, canvas.height);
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
    return encodeThumbnail(video, video.videoWidth, video.videoHeight);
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
    return encodeThumbnail(canvas, canvas.width, canvas.height);
}
