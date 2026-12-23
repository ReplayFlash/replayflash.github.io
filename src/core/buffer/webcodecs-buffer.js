// @ts-check
import { ArrayBufferTarget, Muxer } from "mp4-muxer";
import {
    AUDIO_BITRATE, AUDIO_CODECS, BUFFER_MARGIN_SECONDS, KEYFRAME_INTERVAL_US
} from "../../config/constants.js";
import { bitrateForSize } from "../bitrate.js";

/** @typedef {import("./types.js").ReplayClip} ReplayClip */
/** @typedef {import("./types.js").BufferOptions} BufferOptions */
/** @typedef {{ type: "key" | "delta", timestamp: number, duration: number, data: Uint8Array }} StoredChunk */
/** @typedef {{ codec: "aac" | "opus", numberOfChannels: number, sampleRate: number }} AudioMuxFormat */
/** @typedef {{ chunks: StoredChunk[], decoderConfig: AudioDecoderConfig, format: AudioMuxFormat }} AudioTrack */
/** @typedef {{ readable: ReadableStream<AudioData> }} AudioTrackProcessor */
/** @typedef {import("../../config/constants.js").AudioCodecOption} AudioCodecOption */
/** @typedef {new (init: { track: MediaStreamTrack }) => AudioTrackProcessor} AudioTrackProcessorConstructor */

/**
 * Codecs H.264 (AVC) para até 1080p, em ordem de preferência; o primeiro suportado pelo aparelho é usado.
 */
export const H264_CODECS_HD = Object.freeze(["avc1.64002a", "avc1.640028", "avc1.4d0028", "avc1.42e028", "avc1.42e01f"]);
/** Codecs de nível alto para 4K; só entram quando o quadro passa de 1080p. */
export const H264_CODECS_UHD = Object.freeze(["avc1.640033", "avc1.640034"]);
const HD_MAX_SIDE = 1920;

/**
 * Codecs candidatos para o tamanho do quadro: em quadros maiores que 1080p, os de nível alto vêm antes.
 * @param {number} width
 * @param {number} height
 * @returns {readonly string[]}
 */
export function codecsFor(width, height) {
    return Math.max(width, height) > HD_MAX_SIDE ? [...H264_CODECS_UHD, ...H264_CODECS_HD] : H264_CODECS_HD;
}

const HAVE_CURRENT_DATA = 2;
const MAX_ENCODE_QUEUE_SIZE = 2;
const MAX_AUDIO_QUEUE_SIZE = 10;
const OPUS_SAMPLE_RATE = 48000;
const OPUS_FRAME_SAMPLES = 960;
const AAC_FRAME_SAMPLES = 1024;
const US_PER_SECOND = 1_000_000;
const METADATA_TIMEOUT_MS = 3000;

/**
 * Fonte de áudio do WebCodecs; só Chrome/Edge/Android. Não está no lib.dom, por isso o tipo é local.
 * @returns {AudioTrackProcessorConstructor | null}
 */
function getAudioTrackProcessor() {
    const scope = /** @type {{ MediaStreamTrackProcessor?: AudioTrackProcessorConstructor }} */ (/** @type {unknown} */ (globalThis));
    return scope.MediaStreamTrackProcessor ?? null;
}

/**
 * Indica se o aparelho consegue capturar áudio para o buffer WebCodecs.
 * @returns {boolean}
 */
export function isAudioTrackProcessorSupported() {
    return getAudioTrackProcessor() !== null;
}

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
 * Índice do keyframe mais próximo de `targetUs`, entre o último `<=` e o primeiro `>`; sem keyframe, o primeiro chunk.
 * @param {StoredChunk[]} chunks
 * @param {number} targetUs
 * @returns {number}
 */
