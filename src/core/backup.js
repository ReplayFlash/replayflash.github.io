// @ts-check
import { METRIC_LABEL_MAX, PLAYER_NAME_MAX, SECOND_ROLES, SPORTS, TEAM_NAME_MAX, THIRD_ROLES } from "../config/constants.js";
import { t } from "../i18n/i18n.js";
import { portableBlob } from "./blob-copy.js";
import { resolvePlays } from "./play-names.js";
import { listPlays, normalizePlay, upsertPlays } from "./play-store.js";
import { getReplayBlob, importReplay, listReplays } from "./replay-store.js";
import { normalizeSettings } from "./settings.js";
import { loadLinks, mergeLinks, PublicationError, readLinks, saveLinks } from "./publication.js";
import { parseYoutubeId } from "./youtube.js";
import { createZip, readZip, UNSUPPORTED_ZIP } from "./zip.js";

/** @typedef {import("./settings.js").Settings} Settings */
/** @typedef {import("./settings.js").Sport} Sport */
/** @typedef {import("./settings.js").SecondRole} SecondRole */
/** @typedef {import("./settings.js").ThirdRole} ThirdRole */
/** @typedef {import("./play-store.js").Play} Play */
/** @typedef {import("./play-store.js").PlayOutcome} PlayOutcome */
/** @typedef {import("./publication.js").PublishedLink} PublishedLink */
/** @typedef {import("./replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {import("./zip.js").ZipEntry} ZipEntry */

/**
 * @typedef {"settings" | "plays" | "full"} BackupKind
 */

/**
 * Metadados de um vídeo no backup: `file` e `thumb` são nomes de entrada dentro do ZIP (thumb null sem miniatura).
 * `file` é null quando o vídeo só está no YouTube (sem arquivo de mídia; exige youtubeId).
 * @typedef {Omit<ReplaySummary, "thumbnail" | "play"> & { file: string | null, thumb: string | null }} BackupReplayMeta
 */

/**
 * Conteúdo do backup.json (ou do arquivo .json inteiro). `links` só existe no backup completo ("full").
 * @typedef {{ app: "replay-flash", kind: BackupKind, version: 1, exportedAt: number, settings?: Settings, plays?: Play[], replays?: BackupReplayMeta[], links?: PublishedLink[] }} BackupFile
 */

/**
 * Backup lido e validado, pronto para confirmação e para applyBackup. Vídeos já vêm com a miniatura; `blob` é null
 * quando o replay só está no YouTube. `links` são os links públicos: null quando o arquivo não tem o campo (backup
 * antigo ou tipo sem links), e nesse caso a lista deste aparelho não é tocada.
 * @typedef {{ kind: BackupKind, settings: Settings | null, plays: Play[], replays: { summary: ReplaySummary, blob: Blob | null, play: Play | null }[], links: PublishedLink[] | null }} BackupContents
 */

export const INVALID_BACKUP = "invalidBackup";

const APP_ID = "replay-flash";
const BACKUP_VERSION = 1;
const BACKUP_ENTRY = "backup.json";
const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04];
const BACKUP_KINDS = /** @type {readonly BackupKind[]} */ (["settings", "plays", "full"]);
const MEDIA_KINDS = /** @type {readonly string[]} */ (["video", "photo"]);
const FILE_PREFIXES = /** @type {Record<BackupKind, string>} */ ({
    settings: "replay-flash-config",
    plays: "replay-flash-lances",
    full: "replay-flash-backup"
});
const MIME_EXTENSIONS = /** @type {[string, string][]} */ ([
    ["webm", "webm"], ["mp4", "mp4"], ["quicktime", "mov"], ["png", "png"], ["jpeg", "jpg"], ["gif", "gif"]
]);
const ID_MAX = 40;
const NOTE_MAX = 500;
const BYTES_PER_MB = 1024 * 1024;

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
function isNumber(value) {
    return typeof value === "number" && Number.isFinite(value);
}

/**
 * @param {unknown} value
 * @returns {value is BackupKind}
 */
function isBackupKind(value) {
    return BACKUP_KINDS.some((kind) => kind === value);
}

/**
 * @param {unknown} value
 * @returns {value is Sport}
 */
function isSport(value) {
    return SPORTS.some((sport) => sport === value);
}

