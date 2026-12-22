// @ts-check
import { ArrayBufferTarget, Muxer } from "mp4-muxer";
import { BUFFER_MARGIN_SECONDS, KEYFRAME_INTERVAL_US, RESOLUTIONS } from "../../config/constants.js";

/** @typedef {import("./types.js").ReplayClip} ReplayClip */
/** @typedef {import("./types.js").BufferOptions} BufferOptions */
/** @typedef {{ type: "key" | "delta", timestamp: number, duration: number, data: Uint8Array }} StoredChunk */

/**
 * Codecs H.264 (AVC) testados em ordem de preferência; o primeiro suportado pelo aparelho é usado.
 */
export const H264_CODECS = Object.freeze(["avc1.64002a", "avc1.640028", "avc1.4d0028", "avc1.42e028", "avc1.42e01f"]);

const HAVE_CURRENT_DATA = 2;
const MAX_ENCODE_QUEUE_SIZE = 2;
const US_PER_SECOND = 1_000_000;
const METADATA_TIMEOUT_MS = 3000;

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Aguarda as dimensões do vídeo (loadedmetadata); sem elas o encoder não pode ser configurado.
 * @param {HTMLVideoElement} video
 * @returns {Promise<void>}
 */
function waitForMetadata(video) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("unsupported")), METADATA_TIMEOUT_MS);
        video.addEventListener("loadedmetadata", () => {
            clearTimeout(timer);
            resolve();
        }, { once: true });
    });
}

/**
 * @template T
 * @param {T[]} items
 * @param {(item: T) => boolean} predicate
 * @returns {number}
 */
function lastIndexWhere(items, predicate) {
    for (let i = items.length - 1; i >= 0; i--) {
        if (predicate(items[i])) {
            return i;
        }
    }
    return -1;
}

/**
 * Verifica se o aparelho consegue codificar um codec nas dimensões e taxas pedidas.
 * @param {string} codec
 * @param {number} width
 * @param {number} height
 * @param {number} bitrate
 * @param {number} frameRate
 * @returns {Promise<boolean>}
 */
export async function isCodecSupported(codec, width, height, bitrate, frameRate) {
    const result = await VideoEncoder.isConfigSupported({
        codec, width, height, bitrate, framerate: frameRate, avc: { format: "avc" }
    });
    return result.supported === true;
}

/**
 * @param {StoredChunk[]} chunks
 * @param {VideoDecoderConfig} decoderConfig
 * @param {{ width: number, height: number, frameRate: number }} format
 * @returns {{ blob: Blob, durationMs: number }}
 */
function muxChunks(chunks, decoderConfig, { width, height, frameRate }) {
    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
        target,
        video: { codec: "avc", width, height },
        fastStart: "in-memory",
        firstTimestampBehavior: "offset"
    });
    const lastFrameDuration = Math.round(US_PER_SECOND / frameRate);
    chunks.forEach((chunk, i) => {
        const next = chunks[i + 1];
        const duration = next ? next.timestamp - chunk.timestamp : lastFrameDuration;
        muxer.addVideoChunkRaw(chunk.data, chunk.type, chunk.timestamp, duration, i === 0 ? { decoderConfig } : undefined);
    });
    muxer.finalize();
    const first = chunks[0];
    const last = chunks[chunks.length - 1];
    const durationUs = last.timestamp + lastFrameDuration - first.timestamp;
    return {
        blob: new Blob([target.buffer], { type: "video/mp4" }),
        durationMs: durationUs / 1000
    };
}

/**
 * Buffer circular de quadros codificados em H.264 com WebCodecs. Guarda só os últimos
 * segundos (a partir de um keyframe) e monta um MP4 no momento da captura.
 */
export class WebCodecsReplayBuffer {
    /** @type {"webcodecs"} */
    kind = "webcodecs";

    /** @type {MediaStream} */
    #stream;

    /** @type {BufferOptions} */
    #options;

    /** @type {HTMLVideoElement | null} */
    #video = null;

    /** @type {VideoEncoder | null} */
    #encoder = null;

    /** @type {StoredChunk[]} */
    #chunks = [];

    /** @type {VideoDecoderConfig | null} */
    #decoderConfig = null;

    #sourceWidth = 0;
    #sourceHeight = 0;
    #width = 0;
    #height = 0;
    #running = false;
    #reconfiguring = false;
    #capturing = false;
    #encodeFailed = false;
    #lastFrameMs = -Infinity;
    #lastKeyTimestamp = -Infinity;

