// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Option.js";
import "@ui5/webcomponents/dist/Select.js";
import "@ui5/webcomponents/dist/StepInput.js";
import "@ui5/webcomponents/dist/Switch.js";
import "@ui5/webcomponents-icons/dist/add.js";
import "@ui5/webcomponents-icons/dist/lab.js";
import { DEFAULT_SETTINGS, LIMITS, PROBE_TIMEOUT_MS, RESOLUTIONS, FRAME_RATES } from "../config/constants.js";
import { isWebCodecsSupported } from "../core/buffer/index.js";
import { listMediaDevices } from "../core/camera.js";
import { maxBeforeSeconds } from "../core/settings.js";
import { t } from "../i18n/i18n.js";
import { asUiInput, h, setVisible } from "./dom.js";

/** @typedef {import("../core/settings.js").Settings} Settings */
/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {{ value: string, text: string }} Option */
/** @typedef {Awaited<ReturnType<typeof listMediaDevices>>} DeviceLists */

const DEVICE_PREFIX = "device:";
const FACING_PREFIX = "facing:";
const PROBE_MAX_LINES = 20;

/**
 * @param {string} labelText
 * @param {Option[]} options
 * @param {(value: string) => void} onChange
 * @returns {HTMLElement}
 */
function createSelect(labelText, options, onChange) {
    const select = h("ui5-select", { "accessible-name": labelText });
    setOptions(select, options);
    select.addEventListener("change", (event) => {
        const { selectedOption } = /** @type {CustomEvent<{ selectedOption: HTMLElement }>} */ (event).detail;
        onChange(selectedOption.getAttribute("value") ?? "");
    });
    return select;
}

/**
 * Troca as opções de um select (o listener de change continua o mesmo).
 * @param {HTMLElement} select
 * @param {Option[]} options
 * @returns {void}
 */
function setOptions(select, options) {
    select.replaceChildren(...options.map((option) => h("ui5-option", { value: option.value }, [option.text])));
}

/**
 * @param {string} labelText
 * @param {{ min: number, max: number }} limits
 * @param {(value: number) => void} onChange
 * @returns {HTMLElement}
 */
function createStepInput(labelText, limits, onChange) {
    const input = h("ui5-step-input", { "accessible-name": labelText, min: limits.min, max: limits.max, step: 1 });
    input.addEventListener("change", () => onChange(Number(asUiInput(input).value)));
    return input;
}

/**
 * @param {string} labelText
 * @param {(checked: boolean) => void} onChange
 * @returns {HTMLElement}
 */
function createSwitch(labelText, onChange) {
    const toggle = h("ui5-switch", { "accessible-name": labelText });
    toggle.addEventListener("change", () => onChange(asUiInput(toggle).checked));
    return toggle;
}

/** @type {Readonly<Record<string, string>>} */
const MEDIA_ACTION_KEYS = Object.freeze({
    play: "settings.media.play",
    pause: "settings.media.pause",
    stop: "settings.media.stop",
    nexttrack: "settings.media.nexttrack",
    previoustrack: "settings.media.previoustrack",
    seekforward: "settings.media.seekforward",
    seekbackward: "settings.media.seekbackward"
});

/**
 * Nome legível de uma ação de mídia ("play" → "Play"); ação desconhecida aparece crua.
 * @param {string} action
 * @returns {string}
 */
function mediaActionName(action) {
    return Object.keys(MEDIA_ACTION_KEYS).includes(action) ? t(MEDIA_ACTION_KEYS[action]) : action;
}

/**
 * Texto legível para um token de gatilho ("key:Space", "gamepad:2", "gamepad:any", "media:play").
 * @param {string} token
 * @returns {string}
 */
function describeToken(token) {
    if (token === "gamepad:any") {
        return t("settings.token.anyGamepad");
    }
    const separator = token.indexOf(":");
    const kind = token.slice(0, separator);
    const name = token.slice(separator + 1);
    if (kind === "key") {
        return t("settings.token.key", name);
    }
    if (kind === "gamepad") {
        return t("settings.token.gamepad", name);
    }
    if (kind === "media") {
        return t("settings.token.media", mediaActionName(name));
    }
    return t("settings.token.other", token);
}

/**
 * Nome do dispositivo; sem label (antes da permissão) usa "Câmera N" / "Microfone N".
 * @param {string} label
 * @param {number} index
 * @param {string} fallbackKey
 * @returns {string}
 */
