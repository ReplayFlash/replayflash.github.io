// @ts-check

const DOWNLOAD_REVOKE_DELAY_MS = 60_000;

/**
 * @param {number} value
 * @returns {string}
 */
function pad(value) {
    return String(value).padStart(2, "0");
}

/**
 * @param {number} createdAt
 * @param {string} mimeType
 * @returns {string}
 */
export function buildReplayFileName(createdAt, mimeType) {
    const date = new Date(createdAt);
    const day = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
    const time = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
    const extension = mimeType.includes("webm") ? "webm" : "mp4";
    return `replay-${day}-${time}.${extension}`;
}

/**
 * @param {File} file
 * @returns {boolean}
 */
export function canShareFile(file) {
    return navigator.canShare?.({ files: [file] }) === true;
}

/**
 * @param {File} file
 * @returns {Promise<"shared" | "cancelled">}
 */
export async function shareFile(file) {
    try {
        await navigator.share({ files: [file] });
        return "shared";
    } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
            return "cancelled";
        }
        throw error;
    }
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
