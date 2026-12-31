// @ts-check

import "@ui5/webcomponents/dist/Input.js";
import "@ui5/webcomponents-icons/dist/search.js";
import "@ui5/webcomponents/dist/Icon.js";
import { matchesSearch } from "../core/text-search.js";
import { t } from "../i18n/i18n.js";
import { asUiInput, h, setVisible } from "./dom.js";

/**
 * @typedef {{ element: HTMLElement, query: () => string, reset: () => void }} SearchField
 * @typedef {{ text: string, node: HTMLElement }} SearchItem
 * @typedef {{ element: HTMLElement, setItems: (items: SearchItem[], emptyText: string) => void }} SearchableList
 */

/**
 * Campo de busca com lupa e botão de limpar. Avisa a cada digitação (evento input), sem recriar o campo.
 * @param {string} placeholder
 * @param {() => void} onQuery chamado a cada mudança do texto
 * @returns {SearchField}
 */
export function createSearchField(placeholder, onQuery) {
    const input = h("ui5-input", { class: "search-field", placeholder, "accessible-name": placeholder, "show-clear-icon": true }, [
        h("ui5-icon", { slot: "icon", name: "search" })
    ]);
    input.addEventListener("input", onQuery);
    return {
        element: input,
        query: () => String(asUiInput(input).value),
        reset: () => {
            asUiInput(input).value = "";
        }
    };
}

/**
 * Lista com campo de busca: o campo filtra os itens já desenhados, sem refazer a tela.
 * @param {{ placeholder: string, className: string, tag?: "ol" | "div" }} options
 * @returns {SearchableList}
 */
export function createSearchableList({ placeholder, className, tag = "div" }) {
    /** @type {SearchItem[]} */
    let items = [];
    let emptyText = "";
    const note = h("p", { class: "card-note search-note" });
    const list = h(tag, { class: className });
    const field = createSearchField(placeholder, () => paint());

    /**
     * Mostra os itens que batem com a busca; sem itens, o texto vazio; sem resultado, "Nada encontrado".
     * @returns {void}
     */
    function paint() {
        const query = field.query();
        const shown = items.filter((item) => matchesSearch(item.text, query));
        list.replaceChildren(...shown.map((item) => item.node));
        setVisible(note, items.length === 0 || shown.length === 0);
        note.textContent = items.length === 0 ? emptyText : t("search.none", query.trim());
    }

    /**
     * Troca os itens (ao redesenhar a tela) e reaplica a busca que já está digitada.
     * @param {SearchItem[]} next
     * @param {string} empty texto quando não há nenhum item
     * @returns {void}
     */
    function setItems(next, empty) {
        items = next;
        emptyText = empty;
        paint();
    }

    const element = h("div", { class: "search-list" }, [field.element, list, note]);
    return { element, setItems };
}
