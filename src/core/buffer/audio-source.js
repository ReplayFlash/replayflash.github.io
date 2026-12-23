// @ts-check
import workletUrl from "./pcm-capture-worklet.js?url&no-inline";
import { batchDurationUs, batchTimestampUs, monotonicStampUs, toAudioDataInit } from "./pcm-batch.js";

/** @typedef {{ sampleRate: number, numberOfChannels: number }} AudioSourceFormat */
/** @typedef {import("./pcm-batch.js").PcmBatch} PcmBatch */
/** @typedef {{ readable: ReadableStream<AudioData> }} AudioTrackProcessor */
/** @typedef {new (init: { track: MediaStreamTrack }) => AudioTrackProcessor} AudioTrackProcessorConstructor */
/**
 * Fonte de AudioData para o WebCodecs. `start` rejeita quando o áudio não pode começar (AudioWorklet); no
 * MediaStreamTrackProcessor nunca rejeita e reporta falhas depois de iniciado por `onFailure`. Quem recebe `onData`
 * fecha o AudioData.
 * `timeline`: "performance" = timestamps já no relógio de performance.now() (µs); "frames" = relógio próprio da fonte,
 * que o gravador desloca para o relógio do vídeo. `format`: formato conhecido antes do primeiro dado (null no MSTP).
 * @typedef {{ readonly timeline: "performance" | "frames", readonly format: AudioSourceFormat | null,
 *   start(onData: (data: AudioData) => void, onFailure: () => void): Promise<void>, stop(): void }} AudioFrameSource
 */

const MAX_CHANNELS = 2;
const RESUME_TIMEOUT_MS = 1500;
const WORKLET_NAME = "pcm-capture";
const US_PER_SECOND = 1_000_000;
/** Contextos que já carregaram o módulo do worklet (addModule não deve repetir no mesmo contexto). */
/** @type {WeakSet<BaseAudioContext>} */
const contextsWithWorklet = new WeakSet();

/**
 * MediaStreamTrackProcessor (Chrome/Edge/Android); não está no lib.dom, por isso o tipo é local.
 * @returns {AudioTrackProcessorConstructor | null}
 */
function getAudioTrackProcessor() {
    const scope = /** @type {{ MediaStreamTrackProcessor?: AudioTrackProcessorConstructor }} */ (/** @type {unknown} */ (globalThis));
    return scope.MediaStreamTrackProcessor ?? null;
}

/**
 * Captura de PCM por AudioWorklet exige AudioContext, AudioWorkletNode, AudioData e AudioEncoder (Safari 26 tem todos).
 * @returns {boolean}
 */
function isAudioWorkletCaptureSupported() {
    return typeof AudioContext !== "undefined" && typeof AudioWorkletNode !== "undefined"
        && typeof AudioData !== "undefined" && typeof AudioEncoder !== "undefined";
}

/**
 * Indica se existe algum caminho de captura de áudio para o buffer WebCodecs.
 * @returns {boolean}
 */
export function isAudioCaptureSupported() {
    return getAudioTrackProcessor() !== null || isAudioWorkletCaptureSupported();
}

/**
 * Espera o AudioContext ficar "running"; o iOS pode deixá-lo suspenso até um gesto do usuário.
 * @param {AudioContext} context
 * @returns {Promise<void>}
 */
async function resumeContext(context) {
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("audioUnavailable")), RESUME_TIMEOUT_MS);
    });
    try {
        await Promise.race([context.resume(), timeout]);
    } finally {
        clearTimeout(timer);
    }
    if (context.state !== "running") {
        throw new Error("audioUnavailable");
    }
}

/**
 * Carrega o módulo do worklet uma vez por contexto.
 * @param {AudioContext} context
 * @returns {Promise<void>}
 */
async function loadWorklet(context) {
    if (contextsWithWorklet.has(context)) {
        return;
    }
    await context.audioWorklet.addModule(workletUrl);
    contextsWithWorklet.add(context);
}

/**
 * Base que converte o relógio do contexto em performance.now() (µs), lida de getOutputTimestamp().
 * Null quando a leitura não existe ou vem zerada.
 * @param {AudioContext} context
 * @returns {number | null}
 */
