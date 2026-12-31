// @ts-check
import { DEFAULT_METRICS, SPORTS, STORE_PLAYS, STORE_REPLAYS } from "../config/constants.js";
import { awaitRequest, awaitTransaction } from "./idb.js";
import { metricLabel, secondTitle } from "./metric-labels.js";
import { loadSettings } from "./settings.js";

/** @typedef {import("./play-store.js").Play} Play */
/** @typedef {import("./settings.js").Sport} Sport */
/** @typedef {{ action: string, player: string, assist: string, note: string }} LegacyTag */
/** @typedef {{ id: string, createdAt: number, tag?: LegacyTag | null, playId?: string | null }} LegacyRecord */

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
        metricLabel: metricLabel({ id: metricId, label: "", askWho: true, second: "none", secondLabel: "", third: "none", thirdLabel: "", emoji: "" }),
        teamId: "",
        teamName: "",
        player: tag.player,
        secondRole: hasAssist ? "assist" : "none",
        secondLabel: hasAssist ? secondTitle("assist", "") : "",
        second: tag.assist,
        thirdRole: "none",
        thirdLabel: "",
        third: "",
        thirdTeamId: "",
        thirdTeamName: "",
        outcome: "",
        note: tag.note
    };
}

/**
 * Converte as anotações antigas (campo `tag` do replay) em lances da store de lances. Idempotente:
 * só mexe nos replays que ainda têm `tag`, e o campo some depois da conversão.
 * @param {IDBDatabase} db
 * @returns {Promise<void>}
 */
export async function migrateLegacyTags(db) {
    const transaction = db.transaction([STORE_REPLAYS, STORE_PLAYS], "readwrite");
    const replays = transaction.objectStore(STORE_REPLAYS);
    const plays = transaction.objectStore(STORE_PLAYS);
    const records = /** @type {LegacyRecord[]} */ (await awaitRequest(replays.getAll()));
    const preferred = loadSettings().sport;
    for (const record of records) {
        if (!("tag" in record)) {
            continue;
        }
        const hasPlay = typeof record.playId === "string";
        const play = !hasPlay && hasContent(record.tag) ? playFromLegacyTag(record, preferred) : null;
        if (play !== null) {
            plays.put(play);
        }
        const migrated = { ...record, playId: hasPlay ? record.playId : (play?.id ?? null) };
        delete migrated.tag;
        replays.put(migrated);
    }
    await awaitTransaction(transaction);
}
