// @ts-check
import { createFile, MP4BoxBuffer, MultiBufferStream } from "mp4box";
import { ArrayBufferTarget, Muxer } from "mp4-muxer";

/** @typedef {import("mp4box").Sample} Sample */
/** @typedef {import("mp4box").Track} Track */
/** @typedef {import("mp4box").ISOFile} ISOFile */
/** @typedef {import("mp4box").Movie} Movie */
/** @typedef {import("mp4box").SampleEntry} SampleEntry */
/** @typedef {{ codec: string, description: Uint8Array }} DecoderInfo */
/** @typedef {{ codec: "avc" | "hevc", decoderConfig: DecoderInfo }} VideoConfig */
/** @typedef {{ codec: "aac" | "opus", decoderConfig: DecoderInfo }} AudioConfig */
/** @typedef {{ index: number, key: boolean, ptsUs: number, dtsUs: number, durationUs: number }} Timed */
/** @typedef {{ data: Uint8Array, key: boolean, ptsUs: number, dtsUs: number, durationUs: number }} Chunk */
/** @typedef {{ config: VideoConfig, width: number, height: number, rotation: 0 | 90 | 180 | 270, chunks: Chunk[] }} VideoSource */
/** @typedef {{ config: AudioConfig, numberOfChannels: number, sampleRate: number, chunks: Chunk[] }} AudioSource */
/** @typedef {{ baseUs: number, endUs: number, gaps: number, video: VideoSource, audio: AudioSource | null }} Cut */
/** @typedef {{ blob: Blob, durationMs: number, gaps: number, rotation: import("./orientation.js").Rotation }} Remuxed */
/** @typedef {{ esds?: { esd: import("mp4box").ES_Descriptor } }} MpegAudioEntry */

const US_PER_SECOND = 1_000_000;
const US_PER_MS = 1_000;
const MAX_SAMPLE_US = US_PER_SECOND;
const GAP_US = US_PER_SECOND;
const BOX_HEADER_BYTES = 8;
const OPUS_HEAD_BYTES = 19;
const OPUS_MAGIC = new TextEncoder().encode("OpusHead");
const AVC_ENTRY_TYPES = ["avc1", "avc3"];
const HEVC_ENTRY_TYPES = ["hvc1", "hev1"];
const AAC_ENTRY_TYPE = "mp4a";
const OPUS_ENTRY_TYPE = "Opus";
const DECODER_CONFIG_TAG = 4;
const DECODER_SPECIFIC_INFO_TAG = 5;

/**
 * Converte um número de ticks da track em microssegundos inteiros.
 * @param {number} ticks
 * @param {number} timescale
 * @returns {number}
 */
function toUs(ticks, timescale) {
    return Math.round((ticks * US_PER_SECOND) / timescale);
}

/**
 * Serializa o conteúdo de uma box (sem o cabeçalho de 8 bytes), como o mp4-muxer espera em `description`.
 * @param {(stream: MultiBufferStream) => void} writeBox
 * @returns {Uint8Array}
 */
function boxPayload(writeBox) {
    const stream = new MultiBufferStream();
    writeBox(stream);
    return new Uint8Array(stream.buffer, BOX_HEADER_BYTES);
}

/**
 * Converte a matriz do tkhd (ponto fixo 16.16: a, b, ...) em rotação horária de 0, 90, 180 ou 270 graus.
 * Identidade: a=1. 90: a=0, b=1. 180: a=-1. 270: a=0, b=-1. Mesma convenção de rotação do mp4-muxer.
 * @param {ArrayLike<number>} matrix
 * @returns {0 | 90 | 180 | 270}
 */
function rotationFromMatrix(matrix) {
    const a = matrix[0];
    const b = matrix[1];
    if (Math.abs(a) >= Math.abs(b)) {
        return a < 0 ? 180 : 0;
    }
    return b > 0 ? 90 : 270;
}

/**
 * Monta o cabeçalho OpusHead (little-endian) a partir do conteúdo da box dOps (big-endian). Só mapeamento família 0.
 * @param {Uint8Array} payload
 * @returns {Uint8Array}
 */
function opusHead(payload) {
    const src = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
    if (payload.byteLength < 11 || src.getUint8(10) !== 0) {
        throw new Error("unsupported opus mapping");
    }
    const head = new Uint8Array(OPUS_HEAD_BYTES);
    const dst = new DataView(head.buffer);
    head.set(OPUS_MAGIC, 0);
    head[8] = src.getUint8(0);
    head[9] = src.getUint8(1);
    dst.setUint16(10, src.getUint16(2), true);
    dst.setUint32(12, src.getUint32(4), true);
    dst.setInt16(16, src.getInt16(8), true);
    return head;
}

