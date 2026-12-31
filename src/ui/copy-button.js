// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents-icons/dist/copy.js";
import { copyText } from "../core/share.js";
import { t } from "../i18n/i18n.js";
import { h } from "./dom.js";

/** @typedef {import("./app-context.js").AppContext} AppContext */

/**
 * Botão "Copiar" de um card ou de uma pessoa; o nome acessível diz o que será copiado.
 * @param {string} label texto acessível, ex.: "Copiar Gol"
 * @param {() => void} onCopy
 * @returns {HTMLElement}
 */
export function createCopyButton(label, onCopy) {
    const button = h("ui5-button", { design: "Transparent", icon: "copy", class: "copy-stat-button", "accessible-name": label }, [t("copy.button")]);
    button.addEventListener("click", onCopy);
    return button;
}

/**
 * Copia o texto e avisa com um toast se deu certo.
 * @param {Pick<AppContext, "showToast">} ctx
 * @param {string} text
 * @returns {Promise<void>}
 */
export async function copyWithToast(ctx, text) {
    const copied = await copyText(text);
    ctx.showToast(t(copied ? "copy.done" : "copy.fail"));
}