    /** @type {(() => void) | null} */
    #cancelTick = null;

    /**
     * @param {MediaStream} stream
     * @param {BufferOptions} options
     */
    constructor(stream, options) {
        this.#stream = stream;
        this.#options = options;
    }

    /**
     * @returns {Promise<void>}
     */
    async start() {
        if (this.#running) {
            return;
        }
        this.#running = true;
        const video = document.createElement("video");
        video.muted = true;
        video.playsInline = true;
        video.srcObject = this.#stream;
        this.#video = video;
        try {
            await video.play();
            if (video.videoWidth === 0) {
                await waitForMetadata(video);
            }
            await this.#configure(video.videoWidth, video.videoHeight);
        } catch (error) {
            await this.stop();
            throw error;
        }
        this.#scheduleTick();
    }

    /**
     * @returns {Promise<void>}
     */
    async stop() {
        this.#running = false;
        this.#cancelTick?.();
        this.#cancelTick = null;
        this.#closeEncoder();
        if (this.#video) {
            this.#video.srcObject = null;
        }
        this.#video = null;
        this.#chunks = [];
        this.#decoderConfig = null;
    }

    /**
     * @returns {number}
     */
    getBufferedMs() {
        const oldest = this.#chunks[0];
        const newest = this.#chunks[this.#chunks.length - 1];
        if (!oldest || !newest) {
            return 0;
        }
        return Math.min((newest.timestamp - oldest.timestamp) / 1000, this.#options.beforeSeconds * 1000);
    }

    /**
     * @param {{ beforeMs: number, afterMs: number }} options
     * @returns {Promise<ReplayClip>}
     */
    async capture({ beforeMs, afterMs }) {
        if (this.#capturing) {
            throw new Error("busy");
        }
        if (this.#encodeFailed) {
            throw new Error("encoderError");
        }
        this.#capturing = true;
        try {
            const pressUs = performance.now() * 1000;
            await wait(afterMs);
            await this.#flushEncoder();
            return this.#buildClip(pressUs, beforeMs, afterMs);
        } finally {
            this.#capturing = false;
        }
    }

    /**
     * @param {number} sourceWidth
     * @param {number} sourceHeight
     * @returns {Promise<void>}
     */
    async #configure(sourceWidth, sourceHeight) {
        this.#closeEncoder();
        this.#sourceWidth = sourceWidth;
        this.#sourceHeight = sourceHeight;
        this.#width = sourceWidth & ~1;
        this.#height = sourceHeight & ~1;
        this.#chunks = [];
        this.#decoderConfig = null;
        this.#lastKeyTimestamp = -Infinity;
        this.#encodeFailed = false;

        const codec = await this.#findCodec();
        if (!codec) {
            throw new Error("unsupported");
        }
        const { bitrate } = RESOLUTIONS[this.#options.resolution];
        const encoder = new VideoEncoder({
            output: (chunk, meta) => this.#onChunk(chunk, meta),
            error: () => {
                this.#encodeFailed = true;
            }
        });
        encoder.configure({
            codec,
            width: this.#width,
            height: this.#height,
            bitrate,
            framerate: this.#options.frameRate,
            latencyMode: "realtime",
            avc: { format: "avc" }
        });
        this.#encoder = encoder;
    }

    /**
     * @returns {Promise<string | null>}
     */
    async #findCodec() {
        const { bitrate } = RESOLUTIONS[this.#options.resolution];
        for (const codec of H264_CODECS) {
            if (await isCodecSupported(codec, this.#width, this.#height, bitrate, this.#options.frameRate)) {
                return codec;
            }
        }
        return null;
    }

    #closeEncoder() {
        if (this.#encoder && this.#encoder.state !== "closed") {
            this.#encoder.close();
        }
        this.#encoder = null;
    }

    #scheduleTick() {
        const video = this.#video;
        if (!video) {
            return;
        }
        if ("requestVideoFrameCallback" in video) {
            const handle = video.requestVideoFrameCallback(() => this.#tick());
            this.#cancelTick = () => video.cancelVideoFrameCallback(handle);
        } else {
            const handle = requestAnimationFrame(() => this.#tick());
            this.#cancelTick = () => cancelAnimationFrame(handle);
        }
    }

    #tick() {
        if (!this.#running) {
            return;
        }
        try {
            this.#encodeFrame();
        } catch {
            this.#encodeFailed = true;
        }
        this.#scheduleTick();
    }

    #encodeFrame() {
        const video = this.#video;
        const encoder = this.#encoder;
        if (!video || !encoder || this.#reconfiguring || video.readyState < HAVE_CURRENT_DATA) {
            return;
        }
        if (this.#encodeFailed || encoder.state !== "configured") {
            return;
        }
        if (video.videoWidth !== this.#sourceWidth || video.videoHeight !== this.#sourceHeight) {
            this.#reconfigureFromVideo(video);
            return;
        }
        const nowMs = performance.now();
        if (nowMs - this.#lastFrameMs < 1000 / this.#options.frameRate - 2) {
            return;
        }
        if (encoder.encodeQueueSize > MAX_ENCODE_QUEUE_SIZE) {
            return;
        }
        const timestamp = Math.round(nowMs * 1000);
        const frame = new VideoFrame(video, { timestamp });
        try {
            const keyFrame = timestamp - this.#lastKeyTimestamp >= KEYFRAME_INTERVAL_US;
            if (keyFrame) {
                this.#lastKeyTimestamp = timestamp;
            }
            encoder.encode(frame, { keyFrame });
            this.#lastFrameMs = nowMs;
        } finally {
            frame.close();
        }
    }