/**
 * @param {ISOFile} file
 * @param {Track} track
 * @returns {SampleEntry}
 */
function entryOf(file, track) {
    return file.getTrackById(track.id).mdia.minf.stbl.stsd.entries[0];
}

/**
 * Configuração de decodificação do vídeo: avcC (H.264) ou hvcC (H.265), sem o cabeçalho da box.
 * @param {SampleEntry} entry
 * @param {string} codecString
 * @returns {VideoConfig | null}
 */
function videoConfigOf(entry, codecString) {
    const visual = /** @type {import("mp4box").VisualSampleEntry} */ (entry);
    const avcC = visual.avcC;
    if (AVC_ENTRY_TYPES.includes(entry.type) && avcC) {
        return { codec: "avc", decoderConfig: { codec: codecString, description: boxPayload((stream) => avcC.write(stream)) } };
    }
    const hvcC = visual.hvcC;
    if (HEVC_ENTRY_TYPES.includes(entry.type) && hvcC) {
        return { codec: "hevc", decoderConfig: { codec: codecString, description: boxPayload((stream) => hvcC.write(stream)) } };
    }
    return null;
}

/**
 * AudioSpecificConfig do esds (AAC), ou OpusHead montado da box dOps (Opus).
 * @param {SampleEntry} entry
 * @param {string} codecString
 * @returns {AudioConfig | null}
 */
function audioConfigOf(entry, codecString) {
    if (entry.type === AAC_ENTRY_TYPE) {
        return aacConfigOf(/** @type {MpegAudioEntry} */ (entry), codecString);
    }
    if (entry.type === OPUS_ENTRY_TYPE) {
        return opusConfigOf(entry);
    }
    return null;
}

/**
 * @param {MpegAudioEntry} entry
 * @param {string} codecString
 * @returns {AudioConfig | null}
 */
function aacConfigOf(entry, codecString) {
    const specificInfo = entry.esds?.esd.findDescriptor(DECODER_CONFIG_TAG)?.findDescriptor(DECODER_SPECIFIC_INFO_TAG);
    const description = /** @type {Uint8Array | undefined} */ (specificInfo?.data);
    return description ? { codec: "aac", decoderConfig: { codec: codecString, description } } : null;
}

/**
 * @param {SampleEntry} entry
 * @returns {AudioConfig | null}
 */
function opusConfigOf(entry) {
    const dOps = entry.boxes?.find((box) => box.type === "dOps");
    if (!dOps) {
        return null;
    }
    const description = opusHead(boxPayload((stream) => dOps.write(stream)));
    return { codec: "opus", decoderConfig: { codec: "opus", description } };
}

/**
 * Amostras completas no arquivo: para no primeiro metadado cujo dado não chegou (cauda cortada).
 * @param {Sample[]} samples
 * @param {number} byteLength
 * @returns {Sample[]}
 */
function usablePrefix(samples, byteLength) {
    const firstIncomplete = samples.findIndex((sample) => sample.offset + sample.size > byteLength);
    return firstIncomplete < 0 ? samples : samples.slice(0, firstIncomplete);
}

/**
 * @param {number[]} values
 * @returns {number}
 */
function median(values) {
    if (values.length === 0) {
        return 0;
    }
    const sorted = [...values].sort((x, y) => x - y);
    return sorted[Math.floor(sorted.length / 2)];
}

/**
 * Tempos em microssegundos de cada amostra completa, sem dados. Duração = min(declarada, delta de DTS, 1 s);
 * a última usa a mediana das deltas.
 * @param {Sample[]} samples
 * @param {number} byteLength
 * @returns {Timed[]}
 */
function timedSamples(samples, byteLength) {
    const usable = usablePrefix(samples, byteLength);
    const dts = usable.map((sample) => toUs(sample.dts, sample.timescale));
    const deltas = dts.slice(1).map((value, i) => value - dts[i]);
    const fallback = median(deltas);
    return usable.map((sample, index) => {
        const delta = index + 1 < usable.length ? deltas[index] : fallback;
        const declaredUs = toUs(sample.duration, sample.timescale);
        return {
            index,
            key: sample.is_sync,
            ptsUs: toUs(sample.cts, sample.timescale),
            dtsUs: dts[index],
            durationUs: Math.max(0, Math.min(declaredUs, delta, MAX_SAMPLE_US))
        };
    });
}

/**
 * Último keyframe com pts <= startUs; se não houver, o primeiro keyframe. Índice -1 se não houver nenhum.
 * @param {Timed[]} frames
 * @param {number} startUs
 * @returns {number}
 */
