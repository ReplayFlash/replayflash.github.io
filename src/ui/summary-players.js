// @ts-check

import { t } from "../i18n/i18n.js";
import { h } from "./dom.js";

/** @typedef {import("../core/match-report.js").PlayerStat} PlayerStat */

/**
 * Créditos da pessoa na ordem dos cards, ex.: "Gol 3 · Assistências 2".
 * @param {PlayerStat} stat
 * @returns {string}
 */
function countsText(stat) {
    return stat.counts.map((credit) => t("summary.playerCount", credit.title, credit.count)).join(" · ");
}

/**
 * Uma pessoa da visão "Por jogador": nome (com o time, se mostrado) e os créditos; tocar abre as estatísticas dela.
 * @param {PlayerStat} stat
 * @param {boolean} showTeam
 * @param {(name: string) => void} onPick
 * @returns {HTMLElement}
 */
export function playerRow(stat, showTeam, onPick) {
    const head = [h("span", { class: "summary-player-name" }, [stat.name])];
    if (showTeam && stat.team) {
        head.push(h("span", { class: "summary-player-team" }, [stat.team]));
    }
    const button = h("button", { type: "button", class: "summary-player" }, [
        h("span", { class: "summary-player-head" }, head),
        h("span", { class: "summary-player-counts" }, [countsText(stat)])
    ]);
    button.addEventListener("click", () => onPick(stat.name));
    return h("li", { class: "summary-player-item" }, [button]);
}
