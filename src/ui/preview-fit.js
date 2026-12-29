// @ts-check

/** Menor lado aceito para o palco; abaixo disso a medida é considerada transitória (iOS) e ignorada. */
const MIN_STAGE_PX = 50;
/** Tolerância entre o tamanho de layout e o esperado antes de refazer o fit. */
const TOLERANCE_PX = 2;
/** Etapas de reajuste após um gatilho: próximo frame, 150ms, 500ms e 1200ms. */
const STEP_DELAYS_MS = [150, 500, 1200];
const WATCH_TICK_MS = 1000;
/** Verificações divergentes seguidas até considerar a prévia travada. */
const STUCK_CHECKS = 3;
/** Intervalo mínimo entre dois avisos de prévia travada. */
const STUCK_COOLDOWN_MS = 10000;

/**
 * @typedef {{ width: number, height: number, left: number, top: number }} PreviewBox
 */

/**
 * @typedef {{
 *   fit: () => boolean,
 *   refit: () => void,
 *   cancel: () => void,
 *   startWatch: () => void,
 *   stopWatch: () => void,
 *   setVideo: (video: HTMLVideoElement) => void
 * }} PreviewFitter
 */

/**
 * Calcula a caixa da prévia no palco: cover preenche (corta bordas), contain mostra o quadro inteiro.
 * Devolve null quando o palco ou o vídeo ainda não têm medidas válidas.
 * @param {HTMLElement} stage
 * @param {HTMLVideoElement} video
 * @param {"cover" | "contain"} fit
 * @returns {PreviewBox | null}
 */
export function previewBox(stage, video, fit) {
    const stageWidth = stage.clientWidth;
    const stageHeight = stage.clientHeight;
    const { videoWidth, videoHeight } = video;
    if (stageWidth < MIN_STAGE_PX || stageHeight < MIN_STAGE_PX || videoWidth === 0 || videoHeight === 0) {
        return null;
    }
    const scaleX = stageWidth / videoWidth;
    const scaleY = stageHeight / videoHeight;
    const scale = fit === "cover" ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);
    const width = videoWidth * scale;
    const height = videoHeight * scale;
    return { width, height, left: (stageWidth - width) / 2, top: (stageHeight - height) / 2 };
}

/**
 * Dimensiona a prévia em px a partir do palco. O scale() do zoom digital fica no transform e continua centrado.
 * Sem medidas válidas, limpa o dimensionamento e volta ao CSS (100% com object-fit).
 * @param {HTMLElement} stage
 * @param {HTMLVideoElement} video
 * @param {"cover" | "contain"} fit
 * @returns {boolean} true quando aplicou a caixa; false quando as medidas não serviram
 */
export function fitPreview(stage, video, fit) {
    const box = previewBox(stage, video, fit);
    if (box === null) {
        clearPreviewBox(video);
        return false;
    }
    video.style.width = `${box.width}px`;
    video.style.height = `${box.height}px`;
    video.style.left = `${box.left}px`;
    video.style.top = `${box.top}px`;
    return true;
}

/**
 * Confere o tamanho de layout (offsetWidth/offsetHeight, que ignora o scale do zoom) contra a caixa esperada.
 * @param {HTMLVideoElement} video
 * @param {PreviewBox} box
 * @returns {boolean}
 */
