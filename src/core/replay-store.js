// @ts-check
import { STORE_PLAYS, STORE_REPLAYS, STORE_REPLAY_BLOBS } from "../config/constants.js";
import { openTransaction } from "./db.js";
import { awaitRequest, awaitTransaction } from "./idb.js";
import { buildPlay, detachPlays, getStoredPlay, normalizePlay } from "./play-store.js";

/** @typedef {import("./play-store.js").Play} Play */
/** @typedef {import("./play-store.js").PlayInput} PlayInput */
/** @typedef {import("./play-migration.js").LegacyTag} LegacyTag */

/**
 * Replay com o lance anotado (play) já juntado; null quando não há anotação.
 * @typedef {{ id: string, kind: "video" | "photo", createdAt: number, durationMs: number, targetDurationMs: number, mimeType: string, size: number, width: number, height: number, thumbnail: Blob | null, play: Play | null }} ReplaySummary
 */

/**
 * Registro gravado na store de replays: guarda só o id do lance.
 * @typedef {Omit<ReplaySummary, "play"> & { playId: string | null }} ReplayRecord
 */

/**
 * Registro gravado antes dos campos `targetDurationMs`, `kind` e `playId` existirem (ou com a anotação antiga `tag`).
 * @typedef {Omit<ReplayRecord, "targetDurationMs" | "kind" | "playId"> & { targetDurationMs?: number, kind?: "video" | "photo", playId?: string | null, tag?: LegacyTag | null }} StoredReplayRecord
 */

/**
 * @typedef {{ kind?: "video" | "photo", blob: Blob, mimeType: string, durationMs: number, targetDurationMs: number, width: number, height: number, thumbnail: Blob | null }} SaveReplayInput
 */

/**
 * Registro da store de vídeos, separado dos metadados para que a lista não carregue os Blobs.
 * @typedef {{ id: string, blob: Blob }} ReplayBlobRecord
 */

/**
 * @typedef {"all" | "video" | "photo"} MediaKindFilter
 */

/**
 * Preenche os campos de registros antigos: sem `targetDurationMs` vale a duração gravada; sem `kind` é vídeo.
 * A anotação antiga `tag` é descartada (já virou lance na migração).
 * @param {StoredReplayRecord} stored
 * @returns {ReplayRecord}
 */
function normalizeRecord(stored) {
    const { tag, ...fields } = stored;
    return {
        ...fields,
        kind: stored.kind ?? "video",
        targetDurationMs: stored.targetDurationMs ?? stored.durationMs,
        playId: stored.playId ?? null
    };
}

/**
 * Junta o lance ao registro do replay; sem lance (ou lance removido) vira null.
 * @param {ReplayRecord} record
 * @param {Map<string, Play>} plays
 * @returns {ReplaySummary}
 */
function toSummary(record, plays) {
    const { playId, ...rest } = record;
    const play = playId === null ? undefined : plays.get(playId);
    return { ...rest, play: play ?? null };
}

/**
 * Registro a gravar: o lance vira só o id.
 * @param {ReplaySummary} summary
 * @param {string | null} playId
 * @returns {ReplayRecord}
 */
function toRecord(summary, playId) {
    const { play, ...rest } = summary;
    return { ...rest, playId };
}

/**
 * @param {SaveReplayInput} input
 * @returns {Promise<ReplaySummary>}
 */
export async function saveReplay(input) {
    /** @type {ReplayRecord} */
    const record = {
        id: crypto.randomUUID(),
        kind: input.kind ?? "video",
        createdAt: Date.now(),
        durationMs: input.durationMs,
        targetDurationMs: input.targetDurationMs,
        mimeType: input.mimeType,
        size: input.blob.size,
        width: input.width,
        height: input.height,
        thumbnail: input.thumbnail,
        playId: null
    };
    const transaction = await openTransaction([STORE_REPLAYS, STORE_REPLAY_BLOBS], "readwrite");
    transaction.objectStore(STORE_REPLAYS).put(record);
    /** @type {ReplayBlobRecord} */
    const blobRecord = { id: record.id, blob: input.blob };
    transaction.objectStore(STORE_REPLAY_BLOBS).put(blobRecord);
    await awaitTransaction(transaction);
    return toSummary(record, new Map());
}

