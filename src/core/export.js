// @ts-check
import { getReplayBlob } from "./replay-store.js";
import { buildReplayFileName } from "./share.js";
import { createZip } from "./zip.js";

/** @typedef {import("./replay-store.js").ReplaySummary} ReplaySummary */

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
            const name = reserveName(buildReplayFileName(summary.createdAt, summary.mimeType), taken);
            files.push(new File([blob], name, { type: summary.mimeType, lastModified: summary.createdAt }));
        }
    }
    return files;
}

/**
 * Monta um ZIP sem compressão com todos os replays informados.
 * @param {ReplaySummary[]} summaries
 * @returns {Promise<Blob>}
 */
export async function buildReplaysArchive(summaries) {
    const files = await loadReplayFiles(summaries);
    return createZip(files.map((file) => ({ name: file.name, blob: file, lastModified: file.lastModified })));
}
