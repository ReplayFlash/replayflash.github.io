// @ts-check

/**
 * Fonte de AudioData para o WebCodecs, via MediaStreamTrackProcessor. `start` nunca rejeita: falhas depois de
 * iniciado vão por `onFailure`. Quem recebe `onData` fecha o AudioData.
 * @typedef {{ start(onData: (data: AudioData) => void, onFailure: () => void): Promise<void>, stop(): void }} AudioFrameSource
 */
/** @typedef {{ readable: ReadableStream<AudioData> }} AudioTrackProcessor */
/** @typedef {new (init: { track: MediaStreamTrack }) => AudioTrackProcessor} AudioTrackProcessorConstructor */

/**
 * MediaStreamTrackProcessor (Chrome/Edge/Android); não está no lib.dom, por isso o tipo é local.
 * @returns {AudioTrackProcessorConstructor | null}
 */
function getAudioTrackProcessor() {
    const scope = /** @type {{ MediaStreamTrackProcessor?: AudioTrackProcessorConstructor }} */ (/** @type {unknown} */ (globalThis));
    return scope.MediaStreamTrackProcessor ?? null;
}

/**
 * Indica se o aparelho consegue capturar áudio para o buffer WebCodecs (só com MediaStreamTrackProcessor).
 * Sem ele, o áudio vai pelo MediaRecorder.
 * @returns {boolean}
 */
export function isAudioCaptureSupported() {
    return getAudioTrackProcessor() !== null;
}

/**
 * Lê a track de áudio pelo MediaStreamTrackProcessor. A leitura roda em segundo plano; falha ou fim inesperado vira `onFailure`.
 * A track do microfone não é parada aqui (ela pertence à câmera).
 */
class ProcessorAudioSource {
    /** @type {MediaStreamTrack} */
    #track;

    /** @type {AudioTrackProcessorConstructor} */
    #Processor;

    /** @type {ReadableStreamDefaultReader<AudioData> | null} */
    #reader = null;

    #stopped = true;

    /**
     * @param {MediaStreamTrack} track
     * @param {AudioTrackProcessorConstructor} Processor
     */
    constructor(track, Processor) {
        this.#track = track;
        this.#Processor = Processor;
    }

    /**
     * @param {(data: AudioData) => void} onData
     * @param {() => void} onFailure
     * @returns {Promise<void>}
     */
    async start(onData, onFailure) {
        this.#stopped = false;
        try {
            this.#reader = new this.#Processor({ track: this.#track }).readable.getReader();
        } catch {
            this.#stopped = true;
            onFailure();
            return;
        }
        this.#pump(this.#reader, onData).catch(() => undefined).finally(() => {
            if (!this.#stopped) {
                onFailure();
            }
        });
    }

    /**
     * @param {ReadableStreamDefaultReader<AudioData>} reader
     * @param {(data: AudioData) => void} onData
     * @returns {Promise<void>}
     */
    async #pump(reader, onData) {
        for (;;) {
            const { value, done } = await reader.read();
            if (done) {
                return;
            }
            if (this.#stopped) {
                value.close();
                return;
            }
            onData(value);
        }
    }

    /**
     * @returns {void}
     */
    stop() {
        this.#stopped = true;
        this.#reader?.cancel().catch(() => undefined);
        this.#reader = null;
    }
}

/**
 * Cria a fonte de áudio pelo MediaStreamTrackProcessor; sem ele, devolve null.
 * @param {MediaStreamTrack} track
 * @returns {AudioFrameSource | null}
 */
export function createAudioFrameSource(track) {
    const Processor = getAudioTrackProcessor();
    return Processor ? new ProcessorAudioSource(track, Processor) : null;
}