function deviceName(label, index, fallbackKey) {
    return label || t(fallbackKey, index + 1);
}

/**
 * Opções da câmera: traseira e frontal automáticas, depois uma opção por câmera física.
 * @param {DeviceLists["videoInputs"]} devices
 * @returns {Option[]}
 */
function videoOptions(devices) {
    return [
        { value: `${FACING_PREFIX}environment`, text: t("settings.facing.environment") },
        { value: `${FACING_PREFIX}user`, text: t("settings.facing.user") },
        ...devices.map((device, index) => ({
            value: `${DEVICE_PREFIX}${device.deviceId}`,
            text: deviceName(device.label, index, "settings.deviceName.video")
        }))
    ];
}

/**
 * Opções do microfone: padrão do sistema e uma opção por microfone.
 * @param {DeviceLists["audioInputs"]} devices
 * @returns {Option[]}
 */
function audioOptions(devices) {
    return [
        { value: "", text: t("settings.mic.default") },
        ...devices.map((device, index) => ({
            value: device.deviceId,
            text: deviceName(device.label, index, "settings.deviceName.audio")
        }))
    ];
}

/**
 * Valor do select da câmera: o dispositivo escolhido, ou a opção automática se ele não existir mais.
 * @param {Settings} settings
 * @param {DeviceLists["videoInputs"]} devices
 * @returns {string}
 */
function cameraSelectValue(settings, devices) {
    const known = devices.some((device) => device.deviceId === settings.videoDeviceId);
    return settings.videoDeviceId !== "" && known
        ? `${DEVICE_PREFIX}${settings.videoDeviceId}`
        : `${FACING_PREFIX}${settings.facingMode}`;
}

/**
 * Converte a opção escolhida no select da câmera em alteração de configurações.
 * @param {string} value
 * @returns {Partial<Settings>}
 */
function cameraPatch(value) {
    if (value.startsWith(DEVICE_PREFIX)) {
        return { videoDeviceId: value.slice(DEVICE_PREFIX.length) };
    }
    return {
        facingMode: /** @type {Settings["facingMode"]} */ (value.slice(FACING_PREFIX.length)),
        videoDeviceId: ""
    };
}

/**
 * Sem nenhum nome liberado pelo navegador: a ajuda pede para iniciar a câmera uma vez.
 * @param {DeviceLists} lists
 * @returns {boolean}
 */
function lacksDeviceLabels(lists) {
    const devices = [...lists.videoInputs, ...lists.audioInputs];
    return devices.length > 0 && devices.every((device) => device.label === "");
}

/**
 * Linha de ajuste: rótulo e ajuda à esquerda, controle à direita (abaixo, em telas estreitas).
 * @param {string} labelText
 * @param {HTMLElement[]} controls
 * @param {string} [helpText]
 * @returns {HTMLElement}
 */
function settingRow(labelText, controls, helpText) {
    const textParts = [h("span", { class: "setting-label" }, [labelText])];
    if (helpText) {
        textParts.push(h("span", { class: "setting-help" }, [helpText]));
    }
    return h("div", { class: "setting-row" }, [
        h("div", { class: "setting-text" }, textParts),
        h("div", { class: "setting-control" }, controls)
    ]);
}

/**
 * Card de uma seção de ajustes.
 * @param {string} titleText
 * @param {HTMLElement[]} children
 * @returns {HTMLElement}
 */
function settingsCard(titleText, children) {
    return h("section", { class: "settings-card" }, [h("h2", { class: "card-title" }, [titleText]), ...children]);
}

/**
 * Troca a resolução; escolher 4K avisa que pode travar.
 * @param {AppContext} ctx
 * @param {string} value
 * @returns {void}
 */
function chooseResolution(ctx, value) {
    ctx.updateSettings({ resolution: /** @type {Settings["resolution"]} */ (value) });
    if (value === "2160p") {
        ctx.showToast(t("settings.resolution.4kToast"));
    }
}

/**
 * Controles de captura: tempos, resolução, fps, câmera, microfone, áudio e enquadramento da prévia.
 * @param {AppContext} ctx
 * @returns {{
 *   beforeInput: HTMLElement, afterInput: HTMLElement, resolutionSelect: HTMLElement, frameRateSelect: HTMLElement,
 *   cameraSelect: HTMLElement, micSelect: HTMLElement, audioSwitch: HTMLElement, monitorSwitch: HTMLElement,
 *   previewFitSwitch: HTMLElement
 * }}
 */
