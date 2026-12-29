// @ts-check
import {
    DEFAULT_SETTINGS, FRAME_RATES, LIMITS, MAX_BEFORE_SECONDS_4K, MAX_PLAYERS, SETTINGS_STORAGE_KEY, SPORTS
} from "../config/constants.js";
import { cleanName } from "./player-list.js";

/**
 * @typedef {"480p" | "720p" | "1080p" | "2160p"} Resolution
 */

/**
 * @typedef {"generic" | "football" | "volleyball" | "basketball"} Sport
 */

/**
 * @typedef {{ name: string, active: boolean }} Player
 */

/**
 * @typedef {{
 *   beforeSeconds: number,
 *   afterSeconds: number,
 *   resolution: Resolution,
 *   frameRate: number,
 *   facingMode: "environment" | "user",
 *   engine: "auto" | "mediarecorder",
 *   audioEnabled: boolean,
 *   monitorAudio: boolean,
 *   videoDeviceId: string,
 *   audioDeviceId: string,
 *   previewFit: "cover" | "contain",
 *   autoRotate: boolean,
 *   keyboardEnabled: boolean,
 *   gamepadEnabled: boolean,
 *   mediaSessionEnabled: boolean,
 *   triggerTokens: string[],
 *   theme: "sap_horizon_dark" | "sap_horizon",
 *   sport: Sport,
 *   players: Player[]
 * }} Settings
 */

const DEFAULTS = /** @type {Settings} */ (/** @type {unknown} */ (DEFAULT_SETTINGS));
const SPORT_KEYS = /** @type {readonly Sport[]} */ (SPORTS);
const RESOLUTION_KEYS = /** @type {readonly Resolution[]} */ (["480p", "720p", "1080p", "2160p"]);
const FACING_MODES = /** @type {const} */ (["environment", "user"]);
const ENGINES = /** @type {const} */ (["auto", "mediarecorder"]);
const THEMES = /** @type {const} */ (["sap_horizon_dark", "sap_horizon"]);
const PREVIEW_FITS = /** @type {const} */ (["cover", "contain"]);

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
 * @param {unknown} value
 * @returns {Player | null}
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
    return { name, active: asBoolean(source.active, true) };
}

/**
 * Jogadores válidos, sem nomes repetidos (sem diferenciar maiúsculas) e com no máximo MAX_PLAYERS; vale o primeiro.
 * @param {unknown} value
 * @returns {Player[]}
 */
function normalizePlayers(value) {
    if (!Array.isArray(value)) {
        return [];
    }
    /** @type {Set<string>} */
    const seen = new Set();
    /** @type {Player[]} */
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
 * Limite do tempo antes do botão; em 4K é menor para não estourar a memória do buffer.
 * @param {Resolution} resolution
 * @returns {number}
 */
export function maxBeforeSeconds(resolution) {
    return resolution === "2160p" ? MAX_BEFORE_SECONDS_4K : LIMITS.beforeSeconds.max;
}

/**
 * @param {unknown} raw
 * @returns {Settings}
 */
export function normalizeSettings(raw) {
    const source = typeof raw === "object" && raw !== null ? /** @type {Record<string, unknown>} */ (raw) : {};
    const resolution = pickAllowed(source.resolution, RESOLUTION_KEYS, DEFAULTS.resolution);
    const beforeRange = { min: LIMITS.beforeSeconds.min, max: maxBeforeSeconds(resolution) };
    return {
        beforeSeconds: clampNumber(source.beforeSeconds, beforeRange, DEFAULTS.beforeSeconds),
        afterSeconds: clampNumber(source.afterSeconds, LIMITS.afterSeconds, DEFAULTS.afterSeconds),
        resolution,
        frameRate: pickAllowed(source.frameRate, FRAME_RATES, DEFAULTS.frameRate),
        facingMode: pickAllowed(source.facingMode, FACING_MODES, DEFAULTS.facingMode),
        engine: pickAllowed(source.engine, ENGINES, DEFAULTS.engine),
        audioEnabled: asBoolean(source.audioEnabled, DEFAULTS.audioEnabled),
        monitorAudio: asBoolean(source.monitorAudio, DEFAULTS.monitorAudio),
        videoDeviceId: asString(source.videoDeviceId, DEFAULTS.videoDeviceId),
        audioDeviceId: asString(source.audioDeviceId, DEFAULTS.audioDeviceId),
        previewFit: pickAllowed(source.previewFit, PREVIEW_FITS, DEFAULTS.previewFit),
        autoRotate: asBoolean(source.autoRotate, DEFAULTS.autoRotate),
        keyboardEnabled: asBoolean(source.keyboardEnabled, DEFAULTS.keyboardEnabled),
        gamepadEnabled: asBoolean(source.gamepadEnabled, DEFAULTS.gamepadEnabled),
        mediaSessionEnabled: asBoolean(source.mediaSessionEnabled, DEFAULTS.mediaSessionEnabled),
        triggerTokens: normalizeTokens(source.triggerTokens),
        theme: pickAllowed(source.theme, THEMES, DEFAULTS.theme),
        sport: pickAllowed(source.sport, SPORT_KEYS, DEFAULTS.sport),
        players: normalizePlayers(source.players)
    };
}

/**
 * Nomes dos jogadores marcados como jogando hoje, na ordem cadastrada.
 * @param {Settings} settings
 * @returns {string[]}
 */
export function activePlayers(settings) {
    return settings.players.filter((player) => player.active).map((player) => player.name);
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
 * @param {Settings} settings
 * @returns {Settings}
 */
export function saveSettings(settings) {
    const normalized = normalizeSettings(settings);
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
    return normalized;
}
