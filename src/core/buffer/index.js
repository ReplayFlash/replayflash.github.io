// @ts-check
import { H264_CODECS_HD, WebCodecsReplayBuffer, isCodecSupported } from "./webcodecs-buffer.js";
import { isAudioCaptureSupported } from "./audio-source.js";
import { RecorderReplayBuffer } from "./recorder-buffer.js";

/** @typedef {import("./types.js").ReplayBuffer} ReplayBuffer */
/** @typedef {import("./types.js").BufferOptions} BufferOptions */

const PROBE_WIDTH = 1280;
const PROBE_HEIGHT = 720;
const PROBE_BITRATE = 4_000_000;
const PROBE_FRAME_RATE = 30;

/**
 * Sonda se o navegador cria VideoFrame a partir de canvas (nem todos os aparelhos aceitam).
 * @returns {boolean}
 */
function canCreateVideoFrameFromCanvas() {
    try {
        const canvas = document.createElement("canvas");
        canvas.width = 2;
        canvas.height = 2;
        const context = canvas.getContext("2d", { alpha: false, desynchronized: true });
        if (!context) {
            return false;
        }
        context.fillStyle = "#000";
        context.fillRect(0, 0, 2, 2);
        const frame = new VideoFrame(canvas, { timestamp: 0 });
        frame.close();
        return true;
    } catch {
        return false;
    }
}

/**
 * @returns {Promise<boolean>}
 */
export async function isWebCodecsSupported() {
    if (typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined") {
        return false;
    }
    if (!canCreateVideoFrameFromCanvas()) {
        return false;
    }
    for (const codec of H264_CODECS_HD) {
        if (await isCodecSupported(codec, PROBE_WIDTH, PROBE_HEIGHT, PROBE_BITRATE, PROBE_FRAME_RATE)) {
            return true;
        }
    }
    return false;
}

/**
 * WebCodecs grava áudio por MediaStreamTrackProcessor ou, sem ele, por AudioWorklet + AudioEncoder (ex.: Safari).
 * Se nenhum dos dois estiver disponível o clipe sairia mudo, então usa MediaRecorder. Falha ao iniciar o AudioWorklet
 * também cai para MediaRecorder (ver createAndStartReplayBuffer).
 * @param {MediaStream} stream
 * @param {"auto" | "mediarecorder"} engine
 * @returns {Promise<boolean>}
 */
async function shouldUseWebCodecs(stream, engine) {
    if (engine !== "auto" || !(await isWebCodecsSupported())) {
        return false;
    }
    return stream.getAudioTracks().length === 0 || isAudioCaptureSupported();
}

/**
 * Escolhe o motor e já inicia o buffer; se WebCodecs falhar ao iniciar, cai para MediaRecorder.
 * @param {MediaStream} stream
 * @param {BufferOptions & { engine: "auto" | "mediarecorder" }} options
 * @returns {Promise<ReplayBuffer>}
 */
export async function createAndStartReplayBuffer(stream, options) {
    if (await shouldUseWebCodecs(stream, options.engine)) {
        const webcodecs = new WebCodecsReplayBuffer(stream, options);
        try {
            await webcodecs.start();
            return webcodecs;
        } catch {
            await webcodecs.stop();
        }
    }
    const recorder = new RecorderReplayBuffer(stream, options);
    await recorder.start();
    return recorder;
}
