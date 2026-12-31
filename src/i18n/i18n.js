// @ts-check

import { MESSAGES as PT_MESSAGES } from "./messages_pt.js";
import { MESSAGES as EN_MESSAGES } from "./messages_en.js";
import { HELP_MESSAGES as PT_HELP } from "./help_pt.js";
import { HELP_MESSAGES as EN_HELP } from "./help_en.js";

/** @typedef {"pt" | "en"} Language */

/** @type {Record<Language, Readonly<Record<string, string>>>} */
const DICTIONARIES = { pt: { ...PT_MESSAGES, ...PT_HELP }, en: { ...EN_MESSAGES, ...EN_HELP } };

/**
 * @returns {Language}
 */
export function getLanguage() {
    return navigator.language.toLowerCase().startsWith("pt") ? "pt" : "en";
}

/**
 * Texto da chave em cada idioma, sem substituir marcadores. Serve para reconhecer um texto padrão gravado em outro idioma.
 * @param {string} key
 * @returns {string[]}
 */
export function translationsOf(key) {
    /** @type {string[]} */
    const texts = [];
    for (const dictionary of Object.values(DICTIONARIES)) {
        const text = dictionary[key];
        if (text !== undefined) {
            texts.push(text);
        }
    }
    return texts;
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
