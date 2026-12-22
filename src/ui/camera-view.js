// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Icon.js";
import "@ui5/webcomponents/dist/MessageStrip.js";
import "@ui5/webcomponents-icons/dist/camera.js";
import "@ui5/webcomponents-icons/dist/history.js";
import "@ui5/webcomponents-icons/dist/switch-views.js";
import "@ui5/webcomponents-icons/dist/full-screen.js";
import "@ui5/webcomponents-icons/dist/exit-full-screen.js";
import "@ui5/webcomponents-icons/dist/stop.js";
import { CameraError, closeCamera, openCamera } from "../core/camera.js";
import { createAndStartReplayBuffer } from "../core/buffer/index.js";
import { createThumbnail } from "../core/thumbnail.js";
import { requestPersistentStorage, saveReplay } from "../core/replay-store.js";
import { createWakeLock } from "../core/wake-lock.js";
import { isFullscreen, onFullscreenChange, toggleFullscreen } from "../core/fullscreen.js";
import { t } from "../i18n/i18n.js";
import { emit, h, setVisible } from "./dom.js";

/** @typedef {import("../core/buffer/types.js").ReplayBuffer} ReplayBuffer */
/** @typedef {import("../core/settings.js").Settings} Settings */
/** @typedef {import("./app-context.js").AppContext} AppContext */
/**
 * @typedef {{
 *   root: HTMLElement, stage: HTMLElement, video: HTMLVideoElement, badge: HTMLElement, badgeText: HTMLElement,
 *   toolbar: HTMLElement, switchButton: HTMLElement, fullscreenButton: HTMLElement, stopButton: HTMLElement,
 *   startPanel: HTMLElement, errorStrip: HTMLElement, startButton: HTMLElement,
 *   replayButton: HTMLButtonElement, replayIcon: HTMLElement, replayLabel: HTMLElement, countdown: HTMLElement
 * }} CameraLayout
 */

const BUFFER_TICK_MS = 500;
const COUNTDOWN_TICK_MS = 200;
const RESTART_DELAY_MS = 400;
const VIBRATION_MS = 80;
/** @type {(keyof Settings)[]} */
const LAUNCH_FIELDS = ["beforeSeconds", "afterSeconds", "resolution", "frameRate", "facingMode", "engine", "audioEnabled"];

/**
 * Campos que exigem reiniciar câmera e buffer.
 * @param {Settings} launched
 * @param {Settings} current
 * @returns {boolean}
 */
function hasLaunchChange(launched, current) {
    return LAUNCH_FIELDS.some((field) => launched[field] !== current[field]);
}

/**
 * Chip "AO VIVO" com ponto pulsante e o tempo do buffer.
 * @returns {{ badge: HTMLElement, badgeText: HTMLElement }}
 */
function createBadge() {
    const badgeText = h("span", {});
    const badge = h("span", { class: "camera-badge" }, [h("span", { class: "live-dot" }), badgeText]);
    return { badge, badgeText };
}

/**
 * Botões redondos do topo à direita: trocar câmera, tela cheia e parar.
 * @returns {{ toolbar: HTMLElement, switchButton: HTMLElement, fullscreenButton: HTMLElement, stopButton: HTMLElement }}
 */
function createToolbar() {
    const switchButton = h("ui5-button", { design: "Transparent", icon: "switch-views", class: "camera-tool", tooltip: t("camera.switch") });
    const fullscreenButton = h("ui5-button", { design: "Transparent", icon: "full-screen", class: "camera-tool", tooltip: t("camera.fullscreen") });
    const stopButton = h("ui5-button", { design: "Transparent", icon: "stop", class: "camera-tool", tooltip: t("camera.stop") });
    const toolbar = h("div", { class: "camera-toolbar" }, [switchButton, fullscreenButton, stopButton]);
    return { toolbar, switchButton, fullscreenButton, stopButton };
}

/**
 * Botão REPLAY: o anel mostra o buffer já preenchido e a contagem substitui o ícone durante a captura.
 * @returns {{ replayButton: HTMLButtonElement, replayIcon: HTMLElement, replayLabel: HTMLElement, countdown: HTMLElement }}
 */
function createReplayButton() {
    const replayIcon = h("ui5-icon", { name: "history", class: "replay-icon" });
    const replayLabel = h("span", { class: "replay-label" }, [t("camera.replayLabel")]);
    const countdown = h("span", { class: "replay-countdown", "aria-live": "polite" });
    const core = h("span", { class: "replay-core" }, [replayIcon, replayLabel, countdown]);
    const replayButton = /** @type {HTMLButtonElement} */ (h("button", {
        class: "replay-button",
        type: "button",
        "aria-label": t("camera.replay")
    }, [core]));
    return { replayButton, replayIcon, replayLabel, countdown };
}

