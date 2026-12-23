// @ts-check
import { AUDIO_BITRATE, AUDIO_CODECS } from "../../config/constants.js";

/** @typedef {import("../../config/constants.js").AudioCodecOption} AudioCodecOption */

const OPUS_SAMPLE_RATE = 48000;

/**
 * Descobre o primeiro codec de áudio de AUDIO_CODECS que o aparelho codifica com o formato pedido.
 * @param {number} sampleRate
 * @param {number} numberOfChannels
 * @returns {Promise<AudioCodecOption | null>}
 */
export async function findAudioCodec(sampleRate, numberOfChannels) {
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