function readClockBaseUs(context) {
    if (typeof context.getOutputTimestamp !== "function") {
        return null;
    }
    const timestamp = context.getOutputTimestamp();
    const contextTime = timestamp.contextTime ?? 0;
    const performanceTime = timestamp.performanceTime ?? 0;
    if (contextTime <= 0 || performanceTime <= 0) {
        return null;
    }
    return performanceTime * 1000 - contextTime * US_PER_SECOND;
}

/**
 * Caminho 1: MediaStreamTrackProcessor. A leitura roda em segundo plano; falha ou fim inesperado vira `onFailure`.
 * @implements {AudioFrameSource}
 */
class ProcessorAudioSource {
    /** @type {"frames"} */
    timeline = "frames";

    /** @type {null} */
    format = null;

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
     * Para a leitura; a track do microfone não é parada aqui (ela pertence à câmera).
     * @returns {void}
     */
    stop() {
        this.#stopped = true;
        this.#reader?.cancel().catch(() => undefined);
        this.#reader = null;
    }
}

/**
 * Caminho 2: AudioWorklet que entrega PCM, codificado pelo AudioEncoder. Usa o contexto externo quando vier
 * (o dono é quem criou); senão cria e fecha o próprio.
 * @implements {AudioFrameSource}
 */
class WorkletAudioSource {
    /** @type {"performance" | "frames"} */
    timeline = "frames";

    /** @type {AudioSourceFormat | null} */
    format = null;

    /** @type {MediaStreamTrack} */
    #track;

    /** @type {AudioContext | null} */
    #externalContext;

    /** @type {AudioContext | null} */
    #context = null;

    #ownsContext = false;

    /** @type {MediaStreamAudioSourceNode | null} */
    #input = null;

    /** @type {AudioWorkletNode | null} */
    #worklet = null;

    /** @type {GainNode | null} */
    #mute = null;

    /** @type {((data: AudioData) => void) | null} */
    #onData = null;

    /** @type {(() => void) | null} */
    #onFailure = null;

    /** @type {(() => void) | null} */
    #stateListener = null;

    /** @type {number | null} */
    #clockBaseUs = null;

    #lastStampUs = -Infinity;
    #lastDurationUs = 0;
    #stopped = true;

    /**
     * @param {MediaStreamTrack} track
     * @param {AudioContext | null} audioContext
     */
    constructor(track, audioContext) {
        this.#track = track;
        this.#externalContext = audioContext;
    }

    /**
     * Rejeita com `audioUnavailable` quando o contexto não roda. O codec é checado pelo gravador, a partir de `format`.
     * @param {(data: AudioData) => void} onData
     * @param {() => void} onFailure
     * @returns {Promise<void>}
     */
    async start(onData, onFailure) {
        this.#onData = onData;
        this.#onFailure = onFailure;
        try {
            await this.#open();
        } catch {
            this.stop();
            throw new Error("audioUnavailable");
        }
        this.#stopped = false;
    }

