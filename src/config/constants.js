// @ts-check

/** @typedef {import("../core/settings.js").Settings} Settings */
/** @typedef {import("../core/settings.js").MetricDef} MetricDef */
/** @typedef {import("../core/settings.js").SecondRole} SecondRole */
/** @typedef {import("../core/settings.js").ThirdRole} ThirdRole */
/** @typedef {import("../core/settings.js").Sport} Sport */
/** @typedef {{ codec: string, muxCodec: "aac" | "opus" }} AudioCodecOption */

export const DEFAULT_SETTINGS = Object.freeze({
    beforeSeconds: 30,           // segundos antes do botão
    afterSeconds: 2,             // segundos depois do botão
    resolution: "720p",          // chave de RESOLUTIONS
    frameRate: 30,               // 30 | 60 | 120 (120 só se a câmera informar)
    zoomMode: "auto",            // "auto" | "digital" (recorte; "auto" troca para ele se o zoom nativo for ignorado)
    facingMode: "environment",   // "environment" | "user"
    engine: "auto",              // "auto" | "mediarecorder"
    audioEnabled: true,          // microfone gravado junto com o vídeo
    monitorAudio: false,         // microfone tocado no alto-falante durante a prévia (eco se ativado)
    videoDeviceId: "",           // "" = automático pelo facingMode
    audioDeviceId: "",           // "" = microfone padrão
    previewFit: "cover",         // "cover" | "contain" (enquadramento da prévia)
    floatingStyle: "window",     // "window" | "bubble": botão flutuante fora da câmera (mini janela ao vivo ou bolinha)
    autoRotate: true,            // corrige a orientação dos vídeos, fotos e miniatura pelo sensor (trava de rotação)
    keyboardEnabled: true,
    gamepadEnabled: true,
    mediaSessionEnabled: false,
    triggerTokens: ["key:Space", "key:Enter", "key:NumpadEnter", "key:PageDown", "key:PageUp", "key:ArrowRight",
        "key:ArrowDown", "key:MediaPlayPause", "key:AudioVolumeUp", "gamepad:any"],
    theme: "sap_horizon_dark",   // "sap_horizon_dark" | "sap_horizon"
    sport: "generic",            // chave de SPORTS (tipos de lance da anotação)
    teams: [],                   // Team[]: times com jogadores (ativos = jogando hoje)
    metrics: {}                  // Record<Sport, MetricDef[]>: vazio = padrão de DEFAULT_METRICS
});
export const LIMITS = Object.freeze({ beforeSeconds: { min: 5, max: 120 }, afterSeconds: { min: 0, max: 15 } });
export const MAX_BEFORE_SECONDS_4K = 60;
export const HIGH_FPS_MEMORY_BYTES = 150 * 1024 * 1024;
export const HIGH_FRAME_RATE = 120;
export const ZOOM_MODES = Object.freeze(["auto", "digital"]);
export const FLOATING_STYLES = Object.freeze(["window", "bubble"]);
export const DIGITAL_ZOOM_MAX = 4;
export const ZOOM_STEP = 0.1;
export const NATIVE_ZOOM_CAP = 10;
export const RESOLUTIONS = Object.freeze({
    "480p": { width: 854, height: 480, bitrate: 2_500_000 },
    "720p": { width: 1280, height: 720, bitrate: 6_000_000 },
    "1080p": { width: 1920, height: 1080, bitrate: 12_000_000 },
    "2160p": { width: 3840, height: 2160, bitrate: 20_000_000 }
});
export const FRAME_RATES = Object.freeze([30, 60, 120]);
export const TRIGGER_COOLDOWN_MS = 1500;
export const LEARN_TIMEOUT_MS = 10000;
export const PROBE_TIMEOUT_MS = 60000;
export const KEYFRAME_INTERVAL_US = 500_000;
export const BUFFER_MARGIN_SECONDS = 2;
export const RECORDER_SEGMENT_SECONDS = 10;
export const RECORDER_MAX_CONCURRENT = 3;
export const AUDIO_BITRATE = 128_000;
/** @type {readonly AudioCodecOption[]} */
export const AUDIO_CODECS = Object.freeze([
    { codec: "mp4a.40.2", muxCodec: "aac" },
    { codec: "opus", muxCodec: "opus" }
]);
export const SPORTS = Object.freeze(["generic", "football", "volleyball", "basketball"]);
/** @type {readonly SecondRole[]} */
export const SECOND_ROLES = Object.freeze(["none", "assist", "pass", "setter", "fouled", "custom"]);
/** @type {readonly ThirdRole[]} */
export const THIRD_ROLES = Object.freeze(["none", "conceded", "saved", "custom"]);
/** @type {Readonly<Record<string, string>>} Figurinha padrão por id de tipo de lance (ids sem figurinha ficam sem emoji). */
export const DEFAULT_EMOJIS = Object.freeze({
    goal: "⚽", save: "🧤", chance: "🎯", foul: "🟨", missed: "😩", other: "⭐", highlight: "⭐",
    attack: "🏐", ace: "🚀", block: "🧱", basket: "🏀"
});
/** @type {Readonly<Record<string, string>>} Figurinha padrão da 2ª e da 3ª pessoa por papel (papel sem figurinha fica vazio). */
export const DEFAULT_ROLE_EMOJIS = Object.freeze({ assist: "🅰️", conceded: "🥅", saved: "🧤" });
/**
 * @param {string} id
 * @param {SecondRole} [second]
 * @param {ThirdRole} [third]
 * @returns {MetricDef}
 */
