// @ts-check
// Roda em AudioWorkletGlobalScope, sem imports: o Vite copia este arquivo como asset (ver audio-source.js).

/**
 * @typedef {{ readonly port: MessagePort, process(inputs: Float32Array[][]): boolean }} ProcessorLike
 */

const BATCH_FRAMES = 1024;
const MAX_CHANNELS = 2;

/**
 * Globais do AudioWorkletGlobalScope: `currentFrame` é o índice, no relógio do contexto, do primeiro quadro do bloco.
 * @typedef {{ AudioWorkletProcessor: new () => ProcessorLike, currentFrame: number }} WorkletScope
 */
/** @type {WorkletScope} */
const scope = /** @type {WorkletScope} */ (/** @type {unknown} */ (globalThis));
/** @type {{ registerProcessor(name: string, processor: new () => ProcessorLike): void }} */
const registry = /** @type {{ registerProcessor(name: string, processor: new () => ProcessorLike): void }} */ (/** @type {unknown} */ (globalThis));

class PcmCaptureProcessor extends scope.AudioWorkletProcessor {
    /** Primeiro quadro do lote em montagem, no relógio do contexto (mesmo de getOutputTimestamp). */
    #batchStart = 0;
    #filled = 0;
    /** @type {Float32Array[]} */
    #buffers = [];

    /**
     * Blocos de 128 quadros (tamanho fixo do render quantum) juntados em lotes de 1024 por canal.
     * @param {Float32Array[][]} inputs
     * @returns {boolean}
     */
    process(inputs) {
        const input = inputs[0];
        if (!input || input.length === 0) {
            return true;
        }
        if (this.#filled === 0) {
            this.#startBatch(Math.min(MAX_CHANNELS, input.length));
        }
        const frames = input[0].length;
        this.#buffers.forEach((buffer, channel) => buffer.set(input[channel] ?? input[0], this.#filled));
        this.#filled += frames;
        if (this.#filled >= BATCH_FRAMES) {
            this.#flush();
        }
        return true;
    }

    /**
     * @param {number} channelCount
     */
    #startBatch(channelCount) {
        this.#batchStart = scope.currentFrame;
        this.#buffers = Array.from({ length: channelCount }, () => new Float32Array(BATCH_FRAMES));
    }

    /**
     * Envia o lote com transferência dos buffers (sem cópia); o próximo lote aloca novos.
     */
    #flush() {
        const channels = this.#buffers;
        this.port.postMessage({ channels, frameIndex: this.#batchStart }, channels.map((channel) => channel.buffer));
        this.#filled = 0;
        this.#buffers = [];
    }
}

registry.registerProcessor("pcm-capture", PcmCaptureProcessor);
