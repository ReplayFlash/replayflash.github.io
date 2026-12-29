// @ts-check
import { actionLabel } from "./action-labels.js";
import { getLanguage, t } from "../i18n/i18n.js";
import { buildReplayFileName } from "./share.js";

/** @typedef {import("./replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {import("./replay-store.js").ReplayTag} ReplayTag */
/** @typedef {ReplaySummary & { tag: ReplayTag }} TaggedReplay */

const CSV_BOM = "\uFEFF";
const CSV_SEPARATOR = ";";
const CSV_LINE_END = "\r\n";
/** @type {ReplayTag} */
const EMPTY_TAG = { action: "", player: "", assist: "", note: "" };

/**
 * @param {number} value
 * @returns {string}
 */
function pad(value) {
    return String(value).padStart(2, "0");
}

/**
 * Hora local HH:MM, ou HH:MM:SS quando pedido.
 * @param {number} createdAt
 * @param {boolean} [withSeconds]
 * @returns {string}
 */
function formatTime(createdAt, withSeconds = false) {
    const date = new Date(createdAt);
    const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
    return withSeconds ? `${clock}:${pad(date.getSeconds())}` : clock;
}

/**
 * Dia local no formato AAAA-MM-DD.
 * @param {number} createdAt
 * @returns {string}
 */