function createCaptureControls(ctx) {
    return {
        beforeInput: createStepInput(t("settings.before"), LIMITS.beforeSeconds, (value) => ctx.updateSettings({ beforeSeconds: value })),
        afterInput: createStepInput(t("settings.after"), LIMITS.afterSeconds, (value) => ctx.updateSettings({ afterSeconds: value })),
        resolutionSelect: createSelect(
            t("settings.resolution"),
            Object.keys(RESOLUTIONS).map((key) => ({ value: key, text: t(`settings.resolution.${key}`) })),
            (value) => chooseResolution(ctx, value)
        ),
        frameRateSelect: createSelect(
            t("settings.fps"),
            FRAME_RATES.map((rate) => ({ value: String(rate), text: String(rate) })),
            (value) => ctx.updateSettings({ frameRate: Number(value) })
        ),
        cameraSelect: createSelect(t("settings.facing"), [], (value) => ctx.updateSettings(cameraPatch(value))),
        micSelect: createSelect(t("settings.mic"), [], (value) => ctx.updateSettings({ audioDeviceId: value })),
        audioSwitch: createSwitch(t("settings.audio"), (checked) => ctx.updateSettings({ audioEnabled: checked })),
        monitorSwitch: createSwitch(t("settings.monitor"), (checked) => ctx.updateSettings({ monitorAudio: checked })),
        previewFitSwitch: createSwitch(t("settings.previewFit"), (checked) => ctx.updateSettings({ previewFit: checked ? "cover" : "contain" }))
    };
}

/**
 * Gatilhos: teclado, controle, fone, os botões de aprender/restaurar e o teste de botões.
 * @param {AppContext} ctx
 * @returns {{ keyboardSwitch: HTMLElement, gamepadSwitch: HTMLElement, mediaSessionSwitch: HTMLElement, triggerList: HTMLElement, learnButton: HTMLElement, restoreButton: HTMLElement, probeButton: HTMLElement, probeLog: HTMLElement }}
 */
function createTriggerControls(ctx) {
    return {
        keyboardSwitch: createSwitch(t("settings.keyboard"), (checked) => ctx.updateSettings({ keyboardEnabled: checked })),
        gamepadSwitch: createSwitch(t("settings.gamepad"), (checked) => ctx.updateSettings({ gamepadEnabled: checked })),
        mediaSessionSwitch: createSwitch(t("settings.mediaSession"), (checked) => ctx.updateSettings({ mediaSessionEnabled: checked })),
        triggerList: h("div", { class: "trigger-list" }),
        learnButton: h("ui5-button", { icon: "add" }, [t("settings.learn")]),
        restoreButton: h("ui5-button", { design: "Transparent" }, [t("settings.restoreTriggers")]),
        probeButton: h("ui5-button", { icon: "lab" }, [t("settings.probe.start")]),
        probeLog: h("div", { class: "probe-log" }, [probeEmptyNote()])
    };
}

/**
 * Aviso do log do teste enquanto nenhum sinal chegou.
 * @returns {HTMLElement}
 */
function probeEmptyNote() {
    return h("span", { class: "setting-help probe-empty" }, [t("settings.probe.empty")]);
}

/**
 * Adiciona um sinal bruto no topo do log; passando do limite, descarta as linhas mais antigas.
 * @param {HTMLElement} log
 * @param {string} signal
 * @returns {void}
 */
