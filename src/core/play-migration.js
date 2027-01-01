// @ts-check
import { DEFAULT_METRICS, SPORTS, STORE_PLAYS, STORE_REPLAYS } from "../config/constants.js";
import { portableBlob } from "./blob-copy.js";
import { awaitRequest, awaitTransaction } from "./idb.js";
import { metricLabel, secondTitle } from "./metric-labels.js";
import { linkPlayIds } from "./play-names.js";
import { loadSettings } from "./settings.js";

/** @typedef {import("./play-store.js").Play} Play */
/** @typedef {import("./play-names.js").PlayPeople} PlayPeople */
/** @typedef {import("./settings.js").Sport} Sport */
/** @typedef {{ action: string, player: string, assist: string, note: string }} LegacyTag */
/** @typedef {{ id: string, createdAt: number, tag?: LegacyTag | null, playId?: string | null, thumbnail?: Blob | null }} LegacyRecord */

const FALLBACK_METRIC_ID = "other";
const SPORT_KEYS = /** @type {readonly Sport[]} */ (SPORTS);

/**
 * Esporte do tipo de lance antigo: prefere o esporte atual quando ele tem o tipo; senão o primeiro que tem.
 * @param {string} metricId
 * @param {Sport} preferred
 * @returns {Sport}
 */
function sportForMetric(metricId, preferred) {
    const sports = SPORT_KEYS.filter((sport) => DEFAULT_METRICS[sport].some((metric) => metric.id === metricId));
    if (sports.includes(preferred)) {
        return preferred;
    }
    return sports[0] ?? "generic";
}

/**
 * Anotação antiga sem nenhum campo preenchido não vira lance.
 * @param {LegacyTag | null | undefined} tag
 * @returns {tag is LegacyTag}
 */
function hasContent(tag) {
    return tag !== null && tag !== undefined && [tag.action, tag.player, tag.assist, tag.note].some((value) => value !== "");
}

/**
 * Converte a anotação antiga de um replay em lance; o lance usa a data do replay.
 * @param {LegacyRecord} record
 * @param {Sport} preferred
 * @returns {Play}
 */
function playFromLegacyTag(record, preferred) {
    const tag = /** @type {LegacyTag} */ (record.tag);
    const metricId = tag.action || FALLBACK_METRIC_ID;
    const hasAssist = tag.assist !== "";
    return {
        id: crypto.randomUUID(),
        replayId: record.id,
        createdAt: record.createdAt,
        sport: sportForMetric(metricId, preferred),
        metricId,
        metricLabel: metricLabel({ id: metricId, label: "", askWho: true, second: "none", secondLabel: "", third: "none", thirdLabel: "", emoji: "", secondEmoji: "", thirdEmoji: "" }),
        teamId: "",
        teamName: "",
        player: tag.player,
        playerId: "",
        secondRole: hasAssist ? "assist" : "none",
        secondLabel: hasAssist ? secondTitle("assist", "") : "",
        second: tag.assist,
        secondId: "",
        thirdRole: "none",
        thirdLabel: "",
        third: "",
        thirdId: "",
        thirdTeamId: "",
        thirdTeamName: "",
        outcome: "",
        note: tag.note
    };
}

/**
 * Cópias das miniaturas dos replays com `tag`, lidas numa transação readonly própria com o `db` recebido.
 * Não usa openTransaction: a migração roda dentro da abertura do banco e travaria esperando a si mesma.
 * Ver blob-copy.js sobre o bug do WebKit ao regravar Blob lido do IndexedDB.
 * @param {IDBDatabase} db
 * @returns {Promise<Map<string, Blob | null>>}
 */
async function copyLegacyThumbnails(db) {
    const transaction = db.transaction([STORE_REPLAYS], "readonly");
    const records = /** @type {LegacyRecord[]} */ (await awaitRequest(transaction.objectStore(STORE_REPLAYS).getAll()));
    await awaitTransaction(transaction);
    /** @type {Map<string, Blob | null>} */
    const thumbnails = new Map();
    for (const record of records.filter((item) => "tag" in item)) {
        thumbnails.set(record.id, await portableBlob(record.thumbnail ?? null));
    }
    return thumbnails;
}

