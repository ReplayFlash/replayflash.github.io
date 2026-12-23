// @ts-check
import { AUDIO_BITRATE } from "../../config/constants.js";
import { findAudioCodec } from "./audio-codec.js";
import { batchDurationUs } from "./pcm-batch.js";

/** @typedef {import("./types.js").StoredChunk} StoredChunk */
/** @typedef {import("./types.js").AudioMuxFormat} AudioMuxFormat */
/** @typedef {import("./types.js").AudioTrack} AudioTrack */
/** @typedef {import("./audio-source.js").AudioFrameSource} AudioFrameSource */
/** @typedef {import("../../config/constants.js").AudioCodecOption} AudioCodecOption */

const MAX_AUDIO_QUEUE_SIZE = 10;
const OPUS_FRAME_SAMPLES = 960;
const AAC_FRAME_SAMPLES = 1024;
const US_PER_SECOND = 1_000_000;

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
 * Pipeline de áudio do buffer: recebe AudioData da fonte, codifica com AudioEncoder e mantém só a janela recente.
 * Falha de áudio desliga o áudio e avisa `onLost` uma vez (se já tiver iniciado); o vídeo continua.
 */
export class AudioRecorder {
    /** @type {AudioFrameSource} */
    #source;

    /** @type {number} */
    #maxSpanUs;

    /** @type {() => void} */
    #onLost;

    /** @type {AudioCodecOption | null} */
    #codec = null;

    /** @type {AudioEncoder | null} */
    #encoder = null;

    /** @type {AudioMuxFormat | null} */
    #format = null;

    /** @type {AudioDecoderConfig | null} */
    #decoderConfig = null;

    /** @type {StoredChunk[]} */
    #chunks = [];

    /** @type {number | null} */
    #offsetUs = null;

    /** Cadeia que serializa a codificação: a configuração do AudioEncoder é assíncrona. Nunca rejeita. */
    #queue = Promise.resolve();

    #pending = 0;
    #active = false;
    #started = false;
    #failed = false;

    /**
     * @param {AudioFrameSource} source
     * @param {number} maxSpanUs janela mantida em memória (mesma do vídeo)
     * @param {() => void} onLost chamado uma vez quando o áudio falha depois do start
     */
    constructor(source, maxSpanUs, onLost) {
        this.#source = source;
        this.#maxSpanUs = maxSpanUs;
        this.#onLost = onLost;
    }

    /**
     * Inicia a fonte. Com formato conhecido antes do dado (AudioWorklet), confere o codec já aqui:
     * sem codec, para tudo e rejeita, para o buffer cair para MediaRecorder.
     * @returns {Promise<void>}
     */
    async start() {
        this.#active = true;
        await this.#source.start((data) => this.#onData(data), () => this.#fail());
        const format = this.#source.format;
        if (format && !(await this.#enqueue(() => this.#ensureCodec(format.sampleRate, format.numberOfChannels)))) {
            this.stop();
            throw new Error("unsupported");
        }
        this.#started = true;
    }

    /**
     * Espera os AudioData já recebidos, depois dá flush no encoder.
     * @returns {Promise<void>}
     */
    async flush() {
        await this.#queue;
        const encoder = this.#encoder;
        if (!encoder || this.#failed) {
            return;
        }
        try {
            await encoder.flush();
        } catch {
            this.#fail();
        }
    }

    /**
     * Para a fonte e libera o encoder; o áudio deixa de ser gravado. Não avisa `onLost`.
     * @returns {void}
     */
    stop() {
        this.#active = false;
        this.#started = false;
        this.#source.stop();
        this.#closeEncoder();
        this.#resetBuffer();
    }

    /**
     * Áudio que cobre o mesmo intervalo do vídeo selecionado; sem ele, o clipe sai só com vídeo.
     * @param {StoredChunk[]} videoChunks
     * @returns {AudioTrack | null}
     */
    selectTrack(videoChunks) {
        const decoderConfig = this.#decoderConfig;
        const format = this.#format;
        const first = videoChunks[0];
        const last = videoChunks[videoChunks.length - 1];
        if (!decoderConfig || !format || !first || !last) {
            return null;
        }
        const endUs = last.timestamp + last.duration;
        const chunks = this.#chunks.filter((chunk) => chunk.timestamp >= first.timestamp && chunk.timestamp <= endUs);
        return chunks.length > 0 ? { chunks, decoderConfig, format } : null;
    }

    /**
     * Enfileira a tarefa na cadeia; a cadeia nunca rejeita, mas a tarefa devolvida sim.
     * @template T
     * @param {() => Promise<T>} task
     * @returns {Promise<T>}
     */
    #enqueue(task) {
        const run = this.#queue.then(task);
        this.#queue = run.then(() => undefined, () => undefined);
        return run;
    }

