// @ts-check
import { t } from "../i18n/i18n.js";
import { createPublicJsonFile, deleteFile, DriveError, isDriveFileId, readPublicJsonFile, renameFile, updateJsonFile } from "./drive.js";
import { normalizePlay } from "./play-store.js";
import { normalizeSettings } from "./settings.js";
import { parseYoutubeId } from "./youtube.js";

/** @typedef {import("./play-store.js").Play} Play */
/** @typedef {import("./replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {import("./settings.js").Settings} Settings */
/** @typedef {import("./settings.js").Sport} Sport */
/** @typedef {import("./settings.js").MetricDef} MetricDef */

/** @typedef {{ type: "youtube", id: string }} VideoSource */

/** @typedef {{ id: string, createdAt: number, durationMs: number, width: number, height: number, source: VideoSource }} PublishedVideo */

/**
 * Conteúdo do link público (o arquivo JSON no Drive).
 * @typedef {{ app: "replay-flash", format: 1, title: string, publishedAt: number, metrics: Record<Sport, MetricDef[]>, plays: Play[], videos: PublishedVideo[] }} Publication
 */

/**
 * Link publicado deste aparelho. fileId null quando nada está publicado; title é o último nome usado.
 * @typedef {{ fileId: string | null, title: string, publishedAt: number | null }} PublishState
 */

/**
 * @typedef {{ title: string, plays: Play[], replays: ReplaySummary[], settings: Settings }} PublishInput
 */

/**
 * @typedef {{ state: PublishState, created: boolean, replaced: boolean }} PublishOutcome
 */

/**
 * Campos de texto do lance; vindos do JSON, o que não for texto vira "" antes de normalizePlay.
 */
const PLAY_TEXT_FIELDS = [
    "metricId", "metricLabel", "teamId", "teamName", "player", "secondLabel", "second", "thirdLabel", "third",
    "thirdTeamId", "thirdTeamName", "note"
];

export const PUBLICATION_FORMAT = 1;
export const TITLE_MAX = 60;
const APP_ID = "replay-flash";
const STORAGE_KEY = "replay-flash-publication";
const SHARED_HASH = /^#\/shared\/([A-Za-z0-9_-]+)/;

export class PublicationError extends Error {
    /** @type {"invalid"} */
    code;

