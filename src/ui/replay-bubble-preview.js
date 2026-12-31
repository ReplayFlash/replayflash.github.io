// @ts-check

import { h } from "./dom.js";

/**
 * @typedef {{ element: HTMLVideoElement, show: (stream: MediaStream | null) => void }} BubblePreview
 */

/**
 * Cria o <video> da mini janela: mudo, sem controles, ligado ao stream da câmera que `show` receber.
 * `onFrameChange` recebe true quando o quadro da câmera está em pé (9:16) e false quando está deitado (16:9).
 * @param {(portrait: boolean) => void} onFrameChange
 * @returns {BubblePreview}
 */
export function createBubblePreview(onFrameChange) {
    const video = /** @type {HTMLVideoElement} */ (h("video", {
        class: "replay-bubble-video",
        autoplay: true,
        playsinline: true,
        muted: true,
        disablepictureinpicture: true,
        "aria-hidden": "true"
    }));
    video.muted = true;
    const report = () => reportFrame(video, onFrameChange);
    video.addEventListener("loadedmetadata", report);
    video.addEventListener("resize", report);
    return {
        element: video,
        show: (stream) => showStream(video, stream)
    };
}

/**
 * @param {HTMLVideoElement} video
 * @param {(portrait: boolean) => void} onFrameChange
 * @returns {void}
 */
function reportFrame(video, onFrameChange) {
    if (video.videoWidth > 0 && video.videoHeight > 0) {
        onFrameChange(video.videoHeight > video.videoWidth);
    }
}

/**
 * Liga o stream ao vídeo. Com null, pausa e solta a referência ao stream (a câmera segue com o seu próprio <video>).
 * @param {HTMLVideoElement} video
 * @param {MediaStream | null} stream
 * @returns {void}
 */
function showStream(video, stream) {
    if (stream === null) {
        video.pause();
        if (video.srcObject !== null) {
            video.srcObject = null;
        }
        return;
    }
    if (video.srcObject !== stream) {
        video.srcObject = stream;
    }
    if (video.paused) {
        void video.play().catch(() => undefined);
    }
}