    /**
     * Descarta o AudioData quando a fila já está cheia; senão enfileira a codificação.
     * @param {AudioData} data
     * @returns {void}
     */
    #onData(data) {
        if (this.#pending >= MAX_AUDIO_QUEUE_SIZE) {
            data.close();
            return;
        }
        this.#pending++;
        this.#enqueue(() => this.#handle(data));
    }

    /**
     * Nunca rejeita e sempre fecha o AudioData recebido.
     * @param {AudioData} data
     * @returns {Promise<void>}
     */
    async #handle(data) {
        try {
            await this.#encode(data);
        } catch {
            this.#fail();
        } finally {
            data.close();
            this.#pending--;
        }
    }

    /**
     * @param {AudioData} data
     * @returns {Promise<void>}
     */
    async #encode(data) {
        if (!this.#active || this.#failed) {
            return;
        }
        if (this.#offsetUs === null) {
            this.#offsetUs = this.#firstOffsetUs(data);
        }
        if (!this.#encoder && !(await this.#configure(data))) {
            return;
        }
        const encoder = this.#encoder;
        if (!this.#active || this.#failed || !encoder || encoder.encodeQueueSize > MAX_AUDIO_QUEUE_SIZE) {
            return;
        }
        encoder.encode(data);
    }

    /**
     * Desloca o relógio da fonte para o de performance.now() (µs). Com linha do tempo "performance", não há deslocamento.
     * No MediaStreamTrackProcessor, o primeiro lote só fica pronto depois de tocado inteiro: a chegada é a duração
     * depois do início, então ela é descontada (sem isso o áudio sairia atrasado em relação ao vídeo).
     * @param {AudioData} data
     * @returns {number}
     */
    #firstOffsetUs(data) {
        if (this.#source.timeline === "performance") {
            return 0;
        }
        const durationUs = batchDurationUs(data.numberOfFrames, data.sampleRate);
        return Math.round(performance.now() * 1000) - data.timestamp - durationUs;
    }

    /**
     * Confere o codec (uma vez por sessão) e configura o AudioEncoder com o formato do dado.
     * @param {AudioData} data
     * @returns {Promise<boolean>}
     */
    async #configure(data) {
        const { sampleRate, numberOfChannels } = data;
        if (!(await this.#ensureCodec(sampleRate, numberOfChannels))) {
            this.#fail();
            return false;
        }
        const codec = this.#codec;
        if (!this.#active || !codec) {
            return false;
        }
        const encoder = new AudioEncoder({
            output: (chunk, meta) => this.#onChunk(chunk, meta),
            error: () => this.#fail()
        });
        encoder.configure({ codec: codec.codec, sampleRate, numberOfChannels, bitrate: AUDIO_BITRATE });
        this.#encoder = encoder;
        this.#format = { codec: codec.muxCodec, numberOfChannels, sampleRate };
        return true;
    }

    /**
     * Descobre o codec uma única vez; chamadas seguintes reaproveitam o resultado.
     * @param {number} sampleRate
     * @param {number} numberOfChannels
     * @returns {Promise<boolean>}
     */
    async #ensureCodec(sampleRate, numberOfChannels) {
        if (!this.#codec) {
            this.#codec = await findAudioCodec(sampleRate, numberOfChannels).catch(() => null);
        }
        return this.#codec !== null;
    }

    /**
     * @param {EncodedAudioChunk} chunk
     * @param {EncodedAudioChunkMetadata | undefined} meta
     * @returns {void}
     */
    #onChunk(chunk, meta) {
        const format = this.#format;
        if (!format) {
            return;
        }
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        const timestamp = chunk.timestamp + (this.#offsetUs ?? 0);
        const duration = chunk.duration ?? fallbackAudioDurationUs(format);
        this.#chunks.push({ type: chunk.type, timestamp, duration, data });
        if (meta?.decoderConfig) {
            this.#decoderConfig = meta.decoderConfig;
        }
        this.#trim();
    }

    /**
     * Mesma janela do vídeo, mas o áudio não tem keyframe: descarta direto do início.
     * @returns {void}
     */
    #trim() {
        const newest = this.#chunks[this.#chunks.length - 1];
        if (!newest) {
            return;
        }
        let stale = 0;
        while (stale < this.#chunks.length && newest.timestamp - this.#chunks[stale].timestamp > this.#maxSpanUs) {
            stale++;
        }
        if (stale > 0) {
            this.#chunks.splice(0, stale);
        }
    }

    /**
     * Desliga o áudio e descarta o que já foi codificado; avisa `onLost` uma vez se já tinha iniciado.
     * @returns {void}
     */
    #fail() {
        if (this.#failed) {
            return;
        }
        this.#failed = true;
        this.#source.stop();
        this.#closeEncoder();
        this.#resetBuffer();
        if (this.#started) {
            this.#onLost();
        }
    }

    /**
     * @returns {void}
     */
    #resetBuffer() {
        this.#chunks = [];
        this.#decoderConfig = null;
        this.#format = null;
        this.#offsetUs = null;
    }

    /**
     * @returns {void}
     */
    #closeEncoder() {
        if (this.#encoder && this.#encoder.state !== "closed") {
            this.#encoder.close();
        }
        this.#encoder = null;
    }
}