export function dayKey(createdAt) {
    const date = new Date(createdAt);
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Agrupa por dia, do mais recente para o mais antigo; dentro do dia mantém a ordem recebida.
 * @param {ReplaySummary[]} summaries
 * @returns {{ day: string, replays: ReplaySummary[] }[]}
 */
export function groupByDay(summaries) {
    /** @type {Map<string, ReplaySummary[]>} */
    const groups = new Map();
    for (const replay of summaries) {
        const day = dayKey(replay.createdAt);
        const replays = groups.get(day) ?? [];
        replays.push(replay);
        groups.set(day, replays);
    }
    return [...groups.entries()]
        .sort(([dayA], [dayB]) => dayB.localeCompare(dayA))
        .map(([day, replays]) => ({ day, replays }));
}

/**
 * Data curta do dia no idioma do app, por exemplo 28/12/2026.
 * @param {string} day AAAA-MM-DD
 * @returns {string}
 */
export function formatDayLabel(day) {
    const [year, month, date] = day.split("-").map(Number);
    const locale = getLanguage() === "pt" ? "pt-BR" : "en-US";
    return new Date(year, month - 1, date).toLocaleDateString(locale, { day: "2-digit", month: "2-digit", year: "numeric" });
}

/**
 * @param {ReplaySummary} replay
 * @returns {replay is TaggedReplay}
 */
function isTagged(replay) {
    return replay.tag !== null;
}

/**
 * @param {ReplaySummary} a
 * @param {ReplaySummary} b
 * @returns {number}
 */
function byCreatedAt(a, b) {
    return a.createdAt - b.createdAt;
}

/**
 * @param {string} player
 * @returns {string}
 */
function playerName(player) {
    return player || t("report.noName");
}

/**
 * @param {Map<string, number>} counts
 * @param {string} name
 * @returns {void}
 */
function increment(counts, name) {
    counts.set(name, (counts.get(name) ?? 0) + 1);
}

/**
 * @param {Map<string, Map<string, number>>} byAction
 * @param {string} action
 * @param {string} player
 * @returns {void}
 */
function countPlayerForAction(byAction, action, player) {
    /** @type {Map<string, number>} */
    const counts = byAction.get(action) ?? new Map();
    increment(counts, player);
    byAction.set(action, counts);
}

/**
 * Jogadores por contagem (maior primeiro) e depois por nome.
 * @param {Map<string, number>} counts
 * @returns {string}
 */
function formatCounts(counts) {
    return [...counts.entries()]
        .sort(([nameA, countA], [nameB, countB]) => countB - countA || nameA.localeCompare(nameB))
        .map(([name, count]) => `${name} ${count}`)
        .join(", ");
}

/**
 * Linhas de totais: uma por ação (na ordem em que aparece primeiro) e a de assistências por último.
 * @param {TaggedReplay[]} tagged em ordem cronológica
 * @returns {string[]}
 */
function buildTotalLines(tagged) {
    /** @type {Map<string, Map<string, number>>} */
    const byAction = new Map();
    /** @type {Map<string, number>} */
    const assists = new Map();
    for (const { tag } of tagged) {
        if (tag.action) {
            countPlayerForAction(byAction, tag.action, playerName(tag.player));
        }
        if (tag.assist) {
            increment(assists, tag.assist);
        }
    }
    const actionLines = [...byAction.entries()].map(([action, counts]) => `${actionLabel(action)}: ${formatCounts(counts)}`);
    const assistLines = assists.size > 0 ? [`${t("report.totals.assist")}: ${formatCounts(assists)}`] : [];
    return [...actionLines, ...assistLines];
}

/**
 * @param {TaggedReplay} replay
 * @returns {string}
 */
function buildPlayLine({ createdAt, tag }) {
    const label = tag.action ? actionLabel(tag.action) : "";
    const when = [formatTime(createdAt), label].filter((part) => part.length > 0).join(" ");
    const assist = tag.assist ? ` (${t("report.assistShort")} ${tag.assist})` : "";
    const note = tag.note ? ` · ${tag.note}` : "";
    return `${when} — ${playerName(tag.player)}${assist}${note}`;
}

/**
 * Texto do resumo de um dia para compartilhar no WhatsApp.
 * @param {string} day AAAA-MM-DD
 * @param {ReplaySummary[]} replays replays do dia
 * @returns {string}
 */
export function buildDaySummaryText(day, replays) {
    const header = t("report.header", formatDayLabel(day));
    const tagged = replays.filter(isTagged).sort(byCreatedAt);
    if (tagged.length === 0) {
        return [header, t("report.empty")].join("\n");
    }
    const untagged = replays.filter((replay) => replay.kind === "video" && replay.tag === null).length;
    return [
        header,
        ...buildTotalLines(tagged),
        "",
        t("report.plays"),
        ...tagged.map(buildPlayLine),
        "",
        t("report.untagged", untagged)
    ].join("\n");
}

/**
 * Aspas quando o campo tem separador, aspas ou quebra de linha; aspas internas são dobradas.
 * @param {string} value
 * @returns {string}
 */
function escapeCsvField(value) {
    return /[";\r\n]/.test(value) ? `"${value.replace(/"/g, "\"\"")}"` : value;
}

/**
 * Campo livre que a planilha leria como fórmula (começa com = + - @ tab ou CR) ganha um apóstrofo na frente.
 * @param {string} value
 * @returns {string}
 */
function guardFormula(value) {
    return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

/**
 * Duração em segundos inteiros, limitada à duração-alvo; foto vale 0.
 * @param {ReplaySummary} replay
 * @returns {number}
 */
function durationSeconds(replay) {
    if (replay.kind === "photo") {
        return 0;
    }
    return Math.round(Math.min(replay.durationMs, replay.targetDurationMs) / 1000);
}

/**
 * @param {ReplaySummary} replay
 * @returns {string[]}
 */
function buildCsvRow(replay) {
    const tag = replay.tag ?? EMPTY_TAG;
    return [
        dayKey(replay.createdAt),
        formatTime(replay.createdAt, true),
        tag.action ? actionLabel(tag.action) : "",
        guardFormula(tag.player),
        guardFormula(tag.assist),
        guardFormula(tag.note),
        buildReplayFileName(replay.createdAt, replay.mimeType, replay.tag),
        String(durationSeconds(replay))
    ];
}

/**
 * Planilha CSV (separador ";", CRLF, BOM para o Excel abrir acentos certo), em ordem cronológica.
 * @param {ReplaySummary[]} replays
 * @returns {string}
 */
export function buildCsv(replays) {
    const header = [
        t("report.csv.date"),
        t("report.csv.time"),
        t("report.csv.action"),
        t("report.csv.player"),
        t("report.csv.assist"),
        t("report.csv.note"),
        t("report.csv.file"),
        t("report.csv.duration")
    ];
    const rows = [...replays].sort(byCreatedAt).map(buildCsvRow);
    return CSV_BOM + [header, ...rows]
        .map((row) => row.map(escapeCsvField).join(CSV_SEPARATOR) + CSV_LINE_END)
        .join("");
}
