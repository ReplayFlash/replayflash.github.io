// @ts-check
import { SPORTS } from "../config/constants.js";
import { t } from "../i18n/i18n.js";
import { createPublicJsonFile, deleteFile, DriveError, isDriveFileId, readPublicJsonFile, renameFile, updateJsonFile } from "./drive.js";
import { resolvePlays } from "./play-names.js";
import { normalizePlay } from "./play-store.js";
import { newId, normalizeSettings } from "./settings.js";
import { shrinkPhotoForPublish, shrinkPlayerPhotoForPublish } from "./team-photo.js";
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
 * @typedef {{ app: "replay-flash", format: 1, title: string, publishedAt: number, metrics: Record<Sport, MetricDef[]>, teams: PublishedTeam[], plays: Play[], videos: PublishedVideo[] }} Publication
 *   (teams: times dos lances, com a foto; links antigos vêm com lista vazia)
 * @typedef {{ id: string, name: string, sport: Sport, photo: string, players: { name: string, photo: string }[] }} PublishedTeam
 *   (players: só os jogadores com foto, com a foto reduzida; links antigos vêm sem jogadores)
 */

/**
 * Filtro de um link: esporte ("all" = todos) e times (vazio = todos os times; só faz sentido com um esporte).
 * @typedef {{ sport: Sport | "all", teamIds: string[] }} LinkFilter
 */

/**
 * Link público deste aparelho. fileId null quando é rascunho (ainda não publicado); title é o último nome usado.
 * @typedef {{ id: string, fileId: string | null, title: string, filter: LinkFilter, publishedAt: number | null }} PublishedLink
 */

/**
 * Dados do estado atual usados para montar qualquer link.
 * @typedef {{ plays: Play[], replays: ReplaySummary[], settings: Settings }} PublishSource
 */

/**
 * @typedef {{ link: PublishedLink, created: boolean, replaced: boolean }} PublishLinkOutcome
 */

/**
 * Campos de texto do lance; vindos do JSON, o que não for texto vira "" antes de normalizePlay.
 */
const PLAY_TEXT_FIELDS = [
    "metricId", "metricLabel", "teamId", "teamName", "player", "playerId", "secondLabel", "second", "secondId", "thirdLabel",
    "third", "thirdId", "thirdTeamId", "thirdTeamName", "note"
];

const PUBLICATION_FORMAT = 1;
export const TITLE_MAX = 60;
/** @type {Readonly<LinkFilter>} */
const ALL_FILTER = Object.freeze(/** @type {LinkFilter} */ ({ sport: "all", teamIds: [] }));
const APP_ID = "replay-flash";
const OLD_STATE_KEY = "replay-flash-publication";
const LINKS_KEY = "replay-flash-public-links";
const PENDING_KEY = "replay-flash-publish-pending";
const SHARED_HASH = /^#\/shared\/([A-Za-z0-9_-]+)/;

/**
 * Erro de publicação: "invalid" (formato errado) ou "storage" (o aparelho não gravou o link).
 */
export class PublicationError extends Error {
    /** @type {"invalid" | "storage"} */
    code;

    /**
     * @param {"invalid" | "storage"} [code]
     */
    constructor(code = "invalid") {
        super(code);
        this.name = "PublicationError";
        this.code = code;
    }
}

/**
 * Falha ao republicar os links: `updated` links foram atualizados antes do erro, `total` é quantos tinham arquivo.
 */
export class PublishAllError extends Error {
    /** @type {number} */
    updated;
    /** @type {number} */
    total;

