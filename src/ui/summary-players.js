// @ts-check

import { withEmoji } from "../core/metric-labels.js";
import { t } from "../i18n/i18n.js";
import { h } from "./dom.js";

/** @typedef {import("../core/match-report.js").PlayerStat} PlayerStat */
/** Escudo e figurinha de quem monta as linhas: logo do time pelo nome e figurinha pela chave do card. @typedef {{ logoOf: (name: string) => HTMLElement, emojiOf: (key: string) => string }} CardLabels */

/**
 * Créditos da pessoa na ordem dos cards, com a figurinha, ex.: "⚽ Gol 3 · 🅰️ Assistências 2".
 * @param {PlayerStat} stat
 * @param {(key: string) => string} emojiOf
 * @returns {string}
 */
function countsText(stat, emojiOf) {
    return stat.counts.map((credit) => t("summary.playerCount", withEmoji(emojiOf(credit.key), credit.title), credit.count)).join(" · ");
}

/**
 * Uma pessoa da visão "Por jogador": nome (com o time, se mostrado) e os créditos; tocar abre as estatísticas dela.
 * @param {PlayerStat} stat
 * @param {boolean} showTeam
 * @param {CardLabels} labels escudo do time e figurinha
 * @param {(name: string) => void} onPick
 * @returns {HTMLElement}
 */
export function playerRow(stat, showTeam, labels, onPick) {
    const head = [h("span", { class: "summary-player-name" }, [stat.name])];
    if (showTeam && stat.team) {
        head.push(h("span", { class: "summary-player-team" }, [labels.logoOf(stat.team), stat.team]));
    }
    const button = h("button", { type: "button", class: "summary-player" }, [
        h("span", { class: "summary-player-head" }, head),
        h("span", { class: "summary-player-counts" }, [countsText(stat, labels.emojiOf)])
    ]);
    button.addEventListener("click", () => onPick(stat.name));
    return h("li", { class: "summary-player-item" }, [button]);
}
