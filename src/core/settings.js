// @ts-check
import {
    DEFAULT_EMOJIS, DEFAULT_METRICS, DEFAULT_ROLE_EMOJIS, DEFAULT_SETTINGS, FLOATING_STYLES, FRAME_RATES, HIGH_FPS_MEMORY_BYTES, HIGH_FRAME_RATE, LIMITS, MAX_BEFORE_SECONDS_4K,
    MAX_METRICS_PER_SPORT, MAX_PLAYERS, MAX_TEAMS, METRIC_LABEL_MAX, RESOLUTIONS, SECOND_ROLES, SETTINGS_STORAGE_KEY, SPORTS,
    TEAM_NAME_MAX, THIRD_ROLES, ZOOM_MODES
} from "../config/constants.js";
import { bitrateForSize } from "./bitrate.js";
import { cleanName, newId, playerIdFor } from "./player-list.js";
import { metricLabel } from "./metric-labels.js";
import { normalizePlayerPhoto, normalizeTeamPhoto } from "./team-photo.js";

export { newId };

/**
 * @typedef {"480p" | "720p" | "1080p" | "2160p"} Resolution
 */

/**
 * "auto": zoom nativo da câmera, com troca para o recorte se ela ignorar; "digital": sempre recorte.
 * @typedef {"auto" | "digital"} ZoomPreference
 */

/**
 * @typedef {"generic" | "football" | "volleyball" | "basketball"} Sport
 */

/**
 * Segunda pessoa do lance: "none" não pergunta; "custom" usa o nome do próprio tipo de lance.
 * @typedef {"none" | "assist" | "pass" | "setter" | "fouled" | "custom"} SecondRole
 */

/**
 * Terceira pessoa do lance (ex.: goleiro que sofreu o gol): "none" não pergunta; "saved" é o goleiro que defendeu (só com o
 * resultado "Defesa do goleiro" no lance); "custom" usa thirdLabel.
 * @typedef {"none" | "conceded" | "saved" | "custom"} ThirdRole
 */

/**
 * Tipo de lance. label "" usa o nome padrão traduzido pelo id. secondLabel e thirdLabel são o nome do papel (vale para
 * qualquer papel diferente de "none"); "" usa o nome padrão traduzido do papel. secondEmoji e thirdEmoji são a figurinha
 * da 2ª e da 3ª pessoa ("" sem figurinha).
 * @typedef {{ id: string, label: string, askWho: boolean, second: SecondRole, secondLabel: string, third: ThirdRole, thirdLabel: string, emoji: string, secondEmoji: string, thirdEmoji: string }} MetricDef
 */

/**
 * Jogador do time: id fixo (os lances apontam para ele, então renomear não quebra o vínculo); active = jogando hoje.
 * Foto do jogador: link https ou data URL pequeno; "" sem foto. @typedef {{ id: string, name: string, active: boolean, photo: string }} Player
 */

/**
 * Time do esporte; active = jogando hoje. name "" mostra o nome padrão do time.
 * Foto: link https ou data URL pequeno (JPEG/WebP); "" sem foto. @typedef {{ id: string, name: string, sport: Sport, active: boolean, players: Player[], photo: string }} Team
 */

/**
 * @typedef {{
 *   beforeSeconds: number,
 *   afterSeconds: number,
 *   resolution: Resolution,
 *   frameRate: number,
 *   zoomMode: ZoomPreference,
 *   facingMode: "environment" | "user",
 *   engine: "auto" | "mediarecorder",
 *   audioEnabled: boolean,
 *   monitorAudio: boolean,
 *   videoDeviceId: string,
 *   audioDeviceId: string,
 *   previewFit: "cover" | "contain",
 *   floatingStyle: "window" | "bubble",
 *   autoRotate: boolean,
 *   keyboardEnabled: boolean,
 *   gamepadEnabled: boolean,
 *   mediaSessionEnabled: boolean,
 *   triggerTokens: string[],
 *   theme: "sap_horizon_dark" | "sap_horizon",
 *   sport: Sport,
 *   teams: Team[],
 *   metrics: Record<Sport, MetricDef[]>
 * }} Settings
 */

