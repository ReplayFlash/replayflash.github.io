// @ts-check

import { sportLabel } from "../core/metric-labels.js";
import { t } from "../i18n/i18n.js";
import { h } from "./dom.js";
import { teamBadge, teamColorOf } from "./team-badge.js";

/** @typedef {import("../core/publication.js").PublishedTeam} PublishedTeam */
/** @typedef {import("../core/match-report.js").TeamHighlight} TeamHighlight */

const STRIP_BADGE_SIZE = 56;

/**
 * Nome do time na capa: o nome cadastrado ou, sem nome, o padrão.
 * @param {PublishedTeam} team
 * @returns {string}
 */
function nameOf(team) {
    return team.name || t("team.defaultName");
}

/**
 * Banner da capa: foto do time ao fundo (ampliada e desfocada, sob um véu da cor do time) ou só o gradiente com padrão,
 * e o escudo centralizado sobre a borda de baixo. Se a foto falhar, some e fica o gradiente.
 * @param {PublishedTeam} team
 * @returns {HTMLElement}
 */
function bannerMedia(team) {
    const background = h("div", { class: "shared-cover-banner" }, [h("div", { class: "shared-cover-shade" })]);
    if (team.photo !== "") {
        const photo = h("img", { class: "shared-cover-bg", src: team.photo, alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
        photo.addEventListener("error", () => photo.remove());
        background.prepend(photo);
    }
    background.append(h("div", { class: "shared-cover-crest" }, [teamBadge(team, null)]));
    return background;
}

/**
 * Tile de destaque: figurinha grande, número em negrito, rótulo curto e o nome da pessoa (quando há).
 * @param {TeamHighlight} tile
 * @returns {HTMLElement}
 */
function tileNode(tile) {
    /** @type {HTMLElement[]} */
    const children = [];
    if (tile.emoji !== "") {
        children.push(h("span", { class: "shared-cover-tile-emoji", "aria-hidden": "true" }, [tile.emoji]));
    }
    children.push(h("span", { class: "shared-cover-tile-big" }, [tile.big]), h("span", { class: "shared-cover-tile-label" }, [tile.label]));
    if (tile.name !== "") {
        children.push(h("span", { class: "shared-cover-tile-name" }, [tile.name]));
    }
    return h("li", { class: "shared-cover-tile" }, children);
}

/**
 * Capa de um time: banner com a foto, nome, esporte e período, e os destaques em tiles.
 * @param {PublishedTeam} team
 * @param {TeamHighlight[]} tiles
 * @param {string} period
 * @returns {HTMLElement}
 */
function singleCover(team, tiles, period) {
    const name = nameOf(team);
    const meta = [sportLabel(team.sport), period].filter((part) => part !== "").join(" · ");
    const body = h("div", { class: "shared-cover-body" }, [
        h("h2", { class: "shared-cover-name" }, [name]),
        h("p", { class: "shared-cover-meta" }, [meta]),
        ...(tiles.length > 0 ? [h("ul", { class: "shared-cover-tiles" }, tiles.map(tileNode))] : [])
    ]);
    const cover = h("section", { class: "shared-cover shared-cover-single", "aria-label": name }, [bannerMedia(team), body]);
    cover.style.setProperty("--cover-color", teamColorOf(name));
    return cover;
}

/**
 * Um escudo de 56px por time, numa faixa rolável, com o nome embaixo.
 * @param {PublishedTeam[]} teams
 * @returns {HTMLElement}
 */
function teamsStrip(teams) {
    const items = teams.map((team) => h("li", { class: "shared-teams-item" }, [
        teamBadge(team, STRIP_BADGE_SIZE),
        h("span", { class: "shared-teams-name" }, [nameOf(team)])
    ]));
    return h("section", { class: "shared-cover shared-teams-strip", "aria-label": t("shared.cover.teams") }, [
        h("ul", { class: "shared-teams-list" }, items)
    ]);
}

/**
 * Capa do link público: com um time, a capa com os destaques; com vários, a faixa com o escudo de cada um; sem time, nada.
 * @param {PublishedTeam[]} teams
 * @param {TeamHighlight[]} tiles destaques do time (só usados quando há um time)
 * @param {string} period texto do período
 * @returns {HTMLElement | null}
 */
export function createSharedCover(teams, tiles, period) {
    const [only] = teams;
    if (only === undefined) {
        return null;
    }
    return teams.length === 1 ? singleCover(only, tiles, period) : teamsStrip(teams);
}
