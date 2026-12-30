// @ts-check
import { AUDIO_BITRATE, RECORDER_MAX_CONCURRENT, RECORDER_SEGMENT_SECONDS, RESOLUTIONS } from "../../config/constants.js";
import { bitrateForSize, effectiveFrameRate } from "../bitrate.js";
import { orientedSize } from "../orientation.js";
import { ZoomedSource } from "./composed-source.js";

/** @typedef {import("./types.js").ReplayClip} ReplayClip */
/** @typedef {import("./types.js").BufferOptions} BufferOptions */
/** @typedef {{ recorder: MediaRecorder, stream: MediaStream, startedAt: number, chunks: Blob[], ended: boolean }} RecorderSegment */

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
const ZOOM_CHECK_MS = 500;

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
 * Intervalo entre inícios de segmento: não menor que RECORDER_SEGMENT_SECONDS e tal que a janela
 * (antes + depois) caiba em RECORDER_MAX_CONCURRENT - 1 intervalos. Com 30 + 2 s e 3 encoders, vale 16 s.
 * @param {number} windowSeconds
 * @returns {number}
 */
function segmentPeriodSeconds(windowSeconds) {
    return Math.max(RECORDER_SEGMENT_SECONDS, Math.ceil(windowSeconds / (RECORDER_MAX_CONCURRENT - 1)));
}

/**
 * Pede ao recorder o que já foi gravado sem interromper a gravação. Se o recorder não responder a tempo,
 * remove o listener pendente.
 * @param {MediaRecorder} recorder
 * @returns {Promise<void>}
 */
function requestRecordedData(recorder) {
    if (recorder.state !== "recording") {
        return Promise.resolve();
    }
    return new Promise((resolve) => {
        const onData = () => {
            clearTimeout(timer);
            resolve();
        };
        const timer = setTimeout(() => {
            recorder.removeEventListener("dataavailable", onData);
            resolve();
        }, DATA_REQUEST_TIMEOUT_MS);
        recorder.addEventListener("dataavailable", onData, { once: true });
        recorder.requestData();
    });
}

/**
 * Fallback de buffer circular com MediaRecorder: segmentos escalonados que se sobrepõem.
 * Mais pesado que WebCodecs, mas funciona onde o encoder de quadros não existe.
 *
 * Limite de encoders: os segmentos começam a cada `periodSeconds` e vivem até `before + after + period`.
 * Um segmento só é podado quando o seguinte já tem idade >= before + after, então sempre existe um segmento
 * que começou antes de (clique - before) enquanto houver captura pendente. Em regime, são 3 encoders.
 * Troca: um clipe guardado pode ter até `before + after + period` segundos; o player pula o excesso
 * (getPlaybackStartSeconds). Trocas de zoom valem no próximo segmento, ou seja, em até um período.
 */
export class RecorderReplayBuffer {
    /** @type {"mediarecorder"} */
    kind = "mediarecorder";

    /** @type {MediaStream} */
    #stream;

    /** Stream que os novos segmentos gravam: a da câmera, ou a ampliada quando há zoom digital. @type {MediaStream} */
    #recordStream;

    /** @type {ZoomedSource | null} */
    #zoomed = null;

    /** Stream de saída da fonte ampliada enquanto ela estiver aberta. @type {MediaStream | null} */
    #zoomOutput = null;

    /** Momento em que o zoom voltou a 1; null enquanto o zoom está acima de 1. @type {number | null} */
    #unzoomedSince = null;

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

    /** @type {ReturnType<typeof setInterval> | null} */
    #zoomTimer = null;

    /** @type {number} */
    #windowMs;

    /** @type {number} */
    #periodMs;

    /** Vida máxima de um segmento: janela + período. @type {number} */
    #lifetimeMs;

    #running = false;
    #capturing = false;
    #exporting = false;
    #zoomOpening = false;
    #zoomFailed = false;
    #failureReported = false;

