// @ts-check
import { STORE_PLAYS, STORE_REPLAYS } from "../config/constants.js";
import { openTransaction } from "./db.js";
import { awaitRequest, awaitTransaction } from "./idb.js";
import { metricLabel, secondTitle, thirdTitle } from "./metric-labels.js";
import { clearReplayLink, listPlays, normalizePlay } from "./play-store.js";
import { sameName } from "./settings.js";

/** @typedef {import("./play-store.js").Play} Play */
/** @typedef {import("./settings.js").MetricDef} MetricDef */
/** @typedef {import("./settings.js").Sport} Sport */

/**
 * Mudança de um jogador feita no editor do time, aplicada só ao salvar. "reassign" troca o nome dos lances por outro
 * jogador do time; "delete" apaga os lances em que ele fez o lance e tira o nome dos papéis de 2ª e 3ª pessoa.
 * @typedef {{ name: string, action: "reassign", to: string } | { name: string, action: "delete" }} PlayerChange
 */

/**
 * Lances que `matches` aceita são trocados por `change`; null apaga o lance (e o replay fica sem anotação).
 * @param {(play: Play) => boolean} matches
 * @param {(play: Play) => Play | null} change
 * @returns {Promise<number>} quantos lances foram alterados
 */
async function editPlays(matches, change) {
    const transaction = await openTransaction([STORE_PLAYS, STORE_REPLAYS], "readwrite");
    const store = transaction.objectStore(STORE_PLAYS);
    const stored = /** @type {Partial<Play>[]} */ (await awaitRequest(store.getAll()));
    let count = 0;
    for (const raw of stored) {
        const play = normalizePlay(raw);
        if (!matches(play)) {
            continue;
        }
        count += 1;
        const next = change(play);
        if (next === null) {
            store.delete(play.id);
            await clearReplayLink(transaction, play);
        } else {
            store.put(next);
        }
    }
    await awaitTransaction(transaction);
    return count;
}

/**
 * Lances do esporte que usam o tipo de lance.
 * @param {Sport} sport
 * @param {string} metricId
 * @returns {(play: Play) => boolean}
 */
function isMetricPlay(sport, metricId) {
    return (play) => play.sport === sport && play.metricId === metricId;
}

/**
 * Quantos lances do esporte usam o tipo de lance.
 * @param {Sport} sport
 * @param {string} metricId
 * @returns {Promise<number>}
 */
export async function countMetricPlays(sport, metricId) {
    const plays = await listPlays();
    return plays.filter(isMetricPlay(sport, metricId)).length;
}

/**
 * Resultado do lance depois da troca de tipo. Para o tipo com 3ª pessoa "saved" (defesa do goleiro), o resultado é
 * "saved" quando o lance já era "saved" ou quando tem goleiro (que é mantido); sem nenhum dos dois, "". Para os demais
 * tipos o resultado fica como estava (normalizePlay zera o que não se aplica).
 * @param {Play} play lance antes da troca
 * @param {MetricDef} to tipo que recebe o lance
 * @returns {Play["outcome"]}
 */
function outcomeAfterReassign(play, to) {
    if (to.third !== "saved") {
        return play.outcome;
    }
    return play.outcome === "saved" || play.third !== "" ? "saved" : "";
}

/**
 * Troca o tipo dos lances pelo tipo `to`: nome do tipo e os papéis de 2ª e 3ª pessoa passam a ser os dele (sem 2ª ou
 * 3ª pessoa no tipo novo, os nomes desse papel são limpos). O goleiro (3ª pessoa) é mantido ao trocar entre "conceded"
 * e "saved"; ao passar para "saved", o resultado é "saved" (ver outcomeAfterReassign).
 * @param {Sport} sport
 * @param {string} metricId tipo de lance que está sendo excluído
 * @param {MetricDef} to tipo que recebe os lances
 * @returns {Promise<number>} lances alterados
 */
export function reassignMetricPlays(sport, metricId, to) {
    return editPlays(isMetricPlay(sport, metricId), (play) => normalizePlay({
        ...play,
        metricId: to.id,
        metricLabel: metricLabel(to),
        secondRole: to.second,
        secondLabel: secondTitle(to.second, to.secondLabel),
        thirdRole: to.third,
        thirdLabel: thirdTitle(to.third, to.thirdLabel),
        outcome: outcomeAfterReassign(play, to)
    }));
}

/**
 * Apaga os lances que usam o tipo de lance (o vídeo de cada um continua, sem anotação).
 * @param {Sport} sport
 * @param {string} metricId
 * @returns {Promise<number>} lances apagados
 */