/**
 * Cria, troca ou remove (input null) o lance do replay e devolve o resumo atualizado.
 * Lança Error("notFound") se o replay não existir.
 * @param {string} replayId
 * @param {PlayInput | null} input
 * @returns {Promise<ReplaySummary>}
 */
export async function setReplayPlay(replayId, input) {
    const transaction = await openTransaction([STORE_REPLAYS, STORE_PLAYS], "readwrite");
    const replays = transaction.objectStore(STORE_REPLAYS);
    const stored = /** @type {StoredReplayRecord | undefined} */ (await awaitRequest(replays.get(replayId)));
    if (!stored) {
        throw new Error("notFound");
    }
    const record = normalizeRecord(stored);
    const existing = record.playId ? await getStoredPlay(transaction, record.playId) : undefined;
    /** @type {Play | null} */
    let play = null;
    if (input === null) {
        if (record.playId) {
            transaction.objectStore(STORE_PLAYS).delete(record.playId);
        }
    } else {
        play = buildPlay(input, replayId, existing);
        transaction.objectStore(STORE_PLAYS).put(play);
    }
    const nextRecord = { ...record, playId: play?.id ?? null };
    replays.put(nextRecord);
    await awaitTransaction(transaction);
    return toSummary(nextRecord, new Map(play ? [[play.id, play]] : []));
}

/**
 * @param {ReplaySummary[]} summaries
 * @param {MediaKindFilter} filter
 * @returns {ReplaySummary[]}
 */
export function filterByKind(summaries, filter) {
    return filter === "all" ? summaries : summaries.filter((summary) => summary.kind === filter);
}

/**
 * Replays do mais novo para o mais antigo, cada um com o seu lance (ou null).
 * @returns {Promise<ReplaySummary[]>}
 */
