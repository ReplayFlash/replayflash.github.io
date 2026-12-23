// @ts-check

/**
 * Lote de PCM enviado pelo AudioWorklet: canais planares (1 ou 2) e índice do primeiro quadro desde o início da captura.
 * @typedef {{ channels: Float32Array[], frameIndex: number }} PcmBatch
 */

const US_PER_SECOND = 1_000_000;

/**
 * Timestamp, em microssegundos, do primeiro quadro do lote no relógio da captura.
 * @param {number} frameIndex
 * @param {number} sampleRate
 * @returns {number}
 */
export function batchTimestampUs(frameIndex, sampleRate) {
    return Math.round(frameIndex / sampleRate * US_PER_SECOND);
}

/**
 * Duração, em microssegundos, de um lote com `numberOfFrames` quadros.
 * @param {number} numberOfFrames
 * @param {number} sampleRate
 * @returns {number}
 */
export function batchDurationUs(numberOfFrames, sampleRate) {
    return Math.round(numberOfFrames / sampleRate * US_PER_SECOND);
}

/**
 * Concatena os canais no formato planar: todas as amostras do canal 0, depois as do canal 1.
 * @param {Float32Array[]} channels
 * @returns {Float32Array<ArrayBuffer>}
 */
function concatPlanar(channels) {
    const frames = channels[0].length;
    const out = new Float32Array(frames * channels.length);
    channels.forEach((channel, index) => out.set(channel, index * frames));
    return out;
}

/**
 * Timestamp que nunca volta no tempo: se `rawUs` ficar atrás do último, usa o último mais a sua duração.
 * @param {number} rawUs
 * @param {number} lastUs timestamp do lote anterior (-Infinity no primeiro)
 * @param {number} lastDurationUs duração do lote anterior
 * @returns {number}
 */
export function monotonicStampUs(rawUs, lastUs, lastDurationUs) {
    return rawUs < lastUs ? lastUs + lastDurationUs : rawUs;
}

/**
 * Parâmetros do AudioData (f32-planar) para um lote, com o timestamp já calculado por quem chama.
 * @param {PcmBatch} batch
 * @param {number} sampleRate
 * @param {number} timestampUs
 * @returns {AudioDataInit}
 */
export function toAudioDataInit(batch, sampleRate, timestampUs) {
    return {
        format: "f32-planar",
        sampleRate,
        numberOfFrames: batch.channels[0].length,
        numberOfChannels: batch.channels.length,
        timestamp: timestampUs,
        data: concatPlanar(batch.channels)
    };
}