/**
 * Texto aparado e limitado a `max` caracteres; o que não é texto vira "".
 * @param {unknown} value
 * @param {number} max
 * @returns {string}
 */
function textOf(value, max) {
    return typeof value === "string" ? Array.from(value.trim()).slice(0, max).join("") : "";
}

/**
 * @param {unknown} value
 * @returns {SecondRole}
 */
function toSecondRole(value) {
    const role = SECOND_ROLES.find((candidate) => candidate === value);
    return /** @type {SecondRole} */ (role ?? "none");
}

/**
 * @param {unknown} value
 * @returns {ThirdRole}
 */
function toThirdRole(value) {
    const role = THIRD_ROLES.find((candidate) => candidate === value);
    return role ?? "none";
}

/**
 * Resultado do lance de goleiro; o que não for um resultado válido vira undefined (normalizePlay deduz pelo goleiro).
 * @param {unknown} value
 * @returns {PlayOutcome | undefined}
 */
function toOutcome(value) {
    return value === "saved" || value === "off" || value === "" ? value : undefined;
}

/**
 * Lance com os campos validados e normalizados como na store (lances antigos sem 3ª pessoa ganham "none");
 * sem id, data, esporte ou tipo de lance válidos ele é descartado.
 * @param {unknown} value
 * @returns {Play | null}
 */
function toPlay(value) {
    if (!isRecord(value)) {
        return null;
    }
    const { id, createdAt, sport, metricId } = value;
    if (typeof id !== "string" || id === "" || !isNumber(createdAt) || !isSport(sport) || typeof metricId !== "string") {
        return null;
    }
    return normalizePlay({
        id,
        replayId: typeof value.replayId === "string" ? value.replayId : null,
        createdAt,
        sport,
        metricId,
        metricLabel: textOf(value.metricLabel, METRIC_LABEL_MAX),
        teamId: textOf(value.teamId, ID_MAX),
        teamName: textOf(value.teamName, TEAM_NAME_MAX),
        player: textOf(value.player, PLAYER_NAME_MAX),
        playerId: textOf(value.playerId, ID_MAX),
        secondRole: toSecondRole(value.secondRole),
        secondLabel: textOf(value.secondLabel, METRIC_LABEL_MAX),
        second: textOf(value.second, PLAYER_NAME_MAX),
        secondId: textOf(value.secondId, ID_MAX),
        thirdRole: toThirdRole(value.thirdRole),
        thirdLabel: textOf(value.thirdLabel, METRIC_LABEL_MAX),
        third: textOf(value.third, PLAYER_NAME_MAX),
        thirdId: textOf(value.thirdId, ID_MAX),
        thirdTeamId: textOf(value.thirdTeamId, ID_MAX),
        thirdTeamName: textOf(value.thirdTeamName, TEAM_NAME_MAX),
        outcome: toOutcome(value.outcome),
        note: textOf(value.note, NOTE_MAX)
    });
}

/**
 * Lances válidos do backup; itens inválidos são descartados.
 * @param {unknown} value
 * @returns {Play[]}
 */
function readPlays(value) {
    if (!Array.isArray(value)) {
        return [];
    }
    /** @type {Play[]} */
    const plays = [];
    for (const item of value) {
        const play = toPlay(item);
        if (play !== null) {
            plays.push(play);
        }
    }
    return plays;
}

/**
 * ID do YouTube gravado no backup; campo ausente ou inválido vira null (backups antigos não têm o campo).
 * @param {unknown} value
 * @returns {string | null}
 */
function toYoutubeId(value) {
    return typeof value === "string" ? parseYoutubeId(value) : null;
}

/**
 * Arquivo de mídia do vídeo: nome dentro do ZIP, ou null quando o vídeo só existe no YouTube.
 * @param {unknown} file
 * @param {string | null} youtubeId
 * @returns {file is string | null}
 */
function isMediaEntry(file, youtubeId) {
    return typeof file === "string" || (file === null && youtubeId !== null);
}

/**
 * Metadados de vídeo válidos; campo faltando ou com tipo errado descarta o vídeo. Sem arquivo de mídia, o vídeo
 * só é válido se tiver youtubeId.
 * @param {unknown} value
 * @returns {BackupReplayMeta | null}
 */
