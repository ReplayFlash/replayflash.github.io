// @ts-check
import { AUDIO_BITRATE, RECORDER_SEGMENT_SECONDS, RESOLUTIONS } from "../../config/constants.js";
import { bitrateForSize } from "../bitrate.js";

/** @typedef {import("./types.js").ReplayClip} ReplayClip */
/** @typedef {import("./types.js").BufferOptions} BufferOptions */
/** @typedef {{ recorder: MediaRecorder, startedAt: number, chunks: Blob[] }} RecorderSegment */

const MIME_CANDIDATES = Object.freeze([
    "video/mp4;codecs=avc1",
    "video/mp4",
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/webm"
]);
const AUDIO_MIME_CANDIDATES = Object.freeze([
    "video/mp4;codecs=avc1,mp4a.40.2",
    "video/mp4;codecs=avc1,opus",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm"
]);
const SEGMENT_TIMESLICE_MS = 1000;
const DATA_REQUEST_TIMEOUT_MS = 2000;
const MS_PER_SECOND = 1000;

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * @param {boolean} hasAudio
 * @returns {string | null}
 */
function pickMimeType(hasAudio) {
    const candidates = hasAudio ? AUDIO_MIME_CANDIDATES : MIME_CANDIDATES;
    return candidates.find((candidate) => MediaRecorder.isTypeSupported(candidate)) ?? null;
}

/**
 * @param {string} mimeType
 * @returns {string}
 */
function baseMimeType(mimeType) {
    return mimeType.split(";")[0];
}

/**
 * Pede ao recorder o que já foi gravado sem interromper a gravação.
 * @param {MediaRecorder} recorder
 * @returns {Promise<void>}
 */
function requestRecordedData(recorder) {
    if (recorder.state !== "recording") {
        return Promise.resolve();
    }
    return new Promise((resolve) => {
        const timer = setTimeout(() => resolve(), DATA_REQUEST_TIMEOUT_MS);
        recorder.addEventListener("dataavailable", () => {
            clearTimeout(timer);
            resolve();
        }, { once: true });
        recorder.requestData();
    });
}

/**
 * Fallback de buffer circular com MediaRecorder: segmentos escalonados que se sobrepõem.
 * Mais pesado que WebCodecs, mas funciona onde o encoder de quadros não existe.
 */
export class RecorderReplayBuffer {
    /** @type {"mediarecorder"} */
    kind = "mediarecorder";

    /** @type {MediaStream} */
    #stream;

    /** @type {BufferOptions} */
    #options;

    /** @type {string | null} */
    #mimeType;

    /** @type {boolean} */
    #hasAudio;

    /** @type {RecorderSegment[]} */
    #segments = [];

    /** @type {ReturnType<typeof setInterval> | null} */
    #timer = null;

    #running = false;
    #capturing = false;

    /**
     * @param {MediaStream} stream
     * @param {BufferOptions} options
     */
    constructor(stream, options) {
        this.#stream = stream;
        this.#options = options;
        this.#hasAudio = stream.getAudioTracks().length > 0;
        this.#mimeType = pickMimeType(this.#hasAudio);
    }

    /**
     * @returns {Promise<void>}
     */
    async start() {
        if (this.#running) {
            return;
        }
        if (typeof MediaRecorder === "undefined") {
            throw new Error("unsupported");
        }
        this.#running = true;
        this.#startSegment();
        this.#timer = setInterval(() => this.#startSegment(), RECORDER_SEGMENT_SECONDS * MS_PER_SECOND);
    }