    /**
     * @param {unknown} cause
     * @param {number} updated
     * @param {number} total
     */
    constructor(cause, updated, total) {
        super("publishAll", { cause });
        this.name = "PublishAllError";
        this.updated = updated;
        this.total = total;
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
 * Vídeo com link do YouTube (os só no aparelho não entram).
 * @param {ReplaySummary} replay
 * @returns {replay is ReplaySummary & { kind: "video", youtubeId: string }}
 */
function isPublishedVideo(replay) {
    return replay.kind === "video" && replay.youtubeId !== null;
}

/**
 * Vídeos do link: no filtro "todos", todos os com YouTube; com filtro, só os de lances incluídos.
 * @param {ReplaySummary[]} replays
 * @param {Play[]} includedPlays lances que já passaram por filterPlays
 * @param {LinkFilter} filter
 * @returns {ReplaySummary[]}
 */
export function videosFor(replays, includedPlays, filter) {
    const videos = replays.filter(isPublishedVideo);
    if (filter.sport === "all") {
        return videos;
    }
    const replayIds = new Set(includedPlays.map((play) => play.replayId));
    return videos.filter((video) => replayIds.has(video.id));
}

/**
 * @param {ReplaySummary[]} replays
 * @returns {PublishedVideo[]}
 */
function publishedVideosOf(replays) {
    return replays.filter(isPublishedVideo).map((replay) => ({
        id: replay.id,
        createdAt: replay.createdAt,
        durationMs: replay.durationMs,
        width: replay.width,
        height: replay.height,
        source: { type: "youtube", id: replay.youtubeId }
    }));
}

/**
 * Lance entra no filtro: esporte igual (ou "todos") e, com times, o time como autor ou como 3ª pessoa.
 * @param {Play} play
 * @param {LinkFilter} filter
 * @returns {boolean}
 */
function matchesFilter(play, filter) {
    if (filter.sport === "all") {
        return true;
    }
    if (play.sport !== filter.sport) {
        return false;
    }
    return filter.teamIds.length === 0 || filter.teamIds.includes(play.teamId) || filter.teamIds.includes(play.thirdTeamId);
}

/**
 * Lances que cabem no filtro (sem alterar a lista original).
 * @param {Play[]} plays
 * @param {LinkFilter} filter
 * @returns {Play[]}
 */
export function filterPlays(plays, filter) {
    return plays.filter((play) => matchesFilter(play, filter));
}

/**
 * Publicação do link: lances do filtro (por data), com os nomes atuais das configurações e os ids, e vídeos com YouTube
 * ligados a eles.
 * @param {{ title: string, plays: Play[], replays: ReplaySummary[], settings: Settings, filter?: LinkFilter, now?: number }} input
 * @returns {Publication}
 */
export function buildPublication({ title, plays, replays, settings, filter = ALL_FILTER, now = Date.now() }) {
    const included = filterPlays(plays, filter);
    return {
        app: APP_ID,
        format: PUBLICATION_FORMAT,
        title: cleanTitle(title),
        publishedAt: now,
        metrics: settings.metrics,
        teams: publishedTeamsOf(settings, included),
        plays: resolvePlays(included, settings).map((play) => normalizePlay(play)).sort((a, b) => a.createdAt - b.createdAt),
        videos: publishedVideosOf(videosFor(replays, included, filter))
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
 * Jogadores do time que vão para o link: só os que têm foto, só nome e foto.
 * @param {{ name: string, photo: string }[]} players
 * @returns {{ name: string, photo: string }[]}
 */
function photoPlayersOf(players) {
    return players.filter((player) => player.photo !== "").map(({ name, photo }) => ({ name, photo }));
}

/**
 * Times que aparecem nos lances publicados (como time do lance ou como 3ª pessoa), com a foto para a capa do link.
 * @param {Settings} settings
 * @param {Play[]} plays lances do link
 * @returns {PublishedTeam[]}
 */
function publishedTeamsOf(settings, plays) {
    return settings.teams
        .filter((team) => plays.some((play) => play.teamId === team.id || play.thirdTeamId === team.id))
        .map(({ id, name, sport, photo, players }) => ({ id, name, sport, photo, players: photoPlayersOf(players) }));
}

/**
 * Times do link para a capa: os times dos lances (na ordem em que aparecem), com o nome e a foto do cadastro quando
 * existirem. Lances sem time não entram.
 * @param {Publication} publication
 * @returns {PublishedTeam[]}
 */
export function coverTeamsOf(publication) {
    /** @type {Map<string, PublishedTeam>} */
    const found = new Map();
    for (const play of publication.plays) {
        if (play.teamId !== "" && !found.has(play.teamId)) {
            const saved = publication.teams.find((team) => team.id === play.teamId);
            found.set(play.teamId, {
                id: play.teamId,
                name: saved?.name || play.teamName,
                sport: saved?.sport ?? play.sport,
                photo: saved?.photo ?? "",
                players: saved?.players ?? []
            });
        }
    }
    return [...found.values()];
}

/**
 * Times do JSON do link, conferidos como as configurações (link ou foto válida, nomes limitados); lista ausente vira [].
 * Jogadores ausentes (links antigos) viram lista vazia; cada foto de jogador passa pela mesma conferência.
 * @param {unknown} value
 * @returns {PublishedTeam[]}
 */
function readTeams(value) {
    if (!Array.isArray(value)) {
        return [];
    }
    return normalizeSettings({ teams: value }).teams.map(({ id, name, sport, photo, players }) => ({ id, name, sport, photo, players: photoPlayersOf(players) }));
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
        teams: readTeams(raw.teams),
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
    return normalizeSettings({ metrics: publication.metrics, teams: publication.teams });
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
 * Cópia do filtro; com "todos" os times ficam vazios.
 * @param {LinkFilter} filter
 * @returns {LinkFilter}
 */
function copyFilter(filter) {
    return { sport: filter.sport, teamIds: filter.sport === "all" ? [] : [...filter.teamIds] };
}

/**
 * @param {unknown} value
 * @returns {value is Sport | "all"}
 */
function isFilterSport(value) {
    return value === "all" || (typeof value === "string" && SPORTS.some((sport) => sport === value));
}

/**
 * Filtro do JSON; inválido vira null. Com "todos", os times viram [].
 * @param {unknown} value
 * @returns {LinkFilter | null}
 */
function readFilter(value) {
    if (!isRecord(value) || !isFilterSport(value.sport) || !Array.isArray(value.teamIds)) {
        return null;
    }
    const teamIds = /** @type {unknown[]} */ (value.teamIds);
    if (!teamIds.every((id) => typeof id === "string")) {
        return null;
    }
    return copyFilter({ sport: value.sport, teamIds: /** @type {string[]} */ (teamIds) });
}

/**
 * Id do Drive, null (rascunho) ou undefined quando inválido.
 * @param {unknown} value
 * @returns {string | null | undefined}
 */
function readFileId(value) {
    if (value === null) {
        return null;
    }
    return isDriveFileId(value) ? /** @type {string} */ (value) : undefined;
}

/**
 * Data de publicação: número finito ou null; outra coisa vira undefined (inválido).
 * @param {unknown} value
 * @returns {number | null | undefined}
 */
function readPublishedAt(value) {
    if (value === null) {
        return null;
    }
    return isFiniteNumber(value) ? value : undefined;
}

/**
 * Link do JSON; qualquer campo inválido descarta o link.
 * @param {unknown} value
 * @returns {PublishedLink | null}
 */
function readLink(value) {
    if (!isRecord(value)) {
        return null;
    }
    const { id, title } = value;
    const fileId = readFileId(value.fileId);
    const filter = readFilter(value.filter);
    const publishedAt = readPublishedAt(value.publishedAt);
    if (typeof id !== "string" || id === "" || typeof title !== "string") {
        return null;
    }
    if (fileId === undefined || filter === null || publishedAt === undefined) {
        return null;
    }
    return { id, fileId, title, filter, publishedAt };
}

/**
 * JSON lido sem lançar; texto inválido vira null.
 * @param {string} raw
 * @returns {unknown}
 */
function parseJson(raw) {
    try {
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

/**
 * Estado antigo (link único) com arquivo publicado válido; senão null.
 * @param {string} raw
 * @returns {{ fileId: string, title: string, publishedAt: number | null } | null}
 */
function readOldState(raw) {
    const stored = parseJson(raw);
    if (!isRecord(stored) || !isDriveFileId(stored.fileId)) {
        return null;
    }
    return {
        fileId: /** @type {string} */ (stored.fileId),
        title: typeof stored.title === "string" ? stored.title : "",
        publishedAt: isFiniteNumber(stored.publishedAt) ? stored.publishedAt : null
    };
}

/**
 * Grava a lista de links; devolve false quando o armazenamento recusou.
 * @param {PublishedLink[]} links
 * @returns {boolean}
 */
function writeLinks(links) {
    try {
        localStorage.setItem(LINKS_KEY, JSON.stringify(links));
        return true;
    } catch {
        return false;
    }
}

/**
 * Migra o link único da versão anterior para a lista (filtro "todos") e apaga o estado antigo.
 * Estado antigo sem arquivo válido também é apagado; com arquivo, só depois de gravar a lista nova.
 * @returns {PublishedLink[]}
 */
function migrateSingleLink() {
    const raw = localStorage.getItem(OLD_STATE_KEY);
    if (raw === null) {
        return [];
    }
    const old = readOldState(raw);
    if (old === null) {
        localStorage.removeItem(OLD_STATE_KEY);
        return [];
    }
    /** @type {PublishedLink[]} */
    const links = [{ id: newId("link"), fileId: old.fileId, title: old.title, filter: copyFilter(ALL_FILTER), publishedAt: old.publishedAt }];
    if (writeLinks(links)) {
        localStorage.removeItem(OLD_STATE_KEY);
    }
    return links;
}

/**
 * Links publicados deste aparelho. Na primeira leitura migra o link único antigo, se houver.
 * @returns {PublishedLink[]}
 */
export function loadLinks() {
    try {
        const raw = localStorage.getItem(LINKS_KEY);
        if (raw === null) {
            return migrateSingleLink();
        }
        return readList(JSON.parse(raw), readLink);
    } catch {
        return [];
    }
}

/**
 * Grava a lista de links; lança PublicationError("storage") quando o aparelho não grava.
 * @param {PublishedLink[]} links
 * @returns {void}
 */
export function saveLinks(links) {
    if (!writeLinks(links)) {
        throw new PublicationError("storage");
    }
}

/**
 * Lista de links lida de um JSON (backup); itens inválidos são descartados, ausência vira lista vazia.
 * @param {unknown} value
 * @returns {PublishedLink[]}
 */
export function readLinks(value) {
    return readList(value, readLink);
}

/**
 * Link mais recente entre dois, pela data de publicação (rascunho conta como o mais antigo). Empate fica com `current`.
 * @param {PublishedLink} current
 * @param {PublishedLink} candidate
 * @returns {PublishedLink}
 */
function newerLink(current, candidate) {
    return (candidate.publishedAt ?? -Infinity) > (current.publishedAt ?? -Infinity) ? candidate : current;
}

/**
 * Acrescenta um link à lista. Mesmo id, ou mesmo fileId de um link publicado, é o mesmo link: fica o mais recente.
 * @param {PublishedLink[]} links
 * @param {PublishedLink} link
 * @returns {PublishedLink[]}
 */
function addLink(links, link) {
    const index = links.findIndex((item) => item.id === link.id || (link.fileId !== null && item.fileId === link.fileId));
    if (index === -1) {
        return [...links, link];
    }
    const winner = newerLink(links[index], link);
    return links.map((item, i) => (i === index ? winner : item));
}

/**
 * Junta os links deste aparelho com os de outra lista (ex.: backup). Nada que existe só de um lado é apagado.
 * @param {PublishedLink[]} local
 * @param {PublishedLink[]} incoming
 * @returns {PublishedLink[]}
 */
export function mergeLinks(local, incoming) {
    return incoming.reduce((links, link) => addLink(links, link), [...local]);
}

/**
 * Link novo ainda não publicado (não grava). Com "todos", o filtro não tem times.
 * @param {LinkFilter} [filter]
 * @param {string} [title]
 * @returns {PublishedLink}
 */
export function createDraftLink(filter = ALL_FILTER, title = "") {
    return { id: newId("link"), fileId: null, title, filter: copyFilter(filter), publishedAt: null };
}

/**
 * Grava o link (substitui pelo id ou adiciona no fim) e devolve a lista.
 * @param {PublishedLink} link
 * @returns {PublishedLink[]}
 */
export function upsertLink(link) {
    const links = loadLinks();
    const index = links.findIndex((item) => item.id === link.id);
    const next = index === -1 ? [...links, link] : links.map((item, i) => (i === index ? link : item));
    saveLinks(next);
    return next;
}

/**
 * Mesmo esporte e mesmo conjunto de times (ordem não importa).
 * @param {LinkFilter} a
 * @param {LinkFilter} b
 * @returns {boolean}
 */
export function sameFilter(a, b) {
    if (a.sport !== b.sport) {
        return false;
    }
    const idsB = new Set(b.teamIds);
    const idsA = new Set(a.teamIds);
    return idsA.size === idsB.size && [...idsA].every((id) => idsB.has(id));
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
 * Configurações para o link: a foto de cada time (128 px) e de cada jogador (64 px) do aparelho vão reduzidas; só o
 * link público muda, o app não.
 * @param {Settings} settings
 * @returns {Promise<Settings>}
 */
async function photosForPublish(settings) {
    const teams = await Promise.all(settings.teams.map(async (team) => ({
        ...team,
        photo: await shrinkPhotoForPublish(team.photo),
        players: await Promise.all(team.players.map(async (player) => ({ ...player, photo: await shrinkPlayerPhotoForPublish(player.photo) })))
    })));
    return { ...settings, teams };
}

/**
 * Publica (ou atualiza) o link com o filtro e os dados atuais. Se o arquivo anterior sumiu, cria outro (replaced true).
 * @param {string} token
 * @param {PublishedLink} link
 * @param {PublishSource} source
 * @returns {Promise<PublishLinkOutcome>}
 */
export async function publishLink(token, link, source) {
    const settings = await photosForPublish(source.settings);
    const publication = buildPublication({ ...source, settings, title: link.title, filter: link.filter, now: Date.now() });
    const name = fileNameFor(publication.title);
    const updatedId = link.fileId === null ? null : await updateExisting(token, link.fileId, name, publication);
    const created = updatedId === null;
    const fileId = updatedId ?? (await createPublicJsonFile(token, name, publication));
    const saved = { ...link, fileId, title: publication.title, publishedAt: publication.publishedAt };
    upsertLink(saved);
    return { link: saved, created, replaced: created && link.fileId !== null };
}

/**
 * Apaga o arquivo do Drive (se o link estiver publicado) e tira o link da lista. Rascunho não precisa de token.
 * Arquivo apagado ou sem acesso não impede a remoção local; outros erros sobem.
 * @param {string | null} token
 * @param {string} linkId
 * @returns {Promise<void>}
 */
export async function removeLink(token, linkId) {
    const fileId = loadLinks().find((item) => item.id === linkId)?.fileId ?? null;
    if (fileId !== null) {
        if (token === null) {
            throw new DriveError("unauthorized");
        }
        await deleteOrSkip(token, fileId);
    }
    saveLinks(loadLinks().filter((item) => item.id !== linkId));
}

/**
 * Republica em sequência todos os links que têm arquivo (ex.: depois de mudar o conteúdo dos lances).
 * Erro no meio para a sequência e vira PublishAllError com `updated` (quantos já foram) e `total`.
 * @param {string} token
 * @param {PublishSource} source
 * @returns {Promise<{ updated: number, total: number }>}
 */
export async function publishAllLinks(token, source) {
    const published = loadLinks().filter((link) => link.fileId !== null);
    let updated = 0;
    for (const link of published) {
        try {
            await publishLink(token, link, source);
        } catch (error) {
            throw new PublishAllError(error, updated, published.length);
        }
        updated += 1;
    }
    return { updated, total: published.length };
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
 * Guarda o id do link que está sendo publicado ou removido antes do redirect do login (null limpa).
 * @param {string | null} id
 * @returns {void}
 */
export function setPendingLink(id) {
    try {
        if (id === null) {
            sessionStorage.removeItem(PENDING_KEY);
        } else {
            sessionStorage.setItem(PENDING_KEY, id);
        }
    } catch {
        return;
    }
}

/**
 * Lê e apaga o id do link pendente (null quando não há).
 * @returns {string | null}
 */
export function takePendingLink() {
    try {
        const id = sessionStorage.getItem(PENDING_KEY);
        sessionStorage.removeItem(PENDING_KEY);
        return id === null || id === "" ? null : id;
    } catch {
        return null;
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
