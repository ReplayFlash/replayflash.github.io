// @ts-check
import { STORE_PLAYS, STORE_REPLAYS } from "../config/constants.js";
import { openTransaction } from "./db.js";
import { awaitRequest, awaitTransaction } from "./idb.js";
import { metricLabel, secondTitle, thirdTitle } from "./metric-labels.js";
import { linkPlayIds } from "./play-names.js";
import { clearReplayLink, listPlays, normalizePlay } from "./play-store.js";
import { readPortableThumbnails } from "./portable-blob.js";
import { sameName } from "./settings.js";

/** @typedef {import("./play-store.js").Play} Play */
/** @typedef {import("./settings.js").MetricDef} MetricDef */
/** @typedef {import("./settings.js").Settings} Settings */
/** @typedef {import("./settings.js").Sport} Sport */
/** @typedef {{ id: string, name: string }} PlayerRef */

/**
 * Mudança de um jogador feita no editor do time, aplicada só ao salvar. "reassign" troca os lances desse jogador por
 * `to` (outro jogador do time); "delete" apaga os lances em que ele fez o lance e tira o nome dos papéis de 2ª e 3ª pessoa.
 * @typedef {{ player: PlayerRef, action: "reassign", to: PlayerRef } | { player: PlayerRef, action: "delete" }} PlayerChange
 */

/**
 * Miniaturas dos replays cujo lance será apagado, copiadas antes da transação readwrite (ver portable-blob.js).
 * @param {(play: Play) => boolean} matches
 * @param {(play: Play) => Play | null} change
 * @returns {Promise<Map<string, Blob | null>>}
 */
async function readThumbnailsOfRemovedLinks(matches, change) {
    const transaction = await openTransaction([STORE_PLAYS], "readonly");
    const stored = /** @type {Partial<Play>[]} */ (await awaitRequest(transaction.objectStore(STORE_PLAYS).getAll()));
    await awaitTransaction(transaction);
    const replayIds = stored
        .map(normalizePlay)
        .filter((play) => matches(play) && change(play) === null)
        .flatMap((play) => (play.replayId === null ? [] : [play.replayId]));
    return readPortableThumbnails(replayIds);
}

/**
 * Grava as trocas dos lances na transação readwrite. Antes de qualquer put ou delete, confere que toda miniatura
 * necessária está no mapa copiado; se faltar uma, aborta sem gravar nada e devolve null.
 * @param {(play: Play) => boolean} matches
 * @param {(play: Play) => Play | null} change
 * @param {Map<string, Blob | null>} thumbnails
 * @returns {Promise<number | null>} quantos lances foram alterados; null se a transação foi abortada
 */
async function applyPlayEdits(matches, change, thumbnails) {
    const transaction = await openTransaction([STORE_PLAYS, STORE_REPLAYS], "readwrite");
    const store = transaction.objectStore(STORE_PLAYS);
    const stored = /** @type {Partial<Play>[]} */ (await awaitRequest(store.getAll()));
    const edits = stored
        .map(normalizePlay)
        .filter((play) => matches(play))
        .map((play) => ({ play, next: change(play) }));
    if (edits.some(({ play, next }) => next === null && play.replayId !== null && !thumbnails.has(play.replayId))) {
        transaction.abort();
        return null;
    }
    for (const { play, next } of edits) {
        if (next === null) {
            store.delete(play.id);
            const thumbnail = play.replayId === null ? null : (thumbnails.get(play.replayId) ?? null);
            await clearReplayLink(transaction, play, thumbnail);
        } else {
            store.put(next);
        }
    }
    await awaitTransaction(transaction);
    return edits.length;
}

/**
 * Lances que `matches` aceita são trocados por `change`; null apaga o lance (e o replay fica sem anotação).
 * A miniatura dos replays que perdem o lance é copiada antes da readwrite (ver blob-copy.js). Se a cópia não estiver
 * disponível, a transação é abortada e a leitura é refeita uma vez; se faltar de novo, lança Error("staleThumbnails").
 * @param {(play: Play) => boolean} matches
 * @param {(play: Play) => Play | null} change
 * @returns {Promise<number>} quantos lances foram alterados
 */
async function editPlays(matches, change) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
        const thumbnails = await readThumbnailsOfRemovedLinks(matches, change);
        const count = await applyPlayEdits(matches, change, thumbnails);
        if (count !== null) {
            return count;
        }
    }
    throw new Error("staleThumbnails");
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
 * Esta pessoa é o jogador: mesmo time e, pelo id gravado no papel (ou pelo nome, quando o papel não tem id), o mesmo
 * jogador. Papel sem nome nunca é o jogador.
 * @param {string} roleTeamId time do papel no lance
 * @param {string} roleId id gravado no papel
 * @param {string} roleName nome gravado no papel
 * @param {string} teamId time do jogador
 * @param {PlayerRef} player
 * @returns {boolean}
 */
function isPerson(roleTeamId, roleId, roleName, teamId, player) {
    return roleTeamId === teamId && roleName !== "" && (roleId === player.id || (roleId === "" && sameName(roleName, player.name)));
}

/**
 * Papéis que o jogador do time ocupa no lance (quem fez, 2ª ou 3ª pessoa).
 * @param {Play} play
 * @param {string} teamId
 * @param {PlayerRef} player
 * @returns {{ player: boolean, second: boolean, third: boolean }}
 */
