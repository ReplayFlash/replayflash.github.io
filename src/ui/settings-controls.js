// @ts-check

import "@ui5/webcomponents/dist/Option.js";
import "@ui5/webcomponents/dist/Select.js";
import "@ui5/webcomponents/dist/Switch.js";
import { asUiInput, h } from "./dom.js";

/** @typedef {{ value: string, text: string }} SelectOption */

/** Abaixo desta largura (px) os diálogos de edição ocupam a tela inteira. */
const STRETCH_BELOW_PX = 600;

/**
 * Select com opções; a opção escolhida vai para onChange.
 * @param {string} labelText
 * @param {SelectOption[]} options
 * @param {(value: string) => void} onChange
 * @returns {HTMLElement}
 */
export function createSelect(labelText, options, onChange) {
    const select = h("ui5-select", { "accessible-name": labelText });
    setOptions(select, options);
    select.addEventListener("change", (event) => {
        const { selectedOption } = /** @type {CustomEvent<{ selectedOption: HTMLElement }>} */ (event).detail;
        onChange(selectedOption.getAttribute("value") ?? "");
    });
    return select;
}

/**
 * Troca as opções de um select (o listener de change continua o mesmo).
 * @param {HTMLElement} select
 * @param {SelectOption[]} options
 * @returns {void}
 */
export function setOptions(select, options) {
    select.replaceChildren(...options.map((option) => h("ui5-option", { value: option.value }, [option.text])));
}

/**
 * Switch com rótulo acessível; a mudança vai para onChange.
 * @param {string} labelText
 * @param {(checked: boolean) => void} onChange
 * @returns {HTMLElement}
 */
export function createSwitch(labelText, onChange) {
    const toggle = h("ui5-switch", { "accessible-name": labelText });
    toggle.addEventListener("change", () => onChange(asUiInput(toggle).checked));
    return toggle;
}

/**
 * Linha de ajuste: rótulo e ajuda à esquerda, controle à direita (abaixo, em telas estreitas).
 * @param {string} labelText
 * @param {HTMLElement[]} controls
 * @param {string} [helpText]
 * @returns {HTMLElement}
 */
export function settingRow(labelText, controls, helpText) {
    const textParts = [h("span", { class: "setting-label" }, [labelText])];
    if (helpText) {
        textParts.push(h("span", { class: "setting-help" }, [helpText]));
    }
    return h("div", { class: "setting-row" }, [
        h("div", { class: "setting-text" }, textParts),
        h("div", { class: "setting-control" }, controls)
    ]);
}

/**
 * Bloco de campo em coluna: rótulo, controle e ajuda opcional (bom para inputs largos).
 * @param {string} labelText
 * @param {HTMLElement} control
 * @param {string} [helpText]
 * @returns {HTMLElement}
 */
export function fieldBlock(labelText, control, helpText) {
    /** @type {HTMLElement[]} */
    const children = [h("span", { class: "setting-label" }, [labelText]), control];
    if (helpText) {
        children.push(h("p", { class: "card-note" }, [helpText]));
    }
    return h("div", { class: "match-field" }, children);
}

/**
 * Card de uma seção de ajustes.
 * @param {string} titleText
 * @param {HTMLElement[]} children
 * @returns {HTMLElement}
 */
export function settingsCard(titleText, children) {
    return h("section", { class: "settings-card" }, [h("h2", { class: "card-title" }, [titleText]), ...children]);
}

/**
 * Abre um diálogo de edição. Em telas estreitas (menos de 600px) ocupa a tela inteira; decidido na hora de abrir.
 * @param {HTMLElement} dialog
 * @returns {void}
 */
export function openDialog(dialog) {
    dialog.toggleAttribute("stretch", window.innerWidth < STRETCH_BELOW_PX);
    dialog.setAttribute("open", "");
}

/**
 * @param {HTMLElement} dialog
 * @returns {void}
 */
export function closeDialog(dialog) {
    dialog.removeAttribute("open");
}
