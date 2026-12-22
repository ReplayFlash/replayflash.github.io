// @ts-check

const DOWNLOAD_REVOKE_DELAY_MS = 60_000;
/** @type {Readonly<Record<string, string>>} */
const IMAGE_EXTENSIONS = Object.freeze({ "image/png": "png", "image/webp": "webp" });

/**
 * @param {number} value
 * @returns {string}
 */
function pad(value) {
    return String(value).padStart(2, "0");
}

/**
 * Data e hora locais no formato AAAAMMDD-HHMMSS.
 * @param {number} timestamp
 * @returns {string}
 */
function formatStamp(timestamp) {
    const date = new Date(timestamp);
    const day = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
    const time = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
    return `${day}-${time}`;
}

/**
 * @param {number} createdAt
 * @param {string} mimeType
 * @returns {string}
 */
export function buildReplayFileName(createdAt, mimeType) {
    const stamp = formatStamp(createdAt);
    if (mimeType.startsWith("image/")) {
        return `foto-${stamp}.${IMAGE_EXTENSIONS[mimeType] ?? "jpg"}`;
    }
    const extension = mimeType.includes("webm") ? "webm" : "mp4";
    return `replay-${stamp}.${extension}`;
}

/**
 * @param {number} date
 * @returns {string}
 */
export function buildArchiveFileName(date) {
    return `replay-flash-${formatStamp(date)}.zip`;
}

/**
 * @param {File[]} files
 * @returns {boolean}
 */
export function canShareFiles(files) {
    return files.length > 0 && navigator.canShare?.({ files }) === true;
}

/**
 * @param {File} file
 * @returns {boolean}
 */
export function canShareFile(file) {
    return canShareFiles([file]);
}

/**
 * @param {File[]} files
 * @returns {Promise<"shared" | "cancelled">}
 */
export async function shareFiles(files) {
    try {
        await navigator.share({ files });
        return "shared";
    } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
            return "cancelled";
        }
        throw error;
    }
}

/**
 * @param {File} file
 * @returns {Promise<"shared" | "cancelled">}
 */
export function shareFile(file) {
    return shareFiles([file]);
}

/**
 * @param {Blob} blob
 * @param {string} fileName
 * @returns {void}
 */
export function downloadBlob(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.style.display = "none";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_REVOKE_DELAY_MS);
}