const DEFAULTS = /** @type {Settings} */ (/** @type {unknown} */ (DEFAULT_SETTINGS));
const SPORT_KEYS = /** @type {readonly Sport[]} */ (SPORTS);
const RESOLUTION_KEYS = /** @type {readonly Resolution[]} */ (["480p", "720p", "1080p", "2160p"]);
const FACING_MODES = /** @type {const} */ (["environment", "user"]);
const ENGINES = /** @type {const} */ (["auto", "mediarecorder"]);
const THEMES = /** @type {const} */ (["sap_horizon_dark", "sap_horizon"]);
const PREVIEW_FITS = /** @type {const} */ (["cover", "contain"]);
const ZOOM_MODE_KEYS = /** @type {readonly ZoomPreference[]} */ (ZOOM_MODES);
const FLOATING_STYLE_KEYS = /** @type {readonly ("window" | "bubble")[]} */ (FLOATING_STYLES);
/** Formato aceito para ids gravados de time e de jogador: 1 a 40 caracteres minúsculos, dígitos ou hífen. */
export const ID_PATTERN = /^[a-z0-9-]{1,40}$/;

/**
 * @param {unknown} value
 * @param {{ min: number, max: number }} range
 * @param {number} fallback
 * @returns {number}
 */
function clampNumber(value, range, fallback) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
        return fallback;
    }
    return Math.min(range.max, Math.max(range.min, Math.round(value)));
}

/**
 * @template T
 * @param {unknown} value
 * @param {readonly T[]} allowed
 * @param {T} fallback
 * @returns {T}
 */
function pickAllowed(value, allowed, fallback) {
    return allowed.find((option) => option === value) ?? fallback;
}

/**
 * @param {unknown} value
 * @param {boolean} fallback
 * @returns {boolean}
 */
function asBoolean(value, fallback) {
    return typeof value === "boolean" ? value : fallback;
}

/**
 * @param {unknown} value
 * @param {string} fallback
 * @returns {string}
 */
function asString(value, fallback) {
    return typeof value === "string" ? value : fallback;
}

/**
 * Texto aparado e com no máximo `max` caracteres (sem cortar emoji ao meio); não-texto vira "".
 * @param {unknown} value
 * @param {number} max
 * @returns {string}
 */
function cleanText(value, max) {
    if (typeof value !== "string") {
        return "";
    }
    return Array.from(value.trim()).slice(0, max).join("").trim();
}

/**
 * @param {unknown} value
 * @returns {string[]}
 */
function normalizeTokens(value) {
    if (!Array.isArray(value)) {
        return [...DEFAULTS.triggerTokens];
    }
    const tokens = value.filter((token) => typeof token === "string" && token.length > 0);
    return [...new Set(tokens)];
}

/**
 * Figurinha do tipo de lance: no máximo um caractere (grafema), sem espaços. Campo ausente vale a figurinha padrão do
 * id; "" gravado pelo usuário continua "" (sem figurinha).
 * @param {unknown} value
 * @param {string} id
 * @returns {string}
 */
export function normalizeEmoji(value, id) {
    return emojiOr(value, DEFAULT_EMOJIS[id] ?? "");
}

/**
 * Figurinha da 2ª ou 3ª pessoa: até um grafema. Campo ausente (config antiga) vale a figurinha padrão do papel; "" gravado
 * pelo usuário continua "" (sem figurinha).
 * @param {unknown} value
 * @param {string} role papel da pessoa, ex.: "assist", "conceded", "saved"
 * @returns {string}
 */
function normalizeRoleEmoji(value, role) {
    return emojiOr(value, DEFAULT_ROLE_EMOJIS[role] ?? "");
}

