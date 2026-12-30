// @ts-check
import { SECOND_ROLES, SPORTS, STORE_PLAYS, STORE_REPLAYS, THIRD_ROLES } from "../config/constants.js";
import { openTransaction } from "./db.js";
import { awaitRequest, awaitTransaction } from "./idb.js";

/** @typedef {import("./settings.js").SecondRole} SecondRole */
/** @typedef {import("./settings.js").ThirdRole} ThirdRole */
/** @typedef {import("./settings.js").Sport} Sport */

const SPORT_KEYS = /** @type {readonly Sport[]} */ (SPORTS);

/**
 * Lance anotado: quem fez, o que fez, a 2ª pessoa e a 3ª pessoa (ex.: goleiro que sofreu o gol). Os nomes ficam
 * gravados no momento da anotação, então o histórico não muda se o tipo ou o time forem renomeados depois.
 * replayId é null quando o vídeo foi apagado (o lance continua no histórico).
 * thirdTeamId/thirdTeamName dizem de qual time é a 3ª pessoa (ex.: o goleiro adversário).
 * @typedef {{
 *  id: string, replayId: string | null, createdAt: number, sport: Sport,
 *  metricId: string, metricLabel: string,
 *  teamId: string, teamName: string,
 *  player: string,
 *  secondRole: SecondRole, secondLabel: string,
 *  second: string,
 *  thirdRole: ThirdRole, thirdLabel: string,
 *  third: string,
 *  thirdTeamId: string, thirdTeamName: string,
 *  note: string
 * }} Play
 */

/**
 * Entrada de um lance; id e createdAt são definidos ao gravar (createdAt vale o do lance existente ou agora).
 * @typedef {Omit<Play, "id" | "createdAt"> & { createdAt?: number }} PlayInput
 */

/**
 * Apara os textos e completa campos ausentes (lances antigos, sem 2ª ou 3ª pessoa): papel inválido ou ausente
 * vira "none"; sem 2ª ou 3ª pessoa, os nomes desse papel ficam vazios.
 * @param {Partial<Play>} play
 * @returns {Play}
 */
export function normalizePlay(play) {
    const secondRole = SECOND_ROLES.find((role) => role === play.secondRole) ?? "none";
    const thirdRole = THIRD_ROLES.find((role) => role === play.thirdRole) ?? "none";
    const hasSecond = secondRole !== "none";
    const hasThird = thirdRole !== "none";
    return {
        id: play.id ?? "",
        replayId: play.replayId ?? null,
        createdAt: play.createdAt ?? 0,
        sport: SPORT_KEYS.find((sport) => sport === play.sport) ?? "generic",
        metricId: play.metricId ?? "",
        metricLabel: (play.metricLabel ?? "").trim(),
        teamId: play.teamId ?? "",
        teamName: (play.teamName ?? "").trim(),
        player: (play.player ?? "").trim(),
        secondRole,
        secondLabel: hasSecond ? (play.secondLabel ?? "").trim() : "",
        second: hasSecond ? (play.second ?? "").trim() : "",
        thirdRole,
        thirdLabel: hasThird ? (play.thirdLabel ?? "").trim() : "",
        third: hasThird ? (play.third ?? "").trim() : "",
        thirdTeamId: hasThird ? (play.thirdTeamId ?? "") : "",
        thirdTeamName: hasThird ? (play.thirdTeamName ?? "").trim() : "",
        note: (play.note ?? "").trim()
    };
}

/**
 * Lance completo a partir da entrada: mantém id e data do lance existente.
 * @param {PlayInput} input
 * @param {string | null} replayId
 * @param {Play | undefined} existing
 * @returns {Play}
 */
export function buildPlay(input, replayId, existing) {
    return normalizePlay({
        ...input,
        id: existing?.id ?? crypto.randomUUID(),
        replayId,
        createdAt: input.createdAt ?? existing?.createdAt ?? Date.now()
    });
}

/**
 * @param {IDBTransaction} transaction
 * @param {string} id
 * @returns {Promise<Play | undefined>}
 */
export async function getStoredPlay(transaction, id) {
    const stored = /** @type {Partial<Play> | undefined} */ (await awaitRequest(transaction.objectStore(STORE_PLAYS).get(id)));
    return stored === undefined ? undefined : normalizePlay(stored);
}

/**
 * Lances dos replays apagados ficam no histórico, sem vídeo (replayId null).
 * @param {IDBTransaction} transaction
 * @param {string[]} replayIds
 * @returns {Promise<void>}
 */
export async function detachPlays(transaction, replayIds) {
    const store = transaction.objectStore(STORE_PLAYS);
    for (const replayId of replayIds) {
        const plays = /** @type {Play[]} */ (await awaitRequest(store.index("replayId").getAll(replayId)));
        for (const play of plays) {
            store.put({ ...play, replayId: null });
        }
    }
}

/**
 * Todos os lances, do mais antigo para o mais recente. Lances antigos ganham os campos novos (ver normalizePlay).
 * @returns {Promise<Play[]>}
 */
export async function listPlays() {
    const transaction = await openTransaction([STORE_PLAYS], "readonly");
    const stored = /** @type {Partial<Play>[]} */ (await awaitRequest(transaction.objectStore(STORE_PLAYS).index("createdAt").getAll()));
    await awaitTransaction(transaction);
    return stored.map(normalizePlay);
}

/**
 * Grava lances pelo id (importação): cria os novos e substitui os existentes.
 * @param {Play[]} plays
 * @returns {Promise<{ added: number, updated: number }>}
 */
export async function upsertPlays(plays) {
    const transaction = await openTransaction([STORE_PLAYS], "readwrite");
    const store = transaction.objectStore(STORE_PLAYS);
    let added = 0;
    let updated = 0;
    for (const play of plays) {
        const existing = await getStoredPlay(transaction, play.id);
        if (existing) {
            updated += 1;
        } else {
            added += 1;
        }
        store.put(normalizePlay(play));
    }
    await awaitTransaction(transaction);
    return { added, updated };
}

/**
 * Cria um lance sem vídeo (sem id) ou atualiza o lance com esse id, mantendo a data dele. O lance sempre sai com
 * replayId null, mesmo que a entrada traga outro valor: lance com vídeo é gravado via setReplayPlay, que mantém o vínculo.
 * @param {PlayInput} input
 * @param {string} [id] lance existente a atualizar
 * @returns {Promise<Play>}
 */
export async function savePlay(input, id) {
    const transaction = await openTransaction([STORE_PLAYS], "readwrite");
    const existing = id === undefined ? undefined : await getStoredPlay(transaction, id);
    const play = buildPlay(input, null, existing);
    transaction.objectStore(STORE_PLAYS).put(play);
    await awaitTransaction(transaction);
    return play;
}

/**
 * Apaga um lance do histórico e tira o vínculo do vídeo (o replay continua, sem lance).
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function deletePlay(id) {
    const transaction = await openTransaction([STORE_PLAYS, STORE_REPLAYS], "readwrite");
    const play = await getStoredPlay(transaction, id);
    transaction.objectStore(STORE_PLAYS).delete(id);
    if (play?.replayId) {
        const replays = transaction.objectStore(STORE_REPLAYS);
        const record = /** @type {{ playId?: string | null } | undefined} */ (await awaitRequest(replays.get(play.replayId)));
        if (record && record.playId === id) {
            replays.put({ ...record, playId: null });
        }
    }
    await awaitTransaction(transaction);
}