    constructor() {
        super("invalid");
        this.name = "PublicationError";
        this.code = "invalid";
    }
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * @param {unknown} value
 * @returns {value is number}
 */
function isFiniteNumber(value) {
    return typeof value === "number" && Number.isFinite(value);
}

/**
 * @param {unknown} value
 * @returns {value is number}
 */
function isNonNegative(value) {
    return isFiniteNumber(value) && value >= 0;
}

/**
 * Título sem espaços repetidos nas pontas, com no máximo TITLE_MAX caracteres; vazio vira o nome padrão.
 * @param {string} text
 * @returns {string}
 */
export function cleanTitle(text) {
    const collapsed = text.trim().replace(/\s+/g, " ");
    const title = Array.from(collapsed).slice(0, TITLE_MAX).join("").trim();
    return title === "" ? t("publish.defaultName") : title;
}

/**
 * Nome do arquivo no Drive. Ex.: "Replay Flash - Pelada de quinta.json".
 * @param {string} title
 * @returns {string}
 */
function fileNameFor(title) {
    return `Replay Flash - ${title}.json`;
}

/**
 * Vídeos que têm link do YouTube (os só no aparelho não entram).
 * @param {ReplaySummary[]} replays
 * @returns {PublishedVideo[]}
 */
function publishedVideosOf(replays) {
    return replays.flatMap((replay) => (replay.kind === "video" && replay.youtubeId !== null
        ? [{
            id: replay.id,
            createdAt: replay.createdAt,
            durationMs: replay.durationMs,
            width: replay.width,
            height: replay.height,
            source: { type: "youtube", id: replay.youtubeId }
        }]
        : []));
}

/**
 * Publicação completa a partir do estado atual: todos os lances (por data) e os vídeos com YouTube.
 * @param {{ title: string, plays: Play[], replays: ReplaySummary[], settings: Settings, now?: number }} input
 * @returns {Publication}
 */
export function buildPublication({ title, plays, replays, settings, now = Date.now() }) {
    return {
        app: APP_ID,
        format: PUBLICATION_FORMAT,
        title: cleanTitle(title),
        publishedAt: now,
        metrics: settings.metrics,
        plays: plays.map((play) => normalizePlay(play)).sort((a, b) => a.createdAt - b.createdAt),
        videos: publishedVideosOf(replays)
    };
}

/**
 * Lance do JSON: texto que não é texto vira "" e o replayId vira string ou null; depois normalizePlay.
 * @param {Record<string, unknown>} record
 * @returns {Play}
 */
function playFrom(record) {
    /** @type {Record<string, unknown>} */
    const copy = { ...record, replayId: typeof record.replayId === "string" ? record.replayId : null };
    for (const field of PLAY_TEXT_FIELDS) {
        if (typeof copy[field] !== "string") {
            copy[field] = "";
        }
    }
    return normalizePlay(/** @type {Partial<Play>} */ (copy));
}

/**
 * @param {unknown} value
 * @returns {Play | null}
 */
function readPlay(value) {
    if (!isRecord(value) || typeof value.id !== "string" || value.id === "" || !isFiniteNumber(value.createdAt)) {
        return null;
    }
    return playFrom(value);
}

/**
 * @param {unknown} value
 * @returns {PublishedVideo | null}
 */
function readVideo(value) {
    if (!isRecord(value) || typeof value.id !== "string" || value.id === "") {
        return null;
    }
    const { createdAt, durationMs, width, height, source } = value;
    if (!isNonNegative(createdAt) || !isNonNegative(durationMs) || !isNonNegative(width) || !isNonNegative(height)) {
        return null;
    }
    const youtubeId = isRecord(source) && source.type === "youtube" && typeof source.id === "string" ? parseYoutubeId(source.id) : null;
    if (youtubeId === null) {
        return null;
    }
    return { id: value.id, createdAt, durationMs, width, height, source: { type: "youtube", id: youtubeId } };
}

/**
 * Itens válidos de uma lista do JSON; o que não passa em `read` é ignorado.
 * @template T
 * @param {unknown} value
 * @param {(item: unknown) => T | null} read
 * @returns {T[]}
 */
function readList(value, read) {
    if (!Array.isArray(value)) {
        return [];
    }
    return value.map(read).filter((item) => item !== null);
}

/**
 * Confere o JSON de um link público (nunca confia nos tipos). Formato errado vira PublicationError("invalid").
 * @param {unknown} raw
 * @returns {Publication}
 */
export function parsePublication(raw) {
    if (!isRecord(raw) || raw.app !== APP_ID || raw.format !== PUBLICATION_FORMAT) {
        throw new PublicationError();
    }
    return {
        app: APP_ID,
        format: PUBLICATION_FORMAT,
        title: cleanTitle(typeof raw.title === "string" ? raw.title : ""),
        publishedAt: isFiniteNumber(raw.publishedAt) ? raw.publishedAt : 0,
        metrics: normalizeSettings({ metrics: raw.metrics }).metrics,
        plays: readList(raw.plays, readPlay),
        videos: readList(raw.videos, readVideo)
    };
}

/**
 * Configurações mínimas para a tela pública (só os tipos de lance e os esportes).
 * @param {Publication} publication
 * @returns {Settings}
 */
export function publicationSettings(publication) {
    return normalizeSettings({ metrics: publication.metrics });
}

/**
 * Lance do vídeo, ou null quando o vídeo não tem lance.
 * @param {Publication} publication
 * @param {string} videoId
 * @returns {Play | null}
 */
function playOfVideo(publication, videoId) {
    return publication.plays.find((play) => play.replayId === videoId) ?? null;
}

/**
 * Vídeos do link como resumos (mesmo formato da lista de replays), do mais recente para o mais antigo.
 * @param {Publication} publication
 * @returns {ReplaySummary[]}
 */
export function publicationReplays(publication) {
    return [...publication.videos]
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((video) => ({
            id: video.id,
            kind: /** @type {"video"} */ ("video"),
            createdAt: video.createdAt,
            durationMs: video.durationMs,
            targetDurationMs: video.durationMs,
            mimeType: "",
            size: 0,
            width: video.width,
            height: video.height,
            thumbnail: null,
            play: playOfVideo(publication, video.id),
            youtubeId: video.source.id,
            hasLocalVideo: false
        }));
}

/**
 * Estado vazio: nada publicado.
 * @returns {PublishState}
 */
function emptyState() {
    return { fileId: null, title: "", publishedAt: null };
}

/**
 * @returns {PublishState}
 */
export function loadPublishState() {
    try {
        const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
        if (!isRecord(stored)) {
            return emptyState();
        }
        return {
            fileId: isDriveFileId(stored.fileId) ? /** @type {string} */ (stored.fileId) : null,
            title: typeof stored.title === "string" ? stored.title : "",
            publishedAt: isFiniteNumber(stored.publishedAt) ? stored.publishedAt : null
        };
    } catch {
        return emptyState();
    }
}

/**
 * @param {PublishState} state
 * @returns {void}
 */
export function savePublishState(state) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
        return;
    }
}

/**
 * @returns {void}
 */
export function clearPublishState() {
    try {
        localStorage.removeItem(STORAGE_KEY);
    } catch {
        return;
    }
}

