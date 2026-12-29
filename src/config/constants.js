// @ts-check

/** @typedef {import("../core/settings.js").Settings} Settings */
/** @typedef {{ codec: string, muxCodec: "aac" | "opus" }} AudioCodecOption */

export const DEFAULT_SETTINGS = Object.freeze({
    beforeSeconds: 30,           // segundos antes do botão
    afterSeconds: 2,             // segundos depois do botão
    resolution: "720p",          // chave de RESOLUTIONS
    frameRate: 30,               // 30 | 60
    facingMode: "environment",   // "environment" | "user"
    engine: "auto",              // "auto" | "mediarecorder"
    audioEnabled: true,          // microfone gravado junto com o vídeo
    monitorAudio: false,         // microfone tocado no alto-falante durante a prévia (eco se ativado)
    videoDeviceId: "",           // "" = automático pelo facingMode
    audioDeviceId: "",           // "" = microfone padrão
    previewFit: "cover",         // "cover" | "contain" (enquadramento da prévia)
    keyboardEnabled: true,
    gamepadEnabled: true,
    mediaSessionEnabled: false,
    triggerTokens: ["key:Space", "key:Enter", "key:NumpadEnter", "key:PageDown", "key:PageUp", "key:ArrowRight",
        "key:ArrowDown", "key:MediaPlayPause", "key:AudioVolumeUp", "gamepad:any"],
    theme: "sap_horizon_dark"    // "sap_horizon_dark" | "sap_horizon"
});
export const LIMITS = Object.freeze({ beforeSeconds: { min: 5, max: 120 }, afterSeconds: { min: 0, max: 15 } });
export const MAX_BEFORE_SECONDS_4K = 60;
export const DIGITAL_ZOOM_MAX = 4;
export const ZOOM_STEP = 0.1;
export const NATIVE_ZOOM_CAP = 10;
export const RESOLUTIONS = Object.freeze({
    "480p": { width: 854, height: 480, bitrate: 1_500_000 },
    "720p": { width: 1280, height: 720, bitrate: 4_000_000 },
    "1080p": { width: 1920, height: 1080, bitrate: 8_000_000 },
    "2160p": { width: 3840, height: 2160, bitrate: 20_000_000 }
});
export const FRAME_RATES = Object.freeze([30, 60]);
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
export const SETTINGS_STORAGE_KEY = "replay-flash.settings";
export const DB_NAME = "replay-flash";
export const DB_VERSION = 2;
export const STORE_REPLAYS = "replays";
export const STORE_REPLAY_BLOBS = "replay-blobs";