    /**
     * @returns {Promise<void>}
     */
    async stop() {
        this.#running = false;
        if (this.#timer !== null) {
            clearInterval(this.#timer);
            this.#timer = null;
        }
        for (const { recorder } of this.#segments) {
            if (recorder.state !== "inactive") {
                recorder.stop();
            }
        }
        this.#segments = [];
    }

    /**
     * @returns {number}
     */
    getBufferedMs() {
        const oldest = this.#segments[0];
        if (!oldest) {
            return 0;
        }
        return Math.min(performance.now() - oldest.startedAt, this.#options.beforeSeconds * MS_PER_SECOND);
    }

    /**
     * Não interrompe o segmento escolhido: ele continua gravando para a próxima captura.
     * @param {{ beforeMs: number, afterMs: number }} options
     * @returns {Promise<ReplayClip>}
     */
    async capture({ beforeMs, afterMs }) {
        if (this.#capturing) {
            throw new Error("busy");
        }
        this.#capturing = true;
        try {
            const pressMs = performance.now();
            await wait(afterMs);
            const segment = this.#pickSegment(pressMs - beforeMs);
            if (!segment) {
                throw new Error("emptyBuffer");
            }
            await requestRecordedData(segment.recorder);
            return this.#buildClip(segment, beforeMs + afterMs);
        } finally {
            this.#capturing = false;
        }
    }

    /**
     * @returns {MediaRecorderOptions}
     */
    #recorderOptions() {
        const audioOptions = this.#hasAudio ? { audioBitsPerSecond: AUDIO_BITRATE } : {};
        const mimeOptions = this.#mimeType ? { mimeType: this.#mimeType } : {};
        return { videoBitsPerSecond: this.#videoBitrate(), ...audioOptions, ...mimeOptions };
    }

    /**
     * Bitrate pelo tamanho real da track; sem tamanho, usa o da resolução pedida.
     * @returns {number}
     */
    #videoBitrate() {
        const settings = this.#stream.getVideoTracks()[0]?.getSettings();
        const requested = RESOLUTIONS[this.#options.resolution];
        return bitrateForSize(settings?.width || requested.width, settings?.height || requested.height);
    }

    #startSegment() {
        const recorder = new MediaRecorder(this.#stream, this.#recorderOptions());
        /** @type {RecorderSegment} */
        const segment = { recorder, startedAt: performance.now(), chunks: [] };
        recorder.addEventListener("dataavailable", (event) => {
            if (event.data.size > 0) {
                segment.chunks.push(event.data);
            }
        });
        recorder.start(SEGMENT_TIMESLICE_MS);
        this.#segments.push(segment);
        this.#pruneSegments();
    }

    #pruneSegments() {
        const maxAgeMs = (this.#options.beforeSeconds + this.#options.afterSeconds + RECORDER_SEGMENT_SECONDS) * MS_PER_SECOND;
        const now = performance.now();
        while (this.#segments.length > 0 && now - this.#segments[0].startedAt > maxAgeMs) {
            const expired = /** @type {RecorderSegment} */ (this.#segments.shift());
            if (expired.recorder.state !== "inactive") {
                expired.recorder.stop();
            }
        }
    }

    /**
     * @param {number} targetMs
     * @returns {RecorderSegment | undefined}
     */
    #pickSegment(targetMs) {
        let best = /** @type {RecorderSegment | undefined} */ (undefined);
        for (const segment of this.#segments) {
            if (segment.startedAt <= targetMs && (!best || segment.startedAt > best.startedAt)) {
                best = segment;
            }
        }
        return best ?? this.#segments[0];
    }

    /**
     * @param {RecorderSegment} segment
     * @param {number} targetDurationMs
     * @returns {ReplayClip}
     */
    #buildClip(segment, targetDurationMs) {
        const mimeType = baseMimeType(this.#mimeType ?? segment.recorder.mimeType ?? "video/webm");
        const settings = this.#stream.getVideoTracks()[0]?.getSettings();
        return {
            blob: new Blob([...segment.chunks], { type: mimeType }),
            mimeType,
            durationMs: performance.now() - segment.startedAt,
            targetDurationMs,
            width: settings?.width ?? 0,
            height: settings?.height ?? 0,
            hasAudio: this.#hasAudio
        };
    }
}