/**
 * Figurinha gravada: campo ausente vale o padrão dado; senão, o primeiro grafema do texto aparado.
 * @param {unknown} value
 * @param {string} fallback
 * @returns {string}
 */
function emojiOr(value, fallback) {
    if (value === undefined) {
        return fallback;
    }
    return firstGrapheme(typeof value === "string" ? value.trim() : "");
}

/**
 * Primeiro grafema do texto (um emoji com variação ou junção conta como um só).
 * @param {string} text
 * @returns {string}
 */
function firstGrapheme(text) {
    if (text === "") {
        return "";
    }
    if (typeof Intl.Segmenter !== "function") {
        return Array.from(text)[0] ?? "";
    }
    const [first] = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text);
    return first?.segment ?? "";
}

/**
 * @typedef {{ name: string, active: boolean, storedId: string, photo: string }} PlayerDraft
 */

/**
 * Jogador gravado sem id ainda: nome válido e o id guardado ("" quando não há um id válido).
 * @param {unknown} value
 * @returns {PlayerDraft | null}
 */
function normalizePlayer(value) {
    if (typeof value !== "object" || value === null) {
        return null;
    }
    const source = /** @type {Record<string, unknown>} */ (value);
    if (typeof source.name !== "string") {
        return null;
    }
    const name = cleanName(source.name);
    if (name.length === 0) {
        return null;
    }
    const storedId = typeof source.id === "string" && ID_PATTERN.test(source.id) ? source.id : "";
    return { name, active: asBoolean(source.active, true), storedId, photo: normalizePlayerPhoto(source.photo) };
}

/**
 * Jogadores válidos, sem nomes repetidos (sem diferenciar maiúsculas) e com no máximo MAX_PLAYERS; vale o primeiro.
 * @param {unknown} value
 * @returns {PlayerDraft[]}
 */
function validPlayerDrafts(value) {
    if (!Array.isArray(value)) {
        return [];
    }
    /** @type {Set<string>} */
    const seen = new Set();
    /** @type {PlayerDraft[]} */
    const players = [];
    for (const item of value) {
        const player = normalizePlayer(item);
        if (player === null || seen.has(player.name.toLowerCase())) {
            continue;
        }
        seen.add(player.name.toLowerCase());
        players.push(player);
        if (players.length >= MAX_PLAYERS) {
            break;
        }
    }
    return players;
}

/**
 * Dá id a cada jogador: o id gravado fica se for único no time; quem não tem (ou repetiu) recebe o id estável pelo nome.
 * @param {PlayerDraft[]} players
 * @param {string} teamId
 * @returns {Player[]}
 */
function withPlayerIds(players, teamId) {
    /** @type {Set<string>} */
    const taken = new Set();
    const storedIds = players.map((player) => {
        if (player.storedId === "" || taken.has(player.storedId)) {
            return "";
        }
        taken.add(player.storedId);
        return player.storedId;
    });
    return players.map((player, index) => {
        const id = storedIds[index] || playerIdFor(teamId, player.name, taken);
        taken.add(id);
        return { id, name: player.name, active: player.active, photo: player.photo };
    });
}

/**
 * Jogadores do time com id: válidos e sem nomes repetidos (ver validPlayerDrafts), cada um com id único no time.
 * @param {unknown} value
 * @param {string} teamId
 * @returns {Player[]}
 */
function normalizePlayers(value, teamId) {
    return withPlayerIds(validPlayerDrafts(value), teamId);
}

/**
 * @param {unknown} value
 * @returns {Team | null}
 */
function normalizeTeam(value) {
    if (typeof value !== "object" || value === null) {
        return null;
    }
    const source = /** @type {Record<string, unknown>} */ (value);
    const id = typeof source.id === "string" && ID_PATTERN.test(source.id) ? source.id : newId("t");
    return {
        id,
        name: cleanText(source.name, TEAM_NAME_MAX),
        sport: pickAllowed(source.sport, SPORT_KEYS, DEFAULTS.sport),
        active: asBoolean(source.active, true),
        players: normalizePlayers(source.players, id),
        photo: normalizeTeamPhoto(source.photo)
    };
}

