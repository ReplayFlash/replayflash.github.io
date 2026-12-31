// @ts-check

import { buildFullBackup } from "./backup.js";
import { createPrivateFile, downloadFile, DriveError, findAppFile, updateFileContent } from "./drive.js";

/** @typedef {import("./settings.js").Settings} Settings */
/** @typedef {import("./play-store.js").Play} Play */
/** @typedef {import("./replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {{ id: string, modifiedAt: number }} SyncFile */
/** @typedef {{ summaries: ReplaySummary[], plays: Play[], settings: Settings }} SyncData */
/** @typedef {{ uploadedAt: number | null, downloadedAt: number | null }} SyncState */

const SYNC_FILE_NAME = "replay-flash-sync.zip";
const STATE_KEY = "replay-flash-sync";

/**
 * Arquivo de sincronização no Drive do usuário (privado); null se ainda não foi enviado.
 * @param {string} token
 * @returns {Promise<SyncFile | null>}
 */
export async function findSyncFile(token) {
    const file = await findAppFile(token, SYNC_FILE_NAME);
    if (file === null) {
        return null;
    }
    return { id: file.id, modifiedAt: Date.parse(file.modifiedTime) };
}

/**
 * Atualiza o arquivo existente; devolve false se ele não existe mais (notFound), para o chamador criar outro.
 * @param {string} token
 * @param {string} fileId
 * @param {Blob} blob
 * @returns {Promise<boolean>}
 */
async function replaceExisting(token, fileId, blob) {
    try {
        await updateFileContent(token, fileId, blob);
        return true;
    } catch (error) {
        if (error instanceof DriveError && error.code === "notFound") {
            return false;
        }
        throw error;
    }
}

/**
 * Envia configurações, lances e vídeos do YouTube (sem arquivos de mídia). Cria o arquivo ou atualiza o existente.
 * @param {string} token
 * @param {SyncData} data
 * @param {string | null} existingId id do arquivo que já está no Drive, ou null
 * @returns {Promise<void>}
 */
export async function uploadSync(token, data, existingId) {
    const blob = await buildFullBackup(data.summaries, data.plays, data.settings, { includeMedia: false });
    const updated = existingId !== null && (await replaceExisting(token, existingId, blob));
    if (!updated) {
        await createPrivateFile(token, SYNC_FILE_NAME, blob);
    }
}

/**
 * Baixa o arquivo de sincronização como File, pronto para readBackup.
 * @param {string} token
 * @param {string} fileId
 * @returns {Promise<File>}
 */
export async function downloadSync(token, fileId) {
    const blob = await downloadFile(token, fileId);
    return new File([blob], SYNC_FILE_NAME, { type: blob.type });
}

/**
 * Data (ms) de cada lado, guardada só neste aparelho. JSON inválido ou erro de storage vira nulls.
 * @returns {SyncState}
 */
export function loadSyncState() {
    try {
        const stored = /** @type {Record<string, unknown> | null} */ (JSON.parse(localStorage.getItem(STATE_KEY) ?? "null"));
        return { uploadedAt: timestampOf(stored?.uploadedAt), downloadedAt: timestampOf(stored?.downloadedAt) };
    } catch {
        return { uploadedAt: null, downloadedAt: null };
    }
}

/**
 * @param {unknown} value
 * @returns {number | null}
 */
function timestampOf(value) {
    return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Grava o estado; erro de storage é ignorado.
 * @param {SyncState} state
 * @returns {void}
 */
function saveSyncState(state) {
    try {
        localStorage.setItem(STATE_KEY, JSON.stringify(state));
    } catch {
        // Sem localStorage (modo privado): o estado só deixa de ser lembrado.
    }
}

/**
 * Marca que este aparelho acabou de enviar para o Drive.
 * @returns {void}
 */
export function markUploaded() {
    saveSyncState({ ...loadSyncState(), uploadedAt: Date.now() });
}

/**
 * Marca que este aparelho acabou de trazer do Drive (importação confirmada).
 * @returns {void}
 */
export function markDownloaded() {
    saveSyncState({ ...loadSyncState(), downloadedAt: Date.now() });
}
