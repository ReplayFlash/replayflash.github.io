// @ts-check

import { t } from "../i18n/i18n.js";
import { emojiOfCard, withEmoji } from "./metric-labels.js";

/** @typedef {import("./match-report.js").StatCard} StatCard */
/** @typedef {import("./match-report.js").KeeperStat} KeeperStat */
/** @typedef {import("./match-report.js").PlayerDetail} PlayerDetail */
/** @typedef {import("./settings.js").Settings} Settings */

/**
 * Nome com o time entre parênteses, quando a cópia mostra times.
 * @param {string} name
 * @param {string} team
 * @param {boolean} showTeam
 * @returns {string}
 */
function nameWithTeam(name, team, showTeam) {
    return showTeam && team !== "" ? t("report.withTeam", name, team) : name;
}

/**
 * Cabeçalho do texto: título e período (dia ou "Todos os dias").
 * @param {string} title
 * @param {string} period
 * @returns {string}
 */
function headerOf(title, period) {
    return t("copy.cardHeader", title, period);
}

/**
 * Quantidade de defesas por extenso: "1 defesa", "2 defesas".
 * @param {number} saves
 * @returns {string}
 */
function savesText(saves) {
    return t(saves === 1 ? "copy.saves.one" : "copy.saves.many", saves);
}

/**
 * Percentual de defesa, ou "—" quando não há defesas anotadas.
 * @param {number | null} savePct
 * @returns {string}
 */
function pctText(savePct) {
    return savePct === null ? "—" : `${savePct}%`;
}

/**
 * Texto de um card de lance para colar no WhatsApp: cabeçalho com a figurinha e a lista completa, numerada.
 * @param {StatCard} card
 * @param {string} period texto do período (dia formatado ou "Todos os dias")
 * @param {boolean} showTeam inclui o time de cada pessoa (só quando há mais de um time)
 * @param {Settings} settings
 * @returns {string}
 */
export function buildCardText(card, period, showTeam, settings) {
    const lines = card.ranking.map((entry, index) =>
        t("copy.rankLine", index + 1, nameWithTeam(entry.name, entry.team, showTeam), entry.count));
    const title = withEmoji(emojiOfCard(card.key, settings), card.title);
    return [headerOf(title, period), ...lines].join("\n");
}

/**
 * Texto do card de goleiros: uma linha por goleiro, na ordem recebida (quem sofreu mais primeiro).
 * @param {KeeperStat[]} keepers
 * @param {string} period
 * @param {boolean} showTeam
 * @returns {string}
 */
export function buildKeepersText(keepers, period, showTeam) {
    const lines = keepers.map((keeper, index) => t("copy.keeperLine", index + 1,
        nameWithTeam(keeper.name, keeper.team, showTeam), keeper.conceded, savesText(keeper.saves), pctText(keeper.savePct)));
    return [headerOf(t("report.keepers.title"), period), ...lines].join("\n");
}

/**
 * Estatísticas de uma pessoa: uma linha por tipo de lance (com a figurinha) e, se for goleiro, a linha de goleiro.
 * @param {PlayerDetail} detail
 * @param {string} period
 * @param {boolean} showTeam
 * @param {Settings} settings
 * @returns {string}
 */
export function buildPlayerText(detail, period, showTeam, settings) {
    const lines = detail.counts.map((count) =>
        t("copy.statLine", withEmoji(emojiOfCard(count.key, settings), count.title), count.count));
    if (detail.keeper !== null) {
        const keeper = detail.keeper;
        lines.push(t("copy.playerKeeper", keeper.conceded, savesText(keeper.saves), pctText(keeper.savePct)));
    }
    return [headerOf(nameWithTeam(detail.name, detail.team, showTeam), period), ...lines].join("\n");
}