/**
 * Estado parado: logo, título, texto curto, erro (se houver) e o botão para ligar a câmera.
 * @returns {{ startPanel: HTMLElement, errorStrip: HTMLElement, startButton: HTMLElement }}
 */
function createStartPanel() {
    const errorStrip = h("ui5-message-strip", { design: "Negative" });
    const startButton = h("ui5-button", { design: "Emphasized", icon: "camera", class: "start-button" }, [t("camera.start")]);
    const startPanel = h("div", { class: "camera-start-panel" }, [
        h("img", { class: "start-logo", src: "./icon.svg", alt: "" }),
        h("h2", { class: "start-title" }, [t("camera.idleTitle")]),
        h("p", { class: "start-text" }, [t("camera.idle")]),
        errorStrip,
        startButton
    ]);
    return { startPanel, errorStrip, startButton };
}

/**
 * Monta os elementos da tela da câmera; a lógica fica em createCameraView.
 * @returns {CameraLayout}
 */
function createLayout() {
    const video = /** @type {HTMLVideoElement} */ (h("video", { autoplay: true, muted: true, playsinline: true }));
    const { badge, badgeText } = createBadge();
    const { toolbar, switchButton, fullscreenButton, stopButton } = createToolbar();
    const { replayButton, replayIcon, replayLabel, countdown } = createReplayButton();
    const { startPanel, errorStrip, startButton } = createStartPanel();
    const stage = h("div", { class: "camera-stage" }, [video, badge, toolbar, startPanel, replayButton]);
    stage.addEventListener("animationend", () => stage.classList.remove("flash"));
    const root = h("section", { class: "view camera-view" }, [stage]);
    return {
        root, stage, video, badge, badgeText, toolbar, switchButton, fullscreenButton, stopButton,
        startPanel, errorStrip, startButton, replayButton, replayIcon, replayLabel, countdown
    };
}

/**
 * Mensagem de sucesso; avisa quando o usuário quer áudio mas o clipe saiu sem ele.
 * @param {Settings} settings
 * @param {{ durationMs: number, targetDurationMs: number, hasAudio: boolean }} clip
 * @returns {string}
 */
function savedMessage(settings, clip) {
    const seconds = Math.round(Math.min(clip.durationMs, clip.targetDurationMs) / 1000);
    return settings.audioEnabled && !clip.hasAudio ? t("camera.savedNoAudio", seconds) : t("camera.saved", seconds);
}

/**
 * @param {unknown} error
 * @returns {string}
 */
function describeError(error) {
    const code = error instanceof CameraError ? error.code : "unknown";
    return t(`camera.error.${code}`);
}

/**
 * Porcentagem (0 a 100) do buffer já preenchido em relação ao pedido.
 * @param {number} bufferedMs
 * @param {number} targetMs
 * @returns {number}
 */
function bufferFillPercent(bufferedMs, targetMs) {
    return Math.round(Math.min(1, bufferedMs / targetMs) * 100);
}

/**
 * Tela da câmera: abre o stream, mantém o buffer circular e salva replays.
 * Iniciar, parar e reiniciar passam por uma fila única para não se atropelarem.
 * @param {AppContext} ctx
 * @returns {{ element: HTMLElement, onShow: () => void, onHide: () => void }}
 */
