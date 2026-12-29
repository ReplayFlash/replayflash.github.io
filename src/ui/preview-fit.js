// @ts-check

/**
 * Dimensiona a prévia em px a partir do palco: cover preenche (corta bordas), contain mostra o quadro inteiro.
 * Centraliza com left/top; o scale() do zoom digital fica no transform e continua centrado no palco.
 * Sem dimensões do vídeo (sem stream), limpa o dimensionamento e volta ao CSS (100% com object-fit).
 * @param {HTMLElement} stage
 * @param {HTMLVideoElement} video
 * @param {"cover" | "contain"} fit
 * @returns {void}
 */
export function fitPreview(stage, video, fit) {
    const stageWidth = stage.clientWidth;
    const stageHeight = stage.clientHeight;
    const { videoWidth, videoHeight } = video;
    if (stageWidth === 0 || stageHeight === 0 || videoWidth === 0 || videoHeight === 0) {
        clearPreviewBox(video);
        return;
    }
    const scaleX = stageWidth / videoWidth;
    const scaleY = stageHeight / videoHeight;
    const scale = fit === "cover" ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);
    const width = videoWidth * scale;
    const height = videoHeight * scale;
    video.style.width = `${width}px`;
    video.style.height = `${height}px`;
    video.style.left = `${(stageWidth - width) / 2}px`;
    video.style.top = `${(stageHeight - height) / 2}px`;
}

/**
 * Remove o dimensionamento em px; a prévia volta ao CSS padrão do palco.
 * @param {HTMLVideoElement} video
 * @returns {void}
 */
function clearPreviewBox(video) {
    video.style.removeProperty("width");
    video.style.removeProperty("height");
    video.style.removeProperty("left");
    video.style.removeProperty("top");
}
