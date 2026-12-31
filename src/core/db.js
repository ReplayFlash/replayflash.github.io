// @ts-check
import { DB_NAME, DB_VERSION, STORE_PLAYS, STORE_REPLAYS, STORE_REPLAY_BLOBS } from "../config/constants.js";
import { migrateLegacyTags, migratePlayIds } from "./play-migration.js";

/** @type {Promise<IDBDatabase> | null} */
let dbPromise = null;

/**
 * Versão 1 era só de teste: ao migrar, as duas stores são recriadas do zero.
 * Versão 3 cria a store de lances; as anotações antigas são convertidas depois da abertura.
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
    if (!db.objectStoreNames.contains(STORE_PLAYS)) {
        const plays = db.createObjectStore(STORE_PLAYS, { keyPath: "id" });
        plays.createIndex("createdAt", "createdAt");
        plays.createIndex("replayId", "replayId");
    }
}

/**
 * @returns {Promise<IDBDatabase>}
 */
function openRaw() {
    return new Promise((resolve, reject) => {
        let blocked = false;
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = (event) => migrate(request.result, event.oldVersion);
        request.onblocked = () => {
            blocked = true;
            reject(new Error("blocked"));
        };
        request.onsuccess = () => {
            const db = request.result;
            if (blocked) {
                db.close();
                return;
            }
            db.onclose = () => {
                dbPromise = null;
            };
            db.onversionchange = () => {
                db.close();
                dbPromise = null;
            };
            resolve(db);
        };
        request.onerror = () => reject(request.error);
    });
}

/**
 * Migrações que não impedem o app de abrir: as anotações antigas viram lances e, depois, os lances ganham os ids das
 * configurações. Se alguma falhar, tenta de novo na próxima abertura.
 * @param {IDBDatabase} db
 * @returns {Promise<IDBDatabase>}
 */
async function runLegacyMigration(db) {
    await migrateLegacyTags(db).catch(() => undefined);
    await migratePlayIds(db).catch(() => undefined);
    return db;
}

/**
 * Conexão única compartilhada pelas stores de replays e lances.
 * @returns {Promise<IDBDatabase>}
 */
function openDatabase() {
    if (!dbPromise) {
        dbPromise = openRaw().then(runLegacyMigration).catch((error) => {
            dbPromise = null;
            throw error;
        });
    }
    return dbPromise;
}

/**
 * @param {string[]} storeNames
 * @param {IDBTransactionMode} mode
 * @returns {Promise<IDBTransaction>}
 */
export async function openTransaction(storeNames, mode) {
    const db = await openDatabase();
    return db.transaction(storeNames, mode);
}