export function createCameraView(ctx) {
    const layout = createLayout();
    const wakeLock = createWakeLock();
    /** @type {{ running: boolean, starting: boolean, capturing: boolean, error: string | null }} */
    const state = { running: false, starting: false, capturing: false, error: null };
    /** @type {Promise<unknown>} */
    let operation = Promise.resolve();
    /** @type {MediaStream | null} */
    let stream = null;
    /** @type {MediaStreamTrack | null} */
    let watchedTrack = null;
    /** @type {ReplayBuffer | null} */
    let buffer = null;
    /** @type {Settings | null} */
    let launchedWith = null;
    /** @type {boolean | null} */
    let lastBusy = null;
    let statusTimer = 0;
    let restartTimer = 0;
    let persistRequested = false;

    /**
     * Enfileira uma operação da câmera; cada uma começa só quando a anterior termina.
     * @param {() => Promise<unknown>} task
     * @returns {Promise<unknown>}
     */
    function serialize(task) {
        operation = operation.then(task, task);
        return operation;
    }

    /**
     * Avisa a aplicação quando a câmera está ocupada (rodando ou iniciando).
     * @returns {void}
     */
    function notifyCameraState() {
        const busy = state.running || state.starting;
        if (busy !== lastBusy) {
            lastBusy = busy;
            emit(ctx.events, "camera-state", { running: busy });
        }
    }

    /**
     * @returns {void}
     */
    function renderFullscreenButton() {
        const fullscreen = isFullscreen(layout.stage);
        layout.fullscreenButton.setAttribute("icon", fullscreen ? "exit-full-screen" : "full-screen");
        layout.fullscreenButton.setAttribute("tooltip", fullscreen ? t("camera.exitFullscreen") : t("camera.fullscreen"));
    }

    /**
     * Estado do botão REPLAY durante a captura: some o ícone, aparece a contagem e o anel gira.
     * @returns {void}
     */
    function renderCapturing() {
        layout.replayButton.classList.toggle("is-capturing", state.capturing);
        setVisible(layout.replayIcon, !state.capturing);
        setVisible(layout.replayLabel, !state.capturing);
        setVisible(layout.countdown, state.capturing);
    }

    /**
     * @returns {void}
     */
    function render() {
        setVisible(layout.startPanel, !state.running);
        setVisible(layout.errorStrip, state.error !== null);
        layout.errorStrip.textContent = state.error ?? "";
        layout.startButton.textContent = state.error ? t("camera.error.retry") : t("camera.start");
        layout.startButton.toggleAttribute("disabled", state.starting);
        setVisible(layout.badge, state.running);
        setVisible(layout.toolbar, state.running);
        setVisible(layout.replayButton, state.running);
        layout.replayButton.disabled = !state.running || state.capturing;
        renderCapturing();
        renderFullscreenButton();
        notifyCameraState();
    }

    /**
     * Atualiza o chip AO VIVO e o anel do botão REPLAY com o tamanho atual do buffer.
     * @returns {void}
     */
    function updateBadge() {
        if (!buffer) {
            return;
        }
        const { beforeSeconds } = ctx.getSettings();
        const bufferedMs = buffer.getBufferedMs();
        const seconds = Math.round(bufferedMs / 1000);
        layout.badgeText.textContent = `${t("camera.live")} · ${t("camera.bufferStatus", seconds, beforeSeconds)}`;
        layout.replayButton.style.setProperty("--fill", String(bufferFillPercent(bufferedMs, beforeSeconds * 1000)));
    }

    /**
     * Fim inesperado da câmera (desconectada ou tomada por outro app).
     * @returns {void}
     */
    function onCameraEnded() {
        void serialize(handleCameraEnded);
    }

    /**
     * @returns {Promise<void>}
     */
    async function handleCameraEnded() {
        if (!state.running) {
            return;
        }
        await releaseCamera();
        ctx.triggers.stop();
        state.error = t("camera.error.ended");
        render();
    }

    /**
     * Avisa quando o áudio foi pedido mas o microfone não entrou no stream (openCamera cai para só vídeo).
     * @param {Settings} settings
     * @param {MediaStream} openedStream
     * @returns {void}
     */
    function warnIfAudioMissing(settings, openedStream) {
        if (settings.audioEnabled && openedStream.getAudioTracks().length === 0) {
            ctx.showToast(t("camera.audioUnavailable"));
        }
    }

    /**
     * Abre câmera e buffer. Não mexe nos gatilhos (quem chama decide).
     * @returns {Promise<void>}
     */
    async function startCamera() {
        const settings = ctx.getSettings();
        stream = await openCamera(settings);
        warnIfAudioMissing(settings, stream);
        layout.video.srcObject = stream;
        buffer = await createAndStartReplayBuffer(stream, settings);
        await wakeLock.enable();
        launchedWith = settings;
        watchedTrack = stream.getVideoTracks()[0] ?? null;
        watchedTrack?.addEventListener("ended", onCameraEnded);
        state.running = true;
        statusTimer = window.setInterval(updateBadge, BUFFER_TICK_MS);
    }

    /**
     * Libera buffer, câmera e wake lock.
     * @returns {Promise<void>}
     */
    async function releaseCamera() {
        window.clearInterval(statusTimer);
        watchedTrack?.removeEventListener("ended", onCameraEnded);
        watchedTrack = null;
        await buffer?.stop();
        buffer = null;
        closeCamera(stream);
        stream = null;
        layout.video.srcObject = null;
        await wakeLock.disable();
        state.running = false;
    }

    /**
     * Sobe a câmera. Em falha, libera tudo e mostra o erro. Só roda dentro da fila.
     * @returns {Promise<void>}
     */
    async function launch() {
        state.error = null;
        try {
            await startCamera();
        } catch (error) {
            await releaseCamera();
            ctx.triggers.stop();
            state.error = describeError(error);
        } finally {
            state.starting = false;
            render();
        }
    }

    /**
     * Chamado direto no clique: os gatilhos nascem dentro do gesto do usuário (Media Session).
     * @returns {void}
     */
    function onStartClick() {
        if (state.running || state.starting) {
            return;
        }
        ctx.triggers.start();
        state.starting = true;
        render();
        void serialize(launch);
    }

    /**
     * @returns {Promise<void>}
     */
    async function stopCamera() {
        if (isFullscreen(layout.stage)) {
            await toggleFullscreen(layout.stage);
        }
        window.clearTimeout(restartTimer);
        ctx.triggers.stop();
        await releaseCamera();
        state.error = null;
        render();
    }

    /**
     * Reinicia só se algum campo que exige reinício mudou desde o último início.
     * Lê as configurações no momento de executar, então pega sempre o valor mais novo.
     * @returns {Promise<void>}
     */
    async function restartIfChanged() {
        if (!state.running || !launchedWith) {
            return;
        }
        if (!hasLaunchChange(launchedWith, ctx.getSettings())) {
            return;
        }
        if (state.capturing) {
            scheduleRestart();
            return;
        }
        state.starting = true;
        render();
        await releaseCamera();
        await launch();
        if (state.running) {
            ctx.showToast(t("camera.restarted"));
        }
    }

    /**
     * @returns {void}
     */
    function scheduleRestart() {
        window.clearTimeout(restartTimer);
        restartTimer = window.setTimeout(() => void serialize(restartIfChanged), RESTART_DELAY_MS);
    }

    /**
     * @param {number} afterSeconds
     * @returns {number} id do intervalo da contagem.
     */
    function startCountdown(afterSeconds) {
        const endAt = performance.now() + afterSeconds * 1000;
        /** @returns {void} */
        const update = () => {
            layout.countdown.textContent = String(Math.max(0, Math.ceil((endAt - performance.now()) / 1000)));
        };
        update();
        return window.setInterval(update, COUNTDOWN_TICK_MS);
    }

    /**
     * @returns {void}
     */
    function runFlash() {
        layout.stage.classList.remove("flash");
        void layout.stage.offsetWidth;
        layout.stage.classList.add("flash");
    }

    /**
     * @returns {Promise<void>}
     */
    async function rememberPersistence() {
        if (persistRequested) {
            return;
        }
        persistRequested = true;
        await requestPersistentStorage();
    }

    /**
     * Congela o último trecho do buffer e grava como replay.
     * @returns {Promise<void>}
     */
    async function capture() {
        const activeBuffer = buffer;
        if (!state.running || state.capturing || !activeBuffer) {
            return;
        }
        const settings = ctx.getSettings();
        state.capturing = true;
        runFlash();
        navigator.vibrate?.(VIBRATION_MS);
        render();
        const countdownTimer = startCountdown(settings.afterSeconds);
        try {
            const clip = await activeBuffer.capture({
                beforeMs: settings.beforeSeconds * 1000,
                afterMs: settings.afterSeconds * 1000
            });
            const thumbnail = await createThumbnail(clip.blob);
            const summary = await saveReplay({ ...clip, thumbnail });
            void rememberPersistence();
            ctx.showToast(savedMessage(settings, clip));
            emit(ctx.events, "replay-saved", summary);
        } catch {
            ctx.showToast(t("camera.saveError"));
        } finally {
            window.clearInterval(countdownTimer);
            state.capturing = false;
            render();
        }
    }

    /**
     * @returns {void}
     */
    function switchFacingMode() {
        const { facingMode } = ctx.getSettings();
        ctx.updateSettings({ facingMode: facingMode === "user" ? "environment" : "user" });
    }

    /**
     * Ao voltar de outra aba o Android recalcula mal o <video>: tocar de novo e reler o layout corrige.
     * @returns {void}
     */
    function refreshPreview() {
        if (!state.running) {
            return;
        }
        void layout.video.play().catch(() => undefined);
        void layout.video.getBoundingClientRect();
    }

    layout.startButton.addEventListener("click", onStartClick);
    layout.stopButton.addEventListener("click", () => void serialize(stopCamera));
    layout.switchButton.addEventListener("click", switchFacingMode);
    layout.fullscreenButton.addEventListener("click", () => {
        void toggleFullscreen(layout.stage).then(render);
    });
    layout.replayButton.addEventListener("click", () => void capture());
    onFullscreenChange(render);
    ctx.events.addEventListener("trigger", () => void capture());
    ctx.events.addEventListener("settings-changed", (event) => {
        const settings = /** @type {CustomEvent<Settings>} */ (event).detail;
        const changed = launchedWith !== null && hasLaunchChange(launchedWith, settings);
        if (state.starting || (state.running && changed)) {
            scheduleRestart();
        }
    });
    render();

    return {
        element: layout.root,
        onShow() {
            render();
            refreshPreview();
        },
        onHide() {
            if (isFullscreen(layout.stage)) {
                void toggleFullscreen(layout.stage).then(render);
            }
        }
    };
}
