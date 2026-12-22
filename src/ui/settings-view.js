// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Option.js";
import "@ui5/webcomponents/dist/Select.js";
import "@ui5/webcomponents/dist/StepInput.js";
import "@ui5/webcomponents/dist/Switch.js";
import "@ui5/webcomponents-icons/dist/add.js";
import { DEFAULT_SETTINGS, LIMITS, RESOLUTIONS, FRAME_RATES } from "../config/constants.js";
import { isWebCodecsSupported } from "../core/buffer/index.js";
import { t } from "../i18n/i18n.js";
import { asUiInput, h } from "./dom.js";

/** @typedef {import("../core/settings.js").Settings} Settings */
/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {{ value: string, text: string }} Option */

/**
 * @param {string} labelText
 * @param {Option[]} options
 * @param {(value: string) => void} onChange
 * @returns {HTMLElement}
 */
function createSelect(labelText, options, onChange) {
    const select = h("ui5-select", { "accessible-name": labelText });
    for (const option of options) {
        select.append(h("ui5-option", { value: option.value }, [option.text]));
    }
    select.addEventListener("change", (event) => {
        const { selectedOption } = /** @type {CustomEvent<{ selectedOption: HTMLElement }>} */ (event).detail;
        onChange(selectedOption.getAttribute("value") ?? "");
    });
    return select;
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

/**
 * Texto legível para um token de gatilho ("key:Space", "gamepad:2", "gamepad:any").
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
    return t("settings.token.other", token);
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
 * Controles de captura: tempos, resolução, fps, câmera e áudio.
 * @param {AppContext} ctx
 * @returns {{ beforeInput: HTMLElement, afterInput: HTMLElement, resolutionSelect: HTMLElement, frameRateSelect: HTMLElement, facingSelect: HTMLElement, audioSwitch: HTMLElement }}
 */
function createCaptureControls(ctx) {
    return {
        beforeInput: createStepInput(t("settings.before"), LIMITS.beforeSeconds, (value) => ctx.updateSettings({ beforeSeconds: value })),
        afterInput: createStepInput(t("settings.after"), LIMITS.afterSeconds, (value) => ctx.updateSettings({ afterSeconds: value })),
        resolutionSelect: createSelect(
            t("settings.resolution"),
            Object.keys(RESOLUTIONS).map((key) => ({ value: key, text: key })),
            (value) => ctx.updateSettings({ resolution: /** @type {Settings["resolution"]} */ (value) })
        ),
        frameRateSelect: createSelect(
            t("settings.fps"),
            FRAME_RATES.map((rate) => ({ value: String(rate), text: String(rate) })),
            (value) => ctx.updateSettings({ frameRate: Number(value) })
        ),
        facingSelect: createSelect(t("settings.facing"), [
            { value: "environment", text: t("settings.facing.environment") },
            { value: "user", text: t("settings.facing.user") }
        ], (value) => ctx.updateSettings({ facingMode: /** @type {Settings["facingMode"]} */ (value) })),
        audioSwitch: createSwitch(t("settings.audio"), (checked) => ctx.updateSettings({ audioEnabled: checked }))
    };
}

/**
 * Gatilhos: teclado, controle, fone e os botões de aprender/restaurar.
 * @param {AppContext} ctx
 * @returns {{ keyboardSwitch: HTMLElement, gamepadSwitch: HTMLElement, mediaSessionSwitch: HTMLElement, triggerList: HTMLElement, learnButton: HTMLElement, restoreButton: HTMLElement }}
 */
function createTriggerControls(ctx) {
    return {
        keyboardSwitch: createSwitch(t("settings.keyboard"), (checked) => ctx.updateSettings({ keyboardEnabled: checked })),
        gamepadSwitch: createSwitch(t("settings.gamepad"), (checked) => ctx.updateSettings({ gamepadEnabled: checked })),
        mediaSessionSwitch: createSwitch(t("settings.mediaSession"), (checked) => ctx.updateSettings({ mediaSessionEnabled: checked })),
        triggerList: h("div", { class: "trigger-list" }),
        learnButton: h("ui5-button", { icon: "add" }, [t("settings.learn")]),
        restoreButton: h("ui5-button", { design: "Transparent" }, [t("settings.restoreTriggers")])
    };
}

/**
 * Tela de configurações. Cada alteração vai para ctx.updateSettings na hora.
 * @param {AppContext} ctx
 * @returns {{ element: HTMLElement, onShow: () => void, onHide: () => void }}
 */
export function createSettingsView(ctx) {
    const capture = createCaptureControls(ctx);
    const triggers = createTriggerControls(ctx);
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
        capture.beforeInput.setAttribute("value", String(settings.beforeSeconds));
        capture.afterInput.setAttribute("value", String(settings.afterSeconds));
        capture.resolutionSelect.setAttribute("value", settings.resolution);
        capture.frameRateSelect.setAttribute("value", String(settings.frameRate));
        capture.facingSelect.setAttribute("value", settings.facingMode);
        capture.audioSwitch.toggleAttribute("checked", settings.audioEnabled);
        engineSelect.setAttribute("value", settings.engine);
        themeSelect.setAttribute("value", settings.theme);
        triggers.keyboardSwitch.toggleAttribute("checked", settings.keyboardEnabled);
        triggers.gamepadSwitch.toggleAttribute("checked", settings.gamepadEnabled);
        triggers.mediaSessionSwitch.toggleAttribute("checked", settings.mediaSessionEnabled);
        renderTriggers(settings.triggerTokens);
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
        ctx.showToast(t("settings.learn.waiting"));
        const token = await ctx.triggers.learnNext();
        triggers.learnButton.removeAttribute("disabled");
        if (token === null) {
            ctx.showToast(t("settings.learn.timeout"));
            return;
        }
        ctx.updateSettings({ triggerTokens: [...ctx.getSettings().triggerTokens, token] });
        ctx.showToast(t("settings.learn.added"));
    }

    triggers.learnButton.addEventListener("click", () => void learnTrigger());
    triggers.restoreButton.addEventListener("click", () => {
        ctx.updateSettings({ triggerTokens: [...DEFAULT_SETTINGS.triggerTokens] });
        ctx.showToast(t("settings.restored"));
    });
    ctx.events.addEventListener("settings-changed", syncControls);

    const captureCard = settingsCard(t("settings.section.capture"), [
        settingRow(t("settings.before"), [capture.beforeInput]),
        settingRow(t("settings.after"), [capture.afterInput]),
        settingRow(t("settings.resolution"), [capture.resolutionSelect]),
        settingRow(t("settings.fps"), [capture.frameRateSelect]),
        settingRow(t("settings.facing"), [capture.facingSelect]),
        settingRow(t("settings.audio"), [capture.audioSwitch], t("settings.audio.help"))
    ]);
    const triggerCard = settingsCard(t("settings.section.triggers"), [
        settingRow(t("settings.keyboard"), [triggers.keyboardSwitch], t("settings.keyboard.help")),
        settingRow(t("settings.gamepad"), [triggers.gamepadSwitch], t("settings.gamepad.help")),
        settingRow(t("settings.mediaSession"), [triggers.mediaSessionSwitch], t("settings.mediaSession.help")),
        h("div", { class: "trigger-block" }, [
            h("span", { class: "setting-label" }, [t("settings.triggers.current")]),
            triggers.triggerList,
            h("div", { class: "button-row" }, [triggers.learnButton, triggers.restoreButton])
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

    syncControls();

    return {
        element: root,
        onShow() {
            syncControls();
            void refreshEngineHelp();
        },
        onHide() {}
    };
}
