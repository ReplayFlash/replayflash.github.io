// @ts-check

const WATCHDOG_TICK_MS = 1000;
const STALL_MS = 3000;

/**
 * @typedef {{
 *   start: () => void,
 *   stop: () => void,
 *   check: () => void,
 *   rebind: () => void
 * }} CameraWatchdog
 */

/**
 * @typedef {{
 *   getVideo: () => HTMLVideoElement,
 *   getTrack: () => MediaStreamTrack | null,
 *   onStall: () => void,
 *   isBusy: () => boolean
 * }} CameraWatchdogOptions
 */

/**
 * Vigia a câmera em uso: track encerrada, track muda ou prévia que não avança.
 * Só avalia com a página visível; em segundo plano e enquanto ocupado, os relógios ficam zerados.
 * Dispara onStall no máximo uma vez entre um start() e o próximo.
 * getVideo devolve o <video> da prévia atual; após trocá-lo, rebind() move a contagem de quadros para ele.
 * @param {CameraWatchdogOptions} options
 * @returns {CameraWatchdog}
 */
export function createCameraWatchdog({ getVideo, getTrack, onStall, isBusy }) {
    const hasFrameCallback = typeof getVideo().requestVideoFrameCallback === "function";
    let running = false;
    let stalled = false;
    let frames = 0;
    let frameHandle = 0;
    let timer = 0;
    let lastMarker = 0;
    let progressAt = 0;
    /** @type {HTMLVideoElement | null} */
    let frameVideo = null;
    /** @type {number | null} */
    let mutedSince = null;

    /**
     * Quadros apresentados quando existe requestVideoFrameCallback; senão o tempo da prévia.
     * @returns {number}
     */
    function progressMarker() {
        return hasFrameCallback ? frames : getVideo().currentTime;
    }

    /**
     * Zera os relógios: a partir de agora o travamento volta a ser contado.
     * @returns {void}
     */
    function resetClocks() {
        lastMarker = progressMarker();
        progressAt = performance.now();
        mutedSince = null;
    }

    /**
     * Conta um quadro apresentado e agenda o próximo.
     * @returns {void}
     */
    function onFrame() {
        frames += 1;
        frameHandle = frameVideo?.requestVideoFrameCallback(onFrame) ?? 0;
    }

    /**
     * Liga o callback de quadro ao <video> atual (quando o navegador tem requestVideoFrameCallback).
     * @returns {void}
     */
    function watchFrames() {
        if (!hasFrameCallback) {
            return;
        }
        frameVideo = getVideo();
        frameHandle = frameVideo.requestVideoFrameCallback(onFrame);
    }

    /**
     * Desliga o callback de quadro no <video> em que foi ligado.
     * @returns {void}
     */
    function unwatchFrames() {
        frameVideo?.cancelVideoFrameCallback(frameHandle);
        frameVideo = null;
    }

    /**
     * Track encerrada, ou muda por mais de STALL_MS.
     * @param {number} now
     * @returns {boolean}
     */
    function trackStalled(now) {
        const track = getTrack();
        if (track?.readyState === "ended") {
            return true;
        }
        if (!track?.muted) {
            mutedSince = null;
            return false;
        }
        mutedSince ??= now;
        return now - mutedSince > STALL_MS;
    }

    /**
     * Prévia sem avançar por mais de STALL_MS.
     * @param {number} now
     * @returns {boolean}
     */
    function previewStalled(now) {
        const marker = progressMarker();
        if (marker !== lastMarker) {
            lastMarker = marker;
            progressAt = now;
            return false;
        }
        return now - progressAt > STALL_MS;
    }

    /**
     * Avalia a câmera agora; se travou, dispara onStall uma vez até o próximo start().
     * @returns {void}
     */
    function check() {
        if (!running || stalled || document.visibilityState !== "visible") {
            return;
        }
        if (isBusy()) {
            resetClocks();
            return;
        }
        const now = performance.now();
        if (trackStalled(now) || previewStalled(now)) {
            stalled = true;
            onStall();
        }
    }

    /**
     * Ao voltar para a página, o tempo em segundo plano não conta como travamento.
     * @returns {void}
     */
    function onVisibilityChange() {
        if (document.visibilityState === "visible") {
            resetClocks();
        }
    }

    /**
     * Para os timers, os callbacks de quadro e o listener de visibilidade.
     * @returns {void}
     */
    function stop() {
        running = false;
        window.clearInterval(timer);
        unwatchFrames();
        document.removeEventListener("visibilitychange", onVisibilityChange);
    }

    /**
     * Começa a vigiar uma câmera recém-aberta; zera o contador de quadros e o disparo.
     * @returns {void}
     */
    function start() {
        stop();
        running = true;
        stalled = false;
        frames = 0;
        resetClocks();
        watchFrames();
        timer = window.setInterval(check, WATCHDOG_TICK_MS);
        document.addEventListener("visibilitychange", onVisibilityChange);
    }

    /**
     * A prévia ganhou outro <video>: move o callback de quadro para ele e zera os relógios. Sem efeito se parado.
     * @returns {void}
     */
    function rebind() {
        if (!running) {
            return;
        }
        unwatchFrames();
        resetClocks();
        watchFrames();
    }

    return { start, stop, check, rebind };
}