function toReplayMeta(value) {
    if (!isRecord(value)) {
        return null;
    }
    const { id, kind, file, mimeType, createdAt, durationMs, targetDurationMs, size, width, height } = value;
    const youtubeId = kind === "video" ? toYoutubeId(value.youtubeId) : null;
    if (!isMediaEntry(file, youtubeId) || typeof id !== "string" || id === "" || typeof kind !== "string" || !MEDIA_KINDS.includes(kind)
        || typeof mimeType !== "string" || !isNumber(createdAt) || !isNumber(durationMs)
        || !isNumber(targetDurationMs) || !isNumber(size) || !isNumber(width) || !isNumber(height)) {
        return null;
    }
    return {
        id,
        kind: /** @type {"video" | "photo"} */ (kind),
        createdAt,
        durationMs,
        targetDurationMs,
        mimeType,
        size,
        width,
        height,
        file,
        thumb: typeof value.thumb === "string" ? value.thumb : null,
        youtubeId,
        hasLocalVideo: file !== null
    };
}

/**
 * Resumo do vídeo com a miniatura (do ZIP), o blob (null se não veio no backup) e o lance já juntado.
 * @param {BackupReplayMeta} meta
 * @param {Map<string, Blob>} files
 * @param {Blob | null} blob
 * @param {Play | null} play
 * @returns {ReplaySummary}
 */
function toSummary(meta, files, blob, play) {
    const { file, thumb, hasLocalVideo, ...rest } = meta;
    return { ...rest, hasLocalVideo: blob !== null, thumbnail: thumb ? (files.get(thumb) ?? null) : null, play };
}

/**
 * Blob do vídeo que está no ZIP; null quando o arquivo não veio (vídeo só no YouTube ou arquivo ausente).
 * @param {BackupReplayMeta} meta
 * @param {Map<string, Blob>} files
 * @returns {Blob | null}
 */
function mediaBlob(meta, files) {
    const media = meta.file ? files.get(meta.file) : undefined;
    return media ? new Blob([media], { type: meta.mimeType }) : null;
}

/**
 * Vídeos do backup: com arquivo no ZIP ou só com youtubeId (blob null). Sem os dois, o vídeo é ignorado.
 * @param {unknown} value
 * @param {Map<string, Blob>} files
 * @param {Play[]} plays
 * @returns {BackupContents["replays"]}
 */
function readReplays(value, files, plays) {
    if (!Array.isArray(value)) {
        return [];
    }
    /** @type {BackupContents["replays"]} */
    const replays = [];
    for (const item of value) {
        const meta = toReplayMeta(item);
        const blob = meta ? mediaBlob(meta, files) : null;
        if (!meta || (blob === null && meta.youtubeId === null)) {
            continue;
        }
        const play = plays.find((candidate) => candidate.replayId === meta.id) ?? null;
        replays.push({
            summary: toSummary(meta, files, blob, play),
            blob,
            play
        });
    }
    return replays;
}

/**
 * Links do arquivo; campo ausente (backup antigo) vira null, para não mexer na lista deste aparelho.
 * @param {unknown} value
 * @returns {PublishedLink[] | null}
 */
function linksOf(value) {
    return Array.isArray(value) ? readLinks(value) : null;
}

/**
 * Confere o que cada tipo de backup precisa e monta o conteúdo validado.
 * @param {Record<string, unknown>} source
 * @param {Map<string, Blob> | null} files
 * @returns {BackupContents}
 */
function toContents(source, files) {
    const kind = source.kind;
    if (!isBackupKind(kind)) {
        throw new Error(INVALID_BACKUP);
    }
    const settings = isRecord(source.settings) ? portableSettings(normalizeSettings(source.settings)) : null;
    const needsSettings = kind !== "plays";
    const needsPlays = kind !== "settings";
    if ((needsSettings && settings === null) || (needsPlays && !Array.isArray(source.plays))) {
        throw new Error(INVALID_BACKUP);
    }
    const plays = readPlays(source.plays);
    const replays = files ? readReplays(source.replays, files, plays) : [];
    return { kind, settings, plays, replays, links: linksOf(source.links) };
}

/**
 * Confere o envelope: app, versão e tipo.
 * @param {string} text
 * @returns {Record<string, unknown>}
 */
