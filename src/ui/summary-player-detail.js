// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Icon.js";
import "@ui5/webcomponents-icons/dist/list.js";
import "@ui5/webcomponents-icons/dist/slim-arrow-right.js";
import { withEmoji } from "../core/metric-labels.js";
import { t } from "../i18n/i18n.js";
import { h } from "./dom.js";
import { createCopyButton } from "./copy-button.js";
import { personAvatar } from "./team-badge.js";

/** @typedef {import("../core/match-report.js").PlayerDetail} PlayerDetail */
/** @typedef {import("../core/match-report.js").PlayerCount} PlayerCount */
/** @typedef {import("./summary-players.js").CardLabels} CardLabels */
/**
 * Ações da tela do jogador: abrir a lista de uma estatística dele, ou todos os lances dele.
 * @typedef {{ onStat: (stat: PlayerCount) => void, onAll: () => void, onCopy: () => void }} PlayerDetailHandlers
 */

const DETAIL_AVATAR_SIZE = 48;

/**
 * Porcentagem de defesa do goleiro, ou "—" sem defesas anotadas (mesma regra da tabela de goleiros).
 * @param {number | null} savePct
 * @returns {string}
 */
function savePctText(savePct) {
    return savePct === null ? "—" : `${savePct}%`;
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
 * @param {(key: string) => string} emojiOf
 * @returns {HTMLElement}
 */
function statRow(stat, onStat, emojiOf) {
    const button = h("button", { type: "button", class: "summary-stat" }, [
        h("span", { class: "summary-stat-title" }, [withEmoji(emojiOf(stat.key), stat.title)]),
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
 * @param {CardLabels} labels escudo do time e figurinha
 * @returns {HTMLElement}
 */
export function playerDetailView(detail, showTeam, handlers, labels) {
    const avatar = personAvatar(detail.name, labels.photoOf(detail.name, detail.team), DETAIL_AVATAR_SIZE);
    const titleParts = [h("span", { class: "summary-detail-name" }, [detail.name])];
    if (showTeam && detail.team) {
        titleParts.push(h("span", { class: "summary-player-team" }, [labels.logoOf(detail.team), detail.team]));
    }
    const allButton = h("ui5-button", { design: "Emphasized", icon: "list", class: "summary-detail-all" }, [t("summary.playerAllPlays")]);
    allButton.addEventListener("click", handlers.onAll);
    const nodes = [
        h("div", { class: "summary-detail-head" }, [avatar, h("div", { class: "summary-detail-title" }, titleParts)]),
        h("div", { class: "summary-detail-tools" }, [h("p", { class: "summary-detail-total" }, [t("summary.playerTotal", detail.plays.length)]), createCopyButton(t("copy.playerLabel", detail.name), handlers.onCopy)]),
        h("ol", { class: "summary-stats" }, detail.counts.map((stat) => statRow(stat, handlers.onStat, labels.emojiOf)))
    ];
    if (detail.keeper) {
        nodes.push(keeperBlock(detail.keeper));
    }
    nodes.push(allButton);
    return h("section", { class: "summary-section summary-detail" }, nodes);
}