/**
 * Endereço do link público para um arquivo. Ex.: "https://replayflash.github.io/#/shared/<id>".
 * @param {string} fileId
 * @param {Pick<Location, "origin" | "pathname">} [loc]
 * @returns {string}
 */
export function sharedLink(fileId, loc = window.location) {
    return `${loc.origin}${loc.pathname}#/shared/${fileId}`;
}

/**
 * Id do arquivo a partir do hash "#/shared/<id>" (ignora o que vier depois, como "?day=x"); inválido vira null.
 * @param {string} hash
 * @returns {string | null}
 */
export function sharedFileIdFromHash(hash) {
    const id = SHARED_HASH.exec(hash)?.[1] ?? null;
    return isDriveFileId(id) ? id : null;
}

/**
 * Erro do Drive que indica arquivo apagado (o link antigo precisa ser refeito).
 * @param {unknown} error
 * @returns {boolean}
 */
function isMissingFile(error) {
    return error instanceof DriveError && error.code === "notFound";
}

/**
 * Erro do Drive que indica arquivo apagado ou sem acesso (ao desativar, nada mais há a apagar).
 * @param {unknown} error
 * @returns {boolean}
 */
function isInaccessibleFile(error) {
    return isMissingFile(error) || (error instanceof DriveError && error.code === "forbidden");
}

/**
 * Erro do Drive por token inválido ou vencido.
 * @param {unknown} error
 * @returns {boolean}
 */
function isUnauthorized(error) {
    return error instanceof DriveError && error.code === "unauthorized";
}

/**
 * Troca o nome do arquivo sem afetar o resultado: falha de nome não impede a atualização, só "unauthorized" sobe.
 * @param {string} token
 * @param {string} fileId
 * @param {string} name
 * @returns {Promise<void>}
 */
async function renameQuietly(token, fileId, name) {
    try {
        await renameFile(token, fileId, name);
    } catch (error) {
        if (isUnauthorized(error)) {
            throw error;
        }
    }
}

/**
 * Atualiza o conteúdo do arquivo existente; depois tenta o nome. null quando o arquivo se perdeu (o conteúdo não foi gravado).
 * @param {string} token
 * @param {string} fileId
 * @param {string} name
 * @param {Publication} publication
 * @returns {Promise<string | null>}
 */
async function updateExisting(token, fileId, name, publication) {
    try {
        await updateJsonFile(token, fileId, publication);
    } catch (error) {
        if (isMissingFile(error)) {
            return null;
        }
        throw error;
    }
    await renameQuietly(token, fileId, name);
    return fileId;
}

/**
 * Publica (ou atualiza) o link com os dados atuais. Se o arquivo anterior sumiu, cria outro.
 * @param {string} token
 * @param {PublishInput} input
 * @returns {Promise<PublishOutcome>}
 */
export async function publishNow(token, input) {
    const publication = buildPublication({ ...input, now: Date.now() });
    const name = fileNameFor(publication.title);
    const previous = loadPublishState();
    const updatedId = previous.fileId === null ? null : await updateExisting(token, previous.fileId, name, publication);
    if (updatedId !== null) {
        return saveOutcome(updatedId, publication, false, false);
    }
    const createdId = await createPublicJsonFile(token, name, publication);
    return saveOutcome(createdId, publication, true, previous.fileId !== null);
}

/**
 * Grava o estado publicado e devolve o resultado.
 * @param {string} fileId
 * @param {Publication} publication
 * @param {boolean} created
 * @param {boolean} replaced
 * @returns {PublishOutcome}
 */
function saveOutcome(fileId, publication, created, replaced) {
    /** @type {PublishState} */
    const state = { fileId, title: publication.title, publishedAt: publication.publishedAt };
    savePublishState(state);
    return { state, created, replaced };
}

/**
 * Apaga o arquivo do Drive (se houver) e marca como não publicado, mantendo o último nome.
 * Arquivo apagado ou sem acesso não impede a desativação local; outros erros sobem.
 * @param {string} token
 * @returns {Promise<void>}
 */
export async function unpublish(token) {
    const state = loadPublishState();
    if (state.fileId !== null) {
        await deleteOrSkip(token, state.fileId);
    }
    savePublishState({ fileId: null, title: state.title, publishedAt: null });
}

/**
 * @param {string} token
 * @param {string} fileId
 * @returns {Promise<void>}
 */
async function deleteOrSkip(token, fileId) {
    try {
        await deleteFile(token, fileId);
    } catch (error) {
        if (!isInaccessibleFile(error)) {
            throw error;
        }
    }
}

/**
 * Lê o link público pelo id do arquivo (sem login).
 * @param {string} fileId
 * @returns {Promise<Publication>}
 */
export async function loadSharedPublication(fileId) {
    return parsePublication(await readPublicJsonFile(fileId));
}