/**
 * Converte as anotações antigas (campo `tag` do replay) em lances da store de lances. Idempotente:
 * só mexe nos replays que ainda têm `tag`, e o campo some depois da conversão.
 * As miniaturas são gravadas como cópias lidas antes da transação readwrite; se alguma cópia faltar, nada é gravado
 * (a transação é abortada e a migração tenta de novo na próxima abertura).
 * @param {IDBDatabase} db
 * @returns {Promise<void>}
 */
export async function migrateLegacyTags(db) {
    const thumbnails = await copyLegacyThumbnails(db);
    const transaction = db.transaction([STORE_REPLAYS, STORE_PLAYS], "readwrite");
    const replays = transaction.objectStore(STORE_REPLAYS);
    const plays = transaction.objectStore(STORE_PLAYS);
    const records = /** @type {LegacyRecord[]} */ (await awaitRequest(replays.getAll())).filter((item) => "tag" in item);
    if (records.some((record) => !thumbnails.has(record.id))) {
        transaction.abort();
        throw new Error("staleThumbnails");
    }
    const preferred = loadSettings().sport;
    for (const record of records) {
        const hasPlay = typeof record.playId === "string";
        const play = !hasPlay && hasContent(record.tag) ? playFromLegacyTag(record, preferred) : null;
        if (play !== null) {
            plays.put(play);
        }
        const migrated = { ...record, playId: hasPlay ? record.playId : (play?.id ?? null), thumbnail: thumbnails.get(record.id) ?? null };
        delete migrated.tag;
        replays.put(migrated);
    }
    await awaitTransaction(transaction);
}

/**
 * Texto de um campo do lance gravado; o que não é texto vira "".
 * @param {unknown} value
 * @returns {string}
 */
function textField(value) {
    return typeof value === "string" ? value : "";
}

/**
 * Pessoas do lance gravado (sem ids, que são o que a migração preenche), com textos seguros.
 * @param {Record<string, unknown>} record
 * @returns {PlayPeople}
 */
function peopleOf(record) {
    return {
        teamId: textField(record.teamId),
        player: textField(record.player),
        playerId: "",
        second: textField(record.second),
        secondId: "",
        thirdTeamId: textField(record.thirdTeamId),
        third: textField(record.third),
        thirdId: ""
    };
}

/**
 * Lance que já tem os três ids como texto (migração feita).
 * @param {Record<string, unknown>} record
 * @returns {boolean}
 */
function hasPlayIds(record) {
    return typeof record.playerId === "string" && typeof record.secondId === "string" && typeof record.thirdId === "string";
}

/**
 * Liga os lances antigos às configurações pelo id (ver linkPlayIds): quem fez, a 2ª e a 3ª pessoa ganham o id do
 * jogador com o mesmo nome no time. Idempotente: só mexe nos lances que ainda não têm os três ids.
 * @param {IDBDatabase} db
 * @returns {Promise<void>}
 */
export async function migratePlayIds(db) {
    const reading = db.transaction([STORE_PLAYS], "readonly");
    const records = /** @type {Record<string, unknown>[]} */ (await awaitRequest(reading.objectStore(STORE_PLAYS).getAll()));
    const pending = records.filter((record) => !hasPlayIds(record));
    if (pending.length === 0) {
        return;
    }
    const transaction = db.transaction([STORE_PLAYS], "readwrite");
    const plays = transaction.objectStore(STORE_PLAYS);
    const settings = loadSettings();
    for (const record of pending) {
        const linked = linkPlayIds(peopleOf(record), settings);
        plays.put({ ...record, playerId: linked.playerId, secondId: linked.secondId, thirdId: linked.thirdId });
    }
    await awaitTransaction(transaction);
}
