// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Icon.js";
import "@ui5/webcomponents-icons/dist/chain-link.js";
import "@ui5/webcomponents-icons/dist/document-text.js";
import { dayKey, formatDayLabel } from "../core/match-report.js";
import { t } from "../i18n/i18n.js";
import { h } from "./dom.js";

/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */

/**
 * Replays agrupados por dia (AAAA-MM-DD), do dia mais recente para o mais antigo; dentro do dia, a ordem recebida.
 * @param {ReplaySummary[]} replays
 * @returns {{ day: string, replays: ReplaySummary[] }[]}
 */
export function groupReplaysByDay(replays) {
    /** @type {Map<string, ReplaySummary[]>} */
    const groups = new Map();
    for (const replay of replays) {
        const day = dayKey(replay.createdAt);
        groups.set(day, [...(groups.get(day) ?? []), replay]);
    }
    return [...groups.entries()]
        .sort(([dayA], [dayB]) => dayB.localeCompare(dayA))
        .map(([day, items]) => ({ day, replays: items }));
}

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
 * Selo do card de replay com link do YouTube: ícone de corrente; sem cópia no aparelho, o texto "Só no YouTube".
 * @param {ReplaySummary} replay
 * @returns {HTMLElement[]} vazio quando o replay não tem link
 */
export function youtubeBadges(replay) {
    if (!replay.youtubeId) {
        return [];
    }
    const label = replay.hasLocalVideo ? t("youtube.badge") : t("youtube.onlyBadge");
    const children = [h("ui5-icon", { name: "chain-link", "aria-hidden": "true" })];
    if (!replay.hasLocalVideo) {
        children.push(h("span", { class: "card-youtube-text" }, [label]));
    }
    return [h("span", { class: "card-youtube", role: "img", "aria-label": label, title: label }, children)];
}

/**
 * Seção de um dia: cabeçalho (rótulo, contagem e botão "Estatísticas") seguido da grade dos cards.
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
