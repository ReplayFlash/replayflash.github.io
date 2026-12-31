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
import { CameraError, closeCamera, getActiveDeviceIds, getVideoSize, listMediaDevices, openCamera } from "../core/camera.js";
import { createCameraWatchdog } from "../core/camera-watchdog.js";
import { createOrientationSensor } from "../core/orientation.js";
import { RESOLUTIONS } from "../config/constants.js";
import { createAndStartReplayBuffer } from "../core/buffer/index.js";
import { savePhoto } from "../core/photo.js";
import { createThumbnail, createVideoFrameThumbnail } from "../core/thumbnail.js";
import { createZoomController } from "../core/zoom.js";
import { clearCameraSession, setCameraSession } from "../core/camera-session.js";
import { wantsTagBar } from "../core/settings.js";
import { requestPersistentStorage, saveReplay } from "../core/replay-store.js";
import { createWakeLock } from "../core/wake-lock.js";
import { isFullscreen, onFullscreenChange, toggleFullscreen } from "../core/fullscreen.js";
import { t } from "../i18n/i18n.js";
import { emit, h, setVisible } from "./dom.js";
import { createHelpButton } from "./help-button.js";
import { createTagBar } from "./tag-bar.js";
import { createPreviewFitter } from "./preview-fit.js";
import { createZoomControl } from "./zoom-control.js";
import { attachZoomGestures, attachZoomKeys } from "./zoom-input.js";

/** @typedef {import("../core/buffer/types.js").ReplayBuffer} ReplayBuffer */
/** @typedef {import("../core/settings.js").Settings} Settings */
/** @typedef {import("../core/zoom.js").ZoomController} ZoomController */
/** @typedef {import("../core/zoom.js").ZoomRange} ZoomRange */
/** @typedef {import("./app-context.js").AppContext} AppContext */
/**
 * @typedef {{
 *   root: HTMLElement, stage: HTMLElement, video: HTMLVideoElement, badge: HTMLElement, badgeText: HTMLElement,
 *   toolbar: HTMLElement, switchButton: HTMLElement, fullscreenButton: HTMLElement, stopButton: HTMLElement,
 *   startPanel: HTMLElement, errorStrip: HTMLElement, startButton: HTMLElement,
 *   replayButton: HTMLButtonElement, replayIcon: HTMLElement, replayLabel: HTMLElement, countdown: HTMLElement,
 *   photoButton: HTMLButtonElement, controls: HTMLElement
 * }} CameraLayout
 */
/**
 * Zoom guardado no reinício por ajuste, com a câmera usada na sessão anterior.
 * @typedef {{ value: number, facingMode: Settings["facingMode"], videoDeviceId: string }} ZoomCarry
 */

const BUFFER_TICK_MS = 500;
const COUNTDOWN_TICK_MS = 200;
const RESTART_DELAY_MS = 400;
const VIBRATION_MS = 80;
const ZOOM_ERROR_INTERVAL_MS = 3000;
const MAX_RECOVERIES = 3;
const RECOVERY_WINDOW_MS = 120000;
const RENEW_COALESCE_MS = 500;
const RESTART_RENEW_DELAY_MS = 300;
/** @type {(keyof Settings)[]} */
const LAUNCH_FIELDS = [
    "beforeSeconds", "afterSeconds", "resolution", "frameRate", "zoomMode", "facingMode", "videoDeviceId", "audioDeviceId", "engine",
    "audioEnabled"
];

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
    const badgeText = h("span", { class: "badge-text" });
    const badge = h("span", { class: "camera-badge" }, [h("span", { class: "live-dot" }), badgeText]);
    return { badge, badgeText };
}

/**
 * Botão redondo da barra da câmera: ícone branco e rótulo acessível (aria-label e title).
 * @param {string} icon
 * @param {string} label
 * @returns {HTMLElement}
 */
function createToolButton(icon, label) {
    return h("button", { type: "button", class: "camera-tool", "aria-label": label, title: label }, [
        h("ui5-icon", { name: icon })
    ]);
}

/**
 * Troca o ícone e o rótulo de um botão da barra (usado pelo botão de tela cheia).
 * @param {HTMLElement} button
 * @param {string} icon
 * @param {string} label
 * @returns {void}
 */
function setToolState(button, icon, label) {
    button.querySelector("ui5-icon")?.setAttribute("name", icon);
    button.setAttribute("aria-label", label);
    button.setAttribute("title", label);
}

/**
 * Botões redondos do topo à direita: trocar câmera, tela cheia e parar.
 * @returns {{ toolbar: HTMLElement, switchButton: HTMLElement, fullscreenButton: HTMLElement, stopButton: HTMLElement }}
 */