function keyframeIndexAt(frames, startUs) {
    let index = -1;
    frames.forEach((frame, i) => {
        if (frame.key && frame.ptsUs <= startUs) {
            index = i;
        }
    });
    return index >= 0 ? index : frames.findIndex((frame) => frame.key);
}

/**
 * Saltos de DTS maiores que 1 s a partir do início da janela (informativo).
 * @param {Timed[]} frames
 * @returns {number}
 */
function countGaps(frames) {
    return frames.slice(1).filter((frame, i) => frame.dtsUs - frames[i].dtsUs > GAP_US).length;
}

/**
 * Janela: termina no fim do vídeo e começa targetDurationMs antes, recuada até um keyframe.
 * A base de tempo é o DTS do keyframe inicial.
 * @param {Timed[]} frames
 * @param {number} targetDurationMs
 * @returns {{ first: number, baseUs: number, endUs: number, gaps: number } | null}
 */
function videoWindow(frames, targetDurationMs) {
    const endUs = frames.reduce((max, frame) => Math.max(max, frame.ptsUs + frame.durationUs), 0);
    const first = keyframeIndexAt(frames, endUs - targetDurationMs * US_PER_MS);
    if (first < 0) {
        return null;
    }
    const span = frames.slice(first);
    return { first, baseUs: span[0].dtsUs, endUs, gaps: countGaps(span) };
}

/**
 * Copia só os dados das amostras pedidas. Null se alguma amostra não estiver disponível.
 * @param {ISOFile} file
 * @param {number} trackId
 * @param {Timed[]} frames
 * @returns {Chunk[] | null}
 */
function fetchChunks(file, trackId, frames) {
    const chunks = [];
    for (const frame of frames) {
        const sample = file.getTrackSample(trackId, frame.index);
        if (!sample?.data) {
            return null;
        }
        chunks.push({ data: sample.data, key: frame.key, ptsUs: frame.ptsUs, dtsUs: frame.dtsUs, durationUs: frame.durationUs });
    }
    return chunks;
}

/**
 * Lê o MP4 inteiro (moov + moofs, ou mdat contínuo) e devolve o arquivo parseado com o Movie.
 * keepMdatData: sem ele o mp4box descarta o mdat e getTrackSample não tem dados.
 * @param {ArrayBuffer} buffer
 * @returns {{ file: ISOFile, info: Movie } | null}
 */
function parseFile(buffer) {
    const file = createFile(true);
    const state = { info: /** @type {Movie | null} */ (null) };
    file.onReady = (info) => {
        state.info = info;
    };
    file.appendBuffer(MP4BoxBuffer.fromArrayBuffer(buffer, 0));
    file.flush();
    return state.info ? { file, info: state.info } : null;
}

/**
 * @param {ISOFile} file
 * @param {Track} track
 * @param {Chunk[]} chunks
 * @returns {VideoSource | null}
 */
function videoSourceOf(file, track, chunks) {
    const config = videoConfigOf(entryOf(file, track), track.codec);
    if (!config || !track.video) {
        return null;
    }
    return {
        config,
        width: track.video.width,
        height: track.video.height,
        rotation: rotationFromMatrix(track.matrix),
        chunks
    };
}

/**
 * Áudio opcional: sem amostras na janela, sem config montável ou sem dados, devolve null (gera só vídeo).
 * @param {ISOFile} file
 * @param {Track | undefined} track
 * @param {Timed[]} timed
 * @param {{ baseUs: number, endUs: number }} span
 * @returns {AudioSource | null}
 */
function audioSourceAt(file, track, timed, span) {
    if (!track || !track.audio) {
        return null;
    }
    const frames = timed.filter((frame) => frame.dtsUs >= span.baseUs && frame.ptsUs <= span.endUs);
    const config = audioConfigOf(entryOf(file, track), track.codec);
    const chunks = config && frames.length > 0 ? fetchChunks(file, track.id, frames) : null;
    if (!config || !chunks) {
        return null;
    }
    return { config, numberOfChannels: track.audio.channel_count, sampleRate: track.audio.sample_rate, chunks };
}

/**
 * Lê do buffer só o recorte pedido: configs e chunks copiados. O arquivo parseado não sai daqui.
 * @param {ArrayBuffer} buffer
 * @param {number} targetDurationMs
 * @returns {Cut | null}
 */