function parseBackupFile(text) {
    const source = JSON.parse(text);
    if (!isRecord(source) || source.app !== APP_ID || source.version !== BACKUP_VERSION) {
        throw new Error(INVALID_BACKUP);
    }
    return source;
}

/**
 * @param {Blob} file
 * @returns {Promise<boolean>}
 */
async function hasZipSignature(file) {
    const head = new Uint8Array(await file.slice(0, ZIP_SIGNATURE.length).arrayBuffer());
    return ZIP_SIGNATURE.every((byte, index) => head[index] === byte);
}

/**
 * @param {Map<string, Blob>} files
 * @returns {Promise<string>}
 */
async function backupEntryText(files) {
    const entry = files.get(BACKUP_ENTRY);
    if (!entry) {
        throw new Error(INVALID_BACKUP);
    }
    return entry.text();
}

/**
 * Lê um backup (.json ou .zip, detectado pelos bytes) e valida tudo. Arquivo inválido vira Error("invalidBackup");
 * ZIP comprimido vira Error("unsupportedZip").
 * @param {Blob & { name?: string }} file
 * @returns {Promise<BackupContents>}
 */
export async function readBackup(file) {
    try {
        const files = (await hasZipSignature(file)) ? await readZip(file) : null;
        const text = files ? await backupEntryText(files) : await file.text();
        return toContents(parseBackupFile(text), files);
    } catch (error) {
        if (error instanceof Error && error.message === UNSUPPORTED_ZIP) {
            throw error;
        }
        throw new Error(INVALID_BACKUP);
    }
}

/**
 * @param {number} count
 * @param {string} oneKey
 * @param {string} manyKey
 * @returns {string}
 */
function countText(count, oneKey, manyKey) {
    return count === 1 ? t(oneKey) : t(manyKey, count);
}

/**
 * @param {Settings} settings
 * @returns {string}
 */
function describeSettings(settings) {
    const players = settings.teams.reduce((total, team) => total + team.players.length, 0);
    return t(
        "backup.settingsPart",
        countText(settings.teams.length, "backup.teams.one", "backup.teams.many"),
        countText(players, "backup.players.one", "backup.players.many")
    );
}

/**
 * @param {BackupContents["replays"]} replays
 * @returns {string}
 */
function describeVideos(replays) {
    const count = countText(replays.length, "backup.videos.one", "backup.videos.many");
    const bytes = replays.reduce((total, item) => total + (item.blob?.size ?? 0), 0);
    if (bytes === 0) {
        return count;
    }
    return t("backup.videosPart", count, t("backup.sizeMb", Math.round(bytes / BYTES_PER_MB)));
}

/**
 * Resumo curto do conteúdo para a tela de confirmação. Ex.: "Configurações (3 times, 18 jogadores) · 42 lances · 12 vídeos (380 MB)".
 * @param {BackupContents} contents
 * @returns {string}
 */
export function describeBackup(contents) {
    /** @type {string[]} */
    const parts = [];
    if (contents.settings) {
        parts.push(describeSettings(contents.settings));
    }
    if (contents.kind !== "settings") {
        parts.push(countText(contents.plays.length, "backup.plays.one", "backup.plays.many"));
    }
    if (contents.kind === "full") {
        parts.push(describeVideos(contents.replays));
        if (contents.links !== null) {
            parts.push(countText(contents.links.length, "backup.links.one", "backup.links.many"));
        }
    }
    return parts.join(t("backup.separator"));
}

/**
 * Configurações sem os ids de câmera e microfone: são do aparelho de origem e não existem no de destino.
 * @param {Settings} settings
 * @returns {Settings}
 */
function portableSettings(settings) {
    return { ...settings, videoDeviceId: "", audioDeviceId: "" };
}

/**
 * @param {BackupFile} file
 * @returns {Blob}
 */
function jsonBlob(file) {
    return new Blob([JSON.stringify(file, null, 2)], { type: "application/json" });
}

/**
 * @param {BackupKind} kind
 * @param {Partial<Pick<BackupFile, "settings" | "plays" | "replays" | "links">>} parts
 * @returns {BackupFile}
 */
function envelope(kind, parts) {
    return { app: APP_ID, kind, version: BACKUP_VERSION, exportedAt: Date.now(), ...parts };
}

/**
 * Backup só das configurações (times, jogadores, tipos de lance) em JSON.
 * @param {Settings} settings
 * @returns {Blob}
 */
