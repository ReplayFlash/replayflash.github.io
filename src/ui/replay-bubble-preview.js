// @ts-check

import { h } from "./dom.js";

/**
 * @typedef {{ element: HTMLElement, show: (stream: MediaStream | null) => void }} BubblePreview
 */

/**
 * Prévia da mini janela: um contêiner com um <video> mudo, sem controles, ligado ao stream da câmera.
 * Quando o tamanho do quadro muda (rotação, câmera reiniciada), o <video> é trocado por um novo: o WebKit deixa
 * a camada antiga no tamanho anterior, o mesmo problema da prévia da câmera. `onFrameChange` recebe true quando
 * o quadro está em pé (9:16) e false quando está deitado (16:9), a cada quadro conhecido.
 * @param {(portrait: boolean) => void} onFrameChange
 * @returns {BubblePreview}
 */
export function createBubblePreview(onFrameChange) {
    const container = h("div", { class: "replay-bubble-preview" });
    /** @type {HTMLVideoElement | null} */
    let video = null;
    /** @type {MediaStream | null} */
    let stream = null;
    let frameKey = "";

    /**
     * @param {MediaStream} next
     * @returns {HTMLVideoElement}
     */
    function createVideo(next) {
        const element = /** @type {HTMLVideoElement} */ (h("video", {
            class: "replay-bubble-video",
            autoplay: true,
            playsinline: true,
            muted: true,
            disablepictureinpicture: true,
            "aria-hidden": "true"
        }));
        element.muted = true;
        element.srcObject = next;
        element.onloadedmetadata = () => onFrameSize(element);
        element.onresize = () => onFrameSize(element);
        return element;
    }

    /**
     * Solta um <video>: tira os listeners, pausa e zera o srcObject (o stream segue com a câmera).
     * @param {HTMLVideoElement} old
     * @returns {void}
     */
    function release(old) {
        old.onloadedmetadata = null;
        old.onresize = null;
        old.pause();
        old.srcObject = null;
        old.remove();
    }

    /**
     * Monta um <video> novo com o stream e troca o anterior, se houver.
     * @param {MediaStream} next
     * @returns {void}
     */
    function mount(next) {
        const fresh = createVideo(next);
        const previous = video;
        video = fresh;
        frameKey = "";
        if (previous === null) {
            container.append(fresh);
        } else {
            previous.replaceWith(fresh);
            release(previous);
        }
        void fresh.play().catch(() => undefined);
    }

    /**
     * Quadro conhecido: avisa a orientação; se o tamanho mudou, troca o <video> pelo novo.
     * @param {HTMLVideoElement} current
     * @returns {void}
     */
    function onFrameSize(current) {
        if (current !== video || current.videoWidth === 0 || current.videoHeight === 0) {
            return;
        }
        const key = `${current.videoWidth}x${current.videoHeight}`;
        onFrameChange(current.videoHeight > current.videoWidth);
        const changed = frameKey !== "" && key !== frameKey;
        frameKey = key;
        if (changed && stream !== null) {
            mount(stream);
        }
    }

    /**
     * Solta tudo: o <video> sai do contêiner e o stream deixa de ser usado.
     * @returns {void}
     */
    function stop() {
        stream = null;
        frameKey = "";
        if (video !== null) {
            release(video);
            video = null;
        }
    }

    /**
     * @param {MediaStream | null} next
     * @returns {void}
     */
    function attach(next) {
        if (next === null) {
            stop();
            return;
        }
        if (next === stream && video !== null) {
            if (video.paused) {
                void video.play().catch(() => undefined);
            }
            return;
        }
        stream = next;
        mount(next);
    }

    return { element: container, show: attach };
}
