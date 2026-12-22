// @ts-check
import { DB_NAME, DB_VERSION, STORE_REPLAYS, STORE_REPLAY_BLOBS } from "../config/constants.js";

/**
 * @typedef {{ id: string, createdAt: number, durationMs: number, mimeType: string, size: number, width: number, height: number, thumbnail: Blob | null }} ReplaySummary
 */

/**
 * Registro da store de vídeos, separado dos metadados para que a lista não carregue os Blobs.
 * @typedef {{ id: string, blob: Blob }} ReplayBlobRecord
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
 * @param {{ blob: Blob, mimeType: string, durationMs: number, width: number, height: number, thumbnail: Blob | null }} input
 * @returns {Promise<ReplaySummary>}
 */
export async function saveReplay(input) {
    /** @type {ReplaySummary} */
    const summary = {
        id: crypto.randomUUID(),
        createdAt: Date.now(),
        durationMs: input.durationMs,
        mimeType: input.mimeType,
        size: input.blob.size,
        width: input.width,
        height: input.height,
        thumbnail: input.thumbnail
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
 * @returns {Promise<ReplaySummary[]>}
 */
export async function listReplays() {
    const transaction = await openTransaction([STORE_REPLAYS], "readonly");
    const index = transaction.objectStore(STORE_REPLAYS).index("createdAt");
    const summaries = /** @type {ReplaySummary[]} */ (await awaitRequest(index.getAll()));
    await awaitTransaction(transaction);
    return summaries.sort((a, b) => b.createdAt - a.createdAt);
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
