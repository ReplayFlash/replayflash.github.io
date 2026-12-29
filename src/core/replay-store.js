// @ts-check
import { DB_NAME, DB_VERSION, STORE_REPLAYS, STORE_REPLAY_BLOBS } from "../config/constants.js";

/**
 * Anotação do lance: quem fez, tipo e assistência. Campos vazios são strings "".
 * @typedef {{ action: string, player: string, assist: string, note: string }} ReplayTag
 */

/**
 * @typedef {{ id: string, kind: "video" | "photo", createdAt: number, durationMs: number, targetDurationMs: number, mimeType: string, size: number, width: number, height: number, thumbnail: Blob | null, tag: ReplayTag | null }} ReplaySummary
 */

/**
 * Registro gravado antes dos campos `targetDurationMs`, `kind` e `tag` existirem.
 * @typedef {Omit<ReplaySummary, "targetDurationMs" | "kind" | "tag"> & { targetDurationMs?: number, kind?: "video" | "photo", tag?: ReplayTag | null }} StoredReplaySummary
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

/** @type {Promise<IDBDatabase> | null} */
let dbPromise = null;

/**
 * @param {IDBRequest} request
 * @returns {Promise<unknown>}
 */
function awaitRequest(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

/**
 * @param {IDBTransaction} transaction
 * @returns {Promise<void>}
 */
function awaitTransaction(transaction) {
    return new Promise((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
    });
}

/**
 * Versão 1 era só de teste: ao migrar, as duas stores são recriadas do zero.
 * @param {IDBDatabase} db
 * @param {number} oldVersion
 */
function migrate(db, oldVersion) {
    if (oldVersion < 2) {
        for (const name of [STORE_REPLAYS, STORE_REPLAY_BLOBS]) {
            if (db.objectStoreNames.contains(name)) {
                db.deleteObjectStore(name);
            }
        }
    }
    if (!db.objectStoreNames.contains(STORE_REPLAYS)) {
        db.createObjectStore(STORE_REPLAYS, { keyPath: "id" }).createIndex("createdAt", "createdAt");
    }
    if (!db.objectStoreNames.contains(STORE_REPLAY_BLOBS)) {
        db.createObjectStore(STORE_REPLAY_BLOBS, { keyPath: "id" });
    }
}

/**
 * @returns {Promise<IDBDatabase>}
 */
function openDatabase() {
    if (!dbPromise) {
        dbPromise = new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, DB_VERSION);
            request.onupgradeneeded = (event) => migrate(request.result, event.oldVersion);
            request.onsuccess = () => {
                const db = request.result;
                db.onclose = () => {
                    dbPromise = null;
                };
                db.onversionchange = () => {
                    db.close();
                    dbPromise = null;
                };
                resolve(db);
            };
            request.onerror = () => {
                dbPromise = null;
                reject(request.error);
            };
        });
    }
    return dbPromise;
}

/**
 * @param {string[]} storeNames
 * @param {IDBTransactionMode} mode
 * @returns {Promise<IDBTransaction>}
 */
async function openTransaction(storeNames, mode) {
    const db = await openDatabase();
    return db.transaction(storeNames, mode);
}

/**
 * @param {SaveReplayInput} input
 * @returns {Promise<ReplaySummary>}
 */
export async function saveReplay(input) {
    /** @type {ReplaySummary} */
    const summary = {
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
        tag: null
    };
    const transaction = await openTransaction([STORE_REPLAYS, STORE_REPLAY_BLOBS], "readwrite");
    transaction.objectStore(STORE_REPLAYS).put(summary);
    /** @type {ReplayBlobRecord} */
    const blobRecord = { id: summary.id, blob: input.blob };
    transaction.objectStore(STORE_REPLAY_BLOBS).put(blobRecord);
    await awaitTransaction(transaction);
    return summary;
}

/**
 * Preenche os campos de registros antigos: sem `targetDurationMs` vale a duração gravada; sem `kind` é vídeo.
 * @param {StoredReplaySummary} stored
 * @returns {ReplaySummary}
 */
function normalizeSummary(stored) {
    return {
        ...stored,
        kind: stored.kind ?? "video",
        targetDurationMs: stored.targetDurationMs ?? stored.durationMs,
        tag: stored.tag ?? null
    };
}

/**
 * Apara os campos; anotação sem nenhum campo preenchido vira null.
 * @param {ReplayTag | null} tag
 * @returns {ReplayTag | null}
 */
function normalizeTag(tag) {
    if (tag === null) {
        return null;
    }
    const normalized = {
        action: tag.action.trim(),
        player: tag.player.trim(),
        assist: tag.assist.trim(),
        note: tag.note.trim()
    };
    return Object.values(normalized).some((value) => value.length > 0) ? normalized : null;
}

/**
 * Grava a anotação do replay e devolve o resumo atualizado. Lança Error("notFound") se o replay não existir.
 * @param {string} id
 * @param {ReplayTag | null} tag
 * @returns {Promise<ReplaySummary>}
 */
export async function updateReplayTag(id, tag) {
    const transaction = await openTransaction([STORE_REPLAYS], "readwrite");
    const store = transaction.objectStore(STORE_REPLAYS);
    const stored = /** @type {StoredReplaySummary | undefined} */ (await awaitRequest(store.get(id)));
    if (!stored) {
        throw new Error("notFound");
    }
    const summary = normalizeSummary(stored);
    summary.tag = normalizeTag(tag);
    store.put(summary);
    await awaitTransaction(transaction);
    return summary;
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
 * @returns {Promise<ReplaySummary[]>}
 */
export async function listReplays() {
    const transaction = await openTransaction([STORE_REPLAYS], "readonly");
    const index = transaction.objectStore(STORE_REPLAYS).index("createdAt");
    const stored = /** @type {StoredReplaySummary[]} */ (await awaitRequest(index.getAll()));
    await awaitTransaction(transaction);
    return stored.map(normalizeSummary).sort((a, b) => b.createdAt - a.createdAt);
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
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function deleteReplay(id) {
    const transaction = await openTransaction([STORE_REPLAYS, STORE_REPLAY_BLOBS], "readwrite");
    transaction.objectStore(STORE_REPLAYS).delete(id);
    transaction.objectStore(STORE_REPLAY_BLOBS).delete(id);
    await awaitTransaction(transaction);
}

/**
 * Apaga os replays informados e seus vídeos numa única transação.
 * @param {string[]} ids
 * @returns {Promise<void>}
 */
export async function deleteReplays(ids) {
    const transaction = await openTransaction([STORE_REPLAYS, STORE_REPLAY_BLOBS], "readwrite");
    for (const id of ids) {
        transaction.objectStore(STORE_REPLAYS).delete(id);
        transaction.objectStore(STORE_REPLAY_BLOBS).delete(id);
    }
    await awaitTransaction(transaction);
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