    /**
     * @param {MediaStream} stream
     * @param {BufferOptions} options
     */
    constructor(stream, options) {
        this.#stream = stream;
        this.#recordStream = stream;
        this.#options = options;
        this.#hasAudio = stream.getAudioTracks().length > 0;
        this.#mimeType = pickMimeType(this.#hasAudio);
        this.#windowMs = (options.beforeSeconds + options.afterSeconds) * MS_PER_SECOND;
        this.#periodMs = segmentPeriodSeconds(options.beforeSeconds + options.afterSeconds) * MS_PER_SECOND;
        this.#lifetimeMs = this.#windowMs + this.#periodMs;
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
        this.#timer = setInterval(() => this.#startSegment(), this.#periodMs);
        this.#zoomTimer = setInterval(() => this.#checkZoom(), ZOOM_CHECK_MS);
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
        if (this.#zoomTimer !== null) {
            clearInterval(this.#zoomTimer);
            this.#zoomTimer = null;
        }
        for (const segment of this.#segments) {
            this.#discard(segment);
        }
        this.#segments = [];
        this.#unzoomedSince = null;
        this.#releaseZoom();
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
     * O clipe pode ter até before + after + período segundos (o trecho antes do clique pode ser maior que o pedido).
     * @param {{ beforeMs: number, afterMs: number, rotation?: import("../orientation.js").Rotation }} options
     * @returns {Promise<ReplayClip>}
     */
    async capture({ beforeMs, afterMs, rotation = 0 }) {
        if (this.#capturing) {
            throw new Error("busy");
        }
        this.#capturing = true;
        try {
            const pressMs = performance.now();
            await wait(afterMs);
            return await this.#exportSegment(pressMs - beforeMs, beforeMs + afterMs, rotation);
        } finally {
            this.#capturing = false;
        }
    }

    /**
     * Escolhe e exporta o segmento. O remux do MP4 roda depois da janela de poda, para não segurar a poda.
     * @param {number} targetMs
     * @param {number} targetDurationMs
     * @param {import("../orientation.js").Rotation} rotation
     * @returns {Promise<ReplayClip>}
     */
    async #exportSegment(targetMs, targetDurationMs, rotation) {
        const clip = await this.#buildExportClip(targetMs, targetDurationMs);
        return this.#remuxClip(clip, rotation);
    }

    /**
     * Monta o clipe do segmento escolhido. Enquanto monta, a poda fica parada para não soltar o segmento escolhido.
     * Erra se o buffer parou no meio da exportação ou se o clipe saiu vazio.
     * @param {number} targetMs
     * @param {number} targetDurationMs
     * @returns {Promise<ReplayClip>}
     */
    async #buildExportClip(targetMs, targetDurationMs) {
        const segment = this.#pickSegment(targetMs);
        if (!segment) {
            throw new Error("emptyBuffer");
        }
        this.#exporting = true;
        try {
            await requestRecordedData(segment.recorder);
            if (!this.#running) {
                throw new Error("stopped");
            }
            const clip = this.#buildClip(segment, targetDurationMs);
            if (clip.blob.size === 0) {
                throw new Error("emptyBuffer");
            }
            return clip;
        } finally {
            this.#exporting = false;
            this.#pruneSegments();
        }
    }