    /**
     * @returns {Promise<void>}
     */
    async #open() {
        const context = this.#externalContext ?? new AudioContext();
        this.#context = context;
        this.#ownsContext = this.#externalContext === null;
        await loadWorklet(context);
        const input = context.createMediaStreamSource(new MediaStream([this.#track]));
        this.#input = input;
        await resumeContext(context);
        this.#clockBaseUs = readClockBaseUs(context);
        this.timeline = this.#clockBaseUs === null ? "frames" : "performance";
        const numberOfChannels = Math.min(MAX_CHANNELS, input.channelCount);
        this.format = { sampleRate: context.sampleRate, numberOfChannels };
        this.#connect(context, input, numberOfChannels);
    }

    /**
     * Grafo: microfone → worklet → ganho 0 → destino. O ganho zero só faz o grafo processar sem tocar som.
     * @param {AudioContext} context
     * @param {MediaStreamAudioSourceNode} input
     * @param {number} numberOfChannels
     * @returns {void}
     */
    #connect(context, input, numberOfChannels) {
        const worklet = new AudioWorkletNode(context, WORKLET_NAME, {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [numberOfChannels],
            channelCount: numberOfChannels,
            channelCountMode: "explicit",
            channelInterpretation: "speakers"
        });
        const mute = context.createGain();
        mute.gain.value = 0;
        worklet.port.onmessage = (event) => this.#onBatch(/** @type {PcmBatch} */ (event.data), context);
        input.connect(worklet);
        worklet.connect(mute);
        mute.connect(context.destination);
        this.#stateListener = () => this.#onStateChange(context);
        context.addEventListener("statechange", this.#stateListener);
        this.#worklet = worklet;
        this.#mute = mute;
    }

    /**
     * @param {PcmBatch} batch
     * @param {AudioContext} context
     * @returns {void}
     */
    #onBatch(batch, context) {
        if (this.#stopped || !this.#onData || !this.#onFailure) {
            return;
        }
        try {
            const timestampUs = this.#stampUs(batch, context);
            this.#onData(new AudioData(toAudioDataInit(batch, context.sampleRate, timestampUs)));
        } catch {
            this.#onFailure();
        }
    }

    /**
     * Timestamp do lote. Com base de saída: relógio de performance (base atualizada a cada lote, sem offset fixo nem drift).
     * Sem ela: índice de quadros. Nunca volta no tempo: se der menor que o último, usa o último + duração.
     * @param {PcmBatch} batch
     * @param {AudioContext} context
     * @returns {number}
     */
    #stampUs(batch, context) {
        const frameUs = batchTimestampUs(batch.frameIndex, context.sampleRate);
        const durationUs = batchDurationUs(batch.channels[0].length, context.sampleRate);
        const raw = this.timeline === "performance" ? this.#readClockBaseUs(context) + frameUs : frameUs;
        const stamp = monotonicStampUs(raw, this.#lastStampUs, this.#lastDurationUs);
        this.#lastStampUs = stamp;
        this.#lastDurationUs = durationUs;
        return stamp;
    }

    /**
     * Atualiza a base quando a leitura é válida; senão mantém a última.
     * @param {AudioContext} context
     * @returns {number}
     */
    #readClockBaseUs(context) {
        const base = readClockBaseUs(context);
        if (base !== null) {
            this.#clockBaseUs = base;
        }
        return this.#clockBaseUs ?? 0;
    }

    /**
     * Interrupção do sistema (ligação, troca de app) suspende o contexto: o áudio é dado como perdido.
     * @param {AudioContext} context
     * @returns {void}
     */
    #onStateChange(context) {
        if (this.#context === context && !this.#stopped && context.state !== "running") {
            this.#onFailure?.();
        }
    }

    /**
     * Desconecta os nós, fecha a porta e fecha o contexto só se ele foi criado aqui. A track do microfone continua viva.
     * @returns {void}
     */
    stop() {
        this.#stopped = true;
        const context = this.#context;
        if (context && this.#stateListener) {
            context.removeEventListener("statechange", this.#stateListener);
        }
        this.#stateListener = null;
        this.#input?.disconnect();
        this.#mute?.disconnect();
        if (this.#worklet) {
            this.#worklet.port.onmessage = null;
            this.#worklet.port.close();
            this.#worklet.disconnect();
        }
        if (context && this.#ownsContext) {
            context.close().catch(() => undefined);
        }
        this.#context = null;
        this.#input = null;
        this.#worklet = null;
        this.#mute = null;
        this.#onData = null;
        this.#onFailure = null;
        this.#lastStampUs = -Infinity;
        this.#lastDurationUs = 0;
    }
}

/**
 * Escolhe a fonte de áudio: MediaStreamTrackProcessor quando existe; senão AudioWorklet; senão null.
 * `audioContext` só é usado pelo AudioWorklet.
 * @param {MediaStreamTrack} track
 * @param {AudioContext | null} [audioContext]
 * @returns {AudioFrameSource | null}
 */
export function createAudioFrameSource(track, audioContext = null) {
    const Processor = getAudioTrackProcessor();
    if (Processor) {
        return new ProcessorAudioSource(track, Processor);
    }
    return isAudioWorkletCaptureSupported() ? new WorkletAudioSource(track, audioContext) : null;
}
