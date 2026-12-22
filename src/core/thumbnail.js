// @ts-check

const THUMBNAIL_WIDTH = 320;
const THUMBNAIL_QUALITY = 0.7;
const THUMBNAIL_TIMEOUT_MS = 5000;
const MAX_SEEK_SECONDS = 1;

/**
 * @param {HTMLMediaElement} target
 * @param {"loadeddata" | "seeked"} event
 * @returns {Promise<void>}
 */
function once(target, event) {
    return new Promise((resolve, reject) => {
        target.addEventListener(event, () => resolve(), { once: true });
        target.addEventListener("error", () => reject(new Error("mediaError")), { once: true });
    });
}

/**
 * @param {string} url
 * @returns {Promise<Blob | null>}
 */
async function renderThumbnail(url) {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.src = url;
    await once(video, "loadeddata");
    if (Number.isFinite(video.duration)) {
        video.currentTime = Math.min(MAX_SEEK_SECONDS, video.duration / 2);
        await once(video, "seeked");
    }
    if (video.videoWidth === 0) {
        return null;
    }
    const canvas = document.createElement("canvas");
    canvas.width = THUMBNAIL_WIDTH;
    canvas.height = Math.round(THUMBNAIL_WIDTH * video.videoHeight / video.videoWidth);
    canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
    return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", THUMBNAIL_QUALITY));
}

/**
 * @param {Blob} blob
 * @returns {Promise<Blob | null>}
 */
export async function createThumbnail(blob) {
    const url = URL.createObjectURL(blob);
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    try {
        const timeout = new Promise((resolve) => {
            timer = setTimeout(() => resolve(null), THUMBNAIL_TIMEOUT_MS);
        });
        return await Promise.race([renderThumbnail(url), timeout]);
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
        URL.revokeObjectURL(url);
    }
}