/**
 * Times válidos com ids únicos e no máximo MAX_TEAMS; vale o primeiro.
 * @param {unknown} value
 * @returns {Team[]}
 */
function normalizeTeams(value) {
    if (!Array.isArray(value)) {
        return [];
    }
    /** @type {Set<string>} */
    const seen = new Set();
    /** @type {Team[]} */
    const teams = [];
    for (const item of value) {
        const team = normalizeTeam(item);
        if (team === null || seen.has(team.id)) {
            continue;
        }
        seen.add(team.id);
        teams.push(team);
        if (teams.length >= MAX_TEAMS) {
            break;
        }
    }
    return teams;
}

/**
 * Antes dos times, os jogadores ficavam numa lista só: viram o time padrão (sem nome, mostra o nome padrão).
 * @param {Record<string, unknown>} source
 * @param {Sport} sport
 * @returns {Team[]}
 */
function resolveTeams(source, sport) {
    if (Array.isArray(source.teams)) {
        return normalizeTeams(source.teams);
    }
    const players = normalizePlayers(source.players, "t-default");
    return players.length > 0 ? [{ id: "t-default", name: "", sport, active: true, players, photo: "" }] : [];
}

/**
 * Cópia do padrão de um esporte, para não compartilhar objetos com DEFAULT_METRICS.
 * @param {Sport} sport
 * @returns {MetricDef[]}
 */
function defaultMetricList(sport) {
    return DEFAULT_METRICS[sport].map((metric) => ({ ...metric }));
}

/**
 * Terceira pessoa. Só o "Gol" do futebol sem o campo (salvo antes dele existir) recebe "conceded"; qualquer
 * outro caso ausente ou inválido vira "none".
 * @param {Record<string, unknown>} source
 * @param {string} id
 * @param {Sport} sport
 * @returns {ThirdRole}
 */
function normalizeThird(source, id, sport) {
    if (source.third === undefined && sport === "football" && id === "goal") {
        return "conceded";
    }
    return pickAllowed(source.third, THIRD_ROLES, "none");
}

/**
 * @param {unknown} value
 * @param {Sport} sport
 * @returns {MetricDef | null}
 */
function normalizeMetric(value, sport) {
    if (typeof value !== "object" || value === null) {
        return null;
    }
    const source = /** @type {Record<string, unknown>} */ (value);
    const id = typeof source.id === "string" ? source.id : "";
    if (!ID_PATTERN.test(id)) {
        return null;
    }
    const second = pickAllowed(source.second, SECOND_ROLES, "none");
    const third = normalizeThird(source, id, sport);
    return {
        id,
        label: cleanText(source.label, METRIC_LABEL_MAX),
        askWho: asBoolean(source.askWho, true),
        second,
        secondLabel: second === "none" ? "" : cleanText(source.secondLabel, METRIC_LABEL_MAX),
        third,
        thirdLabel: third === "none" ? "" : cleanText(source.thirdLabel, METRIC_LABEL_MAX),
        emoji: normalizeEmoji(source.emoji, id),
        secondEmoji: normalizeRoleEmoji(source.secondEmoji, second),
        thirdEmoji: normalizeRoleEmoji(source.thirdEmoji, third)
    };
}

/**
 * Tipos de lance válidos de um esporte, sem ids repetidos e até MAX_METRICS_PER_SPORT; lista vazia vale o padrão.
 * @param {unknown} value
 * @param {Sport} sport
 * @returns {MetricDef[]}
 */
function normalizeMetricList(value, sport) {
    if (!Array.isArray(value)) {
        return defaultMetricList(sport);
    }
    /** @type {Set<string>} */
    const seen = new Set();
    /** @type {MetricDef[]} */
    const metrics = [];
    for (const item of value) {
        const metric = normalizeMetric(item, sport);
        if (metric === null || seen.has(metric.id)) {
            continue;
        }
        seen.add(metric.id);
        metrics.push(metric);
        if (metrics.length >= MAX_METRICS_PER_SPORT) {
            break;
        }
    }
    return metrics.length > 0 ? metrics : defaultMetricList(sport);
}

