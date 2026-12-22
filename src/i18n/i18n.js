// @ts-check

import { MESSAGES as PT_MESSAGES } from "./messages_pt.js";
import { MESSAGES as EN_MESSAGES } from "./messages_en.js";

/** @typedef {"pt" | "en"} Language */

/** @type {Record<Language, Readonly<Record<string, string>>>} */
const DICTIONARIES = { pt: PT_MESSAGES, en: EN_MESSAGES };

/**
 * @returns {Language}
 */
export function getLanguage() {
    return navigator.language.toLowerCase().startsWith("pt") ? "pt" : "en";
}

/**
 * Traduz uma chave e substitui os marcadores {0}, {1}... pelos argumentos.
 * Chave ausente devolve a própria chave.
 * @param {string} key
 * @param {...(string | number)} args
 * @returns {string}
 */
export function t(key, ...args) {
    const template = /** @type {string | undefined} */ (DICTIONARIES[getLanguage()][key]);
    if (template === undefined) {
        return key;
    }
    return template.replace(/\{(\d+)\}/g, (placeholder, index) => {
        const value = args[Number(index)];
        return value === undefined ? placeholder : String(value);
    });
}