export function buildSettingsBackup(settings) {
    return jsonBlob(envelope("settings", { settings: portableSettings(settings) }));
}

/**
 * Backup só dos lances (estatísticas) em JSON. Grava os nomes atuais das configurações (ver resolvePlays) e os ids.
 * @param {Play[]} plays
 * @param {Settings} settings
 * @returns {Blob}
 */
export function buildPlaysBackup(plays, settings) {
    return jsonBlob(envelope("plays", { plays: resolvePlays(plays, settings) }));
}

/**
 * @param {string} mimeType
 * @returns {string}
 */
function mediaExtension(mimeType) {
    const match = MIME_EXTENSIONS.find(([fragment]) => mimeType.includes(fragment));
    return match ? match[1] : "bin";
}

/**
 * Metadados do vídeo para o backup.json, sem blob e sem miniatura; os nomes dos arquivos dentro do ZIP.
 * Sem blob (hasBlob false) o `file` é null.
 * @param {ReplaySummary} summary
 * @param {boolean} hasBlob
 * @returns {BackupReplayMeta}
 */
function toBackupMeta(summary, hasBlob) {
    const { thumbnail, play, ...rest } = summary;
    return {
        ...rest,
        hasLocalVideo: hasBlob,
        file: hasBlob ? `media/${summary.id}.${mediaExtension(summary.mimeType)}` : null,
        thumb: thumbnail ? `thumbs/${summary.id}.jpg` : null
    };
}

/**
 * Backup completo em ZIP (sem compressão): backup.json (lances com os nomes atuais e os ids, links públicos), media/<id>.<ext> e thumbs/<id>.jpg.
 * Vídeo sem blob e sem youtubeId fica de fora; vídeo só no YouTube entra com os metadados, a miniatura e sem arquivo de mídia.
 * Com includeMedia false não lê nem grava blob de mídia: só backup.json e as miniaturas (vídeos do YouTube).
 * options.links são os links públicos gravados; padrão: os links deste aparelho (loadLinks).
 * Propaga Error("archiveTooLarge") se não couber num ZIP.
 * @param {ReplaySummary[]} summaries
 * @param {Play[]} plays
 * @param {Settings} settings
 * @param {{ includeMedia?: boolean, links?: PublishedLink[] }} [options]
 * @returns {Promise<Blob>}
 */
export async function buildFullBackup(summaries, plays, settings, { includeMedia = true, links = loadLinks() } = {}) {
    /** @type {ZipEntry[]} */
    const mediaEntries = [];
    /** @type {BackupReplayMeta[]} */
    const replays = [];
    for (const summary of summaries) {
        const blob = includeMedia ? await getReplayBlob(summary.id) : null;
        if (blob === null && summary.youtubeId === null) {
            continue;
        }
        const thumbnail = await portableBlob(summary.thumbnail);
        const meta = toBackupMeta({ ...summary, thumbnail }, blob !== null);
        replays.push(meta);
        if (blob && meta.file) {
            mediaEntries.push({ name: meta.file, blob, lastModified: summary.createdAt });
        }
        if (thumbnail && meta.thumb) {
            mediaEntries.push({ name: meta.thumb, blob: thumbnail, lastModified: summary.createdAt });
        }
    }
    const backup = jsonBlob(envelope("full", { settings: portableSettings(settings), plays: resolvePlays(plays, settings), replays, links }));
    return createZip([{ name: BACKUP_ENTRY, blob: backup, lastModified: Date.now() }, ...mediaEntries]);
}

/**
 * Nome do arquivo de backup. Ex.: "replay-flash-config-2026-12-29.json".
 * @param {BackupKind} kind
 * @param {Date} [date]
 * @returns {string}
 */
export function backupFileName(kind, date = new Date()) {
    const pad = (/** @type {number} */ value) => String(value).padStart(2, "0");
    const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    const extension = kind === "full" ? "zip" : "json";
    return `${FILE_PREFIXES[kind]}-${day}.${extension}`;
}

/**
 * Ids dos vídeos que existem depois do backup: os já gravados no aparelho e os do próprio backup
 * (que são importados, ou já existiam).
 * @param {BackupContents} contents
 * @returns {Promise<Set<string>>}
 */