    /**
     * @param {HTMLVideoElement} video
     */
    #reconfigureFromVideo(video) {
        this.#reconfiguring = true;
        this.#configure(video.videoWidth, video.videoHeight)
            .catch(() => {
                this.#encodeFailed = true;
            })
            .finally(() => {
                this.#reconfiguring = false;
            });
    }

    /**
     * @param {EncodedVideoChunk} chunk
     * @param {EncodedVideoChunkMetadata | undefined} meta
     */
    #onChunk(chunk, meta) {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        const duration = chunk.duration ?? Math.round(US_PER_SECOND / this.#options.frameRate);
        this.#chunks.push({ type: chunk.type, timestamp: chunk.timestamp, duration, data });
        if (meta?.decoderConfig) {
            this.#decoderConfig = meta.decoderConfig;
        }
        this.#trimBuffer();
    }

    #trimBuffer() {
        const newest = this.#chunks[this.#chunks.length - 1];
        if (!newest) {
            return;
        }
        const maxSpanUs = (this.#options.beforeSeconds + this.#options.afterSeconds + BUFFER_MARGIN_SECONDS) * US_PER_SECOND;
        const cutoff = newest.timestamp - maxSpanUs;
        let cut = -1;
        for (let i = 1; i < this.#chunks.length && this.#chunks[i].timestamp <= cutoff; i++) {
            if (this.#chunks[i].type === "key") {
                cut = i;
            }
        }
        if (cut > 0) {
            this.#chunks.splice(0, cut);
        }
    }

    /**
     * @returns {Promise<void>}
     */
    async #flushEncoder() {
        const encoder = this.#encoder;
        if (!encoder) {
            return;
        }
        try {
            await encoder.flush();
        } catch {
            this.#encodeFailed = true;
            throw new Error("encoderError");
        }
    }

    /**
     * @param {number} pressUs
     * @param {number} beforeMs
     * @param {number} afterMs
     * @returns {ReplayClip}
     */
    #buildClip(pressUs, beforeMs, afterMs) {
        const chunks = this.#selectChunks(pressUs, beforeMs, afterMs);
        const decoderConfig = this.#decoderConfig;
        if (chunks.length === 0 || !decoderConfig) {
            throw new Error("emptyBuffer");
        }
        const width = this.#width;
        const height = this.#height;
        const { blob, durationMs } = muxChunks(chunks, decoderConfig, { width, height, frameRate: this.#options.frameRate });
        return { blob, mimeType: "video/mp4", durationMs, width, height };
    }

    /**
     * @param {number} pressUs
     * @param {number} beforeMs
     * @param {number} afterMs
     * @returns {StoredChunk[]}
     */
    #selectChunks(pressUs, beforeMs, afterMs) {
        const startUs = pressUs - beforeMs * 1000;
        const endUs = pressUs + afterMs * 1000;
        const chunks = this.#chunks;
        const keyIndex = lastIndexWhere(chunks, (chunk) => chunk.type === "key" && chunk.timestamp <= startUs);
        const start = Math.max(keyIndex, 0);
        const end = lastIndexWhere(chunks, (chunk) => chunk.timestamp <= endUs);
        return chunks.slice(start, end + 1);
    }
}