function readCut(buffer, targetDurationMs) {
    const parsed = parseFile(buffer);
    const videoTrack = parsed?.info.videoTracks[0];
    if (!parsed || !videoTrack) {
        return null;
    }
    const { file, info } = parsed;
    const videoTimed = timedSamples(file.getTrackSamplesInfo(videoTrack.id), buffer.byteLength);
    const span = videoWindow(videoTimed, targetDurationMs);
    if (!span) {
        return null;
    }
    const videoChunks = fetchChunks(file, videoTrack.id, videoTimed.slice(span.first));
    const video = videoChunks ? videoSourceOf(file, videoTrack, videoChunks) : null;
    if (!video) {
        return null;
    }
    const audioTrack = info.audioTracks[0];
    const audioTimed = audioTrack ? timedSamples(file.getTrackSamplesInfo(audioTrack.id), buffer.byteLength) : [];
    const audio = audioSourceAt(file, audioTrack, audioTimed, span);
    return { baseUs: span.baseUs, endUs: span.endUs, gaps: span.gaps, video, audio };
}

/**
 * @param {import("mp4-muxer").Muxer<ArrayBufferTarget>} muxer
 * @param {VideoSource} video
 * @param {number} baseUs
 * @returns {void}
 */
function addVideoChunks(muxer, video, baseUs) {
    video.chunks.forEach((chunk, i) => {
        const meta = i === 0 ? { decoderConfig: video.config.decoderConfig } : undefined;
        muxer.addVideoChunkRaw(chunk.data, chunk.key ? "key" : "delta", chunk.ptsUs - baseUs, chunk.durationUs, meta, chunk.ptsUs - chunk.dtsUs);
    });
}

/**
 * @param {import("mp4-muxer").Muxer<ArrayBufferTarget>} muxer
 * @param {AudioSource} audio
 * @param {number} baseUs
 * @returns {void}
 */
function addAudioChunks(muxer, audio, baseUs) {
    const { codec, description } = audio.config.decoderConfig;
    const decoderConfig = { codec, description, numberOfChannels: audio.numberOfChannels, sampleRate: audio.sampleRate };
    audio.chunks.forEach((chunk, i) => {
        const meta = i === 0 ? { decoderConfig } : undefined;
        muxer.addAudioChunkRaw(chunk.data, chunk.key ? "key" : "delta", chunk.ptsUs - baseUs, chunk.durationUs, meta);
    });
}

/**
 * Soma duas rotações (cw) e volta para 0, 90, 180 ou 270.
 * @param {import("./orientation.js").Rotation} source rotação já gravada no tkhd
 * @param {import("./orientation.js").Rotation} requested rotação pedida para corrigir a orientação
 * @returns {import("./orientation.js").Rotation}
 */
function composeRotation(source, requested) {
    return /** @type {import("./orientation.js").Rotation} */ ((source + requested) % 360);
}

/**
 * Remuxa o recorte: sem re-encode, com faststart e timestamps a partir do keyframe inicial.
 * A rotação final soma a do tkhd com a pedida (cw); largura e altura saem na orientação final.
 * @param {Cut} cut
 * @param {import("./orientation.js").Rotation} requested
 * @returns {Remuxed}
 */
function muxCut(cut, requested) {
    const target = new ArrayBufferTarget();
    const { video, audio } = cut;
    const rotation = composeRotation(video.rotation, requested);
    const muxer = new Muxer({
        target,
        video: { codec: video.config.codec, width: video.width, height: video.height, rotation },
        ...(audio ? { audio: { codec: audio.config.codec, numberOfChannels: audio.numberOfChannels, sampleRate: audio.sampleRate } } : {}),
        fastStart: "in-memory",
        firstTimestampBehavior: "cross-track-offset"
    });
    addVideoChunks(muxer, video, cut.baseUs);
    if (audio) {
        addAudioChunks(muxer, audio, cut.baseUs);
    }
    muxer.finalize();
    return {
        blob: new Blob([target.buffer], { type: "video/mp4" }),
        durationMs: Math.round((cut.endUs - cut.baseUs) / US_PER_MS),
        gaps: cut.gaps,
        rotation
    };
}

/**
 * Remuxa um MP4 do MediaRecorder (sem re-encode) para um MP4 normal com duração correta, cortado na janela pedida.
 * Só atua em "video/mp4". Qualquer falha devolve null e o chamador mantém o blob original (sem a correção de orientação).
 * @param {Blob} blob
 * @param {number} targetDurationMs
 * @param {import("./orientation.js").Rotation} [rotation] rotação cw a somar à do arquivo (0 mantém a original)
 * @returns {Promise<Remuxed | null>}
 */
export async function remuxRecording(blob, targetDurationMs, rotation = 0) {
    if (blob.type !== "video/mp4") {
        return null;
    }
    try {
        const cut = readCut(await blob.arrayBuffer(), targetDurationMs);
        return cut ? muxCut(cut, rotation) : null;
    } catch {
        return null;
    }
}