function playerRoles(play, teamId, player) {
    return {
        player: isPerson(play.teamId, play.playerId, play.player, teamId, player),
        second: isPerson(play.teamId, play.secondId, play.second, teamId, player),
        third: isPerson(play.thirdTeamId, play.thirdId, play.third, teamId, player)
    };
}

/**
 * Lances do esporte em que o jogador do time aparece em algum papel.
 * @param {Sport} sport
 * @param {string} teamId
 * @param {PlayerRef} player
 * @returns {(play: Play) => boolean}
 */
function isPlayerPlay(sport, teamId, player) {
    return (play) => {
        const roles = playerRoles(play, teamId, player);
        return play.sport === sport && (roles.player || roles.second || roles.third);
    };
}

/**
 * Quantos lances do esporte têm o jogador do time (quem fez, 2ª ou 3ª pessoa).
 * @param {Sport} sport
 * @param {string} teamId
 * @param {PlayerRef} player
 * @returns {Promise<number>}
 */
export async function countPlayerPlays(sport, teamId, player) {
    const plays = await listPlays();
    return plays.filter(isPlayerPlay(sport, teamId, player)).length;
}

/**
 * Mesma pessoa: pelo id quando os dois têm; senão pelo nome (sem diferenciar maiúsculas).
 * @param {string} idA
 * @param {string} nameA
 * @param {string} idB
 * @param {string} nameB
 * @returns {boolean}
 */
function samePerson(idA, nameA, idB, nameB) {
    if (idA !== "" && idB !== "") {
        return idA === idB;
    }
    return sameName(nameA, nameB);
}

/**
 * Limpa os papéis repetidos depois de uma troca: a 2ª pessoa igual a quem fez fica vazia; a 3ª igual a quem fez ou à
 * 2ª pessoa fica vazia, mas só quando o time da 3ª pessoa é o do jogador (ou não há time): outro time com o mesmo nome
 * é outra pessoa. O time da 3ª pessoa fica como está. Limpar o nome basta: normalizePlay zera o id junto.
 * @param {Play} play
 * @param {string} teamId time do jogador que sai
 * @returns {Play}
 */
function withoutRepeatedPeople(play, teamId) {
    const second = play.second !== "" && samePerson(play.secondId, play.second, play.playerId, play.player) ? "" : play.second;
    const repeatsPlayer = samePerson(play.thirdId, play.third, play.playerId, play.player);
    const repeatsSecond = second !== "" && samePerson(play.thirdId, play.third, play.secondId, second);
    const sameTeam = play.thirdTeamId === "" || play.thirdTeamId === teamId;
    const third = play.third !== "" && (repeatsPlayer || repeatsSecond) && sameTeam ? "" : play.third;
    return normalizePlay({ ...play, second, third });
}

/**
 * Troca o jogador pelo `to` em todos os papéis em que ele aparece nos lances do time (nome e id). Se a troca deixa a
 * mesma pessoa em dois papéis do lance (ex.: quem fez e a 2ª pessoa), o papel repetido é limpo (ver withoutRepeatedPeople).
 * @param {Sport} sport
 * @param {string} teamId
 * @param {PlayerRef} player jogador que sai
 * @param {PlayerRef} to jogador que recebe os lances
 * @returns {Promise<number>} lances alterados
 */
function reassignPlayerPlays(sport, teamId, player, to) {
    return editPlays(isPlayerPlay(sport, teamId, player), (play) => {
        const roles = playerRoles(play, teamId, player);
        return withoutRepeatedPeople(normalizePlay({
            ...play,
            player: roles.player ? to.name : play.player,
            playerId: roles.player ? to.id : play.playerId,
            second: roles.second ? to.name : play.second,
            secondId: roles.second ? to.id : play.secondId,
            third: roles.third ? to.name : play.third,
            thirdId: roles.third ? to.id : play.thirdId
        }), teamId);
    });
}

/**
 * Apaga os lances em que o jogador fez o lance; onde ele é só 2ª ou 3ª pessoa, limpa o nome desse papel.
 * @param {Sport} sport
 * @param {string} teamId
 * @param {PlayerRef} player
 * @returns {Promise<number>} lances alterados
 */
function deletePlayerPlays(sport, teamId, player) {
    return editPlays(isPlayerPlay(sport, teamId, player), (play) => {
        const roles = playerRoles(play, teamId, player);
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
            ? await reassignPlayerPlays(sport, teamId, change.player, change.to)
            : await deletePlayerPlays(sport, teamId, change.player);
    }
    return total;
}

/**
 * O lance mudou algum id de pessoa ao ser ligado às configurações.
 * @param {Play} play
 * @param {Play} linked
 * @returns {boolean}
 */
function idsChanged(play, linked) {
    return play.playerId !== linked.playerId || play.secondId !== linked.secondId || play.thirdId !== linked.thirdId;
}

/**
 * Liga os lances às configurações pelo id (ver linkPlayIds) e grava só os que mudaram. Roda ao salvar um time (com as
 * configurações de antes), depois de importar um backup e na migração de abertura.
 * @param {Settings} settings
 * @returns {Promise<number>} lances alterados
 */
export function relinkPlayIds(settings) {
    return editPlays(
        (play) => idsChanged(play, linkPlayIds(play, settings)),
        (play) => normalizePlay(linkPlayIds(play, settings))
    );
}