function defaultMetric(id, second = "none", third = "none") {
    return Object.freeze({
        id, label: "", askWho: true, second, secondLabel: "", third, thirdLabel: "", emoji: DEFAULT_EMOJIS[id] ?? "",
        secondEmoji: DEFAULT_ROLE_EMOJIS[second] ?? "", thirdEmoji: DEFAULT_ROLE_EMOJIS[third] ?? ""
    });
}
/** @type {Readonly<Record<Sport, readonly MetricDef[]>>} */
export const DEFAULT_METRICS = Object.freeze({
    generic: Object.freeze([defaultMetric("highlight"), defaultMetric("other")]),
    football: Object.freeze([
        defaultMetric("goal", "assist", "conceded"), defaultMetric("save"), defaultMetric("missed", "none", "saved"),
        defaultMetric("chance", "pass"),
        defaultMetric("foul", "fouled"), defaultMetric("other")
    ]),
    volleyball: Object.freeze([
        defaultMetric("attack", "setter"), defaultMetric("ace"), defaultMetric("block"),
        defaultMetric("dig"), defaultMetric("other")
    ]),
    basketball: Object.freeze([
        defaultMetric("basket", "assist"), defaultMetric("three", "assist"), defaultMetric("block"),
        defaultMetric("steal"), defaultMetric("other")
    ])
});
export const MAX_TEAMS = 20;
export const MAX_METRICS_PER_SPORT = 15;
export const METRIC_LABEL_MAX = 30;
export const TEAM_NAME_MAX = 30;
export const MAX_PLAYERS = 60;
export const PLAYER_NAME_MAX = 40;
export const SHARE_PART_MAX_BYTES = 150 * 1024 * 1024;
export const SHARE_PART_MAX_FILES = 10;
export const TAG_BAR_TIMEOUT_MS = 10000;
export const SETTINGS_STORAGE_KEY = "replay-flash.settings";
export const BUBBLE_POSITION_KEY = "replay-flash.bubble";
export const DB_NAME = "replay-flash";
export const DB_VERSION = 3;
export const STORE_REPLAYS = "replays";
export const STORE_REPLAY_BLOBS = "replay-blobs";
export const STORE_PLAYS = "plays";
