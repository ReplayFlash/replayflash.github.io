// @ts-check
import { SHARE_PART_MAX_BYTES, SHARE_PART_MAX_FILES } from "../config/constants.js";
import { buildCsv, buildDaySummaryText, dayKey, groupPlaysByDay } from "./match-report.js";
import { getReplayBlob } from "./replay-store.js";
import { buildReplayFileName } from "./share.js";
import { createZip } from "./zip.js";

/** @typedef {import("./replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {import("./zip.js").ZipEntry} ZipEntry */

const SUMMARY_FILE_NAME = "resumo.txt";
const CSV_FILE_NAME = "lances.csv";

/**
 * Devolve o nome livre: se já foi usado, acrescenta `-2`, `-3`… antes da extensão.
 * @param {string} name
 * @param {Set<string>} taken
 * @returns {string}
 */
function reserveName(name, taken) {
    let candidate = name;
    const dot = name.lastIndexOf(".");
    const base = dot > 0 ? name.slice(0, dot) : name;
    const extension = dot > 0 ? name.slice(dot) : "";
    for (let index = 2; taken.has(candidate); index++) {
        candidate = `${base}-${index}${extension}`;
    }
    taken.add(candidate);
    return candidate;
}

/**
 * Lê os arquivos dos replays e fotos informados; resumos sem blob no armazenamento são ignorados.
 * Os resumos recebidos devem vir resolvidos (resolveReplays): o nome do arquivo usa o lance.
 * @param {ReplaySummary[]} summaries
 * @returns {Promise<File[]>}
 */
export async function loadReplayFiles(summaries) {
    /** @type {File[]} */
    const files = [];
    /** @type {Set<string>} */
    const taken = new Set();
    for (const summary of summaries) {
        const blob = await getReplayBlob(summary.id);
        if (blob) {
            const name = reserveName(buildReplayFileName(summary.createdAt, summary.mimeType, summary.play), taken);
            files.push(new File([blob], name, { type: summary.mimeType, lastModified: summary.createdAt }));
        }
    }
    return files;
}

/**
 * Replays do dia sem lance anotado (só vídeos, como antes).
 * @param {ReplaySummary[]} summaries
 * @param {string} day AAAA-MM-DD
 * @returns {number}
 */
function countUntagged(summaries, day) {
    return summaries.filter((summary) => summary.kind === "video" && summary.play === null && dayKey(summary.createdAt) === day).length;
}

/**
 * Estatísticas por dia (texto) e planilha CSV, a partir dos lances dos replays informados.
 * @param {ReplaySummary[]} summaries
 * @param {number} lastModified
 * @returns {ZipEntry[]}
 */
function buildReportEntries(summaries, lastModified) {
    const plays = summaries.flatMap((summary) => (summary.play ? [summary.play] : []));
    const summaryText = [...groupPlaysByDay(plays)]
        .map(([day, dayPlays]) => buildDaySummaryText(day, dayPlays, countUntagged(summaries, day)))
        .join("\n\n");
    return [
        { name: SUMMARY_FILE_NAME, blob: new Blob([summaryText], { type: "text/plain" }), lastModified },
        { name: CSV_FILE_NAME, blob: new Blob([buildCsv(plays)], { type: "text/csv" }), lastModified }
    ];
}

/**
 * Monta um ZIP sem compressão com os replays informados; com lances anotados, inclui também resumo.txt e lances.csv.
 * @param {ReplaySummary[]} summaries
 * @returns {Promise<Blob>}
 */
export async function buildReplaysArchive(summaries) {
    const files = await loadReplayFiles(summaries);
    /** @type {ZipEntry[]} */
    const entries = files.map((file) => ({ name: file.name, blob: file, lastModified: file.lastModified }));
    if (summaries.some((summary) => summary.play !== null)) {
        entries.push(...buildReportEntries(summaries, Date.now()));
    }
    return createZip(entries);
}

/**
 * Divide os replays em partes para compartilhar sem travar: cada parte tem até SHARE_PART_MAX_BYTES
 * e SHARE_PART_MAX_FILES arquivos. Arquivo maior que o limite vira uma parte própria.
 * @param {ReplaySummary[]} summaries
 * @returns {ReplaySummary[][]}
 */
export function planShareParts(summaries) {
    /** @type {ReplaySummary[][]} */
    const parts = [];
    /** @type {ReplaySummary[]} */
    let current = [];
    let currentBytes = 0;
    for (const summary of summaries) {
        const isFull = current.length >= SHARE_PART_MAX_FILES || currentBytes + summary.size > SHARE_PART_MAX_BYTES;
        if (current.length > 0 && isFull) {
            parts.push(current);
            current = [];
            currentBytes = 0;
        }
        current.push(summary);
        currentBytes += summary.size;
    }
    if (current.length > 0) {
        parts.push(current);
    }
    return parts;
}
