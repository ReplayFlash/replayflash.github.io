// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents-icons/dist/add.js";
import "@ui5/webcomponents-icons/dist/chain-link.js";
import "@ui5/webcomponents-icons/dist/copy.js";
import "@ui5/webcomponents-icons/dist/delete.js";
import "@ui5/webcomponents-icons/dist/edit.js";
import "@ui5/webcomponents-icons/dist/log.js";
import "@ui5/webcomponents-icons/dist/navigation-left-arrow.js";
import "@ui5/webcomponents-icons/dist/refresh.js";
import "@ui5/webcomponents-icons/dist/save.js";
import "@ui5/webcomponents-icons/dist/share-2.js";
import "@ui5/webcomponents-icons/dist/upload.js";
import { t } from "../i18n/i18n.js";
import { h } from "./dom.js";

/** @typedef {"Default" | "Emphasized" | "Transparent" | "Negative"} ButtonDesign */

/**
 * Botão com ícone e texto curto; o clique vai para onClick.
 * @param {string} icon
 * @param {string} labelText
 * @param {() => void} onClick
 * @param {ButtonDesign} [design]
 * @returns {HTMLElement}
 */
export function actionButton(icon, labelText, onClick, design = "Emphasized") {
    const button = h("ui5-button", { design, icon }, [labelText]);
    button.addEventListener("click", onClick);
    return button;
}

/**
 * Texto de apoio pequeno.
 * @param {string} text
 * @returns {HTMLElement}
 */
export function hintNote(text) {
    return h("p", { class: "publish-hint" }, [text]);
}

/**
 * Aviso de privacidade com o link para a política (abre em outra aba).
 * @returns {HTMLElement}
 */
export function privacyNote() {
    const link = h("a", { href: "./privacidade.html", target: "_blank", rel: "noopener" }, [t("publish.privacyLink")]);
    return h("p", { class: "publish-hint" }, [t("publish.privacy"), " ", link]);
}