export function deleteMetricPlays(sport, metricId) {
    return editPlays(isMetricPlay(sport, metricId), () => null);
}

/**
 * Papéis que o jogador do time ocupa no lance (sem diferenciar maiúsculas).
 * @param {Play} play
 * @param {string} teamId
 * @param {string} name
 * @returns {{ player: boolean, second: boolean, third: boolean }}
 */
function playerRoles(play, teamId, name) {
    return {
        player: play.teamId === teamId && sameName(play.player, name),
        second: play.teamId === teamId && play.second !== "" && sameName(play.second, name),
        third: play.thirdTeamId === teamId && play.third !== "" && sameName(play.third, name)
    };
}

/**
 * Lances do esporte em que o jogador do time aparece em algum papel.
 * @param {Sport} sport
 * @param {string} teamId
 * @param {string} name
 * @returns {(play: Play) => boolean}
 */
function isPlayerPlay(sport, teamId, name) {
    return (play) => {
        const roles = playerRoles(play, teamId, name);
        return play.sport === sport && (roles.player || roles.second || roles.third);
    };
}

/**
 * Quantos lances do esporte têm o jogador do time (quem fez, 2ª ou 3ª pessoa).
 * @param {Sport} sport
 * @param {string} teamId
 * @param {string} name
 * @returns {Promise<number>}
 */
export async function countPlayerPlays(sport, teamId, name) {
    const plays = await listPlays();
    return plays.filter(isPlayerPlay(sport, teamId, name)).length;
}

/**
 * Limpa os papéis repetidos depois de uma troca: a 2ª pessoa igual a quem fez fica vazia; a 3ª igual a quem fez ou à
 * 2ª pessoa fica vazia, mas só quando o time da 3ª pessoa é o do jogador (ou não há time): outro time com o mesmo nome
 * é outra pessoa. Sem diferenciar maiúsculas. O time da 3ª pessoa fica como está.
 * @param {Play} play
 * @param {string} teamId time do jogador que sai
 * @returns {Play}
 */
function withoutRepeatedPeople(play, teamId) {
    const second = play.second !== "" && sameName(play.second, play.player) ? "" : play.second;
    const repeats = sameName(play.third, play.player) || (second !== "" && sameName(play.third, second));
    const sameTeam = play.thirdTeamId === "" || play.thirdTeamId === teamId;
    const third = play.third !== "" && repeats && sameTeam ? "" : play.third;
    return normalizePlay({ ...play, second, third });
}

/**
 * Troca o nome do jogador pelo `to` em todos os papéis em que ele aparece nos lances do time. Se a troca deixa a mesma
 * pessoa em dois papéis do lance (ex.: quem fez e a 2ª pessoa), o papel repetido é limpo (ver withoutRepeatedPeople).
 * @param {Sport} sport
 * @param {string} teamId
 * @param {string} name jogador que sai
 * @param {string} to jogador que recebe os lances
 * @returns {Promise<number>} lances alterados
 */
function reassignPlayerPlays(sport, teamId, name, to) {
    return editPlays(isPlayerPlay(sport, teamId, name), (play) => {
        const roles = playerRoles(play, teamId, name);
        return withoutRepeatedPeople(normalizePlay({
            ...play,
            player: roles.player ? to : play.player,
            second: roles.second ? to : play.second,
            third: roles.third ? to : play.third
        }), teamId);
    });
}

/**
 * Apaga os lances em que o jogador fez o lance; onde ele é só 2ª ou 3ª pessoa, limpa o nome desse papel.
 * @param {Sport} sport
 * @param {string} teamId
 * @param {string} name
 * @returns {Promise<number>} lances alterados
 */
function deletePlayerPlays(sport, teamId, name) {
    return editPlays(isPlayerPlay(sport, teamId, name), (play) => {
        const roles = playerRoles(play, teamId, name);
        if (roles.player) {
            return null;
        }
        return normalizePlay({
            ...play,
            second: roles.second ? "" : play.second,
            third: roles.third ? "" : play.third
        });
    });
}

/**
 * Aplica no histórico as mudanças de jogadores pedidas no editor do time, na ordem em que foram pedidas.
 * @param {Sport} sport
 * @param {string} teamId
 * @param {PlayerChange[]} changes
 * @returns {Promise<number>} lances alterados no total
 */
export async function applyPlayerChanges(sport, teamId, changes) {
    let total = 0;
    for (const change of changes) {
        total += change.action === "reassign"
            ? await reassignPlayerPlays(sport, teamId, change.name, change.to)
            : await deletePlayerPlays(sport, teamId, change.name);
    }
    return total;
}