function addProbeLine(log, signal) {
    const time = new Date().toLocaleTimeString(undefined, { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
    log.querySelector(".probe-empty")?.remove();
    log.prepend(h("div", {}, [`${time}  ${signal}`]));
    while (log.childElementCount > PROBE_MAX_LINES) {
        log.lastElementChild?.remove();
    }
}

/**
 * Tela de configurações. Cada alteração vai para ctx.updateSettings na hora.
 * @param {AppContext} ctx
 * @returns {{ element: HTMLElement, onShow: () => void, onHide: () => void }}
 */
export function createSettingsView(ctx) {
    const capture = createCaptureControls(ctx);
    const triggers = createTriggerControls(ctx);
    const deviceHelp = h("p", { class: "card-note" }, [t("settings.devices.help")]);
    const resolutionHelp = h("p", { class: "card-note" }, [
        `${t("settings.resolution.help")} ${t("settings.resolution.beforeLimit", maxBeforeSeconds("2160p"))}`
    ]);
    /** @type {DeviceLists} */
    let devices = { videoInputs: [], audioInputs: [] };
    const engineSelect = createSelect(t("settings.engine"), [
        { value: "auto", text: t("settings.engine.auto") },
        { value: "mediarecorder", text: t("settings.engine.mediarecorder") }
    ], (value) => ctx.updateSettings({ engine: /** @type {Settings["engine"]} */ (value) }));
    const engineHelp = h("p", { class: "card-note" });
    const themeSelect = createSelect(t("settings.theme"), [
        { value: "sap_horizon_dark", text: t("settings.theme.dark") },
        { value: "sap_horizon", text: t("settings.theme.light") }
    ], (value) => ctx.updateSettings({ theme: /** @type {Settings["theme"]} */ (value) }));

    /**
     * @param {string[]} tokens
     * @returns {void}
     */
    function renderTriggers(tokens) {
        if (tokens.length === 0) {
            triggers.triggerList.replaceChildren(h("span", { class: "chip chip-empty" }, [t("settings.triggers.empty")]));
            return;
        }
        triggers.triggerList.replaceChildren(...tokens.map((token) => h("span", { class: "chip" }, [describeToken(token)])));
    }

    /**
     * Copia o estado atual para os controles.
     * @returns {void}
     */
    function syncControls() {
        const settings = ctx.getSettings();
        capture.beforeInput.setAttribute("max", String(maxBeforeSeconds(settings.resolution)));
        capture.beforeInput.setAttribute("value", String(settings.beforeSeconds));
        capture.afterInput.setAttribute("value", String(settings.afterSeconds));
        capture.resolutionSelect.setAttribute("value", settings.resolution);
        setVisible(resolutionHelp, settings.resolution === "2160p");
        capture.frameRateSelect.setAttribute("value", String(settings.frameRate));
        capture.cameraSelect.setAttribute("value", cameraSelectValue(settings, devices.videoInputs));
        capture.micSelect.setAttribute("value", settings.audioDeviceId);
        capture.micSelect.toggleAttribute("disabled", !settings.audioEnabled);
        capture.audioSwitch.toggleAttribute("checked", settings.audioEnabled);
        capture.monitorSwitch.toggleAttribute("checked", settings.monitorAudio);
        capture.monitorSwitch.toggleAttribute("disabled", !settings.audioEnabled);
        capture.previewFitSwitch.toggleAttribute("checked", settings.previewFit === "cover");
        engineSelect.setAttribute("value", settings.engine);
        themeSelect.setAttribute("value", settings.theme);
        triggers.keyboardSwitch.toggleAttribute("checked", settings.keyboardEnabled);
        triggers.gamepadSwitch.toggleAttribute("checked", settings.gamepadEnabled);
        triggers.mediaSessionSwitch.toggleAttribute("checked", settings.mediaSessionEnabled);
        renderTriggers(settings.triggerTokens);
    }

    /**
     * Relê câmeras e microfones (sem permissão, os nomes vêm vazios) e atualiza as opções.
     * @returns {Promise<void>}
     */
    async function refreshDevices() {
        try {
            devices = await listMediaDevices();
        } catch {
            return;
        }
        setOptions(capture.cameraSelect, videoOptions(devices.videoInputs));
        setOptions(capture.micSelect, audioOptions(devices.audioInputs));
        setVisible(deviceHelp, lacksDeviceLabels(devices));
        syncControls();
    }

    /**
     * @returns {Promise<void>}
     */
    async function refreshEngineHelp() {
        const supported = await isWebCodecsSupported();
        engineHelp.textContent = supported
            ? t("settings.engine.help.webcodecs")
            : t("settings.engine.help.fallback");
    }

    /**
     * Aprende o próximo botão pressionado e o adiciona aos gatilhos.
     * @returns {Promise<void>}
     */
    async function learnTrigger() {
        triggers.learnButton.setAttribute("disabled", "");
        triggers.probeButton.setAttribute("disabled", "");
        ctx.showToast(t("settings.learn.waiting"));
        const token = await ctx.triggers.learnNext();
        triggers.learnButton.removeAttribute("disabled");
        triggers.probeButton.removeAttribute("disabled");
        if (token === null) {
            ctx.showToast(t("settings.learn.timeout"));
            return;
        }
        const { triggerTokens } = ctx.getSettings();
        if (triggerTokens.includes(token)) {
            ctx.showToast(t("settings.learn.duplicate"));
            return;
        }
        ctx.updateSettings({ triggerTokens: [...triggerTokens, token] });
        ctx.showToast(t("settings.learn.added"));
    }

    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let probeTimer;
    let probing = false;

    /**
     * Encerra o teste de botões e restaura os botões de aprender.
     * @returns {void}
     */
    function stopProbe() {
        if (!probing) {
            return;
        }
        probing = false;
        clearTimeout(probeTimer);
        document.removeEventListener("visibilitychange", onProbeVisibility);
        ctx.triggers.probe(null);
        triggers.probeButton.textContent = t("settings.probe.start");
        triggers.learnButton.removeAttribute("disabled");
    }

    /**
     * Página oculta (app em segundo plano ou tela apagada): o teste termina.
     * @returns {void}
     */
    function onProbeVisibility() {
        if (document.hidden) {
            stopProbe();
        }
    }

    /**
     * Começa o teste de botões: todo sinal bruto vai para o log, sem disparar replay.
     * @returns {void}
     */
    function startProbe() {
        probing = true;
        triggers.probeLog.replaceChildren(probeEmptyNote());
        triggers.probeButton.textContent = t("settings.probe.stop");
        triggers.learnButton.setAttribute("disabled", "");
        document.addEventListener("visibilitychange", onProbeVisibility);
        probeTimer = setTimeout(stopProbe, PROBE_TIMEOUT_MS);
        ctx.triggers.probe((signal) => addProbeLine(triggers.probeLog, signal));
    }

    triggers.learnButton.addEventListener("click", () => void learnTrigger());
    triggers.probeButton.addEventListener("click", () => (probing ? stopProbe() : startProbe()));
    triggers.restoreButton.addEventListener("click", () => {
        ctx.updateSettings({ triggerTokens: [...DEFAULT_SETTINGS.triggerTokens] });
        ctx.showToast(t("settings.restored"));
    });
    ctx.events.addEventListener("settings-changed", syncControls);
    navigator.mediaDevices?.addEventListener("devicechange", () => void refreshDevices());

    const captureCard = settingsCard(t("settings.section.capture"), [
        settingRow(t("settings.before"), [capture.beforeInput]),
        settingRow(t("settings.after"), [capture.afterInput]),
        settingRow(t("settings.resolution"), [capture.resolutionSelect]),
        resolutionHelp,
        settingRow(t("settings.fps"), [capture.frameRateSelect]),
        settingRow(t("settings.facing"), [capture.cameraSelect]),
        settingRow(t("settings.audio"), [capture.audioSwitch], t("settings.audio.help")),
        settingRow(t("settings.monitor"), [capture.monitorSwitch], t("settings.monitor.help")),
        settingRow(t("settings.mic"), [capture.micSelect]),
        settingRow(t("settings.previewFit"), [capture.previewFitSwitch], t("settings.previewFit.help")),
        deviceHelp
    ]);
    const triggerCard = settingsCard(t("settings.section.triggers"), [
        settingRow(t("settings.keyboard"), [triggers.keyboardSwitch], t("settings.keyboard.help")),
        settingRow(t("settings.gamepad"), [triggers.gamepadSwitch], t("settings.gamepad.help")),
        settingRow(t("settings.mediaSession"), [triggers.mediaSessionSwitch], t("settings.mediaSession.help")),
        h("div", { class: "trigger-block" }, [
            h("span", { class: "setting-label" }, [t("settings.triggers.current")]),
            triggers.triggerList,
            h("div", { class: "button-row" }, [triggers.learnButton, triggers.restoreButton]),
            h("div", { class: "button-row" }, [triggers.probeButton]),
            triggers.probeLog,
            h("p", { class: "card-note" }, [t("settings.probe.help")])
        ])
    ]);
    const appearanceCard = settingsCard(t("settings.section.appearance"), [
        settingRow(t("settings.theme"), [themeSelect])
    ]);
    const advancedCard = settingsCard(t("settings.section.advanced"), [
        settingRow(t("settings.engine"), [engineSelect]),
        engineHelp
    ]);
    const root = h("section", { class: "view settings-view" }, [captureCard, triggerCard, appearanceCard, advancedCard]);

    setVisible(deviceHelp, false);
    syncControls();

    return {
        element: root,
        onShow() {
            syncControls();
            void refreshEngineHelp();
            void refreshDevices();
        },
        onHide() {
            stopProbe();
        }
    };
}