/**
 * Lista de tipos de lance de cada esporte; esporte ausente ou inválido recebe o padrão.
 * @param {unknown} value
 * @returns {Record<Sport, MetricDef[]>}
 */
function normalizeMetricsBySport(value) {
    /** @type {Record<string, unknown>} */
    const source = typeof value === "object" && value !== null ? /** @type {Record<string, unknown>} */ (value) : {};
    return /** @type {Record<Sport, MetricDef[]>} */ (Object.fromEntries(
        SPORT_KEYS.map((sport) => [sport, normalizeMetricList(source[sport], sport)])
    ));
}

/**
 * Segundos totais (antes + depois) que cabem no orçamento de memória do buffer em 120 fps.
 * @param {Resolution} resolution
 * @param {number} frameRate
 * @returns {number}
 */
function highFpsTotalSeconds(resolution, frameRate) {
    const { width, height } = RESOLUTIONS[resolution];
    const bitsPerSecond = bitrateForSize(width, height, frameRate);
    return Math.floor((HIGH_FPS_MEMORY_BYTES * 8) / bitsPerSecond);
}

/**
 * Limite do tempo antes do botão. 4K tem teto fixo. Em 120 fps o limite é por bytes: bitrate x (antes + depois)
 * precisa caber em HIGH_FPS_MEMORY_BYTES, então o tempo "depois" também desconta.
 * @param {Resolution} resolution
 * @param {number} [frameRate] fps pedido; ausente vale o padrão (30)
 * @param {number} [afterSeconds] tempo depois do botão; ausente vale 0
 * @returns {number}
 */
export function maxBeforeSeconds(resolution, frameRate = DEFAULTS.frameRate, afterSeconds = 0) {
    if (resolution === "2160p") {
        return MAX_BEFORE_SECONDS_4K;
    }
    if (frameRate < HIGH_FRAME_RATE) {
        return LIMITS.beforeSeconds.max;
    }
    const byMemory = highFpsTotalSeconds(resolution, frameRate) - afterSeconds;
    return Math.max(LIMITS.beforeSeconds.min, Math.min(LIMITS.beforeSeconds.max, byMemory));
}

/**
 * fps salvo válido; 4K não usa 120 fps (cai para 60).
 * @param {unknown} value
 * @param {Resolution} resolution
 * @returns {number}
 */
function allowedFrameRate(value, resolution) {
    const picked = pickAllowed(value, FRAME_RATES, DEFAULTS.frameRate);
    return resolution === "2160p" && picked >= HIGH_FRAME_RATE ? 60 : picked;
}

/**
 * @param {unknown} raw
 * @param {NavigatorLike} [nav] aparelho usado para decidir as resoluções permitidas
 * @returns {Settings}
 */
