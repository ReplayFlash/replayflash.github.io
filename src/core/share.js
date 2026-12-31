// @ts-check
import { playMetricTitle } from "./metric-labels.js";

/** @typedef {import("./play-store.js").Play} Play */
/** @typedef {import("./replay-store.js").ReplaySummary} ReplaySummary */

const DOWNLOAD_REVOKE_DELAY_MS = 60_000;
const PLAY_SLUG_MAX = 24;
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
 * Texto em slug para o nome do arquivo: sem acentos, minúsculas, espaços viram "-" e só [a-z0-9-].
 * @param {string} text
 * @returns {string}
 */
function slugify(text) {
    const slug = text
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/\s+/g, "-")
        .replace(/[^a-z0-9-]/g, "")
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, PLAY_SLUG_MAX);
    return slug.replace(/-$/, "");
}

/**
 * Sufixo `_<lance>_<jogador>` com as partes vazias omitidas; vazio quando não há lance.
 * @param {Play | null} play
 * @returns {string}
 */
function buildPlaySuffix(play) {
    if (play === null) {
        return "";
    }
    const parts = [slugify(playMetricTitle(play)), slugify(play.player)].filter((part) => part.length > 0);
    return parts.length > 0 ? `_${parts.join("_")}` : "";
}

/**
 * @param {number} createdAt
 * @param {string} mimeType
 * @param {Play | null} [play]
 * @returns {string}
 */
export function buildReplayFileName(createdAt, mimeType, play = null) {
    const stamp = `${formatStamp(createdAt)}${buildPlaySuffix(play)}`;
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

/**
 * Arquivo do replay com o nome de sempre (o mesmo do compartilhar e do download).
 * @param {ReplaySummary} replay
 * @param {Blob} blob
 * @returns {File}
 */
export function toReplayFile(replay, blob) {
    const name = buildReplayFileName(replay.createdAt, replay.mimeType, replay.play);
    return new File([blob], name, { type: replay.mimeType });
}

/**
 * Copia um texto para a área de transferência. Sem suporte ou sem permissão, devolve false.
 * @param {string} text
 * @returns {Promise<boolean>}
 */
export async function copyText(text) {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        return false;
    }
}

/**
 * Compartilha o link pelo menu do aparelho; sem suporte, copia. Se o menu falhar (que não seja cancelamento), tenta copiar.
 * O share é chamado sem await antes (gesto do usuário).
 * @param {string} url
 * @returns {Promise<"shared" | "copied" | "cancelled" | "failed">}
 */
export async function shareLink(url) {
    if (typeof navigator.share !== "function") {
        return (await copyText(url)) ? "copied" : "failed";
    }
    try {
        await navigator.share({ url });
        return "shared";
    } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
            return "cancelled";
        }
        return (await copyText(url)) ? "copied" : "failed";
    }
}