async function availableReplayIds(contents) {
    const ids = new Set((await listReplays()).map((summary) => summary.id));
    for (const item of contents.replays) {
        ids.add(item.summary.id);
    }
    return ids;
}

/**
 * replayId do lance do backup se o vídeo existir; senão mantém o replayId local (se válido); senão null.
 * @param {Play} play
 * @param {Play | undefined} local
 * @param {Set<string>} available
 * @returns {Play}
 */
function linkToAvailableReplay(play, local, available) {
    if (play.replayId !== null && available.has(play.replayId)) {
        return play;
    }
    const localId = local?.replayId ?? null;
    return { ...play, replayId: localId !== null && available.has(localId) ? localId : null };
}

/**
 * Junta os links do backup completo aos deste aparelho, ou troca a lista pela do backup (replace). Sem o campo links
 * no arquivo (backup antigo ou outro tipo) a lista não é tocada. Se o aparelho não grava (PublicationError "storage"),
 * não lança: devolve failed true para o resto do backup continuar importado.
 * @param {BackupContents} contents
 * @param {boolean} replace
 * @returns {{ links: number, failed: boolean }} links do backup que não existiam aqui e se a gravação falhou
 */
function importLinks(contents, replace) {
    const incoming = contents.links;
    if (contents.kind !== "full" || incoming === null) {
        return { links: 0, failed: false };
    }
    const local = loadLinks();
    const next = replace ? incoming : mergeLinks(local, incoming);
    try {
        saveLinks(next);
    } catch (error) {
        if (error instanceof PublicationError && error.code === "storage") {
            return { links: 0, failed: true };
        }
        throw error;
    }
    return { links: countNewLinks(local, incoming), failed: false };
}

/**
 * Links do backup que não existem neste aparelho, nem pelo id nem pelo fileId.
 * @param {PublishedLink[]} local
 * @param {PublishedLink[]} incoming
 * @returns {number}
 */
function countNewLinks(local, incoming) {
    return incoming.filter((link) => !local.some((item) => item.id === link.id || (link.fileId !== null && item.fileId === link.fileId))).length;
}

/**
 * Grava o backup. Ordem: vídeos primeiro (cada um com o seu lance, via importReplay); depois os lances do
 * histórico (sem vídeo no backup) por id, com replayId null quando o vídeo não existe no aparelho.
 * Vídeo já existente recebe o lance do backup (importReplay "linked"); vídeo existente sem lance no backup fica como está.
 * Links públicos (backup completo com o campo links): juntados pelo id ou pelo fileId (fica o de publishedAt mais
 * recente); com options.replaceLinks a lista vira a do backup. Backup sem o campo links não mexe na lista.
 * As configurações NÃO são gravadas aqui: quem chama aplica contents.settings via ctx.updateSettings.
 * options.settings não é usado aqui; existe só para a tela registrar a escolha.
 * @param {BackupContents} contents
 * @param {{ settings: boolean, replaceLinks?: boolean }} options
 * @returns {Promise<{ plays: number, replays: number, links: number, linksFailed: boolean }>} lances novos, vídeos importados (novos; vínculos não contam), links novos neste aparelho e se os links não couberam (linksFailed)
 */
export async function applyBackup(contents, options) {
    const localPlays = await listPlays();
    const localIds = new Set(localPlays.map((play) => play.id));
    const localById = new Map(localPlays.map((play) => [play.id, play]));
    const outcomes = [];
    for (const item of contents.replays) {
        outcomes.push(await importReplay(item.summary, item.blob, item.play));
    }
    const videoPlayIds = new Set(contents.replays.flatMap((item) => (item.play ? [item.play.id] : [])));
    const available = await availableReplayIds(contents);
    const historyPlays = contents.plays
        .filter((play) => !videoPlayIds.has(play.id))
        .map((play) => linkToAvailableReplay(play, localById.get(play.id), available));
    await upsertPlays(historyPlays);
    const writtenIds = [...videoPlayIds, ...historyPlays.map((play) => play.id)];
    const linkResult = importLinks(contents, options.replaceLinks === true);
    return {
        plays: new Set(writtenIds.filter((id) => !localIds.has(id))).size,
        replays: outcomes.filter((outcome) => outcome === "imported").length,
        links: linkResult.links,
        linksFailed: linkResult.failed
    };
}