export function normalizeSettings(raw, nav = globalThis.navigator) {
    const source = typeof raw === "object" && raw !== null ? /** @type {Record<string, unknown>} */ (raw) : {};
    const resolution = allowedResolution(source.resolution, nav);
    const frameRate = allowedFrameRate(source.frameRate, resolution);
    const afterSeconds = clampNumber(source.afterSeconds, LIMITS.afterSeconds, DEFAULTS.afterSeconds);
    const beforeRange = { min: LIMITS.beforeSeconds.min, max: maxBeforeSeconds(resolution, frameRate, afterSeconds) };
    const sport = pickAllowed(source.sport, SPORT_KEYS, DEFAULTS.sport);
    return {
        beforeSeconds: clampNumber(source.beforeSeconds, beforeRange, DEFAULTS.beforeSeconds),
        afterSeconds,
        resolution,
        frameRate,
        zoomMode: pickAllowed(source.zoomMode, ZOOM_MODE_KEYS, DEFAULTS.zoomMode),
        facingMode: pickAllowed(source.facingMode, FACING_MODES, DEFAULTS.facingMode),
        engine: pickAllowed(source.engine, ENGINES, DEFAULTS.engine),
        audioEnabled: asBoolean(source.audioEnabled, DEFAULTS.audioEnabled),
        monitorAudio: asBoolean(source.monitorAudio, DEFAULTS.monitorAudio),
        videoDeviceId: asString(source.videoDeviceId, DEFAULTS.videoDeviceId),
        audioDeviceId: asString(source.audioDeviceId, DEFAULTS.audioDeviceId),
        previewFit: pickAllowed(source.previewFit, PREVIEW_FITS, DEFAULTS.previewFit),
        floatingStyle: pickAllowed(source.floatingStyle, FLOATING_STYLE_KEYS, DEFAULTS.floatingStyle),
        autoRotate: asBoolean(source.autoRotate, DEFAULTS.autoRotate),
        keyboardEnabled: asBoolean(source.keyboardEnabled, DEFAULTS.keyboardEnabled),
        gamepadEnabled: asBoolean(source.gamepadEnabled, DEFAULTS.gamepadEnabled),
        mediaSessionEnabled: asBoolean(source.mediaSessionEnabled, DEFAULTS.mediaSessionEnabled),
        triggerTokens: normalizeTokens(source.triggerTokens),
        theme: pickAllowed(source.theme, THEMES, DEFAULTS.theme),
        sport,
        teams: resolveTeams(source, sport),
        metrics: normalizeMetricsBySport(source.metrics)
    };
}

/**
 * Tipos de lance do esporte, na ordem dos chips.
 * @param {Settings} settings
 * @param {Sport} sport
 * @returns {MetricDef[]}
 */
export function metricsFor(settings, sport) {
    return settings.metrics[sport];
}

/**
 * Times cadastrados para o esporte, na ordem cadastrada.
 * @param {Settings} settings
 * @param {Sport} sport
 * @returns {Team[]}
 */
export function teamsFor(settings, sport) {
    return settings.teams.filter((team) => team.sport === sport);
}

/**
 * Times do esporte atual marcados como jogando hoje, na ordem cadastrada.
 * @param {Settings} settings
 * @returns {Team[]}
 */
export function playingTeams(settings) {
    return teamsFor(settings, settings.sport).filter((team) => team.active);
}

/**
 * Time padrão da 3ª pessoa: o primeiro que joga e não é o do autor (o adversário); "" quando não há outro time jogando.
 * @param {Team[]} playing
 * @param {string} authorTeamId
 * @returns {string}
 */
export function opponentTeamId(playing, authorTeamId) {
    return playing.find((team) => team.id !== authorTeamId)?.id ?? "";
}

/**
 * Nomes dos jogadores marcados como jogando hoje no time, na ordem cadastrada.
 * @param {Team} team
 * @returns {string[]}
 */
export function activePlayersOf(team) {
    return team.players.filter((player) => player.active).map((player) => player.name);
}

/**
 * Compara dois nomes ignorando espaços nas pontas e maiúsculas/minúsculas.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function sameName(a, b) {
    return a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
}

/**
 * Grafia cadastrada do nome em algum time do esporte (sem diferenciar maiúsculas). Se o nome não está em time nenhum,
 * devolve o nome limpo como foi digitado.
 * @param {Settings} settings
 * @param {Sport} sport
 * @param {string} name
 * @returns {string}
 */
export function registeredName(settings, sport, name) {
    const clean = cleanName(name);
    for (const team of teamsFor(settings, sport)) {
        const player = team.players.find((item) => sameName(item.name, clean));
        if (player) {
            return player.name;
        }
    }
    return clean;
}

/**
 * Cópia do mapa de tipos de lance com a lista nova para o esporte.
 * @param {Settings} settings
 * @param {Sport} sport
 * @param {MetricDef[]} list
 * @returns {Settings}
 */
