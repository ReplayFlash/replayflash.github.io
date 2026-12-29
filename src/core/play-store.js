// @ts-check
import { STORE_PLAYS, STORE_REPLAYS } from "../config/constants.js";
import { openTransaction } from "./db.js";
import { awaitRequest, awaitTransaction } from "./idb.js";

/** @typedef {import("./settings.js").SecondRole} SecondRole */
/** @typedef {import("./settings.js").Sport} Sport */

/**
 * Lance anotado: quem fez, o que fez e a 2ª pessoa. Os nomes ficam gravados no momento da anotação,
 * então o histórico não muda se o tipo ou o time forem renomeados depois.
 * replayId é null quando o vídeo foi apagado (o lance continua no histórico).
 * @typedef {{
 *  id: string, replayId: string | null, createdAt: number, sport: Sport,
 *  metricId: string, metricLabel: string,
 *  teamId: string, teamName: string,
 *  player: string,
 *  secondRole: SecondRole, secondLabel: string,
 *  second: string,
 *  note: string
 * }} Play
 */

/**
 * Entrada de um lance; id e createdAt são definidos ao gravar (createdAt vale o do lance existente ou agora).
 * @typedef {Omit<Play, "id" | "createdAt"> & { createdAt?: number }} PlayInput
 */

/**
 * Apara os textos; sem 2ª pessoa, secondLabel e second ficam vazios.
 * @param {Play} play
 * @returns {Play}
 */
function normalizePlay(play) {
    const hasSecond = play.secondRole !== "none";
    return {
        ...play,
        metricLabel: play.metricLabel.trim(),
        teamName: play.teamName.trim(),
        player: play.player.trim(),
        secondLabel: hasSecond ? play.secondLabel.trim() : "",
        second: hasSecond ? play.second.trim() : "",
        note: play.note.trim()
    };
}

/**
 * Lance completo a partir da entrada: mantém id e data do lance existente.
 * @param {PlayInput} input
 * @param {string} replayId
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
    return /** @type {Play | undefined} */ (await awaitRequest(transaction.objectStore(STORE_PLAYS).get(id)));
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
 * Todos os lances, do mais antigo para o mais recente.
 * @returns {Promise<Play[]>}
 */
export async function listPlays() {
    const transaction = await openTransaction([STORE_PLAYS], "readonly");
    const plays = /** @type {Play[]} */ (await awaitRequest(transaction.objectStore(STORE_PLAYS).index("createdAt").getAll()));
    await awaitTransaction(transaction);
    return plays;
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
