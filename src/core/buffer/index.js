// @ts-check
import { H264_CODECS, WebCodecsReplayBuffer, isAudioTrackProcessorSupported, isCodecSupported } from "./webcodecs-buffer.js";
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
    for (const codec of H264_CODECS) {
        if (await isCodecSupported(codec, PROBE_WIDTH, PROBE_HEIGHT, PROBE_BITRATE, PROBE_FRAME_RATE)) {
            return true;
        }
    }
    return false;
}

/**
 * WebCodecs só grava áudio onde existe MediaStreamTrackProcessor; sem ele o clipe sairia mudo, então usa MediaRecorder.
 * @param {MediaStream} stream
 * @param {"auto" | "mediarecorder"} engine
 * @returns {Promise<boolean>}
 */
async function shouldUseWebCodecs(stream, engine) {
    if (engine !== "auto" || !(await isWebCodecsSupported())) {
        return false;
    }
    return stream.getAudioTracks().length === 0 || isAudioTrackProcessorSupported();
}

/**
 * Escolhe o motor e devolve o buffer sem iniciá-lo.
 * @param {MediaStream} stream
 * @param {BufferOptions & { engine: "auto" | "mediarecorder" }} options
 * @returns {Promise<ReplayBuffer>}
 */
export async function createReplayBuffer(stream, options) {
    if (await shouldUseWebCodecs(stream, options.engine)) {
        return new WebCodecsReplayBuffer(stream, options);
    }
    return new RecorderReplayBuffer(stream, options);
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