function withMetricList(settings, sport, list) {
    return { ...settings, metrics: { ...settings.metrics, [sport]: list } };
}

/**
 * Tipo de lance do esporte pelo nome (sem diferenciar maiúsculas, cortado em METRIC_LABEL_MAX). Se já existe,
 * reaproveita e devolve as mesmas configurações; senão cadastra um tipo novo (pergunta quem fez, sem 2ª/3ª pessoa).
 * Limite de tipos atingido: metric null e configurações inalteradas.
 * @param {Settings} settings
 * @param {Sport} sport
 * @param {string} name
 * @returns {{ settings: Settings, metric: MetricDef | null }}
 */
export function withMetric(settings, sport, name) {
    const label = Array.from(name).slice(0, METRIC_LABEL_MAX).join("");
    const list = metricsFor(settings, sport);
    const existing = list.find((def) => sameName(metricLabel(def), label));
    if (existing) {
        return { settings, metric: existing };
    }
    if (list.length >= MAX_METRICS_PER_SPORT) {
        return { settings, metric: null };
    }
    /** @type {MetricDef} */
    const metric = {
        id: newId("m"), label, askWho: true, second: "none", secondLabel: "", third: "none", thirdLabel: "", emoji: "", secondEmoji: "", thirdEmoji: ""
    };
    return { settings: withMetricList(settings, sport, [...list, metric]), metric };
}

/**
 * Time com o nome como jogador ativo; se já existe (sem diferenciar maiúsculas), reaproveita e ativa.
 * @param {Team} team
 * @param {string} name
 * @returns {Team}
 */
function addActivePlayer(team, name) {
    if (!team.players.some((player) => sameName(player.name, name))) {
        const id = playerIdFor(team.id, name, new Set(team.players.map((player) => player.id)));
        return { ...team, players: [...team.players, { id, name, active: true, photo: "" }] };
    }
    return { ...team, players: team.players.map((player) => (sameName(player.name, name) ? { ...player, active: true } : player)) };
}

/**
 * Cadastra o nome como jogador ativo do time indicado (que passa a jogar hoje). Sem o time (teamId "" ou não
 * encontrado), usa o primeiro time do esporte; sem nenhum, cria o time padrão do esporte.
 * Limite de times ou jogadores atingido: teamId null e configurações inalteradas.
 * @param {Settings} settings
 * @param {Sport} sport
 * @param {string} teamId
 * @param {string} name
 * @returns {{ settings: Settings, teamId: string | null }}
 */
export function withPlayer(settings, sport, teamId, name) {
    const sportTeams = teamsFor(settings, sport);
    const existing = sportTeams.find((team) => team.id === teamId) ?? sportTeams[0] ?? null;
    const base = existing ?? { id: newId("t"), name: "", sport, active: true, players: [], photo: "" };
    const full = base.players.length >= MAX_PLAYERS && !base.players.some((player) => sameName(player.name, name));
    if (full || (existing === null && settings.teams.length >= MAX_TEAMS)) {
        return { settings, teamId: null };
    }
    const next = { ...addActivePlayer(base, name), active: true };
    const teams = existing ? settings.teams.map((team) => (team.id === next.id ? next : team)) : [...settings.teams, next];
    return { settings: { ...settings, teams }, teamId: next.id };
}

/**
 * A barra de anotação aparece só com esporte escolhido ou jogadores ativos (no genérico sem jogadores, nada muda).
 * @param {Settings} settings
 * @returns {boolean}
 */
export function wantsTagBar(settings) {
    return settings.sport !== "generic" || playingTeams(settings).some((team) => activePlayersOf(team).length > 0);
}

/**
 * Subconjunto do Navigator usado na detecção; o `navigator` real satisfaz este tipo.
 * @typedef {{ userAgent?: string, platform?: string, maxTouchPoints?: number, deviceMemory?: number,
 *   hardwareConcurrency?: number, userAgentData?: { platform?: string } }} NavigatorLike
 */