    /**
     * Troca o blob do MediaRecorder pelo MP4 remuxado (duração, corte e orientação corretos). Sem remux, mantém o clipe original
     * (sem a correção de orientação). Com a rotação final de 90 ou 270, largura e altura trocam.
     * @param {ReplayClip} clip
     * @param {import("../orientation.js").Rotation} rotation
     * @returns {Promise<ReplayClip>}
     */
    async #remuxClip(clip, rotation) {
        const { remuxRecording } = await import("../remux.js");
        const remuxed = await remuxRecording(clip.blob, clip.targetDurationMs, rotation);
        if (!remuxed) {
            return { ...clip, appliedRotation: 0 };
        }
        const oriented = orientedSize(clip.width, clip.height, remuxed.rotation);
        return {
            ...clip, blob: remuxed.blob, durationMs: remuxed.durationMs, width: oriented.width, height: oriented.height, appliedRotation: rotation
        };
    }

    /**
     * Verificação leve (a cada ZOOM_CHECK_MS). Com zoom acima de 1 usa a fonte ampliada; com zoom em 1 por mais
     * de a vida do segmento, volta a gravar a câmera e libera a fonte ampliada quando nenhum segmento a usa.
     * @returns {void}
     */
    #checkZoom() {
        if (this.#wantsZoom()) {
            this.#unzoomedSince = null;
            this.#zoomIn();
            return;
        }
        const now = performance.now();
        if (this.#unzoomedSince === null) {
            this.#unzoomedSince = now;
        } else if (now - this.#unzoomedSince > this.#lifetimeMs) {
            this.#recordStream = this.#stream;
        }
    }

    /**
     * @returns {boolean}
     */
    #wantsZoom() {
        return (this.#options.digitalZoom?.() ?? 1) > 1;
    }

    /**
     * Reaproveita a fonte ampliada ainda aberta; senão abre uma nova (uma única tentativa após falha).
     * A troca vale para o próximo segmento, que o timer cria no próximo período.
     * @returns {void}
     */
    #zoomIn() {
        if (this.#zoomOutput) {
            this.#recordStream = this.#zoomOutput;
        } else if (!this.#zoomOpening && !this.#zoomFailed) {
            this.#openZoomSource();
        }
    }

    /**
     * Abre a fonte composta sem derrubar a gravação. O próximo segmento (até um período) já a usa.
     * Limitação: logo após o primeiro zoom, um replay pode sair sem zoom até um segmento composto cobrir
     * o tempo antes do clique. Segmentos crus continuam válidos e são podados normalmente.
     * Se a fonte falhar, grava a câmera sem zoom, avisa por onRecordFallback e não tenta de novo.
     * @returns {Promise<void>}
     */
    async #openZoomSource() {
        const digitalZoom = this.#options.digitalZoom;
        if (!digitalZoom) {
            return;
        }
        const requested = RESOLUTIONS[this.#options.resolution];
        const zoomed = new ZoomedSource(digitalZoom);
        this.#zoomOpening = true;
        try {
            const output = await zoomed.start(this.#stream, {
                width: requested.width, height: requested.height,
                frameRate: effectiveFrameRate(this.#options.frameRate, this.#stream.getVideoTracks()[0]?.getSettings().frameRate)
            });
            if (!this.#running) {
                zoomed.stop();
                return;
            }
            this.#zoomed = zoomed;
            this.#zoomOutput = output;
            this.#recordStream = output;
        } catch {
            this.#releaseZoom();
            this.#zoomFailed = true;
            this.#options.onRecordFallback?.();
        } finally {
            this.#zoomOpening = false;
        }
    }

    /**
     * Para a fonte ampliada. Chamar só quando nenhum MediaRecorder vivo grava a stream composta.
     * @returns {void}
     */
    #releaseZoom() {
        this.#zoomed?.stop();
        this.#zoomed = null;
        this.#zoomOutput = null;
        this.#recordStream = this.#stream;
    }

    /**
     * Para a fonte ampliada quando o último segmento que a gravava saiu. Enquanto ela for a stream de gravação
     * atual, não para: o próximo segmento ainda vai usá-la.
     * @returns {void}
     */
    #stopZoomIfUnused() {
        if (!this.#zoomOutput || this.#recordStream === this.#zoomOutput) {
            return;
        }
        if (!this.#segments.some((segment) => segment.stream === this.#zoomOutput)) {
            this.#releaseZoom();
        }
    }

    /**
     * @param {MediaStream} stream
     * @returns {MediaRecorderOptions}
     */
    #recorderOptions(stream) {
        const audioOptions = this.#hasAudio ? { audioBitsPerSecond: AUDIO_BITRATE } : {};
        const mimeOptions = this.#mimeType ? { mimeType: this.#mimeType } : {};
        return { videoBitsPerSecond: this.#videoBitrate(stream), ...audioOptions, ...mimeOptions };
    }

    /**
     * Bitrate pelo tamanho real da track; sem tamanho, usa o da resolução pedida.
     * @param {MediaStream} stream
     * @returns {number}
     */
    #videoBitrate(stream) {
        const settings = stream.getVideoTracks()[0]?.getSettings();
        const requested = RESOLUTIONS[this.#options.resolution];
        const frameRate = effectiveFrameRate(this.#options.frameRate, settings?.frameRate);
        return bitrateForSize(settings?.width || requested.width, settings?.height || requested.height, frameRate);
    }

    /**
     * Poda antes de criar o segmento novo, para que a contagem nunca passe do limite após a entrada.
     */
    #startSegment() {
        this.#pruneSegments();
        const stream = this.#recordStream;
        const recorder = new MediaRecorder(stream, this.#recorderOptions(stream));
        /** @type {RecorderSegment} */
        const segment = { recorder, stream, startedAt: performance.now(), chunks: [], ended: false };
        recorder.addEventListener("dataavailable", (event) => {
            if (event.data.size > 0) {
                segment.chunks.push(event.data);
            }
        });
        recorder.addEventListener("error", () => this.#markEnded(segment));
        recorder.addEventListener("stop", () => this.#markEnded(segment));
        recorder.start(SEGMENT_TIMESLICE_MS);
        this.#segments.push(segment);
    }

    /**
     * Marca o segmento como encerrado. Se todos os vivos terminaram com o buffer rodando, avisa uma única vez.
     * @param {RecorderSegment} segment
     * @returns {void}
     */
    #markEnded(segment) {
        segment.ended = true;
        if (!this.#running || this.#failureReported || this.#segments.length === 0) {
            return;
        }
        if (this.#segments.every((item) => item.ended)) {
            this.#failureReported = true;
            this.#options.onRecorderFailure?.();
        }
    }

    /**
     * Poda o segmento mais velho enquanto ele estiver vencido ou se o seguinte já cobre a janela.
     * Depois, libera a fonte ampliada se ninguém mais a grava.
     * @returns {void}
     */
    #pruneSegments() {
        if (this.#exporting) {
            return;
        }
        const now = performance.now();
        while (this.#segments.length > 0 && this.#canPruneOldest(now)) {
            const expired = /** @type {RecorderSegment} */ (this.#segments.shift());
            this.#discard(expired);
            expired.chunks.length = 0;
        }
        this.#stopZoomIfUnused();
    }

    /**
     * Se o segundo segmento já cobre a janela, o mais velho não é mais necessário: é isso que mantém o limite
     * de encoders. Sem essa cobertura, nada é podado por quantidade, para não quebrar o pré-roll.
     * @param {number} now
     * @returns {boolean}
     */
    #canPruneOldest(now) {
        if (now - this.#segments[0].startedAt > this.#lifetimeMs) {
            return true;
        }
        const next = this.#segments[1];
        return next !== undefined && now - next.startedAt >= this.#windowMs;
    }

    /**
     * Para o recorder. Marca o segmento como encerrado para que o evento de stop não conte como falha.
     * Não mexe nos chunks: quem poda ou para o buffer decide o que fazer com eles.
     * @param {RecorderSegment} segment
     * @returns {void}
     */
    #discard(segment) {
        segment.ended = true;
        if (segment.recorder.state !== "inactive") {
            segment.recorder.stop();
        }
    }

    /**
     * Prefere segmentos ainda gravando; só usa os encerrados se nenhum outro estiver vivo.
     * @param {number} targetMs
     * @returns {RecorderSegment | undefined}
     */
    #pickSegment(targetMs) {
        const live = this.#segments.filter((segment) => !segment.ended);
        const pool = live.length > 0 ? live : this.#segments;
        let best = /** @type {RecorderSegment | undefined} */ (undefined);
        for (const segment of pool) {
            if (segment.startedAt <= targetMs && (!best || segment.startedAt > best.startedAt)) {
                best = segment;
            }
        }
        return best ?? pool[0];
    }

    /**
     * Dimensões vêm da stream que o próprio segmento gravou, não da stream atual.
     * @param {RecorderSegment} segment
     * @param {number} targetDurationMs
     * @returns {ReplayClip}
     */
    #buildClip(segment, targetDurationMs) {
        const mimeType = baseMimeType(this.#mimeType ?? segment.recorder.mimeType ?? "video/webm");
        const settings = segment.stream.getVideoTracks()[0]?.getSettings();
        return {
            blob: new Blob([...segment.chunks], { type: mimeType }),
            mimeType,
            durationMs: performance.now() - segment.startedAt,
            targetDurationMs,
            width: settings?.width ?? 0,
            height: settings?.height ?? 0,
            hasAudio: this.#hasAudio,
            appliedRotation: 0
        };
    }
}
