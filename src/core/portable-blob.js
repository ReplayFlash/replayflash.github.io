// @ts-check
import { STORE_REPLAYS } from "../config/constants.js";
import { portableBlob } from "./blob-copy.js";
import { openTransaction } from "./db.js";
import { awaitRequest, awaitTransaction } from "./idb.js";

/**
 * Leitura de um replay para regravação: `exists` diz se o registro existe; `thumbnail` é a cópia da miniatura
 * (null sem miniatura ou se ela estiver ilegível). Ver blob-copy.js sobre o bug do WebKit.
 * @typedef {{ exists: boolean, thumbnail: Blob | null }} ReplayCopy
 */

/**
 * Lê o registro numa transação readonly, fecha a transação e só então copia a miniatura.
 * `unreadable` marca miniatura que existe mas não pôde ser copiada, para a leitura ser refeita.
 * @param {string} id
 * @returns {Promise<ReplayCopy & { unreadable: boolean }>}
 */
async function readReplayCopyOnce(id) {
    const transaction = await openTransaction([STORE_REPLAYS], "readonly");
    const record = /** @type {{ thumbnail?: Blob | null } | undefined} */ (await awaitRequest(transaction.objectStore(STORE_REPLAYS).get(id)));
    await awaitTransaction(transaction);
    const stored = record?.thumbnail ?? null;
    const thumbnail = await portableBlob(stored);
    return { exists: record !== undefined, thumbnail, unreadable: stored !== null && thumbnail === null };
}

/**
 * Cópia do replay para regravar: se a miniatura estava ilegível, tenta de novo com uma leitura nova;
 * se falhar de novo, devolve thumbnail null (perder a miniatura é melhor que falhar a operação).
 * @param {string} id
 * @returns {Promise<ReplayCopy>}
 */
export async function readReplayCopy(id) {
    const first = await readReplayCopyOnce(id);
    const copy = first.unreadable ? await readReplayCopyOnce(id) : first;
    return { exists: copy.exists, thumbnail: copy.thumbnail };
}

/**
 * Cópia da miniatura do replay (ver readReplayCopy); sem replay, devolve null.
 * @param {string} id
 * @returns {Promise<Blob | null>}
 */
export async function readPortableThumbnail(id) {
    return (await readReplayCopy(id)).thumbnail;
}

/**
 * Cópias das miniaturas de vários replays (id -> Blob | null), uma leitura por replay e sem transação aberta durante a cópia.
 * @param {string[]} ids
 * @returns {Promise<Map<string, Blob | null>>}
 */
export async function readPortableThumbnails(ids) {
    /** @type {Map<string, Blob | null>} */
    const thumbnails = new Map();
    for (const id of ids) {
        thumbnails.set(id, await readPortableThumbnail(id));
    }
    return thumbnails;
}