const ANDROID_MIN_MEMORY_GB = 4;
const ANDROID_MIN_CORES = 6;

/**
 * Android só fica em 1080p com memória e núcleos suficientes; sem `deviceMemory` vale só a contagem de núcleos.
 * @param {NavigatorLike} nav
 * @returns {boolean}
 */
function isCapableAndroid(nav) {
    const enoughCores = (nav.hardwareConcurrency ?? 0) >= ANDROID_MIN_CORES;
    if (nav.deviceMemory === undefined) {
        return enoughCores;
    }
    return enoughCores && nav.deviceMemory >= ANDROID_MIN_MEMORY_GB;
}

/**
 * Android pelo userAgentData quando existe; senão pelo texto da user agent.
 * @param {NavigatorLike} nav
 * @returns {boolean}
 */
function isAndroid(nav) {
    const platform = nav.userAgentData?.platform;
    if (platform) {
        return platform === "Android";
    }
    return /Android/.test(nav.userAgent ?? "");
}

/**
 * iPhone, iPod e iPad (iPadOS também se identifica como Mac com toque). Nesses aparelhos o navegador não codifica 4K em tempo real.
 * @param {NavigatorLike} nav
 * @returns {boolean}
 */
export function isAppleMobileDevice(nav) {
    const appleAgent = /iPad|iPhone|iPod/.test(nav.userAgent ?? "");
    return appleAgent || (nav.platform === "MacIntel" && (nav.maxTouchPoints ?? 0) > 1);
}

/**
 * Resoluções oferecidas no aparelho: iPhone/iPad não oferecem 2160p.
 * @param {NavigatorLike} [nav]
 * @returns {Resolution[]}
 */
export function availableResolutions(nav = globalThis.navigator) {
    return isAppleMobileDevice(nav) ? RESOLUTION_KEYS.filter((key) => key !== "2160p") : [...RESOLUTION_KEYS];
}

/**
 * Resolução salva se o aparelho a oferece; senão (ex.: 4K vindo de backup ou de antes do ajuste) vale 1080p.
 * @param {unknown} value
 * @param {NavigatorLike} nav
 * @returns {Resolution}
 */
function allowedResolution(value, nav) {
    const picked = pickAllowed(value, RESOLUTION_KEYS, DEFAULTS.resolution);
    return availableResolutions(nav).includes(picked) ? picked : "1080p";
}

/**
 * Resolução do primeiro uso. iOS/iPadOS e desktop começam em 1080p; Android só em 1080p com hardware suficiente, senão 720p.
 * @param {NavigatorLike} [nav]
 * @returns {Resolution}
 */
export function detectDefaultResolution(nav = globalThis.navigator) {
    if (isAndroid(nav)) {
        return isCapableAndroid(nav) ? "1080p" : "720p";
    }
    return "1080p";
}

/**
 * Configurações do primeiro uso (nada salvo): padrão, com a resolução detectada no aparelho.
 * @returns {Settings}
 */
function firstUseSettings() {
    return normalizeSettings({ resolution: detectDefaultResolution() });
}

/**
 * @returns {Settings}
 */
export function loadSettings() {
    try {
        const stored = localStorage.getItem(SETTINGS_STORAGE_KEY);
        return stored === null ? firstUseSettings() : normalizeSettings(JSON.parse(stored));
    } catch {
        return firstUseSettings();
    }
}

/**
 * Grava as configurações. Sem espaço no armazenamento (ou erro de gravação) não quebra: devolve saved false e as
 * configurações normalizadas, que seguem valendo nesta sessão.
 * @param {Settings} settings
 * @returns {{ settings: Settings, saved: boolean }}
 */
export function saveSettings(settings) {
    const normalized = normalizeSettings(settings);
    try {
        localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
        return { settings: normalized, saved: true };
    } catch {
        return { settings: normalized, saved: false };
    }
}
