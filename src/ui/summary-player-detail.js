// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Icon.js";
import "@ui5/webcomponents-icons/dist/list.js";
import "@ui5/webcomponents-icons/dist/slim-arrow-right.js";
import { t } from "../i18n/i18n.js";
import { h } from "./dom.js";

/** @typedef {import("../core/match-report.js").PlayerDetail} PlayerDetail */
/** @typedef {import("../core/match-report.js").PlayerCount} PlayerCount */
/**
 * Ações da tela do jogador: abrir a lista de uma estatística dele, ou todos os lances dele.
 * @typedef {{ onStat: (stat: PlayerCount) => void, onAll: () => void }} PlayerDetailHandlers
 */

/**
 * Porcentagem de defesa do goleiro, ou "—" sem defesas anotadas (mesma regra da tabela de goleiros).
 * @param {number | null} savePct
 * @returns {string}
 */
function savePctText(savePct) {
    return savePct === null ? "—" : `${savePct}%`;
}

/**
 * Iniciais do nome para o avatar (primeira letra das duas primeiras palavras); "?" quando não há letras.
 * @param {string} name
 * @returns {string}
 */
export function initialsOf(name) {
    const words = name.match(/\p{L}+/gu) ?? [];
    const letters = words.slice(0, 2).map((word) => word.charAt(0)).join("").toUpperCase();
    return letters === "" ? "?" : letters;
}

/**
 * Um número do bloco de goleiro: valor em negrito e rótulo embaixo.
 * @param {string} label
 * @param {string} value
 * @returns {HTMLElement}
 */
function keeperFigure(label, value) {
    return h("div", { class: "summary-keeper-figure" }, [
        h("span", { class: "summary-keeper-value" }, [value]),
        h("span", { class: "summary-keeper-label" }, [label])
    ]);
}

/**
 * Bloco de goleiro: sofridos | defesas | % defesa lado a lado, só quando a pessoa aparece na tabela de goleiros.
 * @param {NonNullable<PlayerDetail["keeper"]>} keeper
 * @returns {HTMLElement}
 */
function keeperBlock(keeper) {
    return h("article", { class: "summary-card summary-detail-keeper" }, [
        h("h3", { class: "summary-card-title" }, [t("report.keepers.title")]),
        h("div", { class: "summary-keeper-grid" }, [
            keeperFigure(t("report.keepers.conceded"), String(keeper.conceded)),
            keeperFigure(t("report.keepers.saves"), String(keeper.saves)),
            keeperFigure(t("report.keepers.pct"), savePctText(keeper.savePct))
        ])
    ]);
}

/**
 * Uma estatística da pessoa: título à esquerda, número em negrito e chevron; tocar abre a lista desses lances.
 * @param {PlayerCount} stat
 * @param {(stat: PlayerCount) => void} onStat
 * @returns {HTMLElement}
 */
function statRow(stat, onStat) {
    const button = h("button", { type: "button", class: "summary-stat" }, [
        h("span", { class: "summary-stat-title" }, [stat.title]),
        h("span", { class: "summary-stat-count" }, [String(stat.count)]),
        h("ui5-icon", { name: "slim-arrow-right", class: "summary-stat-chevron" })
    ]);
    button.addEventListener("click", () => onStat(stat));
    return h("li", { class: "summary-stat-item" }, [button]);
}

/**
 * Estatísticas só da pessoa: avatar e nome (com o time, quando há mais de um), total de lances, uma linha por
 * estatística, bloco de goleiro e o botão para ver todos os lances dela.
 * @param {PlayerDetail} detail
 * @param {boolean} showTeam
 * @param {PlayerDetailHandlers} handlers
 * @returns {HTMLElement}
 */
export function playerDetailView(detail, showTeam, handlers) {
    const avatar = h("span", { class: "summary-avatar", "aria-hidden": "true" }, [initialsOf(detail.name)]);
    const titleParts = [h("span", { class: "summary-detail-name" }, [detail.name])];
    if (showTeam && detail.team) {
        titleParts.push(h("span", { class: "summary-player-team" }, [detail.team]));
    }
    const allButton = h("ui5-button", { design: "Emphasized", icon: "list", class: "summary-detail-all" }, [t("summary.playerAllPlays")]);
    allButton.addEventListener("click", handlers.onAll);
    const nodes = [
        h("div", { class: "summary-detail-head" }, [avatar, h("div", { class: "summary-detail-title" }, titleParts)]),
        h("p", { class: "summary-detail-total" }, [t("summary.playerTotal", detail.plays.length)]),
        h("ol", { class: "summary-stats" }, detail.counts.map((stat) => statRow(stat, handlers.onStat)))
    ];
    if (detail.keeper) {
        nodes.push(keeperBlock(detail.keeper));
    }
    nodes.push(allButton);
    return h("section", { class: "summary-section summary-detail" }, nodes);
}
