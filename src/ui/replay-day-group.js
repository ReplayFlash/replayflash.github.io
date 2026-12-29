// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents-icons/dist/document-text.js";
import { dayKey, formatDayLabel } from "../core/match-report.js";
import { t } from "../i18n/i18n.js";
import { h } from "./dom.js";

/**
 * Rótulo do dia: "Hoje", "Ontem" ou a data curta do idioma atual.
 * @param {string} day AAAA-MM-DD
 * @returns {string}
 */
export function dayLabel(day) {
    const now = new Date();
    if (day === dayKey(now.getTime())) {
        return t("replays.day.today");
    }
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (day === dayKey(yesterday.getTime())) {
        return t("replays.day.yesterday");
    }
    return formatDayLabel(day);
}

/**
 * Seção de um dia: cabeçalho (rótulo, contagem e botão "Resumo") seguido da grade dos cards.
 * @param {{ day: string, count: string, cards: HTMLElement[], onSummary: () => void }} options
 * @returns {HTMLElement}
 */
export function createDayGroup({ day, count, cards, onSummary }) {
    const summaryButton = h("ui5-button", { design: "Transparent", icon: "document-text" }, [t("replays.day.summary")]);
    summaryButton.addEventListener("click", onSummary);
    const header = h("header", { class: "day-header" }, [
        h("h2", { class: "day-title" }, [dayLabel(day)]),
        h("span", { class: "day-count" }, [count]),
        summaryButton
    ]);
    return h("section", { class: "day-group" }, [header, h("div", { class: "replay-grid" }, cards)]);
}
