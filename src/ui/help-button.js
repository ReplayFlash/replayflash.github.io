// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents-icons/dist/sys-help.js";
import { t } from "../i18n/i18n.js";
import { h } from "./dom.js";

/** Hash da tela de origem, guardada no clique em "?" (a troca de tela sem hashchange não aparece depois). */
let helpReturnHash = "";

/**
 * Guarda a hash da tela de origem para o "Voltar" da Ajuda.
 * @param {string} hash por exemplo "#/summary?day=2026-12-29"
 * @returns {void}
 */
export function setHelpReturn(hash) {
    helpReturnHash = hash;
}

/**
 * Hash da tela de origem da Ajuda; "" se a Ajuda foi aberta sem clique num "?".
 * @returns {string}
 */
export function getHelpReturn() {
    return helpReturnHash;
}

/**
 * Guarda a tela atual como origem e abre a Ajuda com a consulta dada.
 * @param {string} query "" ou "?topic=<id>"
 * @returns {void}
 */
function openHelp(query) {
    setHelpReturn(window.location.hash);
    window.location.hash = `/help${query}`;
}

/**
 * Botão "?" que abre a Ajuda já no assunto indicado (#/help?topic=<id>).
 * @param {string} topicId id do assunto, por exemplo "record" ou "metrics"
 * @returns {HTMLElement}
 */
export function createHelpButton(topicId) {
    const button = h("ui5-button", {
        design: "Transparent",
        icon: "sys-help",
        tooltip: t("help.button"),
        "accessible-name": t("help.button")
    });
    button.addEventListener("click", () => openHelp(`?topic=${encodeURIComponent(topicId)}`));
    return button;
}

/**
 * Entrada grande para a Ajuda no topo de Configurações: abre a página inteira, sem assunto.
 * @returns {HTMLElement}
 */
export function createHelpEntry() {
    const button = h("ui5-button", { design: "Emphasized", icon: "sys-help", class: "help-entry-button" }, [t("help.settingsEntry")]);
    button.addEventListener("click", () => openHelp(""));
    return h("div", { class: "help-entry" }, [button, h("span", { class: "setting-help" }, [t("help.settingsEntryHint")])]);
}
