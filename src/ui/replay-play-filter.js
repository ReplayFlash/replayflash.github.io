// @ts-check

import { sportLabel } from "../core/metric-labels.js";
import { t } from "../i18n/i18n.js";
import { h, setVisible } from "./dom.js";

/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {import("../core/settings.js").Sport} Sport */
/** @typedef {{ value: string, label: string }} FilterChoice */
/**
 * Filtro da aba de replays. sport: "all", "untagged" (sem anotação) ou um esporte. team: "all", "" (sem time) ou o id do time.
 * @typedef {{ sport: string, team: string }} PlayFilter
 */

export const ALL = "all";
export const UNTAGGED = "untagged";
const NO_TEAM = "";

/**
 * @param {string} sport
 * @returns {sport is Sport}
 */
function isSport(sport) {
    return sport !== ALL && sport !== UNTAGGED;
}

/**
 * Replay passa no filtro de esporte e time. Sem anotação só aparece em "Todos" e em "Sem anotação".
 * @param {ReplaySummary} replay
 * @param {PlayFilter} filter
 * @returns {boolean}
 */
export function matchesPlayFilter(replay, filter) {
    if (filter.sport === ALL) {
        return true;
    }
    if (filter.sport === UNTAGGED) {
        return replay.play === null;
    }
    if (replay.play === null || replay.play.sport !== filter.sport) {
        return false;
    }
    return filter.team === ALL || replay.play.teamId === filter.team;
}

/**
 * Esportes presentes nos lances e "Sem anotação" quando há replays sem lance.
 * @param {ReplaySummary[]} replays
 * @returns {FilterChoice[]}
 */
export function sportChoices(replays) {
    const sports = [...new Set(replays.flatMap((replay) => (replay.play ? [replay.play.sport] : [])))];
    /** @type {FilterChoice[]} */
    const choices = sports.map((sport) => ({ value: sport, label: sportLabel(sport) }));
    if (replays.some((replay) => replay.play === null)) {
        choices.push({ value: UNTAGGED, label: t("tag.none") });
    }
    return choices;
}

/**
 * Times dos lances de um esporte; "Sem time" quando há lances sem time.
 * @param {ReplaySummary[]} replays
 * @param {Sport} sport
 * @returns {FilterChoice[]}
 */
export function teamChoices(replays, sport) {
    /** @type {Map<string, FilterChoice>} */
    const teams = new Map();
    for (const replay of replays) {
        const play = replay.play;
        if (play === null || play.sport !== sport || teams.has(play.teamId)) {
            continue;
        }
        const label = play.teamId === NO_TEAM ? t("tag.editor.noTeam") : play.teamName;
        teams.set(play.teamId, { value: play.teamId, label });
    }
    return [...teams.values()];
}

/**
 * Filtro que ainda vale para os replays atuais: escolhas que sumiram (ou linhas que não aparecem) voltam para "Todos".
 * @param {PlayFilter} filter
 * @param {ReplaySummary[]} replays
 * @returns {PlayFilter}
 */
export function sanitizeFilter(filter, replays) {
    const sports = sportChoices(replays);
    const sport = sports.length >= 2 && sports.some((choice) => choice.value === filter.sport) ? filter.sport : ALL;
    if (!isSport(sport)) {
        return { sport, team: ALL };
    }
    const teams = teamChoices(replays, sport);
    const team = teams.length >= 2 && teams.some((choice) => choice.value === filter.team) ? filter.team : ALL;
    return { sport, team };
}

/**
 * Endereço do resumo do dia, com esporte e time quando filtrados (sem anotação não existe no resumo).
 * @param {string} day AAAA-MM-DD
 * @param {PlayFilter} filter
 * @returns {string}
 */
export function summaryHash(day, filter) {
    const params = new URLSearchParams({ day });
    if (isSport(filter.sport)) {
        params.set("sport", filter.sport);
        if (filter.team !== ALL) {
            params.set("team", filter.team);
        }
    }
    return `#/summary?${params.toString()}`;
}

/**
 * Chip de filtro (alvo de toque de 36px) com estado pressionado.
 * @param {FilterChoice} choice
 * @param {string} active
 * @param {(value: string) => void} pick
 * @returns {HTMLButtonElement}
 */
function createFilterChip(choice, active, pick) {
    const chip = /** @type {HTMLButtonElement} */ (h("button", {
        type: "button",
        class: "play-filter-chip",
        "aria-pressed": String(choice.value === active)
    }, [choice.label]));
    chip.addEventListener("click", () => pick(choice.value));
    return chip;
}

/**
 * Linhas de filtro por esporte e por time. Cada linha só aparece quando há mais de uma escolha; em telas estreitas rola na horizontal.
 * @param {(filter: PlayFilter) => void} onChange
 * @returns {{ element: HTMLElement, render: (replays: ReplaySummary[], filter: PlayFilter) => void }}
 */
export function createPlayFilterBar(onChange) {
    const sportRow = h("div", { class: "play-filter-row", role: "group", "aria-label": t("replays.filter.sport") });
    const teamRow = h("div", { class: "play-filter-row", role: "group", "aria-label": t("replays.filter.team") });
    const element = h("div", { class: "play-filter is-hidden" }, [sportRow, teamRow]);

    /**
     * @param {HTMLElement} row
     * @param {string} allLabel
     * @param {FilterChoice[]} choices
     * @param {string} active
     * @param {(value: string) => void} pick
     * @returns {void}
     */
    function renderRow(row, allLabel, choices, active, pick) {
        const all = [{ value: ALL, label: allLabel }, ...choices];
        row.replaceChildren(...all.map((choice) => createFilterChip(choice, active, pick)));
    }

    /**
     * Desenha as linhas para os replays (já filtrados por tipo de mídia) e o filtro atual.
     * @param {ReplaySummary[]} replays
     * @param {PlayFilter} filter
     * @returns {void}
     */
    function render(replays, filter) {
        const sports = sportChoices(replays);
        const teams = isSport(filter.sport) ? teamChoices(replays, filter.sport) : [];
        const showSports = sports.length >= 2;
        const showTeams = teams.length >= 2;
        renderRow(sportRow, t("replays.filter.allSports"), sports, filter.sport, (sport) => onChange({ sport, team: ALL }));
        renderRow(teamRow, t("replays.filter.allTeams"), teams, filter.team, (team) => onChange({ sport: filter.sport, team }));
        setVisible(sportRow, showSports);
        setVisible(teamRow, showTeams);
        setVisible(element, showSports || showTeams);
    }

    return { element, render };
}
