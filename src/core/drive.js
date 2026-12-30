// @ts-check
import { GOOGLE_API_KEY } from "../config/google.js";

/** @typedef {"unauthorized" | "notFound" | "forbidden" | "network" | "failed"} DriveErrorCode */

const FILES_URL = "https://www.googleapis.com/drive/v3/files";
const UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";
const FILE_ID_PATTERN = /^[A-Za-z0-9_-]{10,200}$/;
const JSON_TYPE = "application/json";
const ERROR_BY_STATUS = /** @type {Partial<Record<number, DriveErrorCode>>} */ ({ 401: "unauthorized", 404: "notFound", 403: "forbidden" });

export class DriveError extends Error {
    /** @type {DriveErrorCode} */
    code;

    /**
     * @param {DriveErrorCode} code
     * @param {string} [message]
     */
    constructor(code, message = code) {
        super(message);
        this.name = "DriveError";
        this.code = code;
    }
}

/**
 * Id de arquivo do Drive com formato válido (evita montar URL com lixo).
 * @param {unknown} id
 * @returns {boolean}
 */
export function isDriveFileId(id) {
    return typeof id === "string" && FILE_ID_PATTERN.test(id);
}

/**
 * Envia a requisição; falha de rede vira "network" e status não-ok vira o código correspondente.
 * @param {string} url
 * @param {RequestInit} [init]
 * @returns {Promise<Response>}
 */
async function request(url, init = {}) {
    const response = await send(url, init);
    if (!response.ok) {
        throw new DriveError(ERROR_BY_STATUS[response.status] ?? "failed", `Drive ${response.status}`);
    }
    return response;
}

/**
 * @param {string} url
 * @param {RequestInit} init
 * @returns {Promise<Response>}
 */
async function send(url, init) {
    try {
        return await fetch(url, init);
    } catch {
        throw new DriveError("network");
    }
}

/**
 * @param {Response} response
 * @returns {Promise<unknown>}
 */
async function readJson(response) {
    try {
        return await response.json();
    } catch {
        throw new DriveError("failed", "invalid JSON");
    }
}

/**
 * @param {string} token
 * @param {Record<string, string>} [extra]
 * @returns {Record<string, string>}
 */
function authHeaders(token, extra = {}) {
    return { Authorization: `Bearer ${token}`, ...extra };
}

/**
 * Corpo multipart/related: metadados (nome e tipo) e o JSON do conteúdo.
 * @param {string} boundary
 * @param {string} name
 * @param {unknown} data
 * @returns {string}
 */
function multipartBody(boundary, name, data) {
    return [
        `--${boundary}`,
        `Content-Type: ${JSON_TYPE}; charset=UTF-8`,
        "",
        JSON.stringify({ name, mimeType: JSON_TYPE }),
        `--${boundary}`,
        `Content-Type: ${JSON_TYPE}`,
        "",
        JSON.stringify(data),
        `--${boundary}--`,
        ""
    ].join("\r\n");
}

/**
 * Cria o arquivo com o nome e o conteúdo; devolve o id.
 * @param {string} token
 * @param {string} name
 * @param {unknown} data
 * @returns {Promise<string>}
 */
async function uploadJsonFile(token, name, data) {
    const boundary = `replay-flash-${crypto.randomUUID()}`;
    const response = await request(`${UPLOAD_URL}?uploadType=multipart&fields=id`, {
        method: "POST",
        headers: authHeaders(token, { "Content-Type": `multipart/related; boundary=${boundary}` }),
        body: multipartBody(boundary, name, data)
    });
    const file = /** @type {{ id?: unknown } | null} */ (await readJson(response));
    if (!isDriveFileId(file?.id)) {
        throw new DriveError("failed", "invalid file id");
    }
    return /** @type {string} */ (file?.id);
}

/**
 * Permissão de leitura para quem tiver o link.
 * @param {string} token
 * @param {string} fileId
 * @returns {Promise<void>}
 */
async function shareWithAnyone(token, fileId) {
    await request(`${FILES_URL}/${encodeURIComponent(fileId)}/permissions`, {
        method: "POST",
        headers: authHeaders(token, { "Content-Type": JSON_TYPE }),
        body: JSON.stringify({ role: "reader", type: "anyone" })
    });
}

/**
 * Cria um arquivo JSON legível por qualquer pessoa com o link. Se a permissão falhar, o arquivo é apagado.
 * @param {string} token
 * @param {string} name
 * @param {unknown} data
 * @returns {Promise<string>} id do arquivo
 */
export async function createPublicJsonFile(token, name, data) {
    const fileId = await uploadJsonFile(token, name, data);
    try {
        await shareWithAnyone(token, fileId);
    } catch (error) {
        await deleteFile(token, fileId).catch(() => undefined);
        throw error;
    }
    return fileId;
}

/**
 * Troca o conteúdo do arquivo existente.
 * @param {string} token
 * @param {string} fileId
 * @param {unknown} data
 * @returns {Promise<void>}
 */
export async function updateJsonFile(token, fileId, data) {
    await request(`${UPLOAD_URL}/${encodeURIComponent(fileId)}?uploadType=media`, {
        method: "PATCH",
        headers: authHeaders(token, { "Content-Type": JSON_TYPE }),
        body: JSON.stringify(data)
    });
}

/**
 * Troca o nome do arquivo.
 * @param {string} token
 * @param {string} fileId
 * @param {string} name
 * @returns {Promise<void>}
 */
export async function renameFile(token, fileId, name) {
    await request(`${FILES_URL}/${encodeURIComponent(fileId)}`, {
        method: "PATCH",
        headers: authHeaders(token, { "Content-Type": JSON_TYPE }),
        body: JSON.stringify({ name })
    });
}

/**
 * Apaga o arquivo; se ele já não existe, conta como apagado.
 * @param {string} token
 * @param {string} fileId
 * @returns {Promise<void>}
 */
export async function deleteFile(token, fileId) {
    try {
        await request(`${FILES_URL}/${encodeURIComponent(fileId)}`, {
            method: "DELETE",
            headers: authHeaders(token)
        });
    } catch (error) {
        if (!(error instanceof DriveError && error.code === "notFound")) {
            throw error;
        }
    }
}

/**
 * Lê o conteúdo de um arquivo público, sem login (usa só a chave de API).
 * @param {string} fileId
 * @returns {Promise<unknown>}
 */
export async function readPublicJsonFile(fileId) {
    const params = new URLSearchParams({ alt: "media", key: GOOGLE_API_KEY });
    const response = await request(`${FILES_URL}/${encodeURIComponent(fileId)}?${params.toString()}`, { cache: "no-store" });
    return readJson(response);
}