function createToolbar() {
    const switchButton = createToolButton("switch-views", t("camera.switch"));
    const fullscreenButton = createToolButton("full-screen", t("camera.fullscreen"));
    const stopButton = createToolButton("stop", t("camera.stop"));
    const toolbar = h("div", { class: "camera-toolbar" }, [switchButton, fullscreenButton, stopButton]);
    return { toolbar, switchButton, fullscreenButton, stopButton };
}

/**
 * Enquadramento da prévia (cover ou contain) por classe no palco; não reinicia a câmera.
 * @param {HTMLElement} stage
 * @param {Settings} settings
 * @returns {void}
 */
function applyPreviewFit(stage, settings) {
    stage.classList.toggle("fit-cover", settings.previewFit === "cover");
    stage.classList.toggle("fit-contain", settings.previewFit === "contain");
}

/**
 * Som da prévia: mudo por padrão; toca o microfone só com "Ouvir o microfone" e "Gravar áudio" ligados.
 * Não reinicia a câmera.
 * @param {HTMLVideoElement} video
 * @param {Settings} settings
 * @returns {void}
 */
function applyPreviewAudio(video, settings) {
    video.muted = !(settings.monitorAudio && settings.audioEnabled);
}

/**
 * Lista de câmeras; sem permissão ou sem suporte, devolve lista vazia.
 * @returns {Promise<{ deviceId: string, label: string }[]>}
 */
async function listVideoInputs() {
    try {
        return (await listMediaDevices()).videoInputs;
    } catch {
        return [];
    }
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
 * Botão de foto, à esquerda do REPLAY: fica fora do centro, então não desloca o botão principal.
 * @returns {HTMLButtonElement}
 */
function createPhotoButton() {
    const label = t("camera.photo");
    return /** @type {HTMLButtonElement} */ (h("button", {
        class: "photo-button",
        type: "button",
        "aria-label": label,
        title: label
    }, [h("ui5-icon", { name: "camera" })]));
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
        startButton,
        createHelpButton("record")
    ]);
    return { startPanel, errorStrip, startButton };
}

/**
 * Cria o <video> da prévia: mudo (applyPreviewAudio liga o som, se configurado), sem Picture-in-Picture e sem
 * controles nativos. Os gestos ficam no palco; o vídeo não recebe toque.
 * @returns {HTMLVideoElement}
 */
function createPreviewVideo() {
    return /** @type {HTMLVideoElement} */ (h("video", { autoplay: true, playsinline: true, muted: true, disablepictureinpicture: true }));
}

/**
 * Monta os elementos da tela da câmera; a lógica fica em createCameraView.
 * @returns {CameraLayout}
 */
