// @ts-check
import { metricLabel, personalName, teamLabel } from "./metric-labels.js";
import { sameName } from "./settings.js";

/** @typedef {import("./play-store.js").Play} Play */
/** @typedef {import("./settings.js").Settings} Settings */
/** @typedef {import("./settings.js").Team} Team */
/** @typedef {import("./replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {Pick<Play, "teamId" | "player" | "playerId" | "second" | "secondId" | "thirdTeamId" | "third" | "thirdId">} PlayPeople */

/**
 * Time pelo id; "" ou time apagado vira undefined.
 * @param {Settings} settings
 * @param {string} id
 * @returns {Team | undefined}
 */
function teamById(settings, id) {
    return id === "" ? undefined : settings.teams.find((team) => team.id === id);
}

/**
 * Id da pessoa dentro do time: o id gravado se o time ainda tem esse jogador; senão o id do jogador com o mesmo nome
 * (sameName); sem jogador com esse nome, o id recebido. Nome vazio dá "". Sem time, mantém o id recebido.
 * @param {Team | undefined} team
 * @param {string} id
 * @param {string} name
 * @returns {string}
 */
function linkedId(team, id, name) {
    if (name === "") {
        return "";
    }
    if (team === undefined || team.players.some((player) => player.id === id)) {
        return id;
    }
    return team.players.find((player) => sameName(player.name, name))?.id ?? id;
}

/**
 * Nome atual da pessoa no time: pelo id; sem achar pelo id, pelo nome (sameName); sem achar, o texto gravado.
 * Nome vazio ou sem time devolve o texto gravado.
 * @param {Team | undefined} team
 * @param {string} id
 * @param {string} name
 * @returns {string}
 */
function personOf(team, id, name) {
    if (name === "" || team === undefined) {
        return name;
    }
    const byId = team.players.find((player) => player.id === id);
    const found = byId ?? team.players.find((player) => sameName(player.name, name));
    return found?.name ?? name;
}

/**
 * Liga as pessoas do lance às configurações pelo id, sem alterar nomes. Quem fez e a 2ª pessoa usam o time `teamId`;
 * a 3ª pessoa usa `thirdTeamId`. Id que está no time fica; id vazio ou desconhecido vira o do jogador com o mesmo nome;
 * sem jogador com esse nome (ou com time apagado), fica o id recebido; nome vazio dá id "".
 * @template {PlayPeople} T
 * @param {T} play
 * @param {Settings} settings
 * @returns {T}
 */
export function linkPlayIds(play, settings) {
    const team = teamById(settings, play.teamId);
    const thirdTeam = teamById(settings, play.thirdTeamId);
    return {
        ...play,
        playerId: linkedId(team, play.playerId, play.player),
        secondId: linkedId(team, play.secondId, play.second),
        thirdId: linkedId(thirdTeam, play.thirdId, play.third)
    };
}

/**
 * Lance com os textos atuais da configuração, pelo id (não grava nada). Tipo, time e papéis vêm da configuração; sem
 * ela (tipo ou time apagado), vale o texto gravado. Rótulo de papel só vale se o papel do lance ainda é o do tipo.
 * @param {Play} play
 * @param {Settings} settings
 * @returns {Play}
 */
export function resolvePlay(play, settings) {
    const def = (settings.metrics[play.sport] ?? []).find((item) => item.id === play.metricId);
    const team = teamById(settings, play.teamId);
    const thirdTeam = teamById(settings, play.thirdTeamId);
    return {
        ...play,
        metricLabel: def ? metricLabel(def) : play.metricLabel,
        secondLabel: def && play.secondRole !== "none" && def.second === play.secondRole
            ? personalName(def.second, def.secondLabel, "tag.second.title")
            : play.secondLabel,
        thirdLabel: def && play.thirdRole !== "none" && def.third === play.thirdRole
            ? personalName(def.third, def.thirdLabel, "tag.third.title")
            : play.thirdLabel,
        teamName: team ? teamLabel(team) : play.teamName,
        thirdTeamName: thirdTeam ? teamLabel(thirdTeam) : play.thirdTeamName,
        player: personOf(team, play.playerId, play.player),
        second: personOf(team, play.secondId, play.second),
        third: personOf(thirdTeam, play.thirdId, play.third)
    };
}

/**
 * Lances resolvidos (ver resolvePlay).
 * @param {Play[]} plays
 * @param {Settings} settings
 * @returns {Play[]}
 */
export function resolvePlays(plays, settings) {
    return plays.map((play) => resolvePlay(play, settings));
}

/**
 * Replay com o lance resolvido; sem lance (null), o replay sai como está.
 * @param {ReplaySummary} summary
 * @param {Settings} settings
 * @returns {ReplaySummary}
 */
export function resolveReplay(summary, settings) {
    return summary.play === null ? summary : { ...summary, play: resolvePlay(summary.play, settings) };
}

/**
 * Replays com o lance resolvido (ver resolveReplay).
 * @param {ReplaySummary[]} summaries
 * @param {Settings} settings
 * @returns {ReplaySummary[]}
 */
export function resolveReplays(summaries, settings) {
    return summaries.map((summary) => resolveReplay(summary, settings));
}
