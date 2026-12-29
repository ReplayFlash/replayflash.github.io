// @ts-check

import { getLanguage } from "../i18n/i18n.js";

const BYTE_UNITS = ["B", "KB", "MB", "GB"];

/**
 * @returns {string}
 */
function currentLocale() {
    return getLanguage() === "pt" ? "pt-BR" : "en-US";
}

/**
 * Converte milissegundos em m:ss.
 * @param {number} ms
 * @returns {string}
 */
export function formatDuration(ms) {
    const totalSeconds = Math.round(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = String(totalSeconds % 60).padStart(2, "0");
    return `${minutes}:${seconds}`;
}

/**
 * Converte bytes em texto legível (ex.: 12,3 MB).
 * @param {number} bytes
 * @returns {string}
 */
export function formatBytes(bytes) {
    let value = bytes;
    let unitIndex = 0;
    while (value >= 1024 && unitIndex < BYTE_UNITS.length - 1) {
        value /= 1024;
        unitIndex += 1;
    }
    const fractionDigits = unitIndex === 0 ? 0 : 1;
    const number = new Intl.NumberFormat(currentLocale(), {
        minimumFractionDigits: fractionDigits,
        maximumFractionDigits: fractionDigits
    }).format(value);
    return `${number} ${BYTE_UNITS[unitIndex]}`;
}

/**
 * Só a hora (HH:MM, formato local do idioma atual).
 * @param {number} timestamp
 * @returns {string}
 */
export function formatTime(timestamp) {
    return new Intl.DateTimeFormat(currentLocale(), { timeStyle: "short" }).format(timestamp);
}

/**
 * Data e hora no idioma atual.
 * @param {number} timestamp
 * @returns {string}
 */
export function formatDateTime(timestamp) {
    return new Intl.DateTimeFormat(currentLocale(), {
        dateStyle: "short",
        timeStyle: "medium"
    }).format(timestamp);
}