function createLayout() {
    const video = createPreviewVideo();
    const { badge, badgeText } = createBadge();
    const { toolbar, switchButton, fullscreenButton, stopButton } = createToolbar();
    const { replayButton, replayIcon, replayLabel, countdown } = createReplayButton();
    const { startPanel, errorStrip, startButton } = createStartPanel();
    const photoButton = createPhotoButton();
    const controls = h("div", { class: "camera-controls" }, [replayButton, photoButton]);
    const stage = h("div", { class: "camera-stage" }, [video, badge, toolbar, startPanel, controls]);
    stage.addEventListener("animationend", () => stage.classList.remove("flash", "photo-flash"));
    const root = h("section", { class: "view camera-view" }, [stage]);
    return {
        root, stage, video, badge, badgeText, toolbar, switchButton, fullscreenButton, stopButton,
        startPanel, errorStrip, startButton, replayButton, replayIcon, replayLabel, countdown, photoButton, controls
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
 * Zoom digital aparece na prévia com scale(); no nativo a própria câmera já entrega o quadro ampliado.
 * @param {HTMLVideoElement} video
 * @param {ZoomController | null} controller
 * @returns {void}
 */
function applyPreviewZoom(video, controller) {
    video.style.transform = controller && controller.range.mode === "digital" ? `scale(${controller.getDigitalFactor()})` : "";
}

/**
 * Em reinício por ajuste, tenta manter o zoom anterior; com outra câmera ou dispositivo, começa em 1×.
 * @param {ZoomController} controller
 * @param {ZoomCarry | null} carry
 * @param {Settings} settings
 * @param {() => void} onFailure
 * @returns {Promise<void>}
 */
async function restoreZoom(controller, carry, settings, onFailure) {
    if (!carry || carry.facingMode !== settings.facingMode || carry.videoDeviceId !== settings.videoDeviceId) {
        return;
    }
    await controller.setZoom(carry.value).catch(onFailure);
}

/**
 * Intervalo de zoom utilizável; sem intervalo (max <= min) a pílula e os gestos ficam desligados.
 * @param {ZoomController | null} controller
 * @returns {ZoomRange | null}
 */
function usableZoomRange(controller) {
    return controller && controller.range.max > controller.range.min ? controller.range : null;
}

/**
 * Tela da câmera: abre o stream, mantém o buffer circular e salva replays.
 * Iniciar, parar e reiniciar passam por uma fila única para não se atropelarem.
 * @param {AppContext} ctx
 * @returns {{ element: HTMLElement, onShow: () => void, onHide: () => void }}
 */
export function createCameraView(ctx) {
    const layout = createLayout();
    const zoomControl = createZoomControl((value) => requestZoom(value));
    layout.controls.prepend(zoomControl.element);
    const tagBar = createTagBar(ctx);
    layout.stage.append(tagBar.element);
    const wakeLock = createWakeLock();
    const orientationSensor = createOrientationSensor();
    let orientationOn = false;
    /** @type {{ running: boolean, starting: boolean, capturing: boolean, photoSaving: boolean, error: string | null }} */
    const state = { running: false, starting: false, capturing: false, photoSaving: false, error: null };
    /** @type {Promise<unknown>} */
    let operation = Promise.resolve();
    /** @type {MediaStream | null} */
    let stream = null;
    /** @type {MediaStreamTrack | null} */
    let watchedTrack = null;
    /** @type {ReplayBuffer | null} */
    let buffer = null;
    /** @type {ZoomController | null} */
    let zoom = null;
    /** @type {ZoomCarry | null} */
    let zoomCarry = null;
    let lastZoomErrorAt = -Infinity;
    let recordFallbackWarned = false;
    let audioLostWarned = false;
    let routeActive = false;
    /** @type {Settings | null} */
    let launchedWith = null;
    /** @type {boolean | null} */
    let lastBusy = null;
    /** @type {boolean | null} */
    let lastLive = null;
    /** Liga durante releaseCamera: a prévia não inicia watch nem renova enquanto a câmera é solta. */
    let releasing = false;
    let statusTimer = 0;
    let restartTimer = 0;
    let renewTimer = 0;
    let lastRenewAt = -Infinity;
    let restartRenewTimer = 0;
    /** Renovação pedida enquanto a câmera subia (onShow durante o reinício); roda quando startCamera termina. */
    let renewPending = false;
    /** Último tamanho de quadro conhecido da prévia; mudança depois disso renova o <video>. */
    let lastFrameWidth = 0;
    let lastFrameHeight = 0;
    let persistRequested = false;
    /** @type {string | null} */
    let warnedResolutionKey = null;
    /** Número da sessão de câmera atual; pedidos de recuperação de sessões antigas são descartados. */
    let session = 0;
    /** @type {number[]} */
    let recoveryTimes = [];
    /** Captura de replay em andamento; resolve quando capture() termina. */
    /** @type {Promise<void>} */
    let captureInFlight = Promise.resolve();
    /** Recuperação adiada até a página voltar a ficar visível. */
    /** @type {(() => void) | null} */
    let resumeRecovery = null;
    const previewFitter = createPreviewFitter({
        stage: layout.stage,
        video: layout.video,
        getFit: () => ctx.getSettings().previewFit,
        onStuck: () => renewPreviewVideo()
    });
    const watchdog = createCameraWatchdog({
        getVideo: () => layout.video,
        getTrack: () => watchedTrack,
        onStall: () => requestRecovery(),
        isBusy: () => state.capturing || !routeActive
    });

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
        const live = state.running;
        if (busy !== lastBusy || live !== lastLive) {
            lastBusy = busy;
            lastLive = live;
            emit(ctx.events, "camera-state", { running: busy, live });
        }
    }

    /**
     * @returns {void}
     */
    function renderFullscreenButton() {
        const fullscreen = isFullscreen(layout.stage);
        setToolState(
            layout.fullscreenButton,
            fullscreen ? "exit-full-screen" : "full-screen",
            fullscreen ? t("camera.exitFullscreen") : t("camera.fullscreen")
        );
    }

    /**
     * Pílula e barra do zoom: só com a câmera rodando e um intervalo utilizável; a prévia acompanha o zoom digital.
     * @returns {void}
     */
    function renderZoom() {
        const showZoom = state.running && usableZoomRange(zoom) !== null;
        zoomControl.show(showZoom);
        layout.stage.classList.toggle("zoom-visible", showZoom);
        if (zoom) {
            zoomControl.update(zoom.range, zoom.getValue());
        }
        applyPreviewZoom(layout.video, zoom);
    }

    /**
     * A câmera recusou ou ignorou o zoom nativo: a tela passa a mostrar o recorte e avisa.
     * Ignora o aviso de um controlador que já não é o atual (câmera reiniciada ou desligada).
     * @param {ZoomController} controller
     * @returns {void}
     */
    function onZoomModeChange(controller) {
        if (zoom !== controller || stream === null) {
            return;
        }
        ctx.showToast(t("camera.zoomDigitalFallback"));
        renderZoom();
    }

    /**
     * Liga ou desliga o sensor de orientação. Ligar pede a permissão do iOS, então deve vir de um gesto do usuário.
     * A promessa da permissão nunca rejeita (falha vira false) e os listeners já estão ligados, então não precisa esperar.
     * @param {boolean} enabled
     * @returns {void}
     */
    function setOrientationSensor(enabled) {
        if (enabled === orientationOn) {
            return;
        }
        orientationOn = enabled;
        if (enabled) {
            void orientationSensor.requestPermission().then((granted) => {
                if (!granted && orientationOn) {
                    ctx.showToast(t("camera.motionDenied"));
                }
            });
            orientationSensor.start();
        } else {
            orientationSensor.stop();
        }
    }

    /**
     * Rotação do próximo replay, foto ou miniatura, lida no clique (0 com a correção desligada).
     * @param {Settings} settings
     * @returns {import("../core/orientation.js").Rotation}
     */
    function rotationFor(settings) {
        return settings.autoRotate ? orientationSensor.getRotation() : 0;
    }

    /**
     * Pede um valor de zoom ao controlador ativo. Falha vira aviso, no máximo um a cada 3 s.
     * @param {number} value
     * @returns {void}
     */
    function requestZoom(value) {
        const active = zoom;
        if (!active) {
            return;
        }
        void active.setZoom(value).then(
            () => {
                if (zoom === active) {
                    renderZoom();
                }
            },
            () => {
                if (zoom === active) {
                    showZoomError();
                }
            }
        );
    }

    /**
     * @returns {void}
     */
    function showZoomError() {
        const now = performance.now();
        if (now - lastZoomErrorAt < ZOOM_ERROR_INTERVAL_MS) {
            return;
        }
        lastZoomErrorAt = now;
        ctx.showToast(t("camera.zoomError"));
    }

    /**
     * Aviso de que o motor de gravação não aplicou o zoom; mostrado uma vez por sessão de câmera.
     * @returns {void}
     */
    function showRecordFallback() {
        if (recordFallbackWarned) {
            return;
        }
        recordFallbackWarned = true;
        ctx.showToast(t("camera.zoomRecordFallback"));
    }

    /**
     * Aviso de que o áudio parou de ser gravado; mostrado uma vez por sessão de câmera.
     * @returns {void}
     */
    function showAudioLost() {
        if (audioLostWarned) {
            return;
        }
        audioLostWarned = true;
        ctx.showToast(t("camera.audioLost"));
    }

    /**
     * Guarda o zoom atual e a câmera em uso, para o próximo início tentar restaurar.
     * @returns {ZoomCarry | null}
     */
    function captureZoomCarry() {
        if (!zoom || !launchedWith) {
            return null;
        }
        return { value: zoom.getValue(), facingMode: launchedWith.facingMode, videoDeviceId: launchedWith.videoDeviceId };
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
        layout.video.classList.toggle("is-idle", !state.running);
        if (state.running && layout.video.paused) {
            void layout.video.play().catch(() => undefined);
        }
        setVisible(layout.errorStrip, state.error !== null);
        layout.errorStrip.textContent = state.error ?? "";
        layout.startButton.textContent = state.error ? t("camera.error.retry") : t("camera.start");
        layout.startButton.toggleAttribute("disabled", state.starting);
        setVisible(layout.badge, state.running);
        setVisible(layout.toolbar, state.running);
        setVisible(layout.replayButton, state.running);
        setVisible(layout.photoButton, state.running);
        layout.replayButton.disabled = !state.running || state.capturing;
        layout.photoButton.disabled = state.photoSaving;
        renderCapturing();
        renderFullscreenButton();
        renderZoom();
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
     * Pede a recuperação da câmera para a sessão atual. Usado pelo fim da track, pelo watchdog e pelo gravador.
     * @returns {void}
     */
    function requestRecovery() {
        scheduleRecovery(session);
    }

    /**
     * Com a página oculta, a recuperação espera a volta para visível (um único listener por vez).
     * @param {number} expectedSession
     * @returns {void}
     */
    function scheduleRecovery(expectedSession) {
        if (document.visibilityState !== "visible") {
            deferRecovery(expectedSession);
            return;
        }
        void serialize(() => recoverCamera(expectedSession));
    }

    /**
     * Registra o listener que retoma a recuperação quando a página volta a ficar visível.
     * @param {number} expectedSession
     * @returns {void}
     */
    function deferRecovery(expectedSession) {
        cancelDeferredRecovery();
        const resume = () => {
            if (document.visibilityState !== "visible") {
                return;
            }
            cancelDeferredRecovery();
            scheduleRecovery(expectedSession);
        };
        resumeRecovery = resume;
        document.addEventListener("visibilitychange", resume);
    }

    /**
     * Remove a recuperação adiada, se houver. Chamado ao liberar a câmera.
     * @returns {void}
     */
    function cancelDeferredRecovery() {
        if (resumeRecovery) {
            document.removeEventListener("visibilitychange", resumeRecovery);
            resumeRecovery = null;
        }
    }

    /**
     * Espera a captura em andamento terminar (sem deadlock: capture() não roda na fila).
     * @returns {Promise<void>}
     */
    async function waitForCaptureIdle() {
        let pending;
        do {
            pending = captureInFlight;
            await pending.catch(() => undefined);
        } while (state.capturing && pending !== captureInFlight);
    }

    /**
     * Registra uma recuperação na janela de tempo; false quando o limite já foi atingido.
     * @returns {boolean}
     */
    function takeRecoveryBudget() {
        const now = performance.now();
        recoveryTimes = recoveryTimes.filter((at) => now - at < RECOVERY_WINDOW_MS);
        if (recoveryTimes.length >= MAX_RECOVERIES) {
            return false;
        }
        recoveryTimes.push(now);
        return true;
    }

    /**
     * Reinicia a câmera depois de travar ou cair. Além do limite na janela, para com erro. Só roda dentro da fila.
     * @param {number} expectedSession
     * @returns {Promise<void>}
     */
    async function recoverCamera(expectedSession) {
        if (!state.running || expectedSession !== session) {
            return;
        }
        if (!takeRecoveryBudget()) {
            await releaseCamera();
            setOrientationSensor(false);
            ctx.triggers.stop();
            state.error = t("camera.error.stalled");
            render();
            return;
        }
        state.starting = true;
        render();
        zoomCarry = captureZoomCarry();
        await releaseCamera();
        await launch();
        if (state.running) {
            ctx.showToast(t("camera.recovered"));
        }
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
     * Avisa, uma vez por configuração de câmera, quando o aparelho entrega menos que a resolução pedida.
     * Sem falta de resolução, zera o aviso para que a próxima falta volte a ser mostrada.
     * @param {Settings} settings
     * @param {MediaStream} openedStream
     * @returns {boolean} true quando a resolução ficou abaixo do pedido (com ou sem aviso novo)
     */
    function warnIfResolutionShort(settings, openedStream) {
        const { width, height } = getVideoSize(openedStream);
        if (width === 0 || height === 0) {
            return false;
        }
        const wanted = RESOLUTIONS[settings.resolution];
        if (Math.min(width, height) >= wanted.height) {
            warnedResolutionKey = null;
            return false;
        }
        const key = `${settings.resolution}|${settings.facingMode}|${settings.videoDeviceId}`;
        if (key !== warnedResolutionKey) {
            warnedResolutionKey = key;
            ctx.showToast(t("camera.resolutionShort", width, height, t(`settings.resolution.${settings.resolution}`)));
        }
        return true;
    }

    /**
     * Avisa, uma vez por abertura, quando o aparelho entrega menos fps que o pedido (ex.: 1080p a 60 fps no iPhone).
     * Sem getSettings().frameRate não há como comparar, então não avisa.
     * @param {Settings} settings
     * @param {MediaStream} openedStream
     * @returns {void}
     */
    function warnIfFrameRateShort(settings, openedStream) {
        const actual = openedStream.getVideoTracks()[0]?.getSettings().frameRate;
        if (actual === undefined) {
            return;
        }
        const delivered = Math.round(actual);
        if (settings.frameRate - delivered > 1) {
            ctx.showToast(t("camera.fpsLower", delivered, settings.frameRate));
        }
    }

    /**
     * Abre câmera e buffer. Não mexe nos gatilhos (quem chama decide).
     * @returns {Promise<void>}
     */
    async function startCamera() {
        session += 1;
        const settings = ctx.getSettings();
        stream = await openCamera(settings);
        warnIfAudioMissing(settings, stream);
        if (!warnIfResolutionShort(settings, stream)) {
            warnIfFrameRateShort(settings, stream);
        }
        swapPreviewVideo(stream);
        const controller = await createZoomController(stream, settings.zoomMode, () => onZoomModeChange(controller));
        zoom = controller;
        await restoreZoom(controller, zoomCarry, settings, showZoomError);
        buffer = await createAndStartReplayBuffer(stream, {
            ...settings,
            digitalZoom: () => controller.getDigitalFactor(),
            onRecordFallback: showRecordFallback,
            onAudioLost: showAudioLost,
            onRecorderFailure: () => requestRecovery()
        });
        await wakeLock.enable();
        launchedWith = settings;
        setCameraSession({ stream, engine: buffer.kind, zoom: controller });
        watchedTrack = stream.getVideoTracks()[0] ?? null;
        watchedTrack?.addEventListener("ended", requestRecovery);
        state.running = true;
        statusTimer = window.setInterval(updateBadge, BUFFER_TICK_MS);
        watchdog.start();
        refreshLayout();
        syncPreviewWatch();
        if (renewPending) {
            renewPending = false;
            renewAfterRestart();
        }
    }

    /**
     * Libera buffer, câmera e wake lock.
     * @returns {Promise<void>}
     */
    async function releaseCamera() {
        releasing = true;
        watchdog.stop();
        previewFitter.stopWatch();
        cancelDeferredRecovery();
        cancelRestartRenew();
        renewPending = false;
        try {
            await waitForCaptureIdle();
            zoom?.dispose();
            zoom = null;
            window.clearInterval(statusTimer);
            watchedTrack?.removeEventListener("ended", requestRecovery);
            watchedTrack = null;
            await buffer?.stop();
            buffer = null;
            await wakeLock.disable();
        } finally {
            clearCameraSession();
            closeCamera(stream);
            stream = null;
            layout.video.srcObject = null;
            state.running = false;
            previewFitter.stopWatch();
            window.clearTimeout(renewTimer);
            renewTimer = 0;
            cancelRestartRenew();
            releasing = false;
        }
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
            setOrientationSensor(false);
            ctx.triggers.stop();
            state.error = describeError(error);
        } finally {
            zoomCarry = null;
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
        setOrientationSensor(ctx.getSettings().autoRotate);
        recordFallbackWarned = false;
        audioLostWarned = false;
        recoveryTimes = [];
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
        tagBar.close();
        setOrientationSensor(false);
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
        zoomCarry = captureZoomCarry();
        await releaseCamera();
        await launch();
        if (state.running) {
            ctx.showToast(t("camera.restarted"));
            renewAfterRestart();
        }
    }

    /**
     * Renova a prévia depois de um reinício com a tela da câmera ativa; a espera dá tempo ao WebKit de acertar o quadro.
     * Fora da tela não faz nada: o onShow renova ao voltar.
     * @returns {void}
     */
    function renewAfterRestart() {
        cancelRestartRenew();
        if (!routeActive) {
            return;
        }
        restartRenewTimer = window.setTimeout(() => {
            restartRenewTimer = 0;
            renewPreviewVideo();
        }, RESTART_RENEW_DELAY_MS);
    }

    /**
     * @returns {void}
     */
    function cancelRestartRenew() {
        window.clearTimeout(restartRenewTimer);
        restartRenewTimer = 0;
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
     * Reinicia a animação de flash do palco. "flash" é do replay; "photo-flash" é da foto.
     * @param {"flash" | "photo-flash"} className
     * @returns {void}
     */
    function runFlash(className) {
        layout.stage.classList.remove("flash", "photo-flash");
        void layout.stage.offsetWidth;
        layout.stage.classList.add(className);
    }

    /**
     * Salva o quadro atual da prévia como foto. O buffer de replay continua rodando.
     * @returns {Promise<void>}
     */
    async function takePhoto() {
        if (!state.running || state.photoSaving) {
            return;
        }
        const rotation = rotationFor(ctx.getSettings());
        state.photoSaving = true;
        runFlash("photo-flash");
        render();
        try {
            const summary = await savePhoto(layout.video, zoom?.getDigitalFactor() ?? 1, rotation);
            ctx.showToast(t("camera.photoSaved"));
            emit(ctx.events, "replay-saved", summary);
        } catch {
            ctx.showToast(t("camera.photoError"));
        } finally {
            state.photoSaving = false;
            render();
        }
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
        if (state.starting && !buffer) {
            ctx.showToast(t("camera.restarting"));
            return;
        }
        const activeBuffer = buffer;
        if (!state.running || state.capturing || !activeBuffer) {
            return;
        }
        captureInFlight = runCapture(activeBuffer);
        await captureInFlight;
    }

    /**
     * Corpo da captura: flash, contagem, grava o clipe e salva como replay.
     * @param {ReplayBuffer} activeBuffer
     * @returns {Promise<void>}
     */
    async function runCapture(activeBuffer) {
        const settings = ctx.getSettings();
        const rotation = rotationFor(settings);
        let countdownTimer = 0;
        state.capturing = true;
        try {
            emit(ctx.events, "capture-state", { capturing: true });
            runFlash("flash");
            navigator.vibrate?.(VIBRATION_MS);
            render();
            countdownTimer = startCountdown(settings.afterSeconds);
            const thumbPromise = Promise.resolve()
                .then(() => createVideoFrameThumbnail(layout.video, zoom?.getDigitalFactor() ?? 1, rotation))
                .catch(() => null);
            const clip = await activeBuffer.capture({
                beforeMs: settings.beforeSeconds * 1000,
                afterMs: settings.afterSeconds * 1000,
                rotation
            });
            const frameThumbnail = clip.appliedRotation === rotation ? await thumbPromise : null;
            const thumbnail = frameThumbnail ?? (await createThumbnail(clip.blob));
            const summary = await saveReplay({ ...clip, thumbnail });
            void rememberPersistence();
            const message = savedMessage(settings, clip);
            emit(ctx.events, "replay-saved", summary);
            if (wantsTagBar(ctx.getSettings()) && routeActive) {
                tagBar.open(summary, message);
            } else {
                ctx.showToast(message);
            }
        } catch {
            ctx.showToast(t("camera.saveError"));
        } finally {
            window.clearInterval(countdownTimer);
            state.capturing = false;
            emit(ctx.events, "capture-state", { capturing: false });
            render();
        }
    }

    /**
     * Com duas ou mais câmeras, passa para a próxima da lista; senão alterna frontal/traseira.
     * @returns {Promise<void>}
     */
    async function switchCamera() {
        const videoInputs = await listVideoInputs();
        if (videoInputs.length < 2) {
            const { facingMode } = ctx.getSettings();
            ctx.updateSettings({ facingMode: facingMode === "user" ? "environment" : "user", videoDeviceId: "" });
            return;
        }
        const activeId = stream ? getActiveDeviceIds(stream).videoDeviceId : ctx.getSettings().videoDeviceId;
        const index = videoInputs.findIndex((device) => device.deviceId === activeId);
        const next = videoInputs[(index + 1) % videoInputs.length];
        ctx.updateSettings({ videoDeviceId: next.deviceId });
    }

    /**
     * Ao voltar de outra aba o Android recalcula mal o <video>: tocar de novo, reaplicar o zoom e redimensionar a prévia.
     * @returns {void}
     */
    function refreshPreview() {
        if (!state.running) {
            return;
        }
        void layout.video.play().catch(() => undefined);
        applyPreviewZoom(layout.video, zoom);
        previewFitter.refit();
    }

    /**
     * A verificação contínua da prévia só roda com a tela da câmera visível e a câmera ligada.
     * @returns {void}
     */
    function syncPreviewWatch() {
        if (routeActive && state.running && !releasing) {
            previewFitter.startWatch();
        } else {
            previewFitter.stopWatch();
        }
    }

    /**
     * Liga à prévia os listeners que dependem do tamanho do quadro.
     * @param {HTMLVideoElement} video
     * @returns {void}
     */
    function watchPreviewVideo(video) {
        video.addEventListener("loadedmetadata", fitIfActive);
        video.addEventListener("resize", onPreviewResize);
    }

    /**
     * Quadro da prévia mudou de tamanho (ex.: a câmera reiniciou com outra resolução): ajusta e, com a tela ativa,
     * renova o <video>. O primeiro tamanho conhecido não conta como mudança.
     * @returns {void}
     */
    function onPreviewResize() {
        const { videoWidth, videoHeight } = layout.video;
        const changed = videoWidth !== 0 && lastFrameWidth !== 0 && (videoWidth !== lastFrameWidth || videoHeight !== lastFrameHeight);
        if (videoWidth !== 0) {
            lastFrameWidth = videoWidth;
            lastFrameHeight = videoHeight;
        }
        fitIfActive();
        if (changed && routeActive) {
            renewPreviewVideo();
        }
    }

    /**
     * Remove de um <video> antigo os listeners ligados por watchPreviewVideo.
     * @param {HTMLVideoElement} video
     * @returns {void}
     */
    function unwatchPreviewVideo(video) {
        video.removeEventListener("loadedmetadata", fitIfActive);
        video.removeEventListener("resize", onPreviewResize);
    }

    /**
     * Troca o <video> da prévia por um novo com o mesmo stream: o WebKit deixa a camada de vídeo no tamanho antigo,
     * e só um elemento novo é recalculado. Não mexe na câmera nem no buffer. Sem câmera ligada, não faz nada.
     * Chamadas dentro de RENEW_COALESCE_MS viram uma só; a última fica agendada para o fim da janela.
     * @returns {void}
     */
    function renewPreviewVideo() {
        if (releasing || !state.running || stream === null) {
            return;
        }
        const wait = RENEW_COALESCE_MS - (performance.now() - lastRenewAt);
        if (wait > 0) {
            renewTimer ||= window.setTimeout(() => {
                renewTimer = 0;
                renewPreviewVideo();
            }, wait);
            return;
        }
        window.clearTimeout(renewTimer);
        renewTimer = 0;
        lastRenewAt = performance.now();
        swapPreviewVideo(stream);
    }

    /**
     * Monta o <video> novo no lugar do atual, com o stream ativo, e transfere listeners, zoom, fit e watchdog.
     * @param {MediaStream} activeStream
     * @returns {void}
     */
    function swapPreviewVideo(activeStream) {
        const oldVideo = layout.video;
        const newVideo = createPreviewVideo();
        applyPreviewAudio(newVideo, ctx.getSettings());
        unwatchPreviewVideo(oldVideo);
        watchPreviewVideo(newVideo);
        newVideo.srcObject = activeStream;
        oldVideo.replaceWith(newVideo);
        oldVideo.srcObject = null;
        layout.video = newVideo;
        previewFitter.setVideo(newVideo);
        watchdog.rebind();
        void newVideo.play().catch(() => undefined);
        applyPreviewZoom(newVideo, zoom);
        previewFitter.refit();
    }

    /**
     * O teclado do iOS pode deixar a página rolada e a prévia deslocada: volta ao topo e relê o layout.
     * @returns {void}
     */
    function refreshLayout() {
        window.scrollTo(0, 0);
        refreshPreview();
    }

    /**
     * O visualViewport mudou (ex.: o teclado abriu ou fechou): redimensiona a prévia e, com a câmera na tela, relê o layout.
     * @returns {void}
     */
    function onViewportResize() {
        if (routeActive && state.running) {
            refreshLayout();
        }
    }

    /**
     * Página voltou a ficar visível com a câmera na tela: renova a prévia.
     * @returns {void}
     */
    function onPageVisible() {
        if (document.visibilityState === "visible" && routeActive) {
            renewPreviewVideo();
        }
    }

    /**
     * Página escondida para a verificação da prévia; visível de volta, retoma se a câmera estiver na tela.
     * @returns {void}
     */
    function onPreviewVisibility() {
        if (document.visibilityState === "hidden") {
            previewFitter.stopWatch();
        } else {
            syncPreviewWatch();
        }
    }

    /**
     * Refaz o fit só com a tela da câmera ativa (fora dela o onShow refaz).
     * @returns {void}
     */
    function refitIfActive() {
        if (routeActive) {
            previewFitter.refit();
        }
    }

    /**
     * Faz o fit só com a tela da câmera ativa.
     * @returns {void}
     */
    function fitIfActive() {
        if (routeActive) {
            previewFitter.fit();
        }
    }

    document.addEventListener("visibilitychange", onPageVisible);
    document.addEventListener("visibilitychange", onPreviewVisibility);
    window.visualViewport?.addEventListener("resize", onViewportResize);
    window.addEventListener("orientationchange", refitIfActive);
    watchPreviewVideo(layout.video);
    const stageResizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(fitIfActive) : null;
    stageResizeObserver?.observe(layout.stage);

    layout.startButton.addEventListener("click", onStartClick);
    layout.stopButton.addEventListener("click", () => void serialize(stopCamera));
    layout.switchButton.addEventListener("click", () => void switchCamera());
    layout.fullscreenButton.addEventListener("click", () => {
        void toggleFullscreen(layout.stage).then(render);
    });
    layout.replayButton.addEventListener("click", () => void capture());
    layout.photoButton.addEventListener("click", () => void takePhoto());
    onFullscreenChange(() => {
        render();
        previewFitter.refit();
        if (routeActive && !isFullscreen(layout.stage)) {
            renewPreviewVideo();
        }
    });
    const zoomSource = {
        getRange: () => usableZoomRange(zoom),
        getValue: () => zoom?.getValue() ?? 1,
        request: requestZoom
    };
    attachZoomGestures(layout.stage, zoomSource);
    attachZoomKeys(zoomSource, () => routeActive);
    ctx.events.addEventListener("trigger", () => void capture());
    ctx.events.addEventListener("settings-changed", (event) => {
        const settings = /** @type {CustomEvent<Settings>} */ (event).detail;
        const changed = launchedWith !== null && hasLaunchChange(launchedWith, settings);
        applyPreviewFit(layout.stage, settings);
        refitIfActive();
        applyPreviewAudio(layout.video, settings);
        setOrientationSensor(settings.autoRotate && (state.running || state.starting));
        if (state.starting || (state.running && changed)) {
            scheduleRestart();
        } else if (routeActive) {
            renewPreviewVideo();
        }
    });
    applyPreviewFit(layout.stage, ctx.getSettings());
    applyPreviewAudio(layout.video, ctx.getSettings());
    render();

    return {
        element: layout.root,
        onShow() {
            routeActive = true;
            render();
            if (state.starting) {
                renewPending = true;
            }
            renewPreviewVideo();
            previewFitter.refit();
            syncPreviewWatch();
            window.scrollTo(0, 0);
        },
        onHide() {
            routeActive = false;
            cancelRestartRenew();
            previewFitter.cancel();
            tagBar.close();
            if (isFullscreen(layout.stage)) {
                void toggleFullscreen(layout.stage).then(render);
            }
        }
    };
}
