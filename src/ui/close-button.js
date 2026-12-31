// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents-icons/dist/decline.js";
import { h } from "./dom.js";

/**
 * Botão "X" para fechar um diálogo ou painel: redondo, com ícone decline, tooltip e nome acessível.
 * O estilo fica em styles/close-button.css (classe rf-close-button).
 * @param {string} label texto do tooltip e do nome acessível (ex.: t("replays.close"))
 * @returns {HTMLElement}
 */
export function createCloseButton(label) {
    return h("ui5-button", {
        design: "Transparent",
        icon: "decline",
        class: "rf-close-button",
        tooltip: label,
        "accessible-name": label
    });
}