function isLayoutFitted(video, box) {
    return Math.abs(video.offsetWidth - box.width) <= TOLERANCE_PX && Math.abs(video.offsetHeight - box.height) <= TOLERANCE_PX;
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

/**
 * Chave textual das dimensões aplicadas; muda quando a caixa muda.
 * @param {HTMLVideoElement} video
 * @returns {string}
 */
function previewKey(video) {
    const { width, height, left, top } = video.style;
    return `${width}|${height}|${left}|${top}`;
}

/**
 * Controla o fit da prévia: fit imediato, etapas de reajuste, verificação periódica e refazer quando o tamanho do quadro muda.
 * `onStuck` avisa quando a prévia diverge do esperado em verificações seguidas (quem chama decide a recuperação).
 * @param {{ stage: HTMLElement, video: HTMLVideoElement, getFit: () => "cover" | "contain", onStuck?: () => void }} options
 * @returns {PreviewFitter}
 */
export function createPreviewFitter({ stage, video, getFit, onStuck }) {
    /** @type {number[]} */
    let stepTimers = [];
    let stepFrame = 0;
    let repaintFrame = 0;
    let watching = false;
    let watchTimer = 0;
    let frameHandle = 0;
    let frameKey = "";
    let mismatches = 0;
    let lastStuckAt = -Infinity;

    /**
     * Aplica o fit agora e refaz a repintura quando a caixa mudou.
     * @returns {boolean}
     */
    function applyFit() {
        const before = previewKey(video);
        const fitted = fitPreview(stage, video, getFit());
        if (previewKey(video) !== before) {
            repaint();
        }
        return fitted;
    }

    /**
     * Força a repintura do <video> no iOS: alterna translate (sem efeito visível) e remove no próximo frame.
     * O id do rAF fica guardado para ser cancelado junto com as etapas.
     * @returns {void}
     */
    function repaint() {
        cancelRepaint();
        video.style.setProperty("translate", "0 0");
        repaintFrame = window.requestAnimationFrame(() => video.style.removeProperty("translate"));
    }

    /**
     * Cancela a repintura pendente e remove o translate de teste.
     * @returns {void}
     */
    function cancelRepaint() {
        window.cancelAnimationFrame(repaintFrame);
        video.style.removeProperty("translate");
    }

    /**
     * Cancela as etapas de reajuste pendentes e a repintura.
     * @returns {void}
     */
    function cancelSteps() {
        window.cancelAnimationFrame(stepFrame);
        stepTimers.forEach((timer) => window.clearTimeout(timer));
        stepTimers = [];
        cancelRepaint();
    }

    /**
     * Cada etapa aplica o fit e repinta (não agenda outras etapas).
     * @returns {void}
     */
    function runStep() {
        applyFit();
        repaint();
    }

    /**
     * Agenda o reajuste no próximo frame e em 150ms, 500ms e 1200ms; repinta já no agendamento.
     * @returns {void}
     */
    function scheduleSteps() {
        cancelSteps();
        repaint();
        stepFrame = window.requestAnimationFrame(runStep);
        stepTimers = STEP_DELAYS_MS.map((delay) => window.setTimeout(runStep, delay));
    }

    /**
     * Aplica o fit agora; se as medidas não serviram (palco pequeno, sem vídeo), agenda as etapas.
     * @returns {boolean}
     */
    function fit() {
        const fitted = applyFit();
        if (!fitted) {
            scheduleSteps();
        }
        return fitted;
    }

    /**
     * Aplica o fit agora e agenda as etapas de reajuste (use após troca de aba, câmera, configuração ou tela cheia).
     * @returns {void}
     */
    function refit() {
        applyFit();
        scheduleSteps();
    }

    /**
     * Avisa uma vez (no máximo a cada 10s) quando a prévia continua divergindo.
     * @returns {void}
     */
    function notifyStuck() {
        const now = performance.now();
        if (onStuck === undefined || now - lastStuckAt < STUCK_COOLDOWN_MS) {
            return;
        }
        lastStuckAt = now;
        onStuck();
    }

    /**
     * Confere o tamanho de layout contra o esperado; divergiu, refaz o fit e repinta. Três seguidas, avisa.
     * Não faz nada com a página oculta.
     * @returns {void}
     */
    function checkFit() {
        if (document.visibilityState !== "visible") {
            return;
        }
        const box = previewBox(stage, video, getFit());
        if (box === null || isLayoutFitted(video, box)) {
            mismatches = 0;
            return;
        }
        applyFit();
        repaint();
        mismatches += 1;
        if (mismatches >= STUCK_CHECKS) {
            mismatches = 0;
            notifyStuck();
        }
    }

    /**
     * Refaz o fit quando as dimensões do quadro mudam (o callback só compara números).
     * @param {number} _now
     * @param {{ width: number, height: number }} metadata
     * @returns {void}
     */
    function onFrame(_now, metadata) {
        const key = `${metadata.width}x${metadata.height}`;
        if (key !== frameKey) {
            frameKey = key;
            fit();
        }
        frameHandle = video.requestVideoFrameCallback(onFrame);
    }

    /**
     * Começa a verificação periódica e a escuta do tamanho do quadro. Idempotente.
     * @returns {void}
     */
    function startWatch() {
        if (watching) {
            return;
        }
        watching = true;
        frameKey = "";
        mismatches = 0;
        watchTimer = window.setInterval(checkFit, WATCH_TICK_MS);
        if (typeof video.requestVideoFrameCallback === "function") {
            frameHandle = video.requestVideoFrameCallback(onFrame);
        }
    }

    /**
     * Para a verificação periódica e a escuta do quadro.
     * @returns {void}
     */
    function stopWatch() {
        if (!watching) {
            return;
        }
        watching = false;
        window.clearInterval(watchTimer);
        if (typeof video.cancelVideoFrameCallback === "function") {
            video.cancelVideoFrameCallback(frameHandle);
        }
    }

    /**
     * Cancela etapas pendentes, repintura e a verificação (ex.: a tela da câmera foi escondida).
     * @returns {void}
     */
    function cancel() {
        cancelSteps();
        stopWatch();
    }

    /**
     * Passa a medir e dimensionar outro <video> (a prévia foi trocada). Cancela no antigo e retoma no novo se estava vigiando.
     * @param {HTMLVideoElement} next
     * @returns {void}
     */
    function setVideo(next) {
        const wasWatching = watching;
        cancel();
        video = next;
        if (wasWatching) {
            startWatch();
        }
    }

    return { fit, refit, cancel, startWatch, stopWatch, setVideo };
}
