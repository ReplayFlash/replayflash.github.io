// @ts-check
import { buildPlay } from "./play-store.js";
import { importReplay } from "./replay-store.js";
import { createThumbnail } from "./thumbnail.js";

/** @typedef {import("./play-store.js").Play} Play */
/** @typedef {import("./play-store.js").PlayInput} PlayInput */
/** @typedef {import("./replay-store.js").ReplaySummary} ReplaySummary */

/**
 * Vídeo que um lance sem vídeo ganha: um arquivo do aparelho ou um link do YouTube já validado.
 * @typedef {{ kind: "file", file: Blob } | { kind: "youtube", youtubeId: string }} PlayVideo
 */

/**
 * Duração e dimensões do arquivo, lidas com um <video> temporário.
 * @typedef {{ durationMs: number, width: number, height: number }} VideoInfo
 */

/** Tempo máximo para o arquivo abrir (metadados). Passou disso, o aparelho não consegue ler o vídeo. */
const LOAD_TIMEOUT_MS = 10000;
/** Tempo máximo para o navegador revelar a duração depois de pular para o fim (webm do MediaRecorder). */
const DURATION_WAIT_MS = 3000;

/**
 * Espera os metadados do arquivo; "error" rejeita e, sem resposta em LOAD_TIMEOUT_MS, rejeita com mediaError. O `signal`
 * remove os listeners e o timer quando a leitura termina.
 * @param {HTMLVideoElement} video
 * @param {AbortSignal} signal
 * @returns {Promise<void>}
 */
function awaitMetadata(video, signal) {
    /** @type {Promise<void>} */
    const loaded = new Promise((resolve, reject) => {
        video.addEventListener("loadedmetadata", () => resolve(), { once: true, signal });
        video.addEventListener("error", () => reject(new Error("mediaError")), { once: true, signal });
    });
    /** @type {Promise<void>} */
    const timeout = new Promise((_, reject) => {
        const timer = setTimeout(() => reject(new Error("mediaError")), LOAD_TIMEOUT_MS);
        signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    });
    return Promise.race([loaded, timeout]);
}

/**
 * Espera a duração ficar finita (durationchange ou timeupdate); "error" rejeita.
 * @param {HTMLVideoElement} video
 * @param {AbortSignal} signal
 * @returns {Promise<void>}
 */
function awaitFiniteDuration(video, signal) {
    return new Promise((resolve, reject) => {
        const check = () => {
            if (Number.isFinite(video.duration)) {
                resolve();
            }
        };
        video.addEventListener("durationchange", check, { signal });
        video.addEventListener("timeupdate", check, { signal });
        video.addEventListener("error", () => reject(new Error("mediaError")), { once: true, signal });
        check();
    });
}

/**
 * Pausa de DURATION_WAIT_MS; o `signal` cancela o timer quando a leitura termina.
 * @param {AbortSignal} signal
 * @returns {Promise<void>}
 */
function durationTimeout(signal) {
    return new Promise((resolve) => {
        const timer = setTimeout(resolve, DURATION_WAIT_MS);
        signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    });
}

/**
 * Duração em segundos. Se vier Infinity (webm sem duração), pula para o fim e espera a duração ficar finita por até
 * DURATION_WAIT_MS; sem isso, devolve 0 (o replay fica sem duração, mas não falha).
 * @param {HTMLVideoElement} video
 * @param {AbortSignal} signal
 * @returns {Promise<number>}
 */
async function finiteDuration(video, signal) {
    if (Number.isFinite(video.duration)) {
        return video.duration;
    }
    video.currentTime = Number.MAX_SAFE_INTEGER;
    await Promise.race([awaitFiniteDuration(video, signal), durationTimeout(signal)]);
    return Number.isFinite(video.duration) ? video.duration : 0;
}

/**
 * Lê duração e dimensões do arquivo com um <video> temporário. Lança Error("mediaError") quando o aparelho não lê o
 * vídeo (evento error ou sem trilha de vídeo). Sempre libera o object URL, o elemento e os listeners.
 * @param {Blob} blob
 * @returns {Promise<VideoInfo>}
 */
async function readVideoInfo(blob) {
    const url = URL.createObjectURL(blob);
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    const controller = new AbortController();
    try {
        video.src = url;
        await awaitMetadata(video, controller.signal);
        const seconds = await finiteDuration(video, controller.signal);
        if (video.videoWidth === 0) {
            throw new Error("mediaError");
        }
        return { durationMs: Math.round(seconds * 1000), width: video.videoWidth, height: video.videoHeight };
    } finally {
        controller.abort();
        video.removeAttribute("src");
        video.load();
        URL.revokeObjectURL(url);
    }
}

/**
 * Dados do replay de um arquivo: duração, dimensões, tipo e miniatura. Lança Error("mediaError") se não for possível ler.
 * @param {Blob} file
 * @returns {Promise<{ blob: Blob, durationMs: number, width: number, height: number, mimeType: string, thumbnail: Blob | null, youtubeId: null }>}
 */
async function fileMedia(file) {
    const info = await readVideoInfo(file);
    const thumbnail = await createThumbnail(file);
    return { blob: file, ...info, mimeType: file.type || "video/mp4", thumbnail, youtubeId: null };
}

/**
 * Grava um vídeo novo com o seu lance numa única transação (importReplay). O lance sem vídeo que está sendo editado
 * (existing) mantém o id e a data dele: só passa a apontar para o replay, então não fica duplicado. Lance novo (existing
 * undefined) ganha um id novo. O replay recebe a data do lance (input.createdAt). Arquivo que não pode ser lido lança
 * Error("mediaError") antes de gravar qualquer coisa; link do YouTube grava só o replay, sem blob nem miniatura.
 * @param {PlayVideo} video
 * @param {PlayInput} input lance com a data escolhida no editor
 * @param {Play | undefined} existing lance sem vídeo a reaproveitar
 * @returns {Promise<ReplaySummary>}
 */
export async function saveVideoPlay(video, input, existing) {
    const id = crypto.randomUUID();
    const media = video.kind === "file" ? await fileMedia(video.file) : youtubeMedia(video.youtubeId);
    const play = buildPlay(input, id, existing);
    /** @type {ReplaySummary} */
    const summary = {
        id,
        kind: "video",
        createdAt: play.createdAt,
        durationMs: media.durationMs,
        targetDurationMs: media.durationMs,
        mimeType: media.mimeType,
        size: media.blob?.size ?? 0,
        width: media.width,
        height: media.height,
        thumbnail: media.thumbnail,
        play,
        youtubeId: media.youtubeId,
        hasLocalVideo: media.blob !== null
    };
    await importReplay(summary, media.blob, play);
    return summary;
}

/**
 * Mídia do link do YouTube: sem blob, sem miniatura e sem medidas (o vídeo fica só no YouTube).
 * @param {string} youtubeId
 * @returns {{ blob: null, durationMs: number, width: number, height: number, mimeType: string, thumbnail: null, youtubeId: string }}
 */
function youtubeMedia(youtubeId) {
    return { blob: null, durationMs: 0, width: 0, height: 0, mimeType: "", thumbnail: null, youtubeId };
}
