// @ts-check

import { t } from "../i18n/i18n.js";
import { h } from "./dom.js";

/** @typedef {{ label: string, target: HTMLElement }} IndexEntry */

/**
 * Rolagem suave até a seção; com "reduzir movimento" nas configurações do sistema, vai direto.
 * @param {HTMLElement} target
 * @returns {void}
 */
export function scrollToSection(target) {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
}

/**
 * Fileira de atalhos com rolagem horizontal (um chip por seção); tocar rola até a seção.
 * @param {IndexEntry[]} entries
 * @returns {HTMLElement}
 */
export function sectionIndex(entries) {
    const chips = entries.map((entry) => {
        const chip = h("button", { type: "button", class: "summary-chip" }, [entry.label]);
        chip.addEventListener("click", () => scrollToSection(entry.target));
        return chip;
    });
    return h("nav", { class: "summary-index", "aria-label": t("summary.index") }, chips);
}
