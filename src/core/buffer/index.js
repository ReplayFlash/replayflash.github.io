// @ts-check
import { H264_CODECS, WebCodecsReplayBuffer, isCodecSupported } from "./webcodecs-buffer.js";
import { RecorderReplayBuffer } from "./recorder-buffer.js";

/** @typedef {import("./types.js").ReplayBuffer} ReplayBuffer */
/** @typedef {import("./types.js").BufferOptions} BufferOptions */

const PROBE_WIDTH = 1280;
const PROBE_HEIGHT = 720;
const PROBE_BITRATE = 4_000_000;
const PROBE_FRAME_RATE = 30;

/**
 * @returns {Promise<boolean>}
 */
export async function isWebCodecsSupported() {
    if (typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined") {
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
 * Escolhe o motor e devolve o buffer sem iniciá-lo.
 * @param {MediaStream} stream
 * @param {BufferOptions & { engine: "auto" | "mediarecorder" }} options
 * @returns {Promise<ReplayBuffer>}
 */
export async function createReplayBuffer(stream, options) {
    if (options.engine === "auto" && await isWebCodecsSupported()) {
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
    if (options.engine === "auto" && await isWebCodecsSupported()) {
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