export async function listReplays() {
    const transaction = await openTransaction([STORE_REPLAYS, STORE_PLAYS], "readonly");
    const index = transaction.objectStore(STORE_REPLAYS).index("createdAt");
    const stored = /** @type {StoredReplayRecord[]} */ (await awaitRequest(index.getAll()));
    const plays = /** @type {Partial<Play>[]} */ (await awaitRequest(transaction.objectStore(STORE_PLAYS).getAll()));
    await awaitTransaction(transaction);
    const playsById = new Map(plays.map(normalizePlay).map((play) => [play.id, play]));
    return stored
        .map((record) => toSummary(normalizeRecord(record), playsById))
        .sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Segundo do vídeo em que o replay começa: o trecho pedido termina no fim da mídia, então o início é o fim menos a duração-alvo.
 * @param {ReplaySummary} summary
 * @param {number} mediaDurationSeconds
 * @returns {number}
 */
export function getPlaybackStartSeconds(summary, mediaDurationSeconds) {
    const targetSeconds = summary.targetDurationMs / 1000;
    if (!Number.isFinite(mediaDurationSeconds)) {
        return Math.max(0, (summary.durationMs - summary.targetDurationMs) / 1000);
    }
    return mediaDurationSeconds > targetSeconds + 0.5 ? mediaDurationSeconds - targetSeconds : 0;
}

/**
 * @param {string} id
 * @returns {Promise<Blob | null>}
 */
export async function getReplayBlob(id) {
    const transaction = await openTransaction([STORE_REPLAY_BLOBS], "readonly");
    const record = /** @type {ReplayBlobRecord | undefined} */ (await awaitRequest(transaction.objectStore(STORE_REPLAY_BLOBS).get(id)));
    await awaitTransaction(transaction);
    return record?.blob ?? null;
}

/**
 * Apaga os lances ligados aos replays informados (pelo índice replayId), na transação informada.
 * @param {IDBTransaction} transaction
 * @param {string[]} ids
 * @returns {Promise<void>}
 */
async function deleteLinkedPlays(transaction, ids) {
    const plays = transaction.objectStore(STORE_PLAYS);
    for (const id of ids) {
        const linked = /** @type {Play[]} */ (await awaitRequest(plays.index("replayId").getAll(id)));
        for (const play of linked) {
            plays.delete(play.id);
        }
    }
}

/**
 * Apaga os replays informados e seus vídeos numa única transação. Por padrão, os lances ficam no histórico, sem vídeo.
 * Com withPlays, os lances ligados a esses replays também são apagados (somem do Resumo).
 * @param {string[]} ids
 * @param {{ withPlays?: boolean }} [options]
 * @returns {Promise<void>}
 */
export async function deleteReplays(ids, options = {}) {
    const transaction = await openTransaction([STORE_REPLAYS, STORE_REPLAY_BLOBS, STORE_PLAYS], "readwrite");
    if (options.withPlays) {
        await deleteLinkedPlays(transaction, ids);
    }
    for (const id of ids) {
        transaction.objectStore(STORE_REPLAYS).delete(id);
        transaction.objectStore(STORE_REPLAY_BLOBS).delete(id);
    }
    await detachPlays(transaction, ids);
    await awaitTransaction(transaction);
}

/**
 * Apaga um replay e seu vídeo. Com withPlays, apaga também o lance ligado a ele (ver deleteReplays).
 * @param {string} id
 * @param {{ withPlays?: boolean }} [options]
 * @returns {Promise<void>}
 */
export function deleteReplay(id, options = {}) {
    return deleteReplays([id], options);
}

/**
 * "imported": vídeo novo, gravado com o seu lance. "linked": o vídeo já existia e recebeu o lance do backup.
 * "skipped": o vídeo já existia e o backup não tem lance para ele (nada muda).
 * @typedef {"imported" | "linked" | "skipped"} ImportOutcome
 */

/**
 * Lance do backup passa a apontar para o vídeo; o lance antigo do vídeo (outro id) é apagado.
 * @param {IDBTransaction} transaction
 * @param {ReplayRecord} record
 * @param {Play} play
 * @returns {ImportOutcome}
 */
function linkExistingReplay(transaction, record, play) {
    if (record.playId && record.playId !== play.id) {
        transaction.objectStore(STORE_PLAYS).delete(record.playId);
    }
    transaction.objectStore(STORE_PLAYS).put({ ...play, replayId: record.id });
    transaction.objectStore(STORE_REPLAYS).put({ ...record, playId: play.id });
    return "linked";
}

/**
 * Vídeo novo: registro, blob e lance (se houver) entram juntos.
 * @param {IDBTransaction} transaction
 * @param {ReplaySummary} summary
 * @param {Blob} blob
 * @param {Play | null} play
 * @returns {ImportOutcome}
 */
function addImportedReplay(transaction, summary, blob, play) {
    transaction.objectStore(STORE_REPLAYS).put(toRecord(summary, play?.id ?? null));
    /** @type {ReplayBlobRecord} */
    const blobRecord = { id: summary.id, blob };
    transaction.objectStore(STORE_REPLAY_BLOBS).put(blobRecord);
    if (play) {
        transaction.objectStore(STORE_PLAYS).put({ ...play, replayId: summary.id });
    }
    return "imported";
}

/**
 * Restaura um vídeo de backup com o id original e o seu lance (se houver). Se o vídeo já existe, não mexe no
 * vídeo: só vincula o lance do backup a ele (quando o backup tem lance).
 * @param {ReplaySummary} summary
 * @param {Blob} blob
 * @param {Play | null} play
 * @returns {Promise<ImportOutcome>}
 */
export async function importReplay(summary, blob, play) {
    const transaction = await openTransaction([STORE_REPLAYS, STORE_REPLAY_BLOBS, STORE_PLAYS], "readwrite");
    const stored = /** @type {StoredReplayRecord | undefined} */ (await awaitRequest(transaction.objectStore(STORE_REPLAYS).get(summary.id)));
    /** @type {ImportOutcome} */
    let outcome;
    if (stored) {
        outcome = play ? linkExistingReplay(transaction, normalizeRecord(stored), play) : "skipped";
    } else {
        outcome = addImportedReplay(transaction, summary, blob, play);
    }
    await awaitTransaction(transaction);
    return outcome;
}

/**
 * @returns {Promise<{ usage: number, quota: number } | null>}
 */
export async function getStorageEstimate() {
    if (!navigator.storage?.estimate) {
        return null;
    }
    const { usage, quota } = await navigator.storage.estimate();
    if (usage === undefined || quota === undefined) {
        return null;
    }
    return { usage, quota };
}

/**
 * @returns {Promise<boolean>}
 */
export async function requestPersistentStorage() {
    if (!navigator.storage?.persist) {
        return false;
    }
    return navigator.storage.persist();
}