function nearestKeyIndex(chunks, targetUs) {
    const isKey = (/** @type {StoredChunk} */ chunk) => chunk.type === "key";
    const beforeIndex = lastIndexWhere(chunks, (chunk) => isKey(chunk) && chunk.timestamp <= targetUs);
    const afterIndex = chunks.findIndex((chunk) => isKey(chunk) && chunk.timestamp > targetUs);
    if (beforeIndex === -1 && afterIndex === -1) {
        return 0;
    }
    if (beforeIndex === -1 || afterIndex === -1) {
        return Math.max(beforeIndex, afterIndex);
    }
    const beforeDistance = targetUs - chunks[beforeIndex].timestamp;
    const afterDistance = chunks[afterIndex].timestamp - targetUs;
    return afterDistance < beforeDistance ? afterIndex : beforeIndex;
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
 * Descobre o primeiro codec de áudio de AUDIO_CODECS que o aparelho codifica com o formato pedido.
 * @param {number} sampleRate
 * @param {number} numberOfChannels
 * @returns {Promise<AudioCodecOption | null>}
 */
async function findAudioCodec(sampleRate, numberOfChannels) {
    for (const option of AUDIO_CODECS) {
        if (option.muxCodec === "opus" && sampleRate !== OPUS_SAMPLE_RATE) {
            continue;
        }
        const result = await AudioEncoder.isConfigSupported({
            codec: option.codec, sampleRate, numberOfChannels, bitrate: AUDIO_BITRATE
        });
        if (result.supported === true) {
            return option;
        }
    }
    return null;
}

/**
 * Duração de um frame de áudio quando o encoder não informa (Opus: 960 amostras; AAC: 1024).
 * @param {AudioMuxFormat} format
 * @returns {number}
 */
function fallbackAudioDurationUs({ codec, sampleRate }) {
    const samples = codec === "opus" ? OPUS_FRAME_SAMPLES : AAC_FRAME_SAMPLES;
    return Math.round(samples * US_PER_SECOND / sampleRate);
}

/**
 * @param {StoredChunk[]} chunks
 * @param {VideoDecoderConfig} decoderConfig
 * @param {{ width: number, height: number, frameRate: number }} format
 * @param {AudioTrack | null} audio
 * @returns {{ blob: Blob, durationMs: number }}
 */
function muxChunks(chunks, decoderConfig, { width, height, frameRate }, audio) {
    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
        target,
        video: { codec: "avc", width, height },
        ...(audio ? { audio: audio.format } : {}),
        fastStart: "in-memory",
        firstTimestampBehavior: audio ? "cross-track-offset" : "offset"
    });
    const lastFrameDuration = Math.round(US_PER_SECOND / frameRate);
    chunks.forEach((chunk, i) => {
        const next = chunks[i + 1];
        const duration = next ? next.timestamp - chunk.timestamp : lastFrameDuration;
        muxer.addVideoChunkRaw(chunk.data, chunk.type, chunk.timestamp, duration, i === 0 ? { decoderConfig } : undefined);
    });
    audio?.chunks.forEach((chunk, i) => {
        muxer.addAudioChunkRaw(chunk.data, chunk.type, chunk.timestamp, chunk.duration, i === 0 ? { decoderConfig: audio.decoderConfig } : undefined);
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

    /** @type {HTMLCanvasElement | null} */
    #canvas = null;

    /** @type {CanvasRenderingContext2D | null} */
    #canvasContext = null;
    #running = false;
    #reconfiguring = false;
    #capturing = false;
    #encodeFailed = false;
    #lastFrameMs = -Infinity;
    #lastKeyTimestamp = -Infinity;

    /** @type {(() => void) | null} */
    #cancelTick = null;

    /** @type {boolean} */
    #hasAudio;

    /** @type {boolean} */
    #audioFailed = false;

    /** @type {AudioEncoder | null} */
    #audioEncoder = null;

    /** @type {ReadableStreamDefaultReader<AudioData> | null} */
    #audioReader = null;

    /** @type {AudioMuxFormat | null} */
    #audioFormat = null;

    /** @type {AudioDecoderConfig | null} */
    #audioDecoderConfig = null;

    /** @type {number | null} */
    #audioOffsetUs = null;

    /** @type {StoredChunk[]} */
    #audioChunks = [];

    /**
     * @param {MediaStream} stream
     * @param {BufferOptions} options
     */
    constructor(stream, options) {
        this.#stream = stream;
        this.#options = options;
        this.#hasAudio = stream.getAudioTracks().length > 0;
    }

    /**
     * @returns {Promise<void>}
     */
    async start() {
        if (this.#running) {
            return;
        }
        if (this.#hasAudio && !isAudioTrackProcessorSupported()) {
            throw new Error("unsupported");
        }
        this.#running = true;
        this.#audioFailed = false;
        const video = document.createElement("video");
        video.muted = true;
        video.playsInline = true;
        video.srcObject = this.#stream;
        this.#video = video;
        try {
            this.#createCanvas();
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
        this.#startAudio();
    }

    /**
     * @returns {Promise<void>}
     */
    async stop() {
        this.#running = false;
        this.#cancelTick?.();
        this.#cancelTick = null;
        this.#closeEncoder();
        this.#releaseCanvas();
        if (this.#video) {
            this.#video.srcObject = null;
        }
        this.#video = null;
        this.#chunks = [];
        this.#decoderConfig = null;
        await this.#stopAudio();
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
            await this.#flushAudio();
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
        if (this.#canvas) {
            this.#canvas.width = this.#width;
            this.#canvas.height = this.#height;
        }
        this.#chunks = [];
        this.#decoderConfig = null;
        this.#lastKeyTimestamp = -Infinity;
        this.#encodeFailed = false;

        const bitrate = bitrateForSize(this.#width, this.#height);
        const codec = await this.#findCodec(bitrate);
        if (!codec) {
            throw new Error("unsupported");
        }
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
     * @param {number} bitrate
     * @returns {Promise<string | null>}
     */
    async #findCodec(bitrate) {
        for (const codec of codecsFor(this.#width, this.#height)) {
            if (await isCodecSupported(codec, this.#width, this.#height, bitrate, this.#options.frameRate)) {
                return codec;
            }
        }
        return null;
    }

    /**
     * Cria o canvas usado para converter o vídeo em quadros na orientação de exibição.
     * @returns {void}
     */
    #createCanvas() {
        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d", { alpha: false, desynchronized: true });
        if (!context) {
            throw new Error("unsupported");
        }
        this.#canvas = canvas;
        this.#canvasContext = context;
    }

    #releaseCanvas() {
        if (this.#canvas) {
            this.#canvas.width = 0;
            this.#canvas.height = 0;
        }
        this.#canvas = null;
        this.#canvasContext = null;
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
        const canvas = this.#canvas;
        const context = this.#canvasContext;
        if (!video || !encoder || !canvas || !context || this.#reconfiguring || video.readyState < HAVE_CURRENT_DATA) {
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
        context.drawImage(video, 0, 0, this.#width, this.#height);
        const frame = new VideoFrame(canvas, { timestamp });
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
        const cutoff = newest.timestamp - this.#maxSpanUs();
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
     * @returns {number}
     */
    #maxSpanUs() {
        return (this.#options.beforeSeconds + this.#options.afterSeconds + BUFFER_MARGIN_SECONDS) * US_PER_SECOND;
    }

    /**
     * Inicia a captura de áudio sem derrubar o vídeo: qualquer falha só marca `#audioFailed`.
     * @returns {void}
     */
    #startAudio() {
        if (!this.#hasAudio) {
            return;
        }
        const Processor = getAudioTrackProcessor();
        const track = this.#stream.getAudioTracks()[0];
        if (!Processor || !track) {
            this.#failAudio();
            return;
        }
        try {
            const reader = new Processor({ track }).readable.getReader();
            this.#audioReader = reader;
            this.#readAudio(reader);
        } catch {
            this.#failAudio();
        }
    }

    /**
     * @param {ReadableStreamDefaultReader<AudioData>} reader
     * @returns {Promise<void>}
     */
    async #readAudio(reader) {
        try {
            for (;;) {
                const { value, done } = await reader.read();
                if (done) {
                    break;
                }
                await this.#handleAudioData(value);
            }
        } catch {
            this.#failAudio();
            return;
        }
        if (reader === this.#audioReader && this.#running) {
            this.#failAudio();
        }
    }

    /**
     * @param {AudioData} data
     * @returns {Promise<void>}
     */
    async #handleAudioData(data) {
        try {
            await this.#encodeAudioData(data);
        } catch {
            this.#failAudio();
        } finally {
            data.close();
        }
    }

    /**
     * @param {AudioData} data
     * @returns {Promise<void>}
     */
    async #encodeAudioData(data) {
        if (!this.#running || this.#audioFailed) {
            return;
        }
        if (this.#audioOffsetUs === null) {
            this.#audioOffsetUs = Math.round(performance.now() * 1000) - data.timestamp;
        }
        if (!this.#audioEncoder) {
            await this.#configureAudio(data);
        }
        const encoder = this.#audioEncoder;
        if (!this.#running || this.#audioFailed || !encoder || encoder.encodeQueueSize > MAX_AUDIO_QUEUE_SIZE) {
            return;
        }
        encoder.encode(data);
    }

    /**
     * Configura o AudioEncoder com o formato do primeiro AudioData. Sem codec suportado, o áudio é desligado.
     * @param {AudioData} data
     * @returns {Promise<void>}
     */
    async #configureAudio(data) {
        const { sampleRate, numberOfChannels } = data;
        const option = await findAudioCodec(sampleRate, numberOfChannels);
        if (!this.#running) {
            return;
        }
        if (!option) {
            this.#failAudio();
            return;
        }
        const encoder = new AudioEncoder({
            output: (chunk, meta) => this.#onAudioChunk(chunk, meta),
            error: () => this.#failAudio()
        });
        encoder.configure({ codec: option.codec, sampleRate, numberOfChannels, bitrate: AUDIO_BITRATE });
        this.#audioEncoder = encoder;
        this.#audioFormat = { codec: option.muxCodec, numberOfChannels, sampleRate };
    }

    /**
     * @param {EncodedAudioChunk} chunk
     * @param {EncodedAudioChunkMetadata | undefined} meta
     */
    #onAudioChunk(chunk, meta) {
        const format = this.#audioFormat;
        if (!format) {
            return;
        }
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        const timestamp = chunk.timestamp + (this.#audioOffsetUs ?? 0);
        const duration = chunk.duration ?? fallbackAudioDurationUs(format);
        this.#audioChunks.push({ type: chunk.type, timestamp, duration, data });
        if (meta?.decoderConfig) {
            this.#audioDecoderConfig = meta.decoderConfig;
        }
        this.#trimAudio();
    }

    /**
     * Mesma janela do vídeo, mas o áudio não tem keyframe: descarta direto do início.
     * @returns {void}
     */
    #trimAudio() {
        const newest = this.#audioChunks[this.#audioChunks.length - 1];
        if (!newest) {
            return;
        }
        const maxSpanUs = this.#maxSpanUs();
        let stale = 0;
        while (stale < this.#audioChunks.length && newest.timestamp - this.#audioChunks[stale].timestamp > maxSpanUs) {
            stale++;
        }
        if (stale > 0) {
            this.#audioChunks.splice(0, stale);
        }
    }

    /**
     * Desliga o áudio e descarta o que já foi codificado; o vídeo continua.
     * @returns {void}
     */
    #failAudio() {
        this.#audioFailed = true;
        this.#audioChunks = [];
        this.#audioDecoderConfig = null;
        this.#audioFormat = null;
        this.#closeAudioEncoder();
    }

    /**
     * @returns {Promise<void>}
     */
    async #flushAudio() {
        if (!this.#audioEncoder || this.#audioFailed) {
            return;
        }
        try {
            await this.#audioEncoder.flush();
        } catch {
            this.#failAudio();
        }
    }

    /**
     * @returns {Promise<void>}
     */
    async #stopAudio() {
        const reader = this.#audioReader;
        this.#audioReader = null;
        this.#closeAudioEncoder();
        this.#audioChunks = [];
        this.#audioDecoderConfig = null;
        this.#audioFormat = null;
        this.#audioOffsetUs = null;
        await reader?.cancel().catch(() => undefined);
    }

    #closeAudioEncoder() {
        if (this.#audioEncoder && this.#audioEncoder.state !== "closed") {
            this.#audioEncoder.close();
        }
        this.#audioEncoder = null;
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
        const audio = this.#selectAudioTrack(chunks);
        const { blob, durationMs } = muxChunks(chunks, decoderConfig, { width, height, frameRate: this.#options.frameRate }, audio);
        const targetDurationMs = beforeMs + afterMs;
        return { blob, mimeType: "video/mp4", durationMs, targetDurationMs, width, height, hasAudio: audio !== null };
    }

    /**
     * Áudio que cobre o mesmo intervalo do vídeo selecionado; sem ele, o clipe sai só com vídeo.
     * @param {StoredChunk[]} videoChunks
     * @returns {AudioTrack | null}
     */
    #selectAudioTrack(videoChunks) {
        const decoderConfig = this.#audioDecoderConfig;
        const format = this.#audioFormat;
        const first = videoChunks[0];
        const last = videoChunks[videoChunks.length - 1];
        if (!decoderConfig || !format || !first || !last) {
            return null;
        }
        const endUs = last.timestamp + last.duration;
        const chunks = this.#audioChunks.filter((chunk) => chunk.timestamp >= first.timestamp && chunk.timestamp <= endUs);
        return chunks.length > 0 ? { chunks, decoderConfig, format } : null;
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
        const start = nearestKeyIndex(chunks, startUs);
        const end = lastIndexWhere(chunks, (chunk) => chunk.timestamp <= endUs);
        return chunks.slice(start, end + 1);
    }
}
