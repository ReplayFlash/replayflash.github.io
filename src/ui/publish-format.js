// @ts-check

import { SPORTS } from "../config/constants.js";
import { sportLabel, teamLabel } from "../core/metric-labels.js";
import { t } from "../i18n/i18n.js";
import { formatDateTime } from "./format.js";

/** @typedef {import("../core/play-store.js").Play} Play */
/** @typedef {import("../core/publication.js").LinkFilter} LinkFilter */
/** @typedef {import("../core/publication.js").PublishedLink} PublishedLink */
/** @typedef {import("../core/publication.js").PublishLinkOutcome} PublishLinkOutcome */
/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {import("../core/settings.js").Sport} Sport */
/** @typedef {import("../core/settings.js").Team} Team */
/** @typedef {{ plays: Play[], replays: ReplaySummary[] }} PublishContents */
/** @typedef {{ value: string, text: string }} SportOption */

/**
 * Ids do filtro que não existem mais nas Configurações (time apagado).
 * @param {string[]} teamIds
 * @param {Team[]} teams
 * @returns {string[]}
 */
export function removedTeamIds(teamIds, teams) {
    return teamIds.filter((id) => !teams.some((team) => team.id === id));
}

/**
 * Nomes dos times do filtro que ainda existem, mais a contagem dos removidos; sem nenhum, "Todos os times".
 * @param {string[]} teamIds
 * @param {Team[]} teams
 * @returns {string}
 */
function teamsText(teamIds, teams) {
    const parts = teams.filter((team) => teamIds.includes(team.id)).map((team) => teamLabel(team));
    const removed = removedTeamIds(teamIds, teams).length;
    if (removed > 0) {
        parts.push(removed === 1 ? t("publish.teamRemovedOne") : t("publish.teamsRemoved", removed));
    }
    return parts.length === 0 ? t("publish.allTeams") : parts.join(", ");
}

/**
 * Estatísticas do filtro para a lista. Ex.: "Futebol · Azul, Vermelho", "Vôlei · Todos os times", "Tudo".
 * @param {LinkFilter} filter
 * @param {Team[]} teams
 * @returns {string}
 */
export function filterText(filter, teams) {
    if (filter.sport === "all") {
        return t("publish.filterAll");
    }
    return `${sportLabel(filter.sport)} · ${teamsText(filter.teamIds, teams)}`;
}

/**
 * Data da última publicação ou "Ainda não publicado".
 * @param {PublishedLink} link
 * @returns {string}
 */
export function linkStatus(link) {
    if (link.publishedAt === null) {
        return t("publish.notPublished");
    }
    return t("publish.updatedAt", formatDateTime(link.publishedAt));
}

/**
 * Nome do link (ou o padrão, se estiver vazio).
 * @param {PublishedLink} link
 * @returns {string}
 */
export function linkTitle(link) {
    return link.title || t("publish.defaultName");
}

/**
 * Aviso do resultado da publicação: link novo (o antigo tinha sumido), criado ou atualizado.
 * @param {PublishLinkOutcome} outcome
 * @returns {string}
 */
export function publishedText(outcome) {
    if (outcome.replaced) {
        return t("publish.newLink");
    }
    return t(outcome.created ? "publish.done" : "publish.updated");
}

/**
 * Opções do select de esporte: "todos" e os esportes do app.
 * @returns {SportOption[]}
 */
export function sportOptions() {
    return [
        { value: "all", text: t("publish.sportAll") },
        ...SPORTS.map((sport) => ({ value: sport, text: sportLabel(/** @type {Sport} */ (sport)) }))
    ];
}
