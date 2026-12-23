// @ts-check
import { drawCropped } from "../zoom.js";

/** @typedef {{ width: number, height: number, frameRate: number }} SourceSize */

const HAVE_CURRENT_DATA = 2;

/**
 * Fonte de vídeo ampliada para o MediaRecorder: desenha o recorte central da câmera em um canvas
 * e grava a stream do canvas, junto com as faixas de áudio originais.
 * O tamanho do canvas é fixado na abertura: mudança de orientação no meio de um segmento não troca o
 * tamanho do arquivo; o quadro é encaixado com letterbox, sem esticar.
 */
export class ZoomedSource {
    /** @type {HTMLVideoElement | null} */
    #video = null;

    /** @type {HTMLCanvasElement | null} */
    #canvas = null;

    /** @type {CanvasRenderingContext2D | null} */
    #context = null;

    /** @type {MediaStream | null} */
    #output = null;

    /** @type {(() => void) | null} */
    #cancelLoop = null;

    /** @type {() => number} */
    #digitalZoom;

    /**
     * @param {() => number} digitalZoom
     */
    constructor(digitalZoom) {
        this.#digitalZoom = digitalZoom;
    }

    /**
     * Começa a desenhar e devolve a stream de saída; se falhar, libera tudo antes de propagar o erro.
     * @param {MediaStream} source
     * @param {SourceSize} fallback tamanho usado só se a câmera ainda não informar o quadro
     * @returns {Promise<MediaStream>}
     */
    async start(source, fallback) {
        try {
            return await this.#open(source, fallback);
        } catch (error) {
            this.stop();
            throw error;
        }
    }

    /**
     * Para o laço, as tracks do canvas e solta o vídeo e o canvas. As faixas de áudio são da câmera e não são paradas.
     * @returns {void}
     */
    stop() {
        this.#cancelLoop?.();
        this.#cancelLoop = null;
        this.#output?.getVideoTracks().forEach((track) => track.stop());
        this.#output = null;
        if (this.#video) {
            this.#video.srcObject = null;
        }
        this.#video = null;
        if (this.#canvas) {
            this.#canvas.width = 0;
            this.#canvas.height = 0;
        }
        this.#canvas = null;
        this.#context = null;
    }

    /**
     * @param {MediaStream} source
     * @param {SourceSize} fallback
     * @returns {Promise<MediaStream>}
     */
    async #open(source, fallback) {
        const video = document.createElement("video");
        video.muted = true;
        video.playsInline = true;
        video.srcObject = source;
        this.#video = video;
        await video.play();
        const { width, height } = frameSize(video, source, fallback);
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d", { alpha: false });
        if (!context) {
            throw new Error("unsupported");
        }
        this.#canvas = canvas;
        this.#context = context;
        this.#drawFrame();
        const output = canvas.captureStream(fallback.frameRate);
        source.getAudioTracks().forEach((track) => output.addTrack(track));
        this.#output = output;
        this.#startLoop(video);
        return output;
    }

    /**
     * @param {HTMLVideoElement} video
     * @returns {void}
     */
    #startLoop(video) {
        let active = true;
        /** @type {() => void} */
        let cancelPending = () => undefined;
        const onFrame = () => {
            if (!active) {
                return;
            }
            this.#drawFrame();
            cancelPending = this.#schedule(video, onFrame);
        };
        cancelPending = this.#schedule(video, onFrame);
        this.#cancelLoop = () => {
            active = false;
            cancelPending();
        };
    }

    /**
     * Agenda o próximo quadro: por quadro de vídeo quando existe, senão por animação.
     * @param {HTMLVideoElement} video
     * @param {() => void} callback
     * @returns {() => void} cancela o agendamento pendente
     */
    #schedule(video, callback) {
        if ("requestVideoFrameCallback" in video) {
            const handle = video.requestVideoFrameCallback(callback);
            return () => video.cancelVideoFrameCallback(handle);
        }
        const handle = requestAnimationFrame(callback);
        return () => cancelAnimationFrame(handle);
    }

    /**
     * @returns {void}
     */
    #drawFrame() {
        const video = this.#video;
        const canvas = this.#canvas;
        const context = this.#context;
        if (!video || !canvas || !context || video.readyState < HAVE_CURRENT_DATA || video.videoWidth === 0) {
            return;
        }
        drawCropped(context, video, canvas.width, canvas.height, this.#digitalZoom());
    }
}

/**
 * Tamanho do canvas: o do vídeo (orientação real), depois o da track; dimensões pares para o encoder.
 * @param {HTMLVideoElement} video
 * @param {MediaStream} source
 * @param {SourceSize} fallback
 * @returns {{ width: number, height: number }}
 */
function frameSize(video, source, fallback) {
    const settings = source.getVideoTracks()[0]?.getSettings();
    const width = video.videoWidth || settings?.width || fallback.width;
    const height = video.videoHeight || settings?.height || fallback.height;
    return { width: width & ~1, height: height & ~1 };
}
