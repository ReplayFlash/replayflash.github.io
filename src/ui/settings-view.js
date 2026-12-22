// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Form.js";
import "@ui5/webcomponents/dist/FormGroup.js";
import "@ui5/webcomponents/dist/FormItem.js";
import "@ui5/webcomponents/dist/Label.js";
import "@ui5/webcomponents/dist/Option.js";
import "@ui5/webcomponents/dist/Select.js";
import "@ui5/webcomponents/dist/StepInput.js";
import "@ui5/webcomponents/dist/Switch.js";
import "@ui5/webcomponents/dist/Tag.js";
import "@ui5/webcomponents-icons/dist/add.js";
import "@ui5/webcomponents/dist/Text.js";
import { DEFAULT_SETTINGS, LIMITS, RESOLUTIONS, FRAME_RATES } from "../config/constants.js";
import { isWebCodecsSupported } from "../core/buffer/index.js";
import { t } from "../i18n/i18n.js";
import { asUiInput, h } from "./dom.js";

/** @typedef {import("../core/settings.js").Settings} Settings */
/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {{ value: string, text: string }} Option */

/**
 * @param {string} labelText
 * @param {HTMLElement[]} controls
 * @returns {HTMLElement}
 */
function formItem(labelText, controls) {
    return h("ui5-form-item", {}, [h("ui5-label", { slot: "labelContent" }, [labelText]), ...controls]);
}

/**
 * @param {Option[]} options
 * @param {(value: string) => void} onChange
 * @returns {HTMLElement}
 */
function createSelect(options, onChange) {
    const select = h("ui5-select", {});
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
 * @param {{ min: number, max: number }} limits
 * @param {(value: number) => void} onChange
 * @returns {HTMLElement}
 */
function createStepInput(limits, onChange) {
    const input = h("ui5-step-input", { min: limits.min, max: limits.max, step: 1 });
    input.addEventListener("change", () => onChange(Number(asUiInput(input).value)));
    return input;
}

/**
 * @param {(checked: boolean) => void} onChange
 * @returns {HTMLElement}
 */
function createSwitch(onChange) {
    const toggle = h("ui5-switch", {});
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
 * Tela de configurações. Cada alteração vai para ctx.updateSettings na hora.
 * @param {AppContext} ctx
 * @returns {{ element: HTMLElement, onShow: () => void, onHide: () => void }}
 */
export function createSettingsView(ctx) {
    const beforeInput = createStepInput(LIMITS.beforeSeconds, (value) => ctx.updateSettings({ beforeSeconds: value }));
    const afterInput = createStepInput(LIMITS.afterSeconds, (value) => ctx.updateSettings({ afterSeconds: value }));
    const resolutionSelect = createSelect(
        Object.keys(RESOLUTIONS).map((key) => ({ value: key, text: key })),
        (value) => ctx.updateSettings({ resolution: /** @type {Settings["resolution"]} */ (value) })
    );
    const frameRateSelect = createSelect(
        FRAME_RATES.map((rate) => ({ value: String(rate), text: String(rate) })),
        (value) => ctx.updateSettings({ frameRate: Number(value) })
    );
    const facingSelect = createSelect([
        { value: "environment", text: t("settings.facing.environment") },
        { value: "user", text: t("settings.facing.user") }
    ], (value) => ctx.updateSettings({ facingMode: /** @type {Settings["facingMode"]} */ (value) }));
    const engineSelect = createSelect([
        { value: "auto", text: t("settings.engine.auto") },
        { value: "mediarecorder", text: t("settings.engine.mediarecorder") }
    ], (value) => ctx.updateSettings({ engine: /** @type {Settings["engine"]} */ (value) }));
    const engineHelp = h("ui5-text", {});
    const themeSelect = createSelect([
        { value: "sap_horizon_dark", text: t("settings.theme.dark") },
        { value: "sap_horizon", text: t("settings.theme.light") }
    ], (value) => ctx.updateSettings({ theme: /** @type {Settings["theme"]} */ (value) }));
    const keyboardSwitch = createSwitch((checked) => ctx.updateSettings({ keyboardEnabled: checked }));
    const gamepadSwitch = createSwitch((checked) => ctx.updateSettings({ gamepadEnabled: checked }));
    const mediaSessionSwitch = createSwitch((checked) => ctx.updateSettings({ mediaSessionEnabled: checked }));
    const audioSwitch = createSwitch((checked) => ctx.updateSettings({ audioEnabled: checked }));
    const triggerList = h("div", { class: "trigger-list" });
    const learnButton = h("ui5-button", { icon: "add" }, [t("settings.learn")]);
    const restoreButton = h("ui5-button", { design: "Transparent" }, [t("settings.restoreTriggers")]);

    /**
     * @param {string[]} tokens
     * @returns {void}
     */
    function renderTriggers(tokens) {
        if (tokens.length === 0) {
            triggerList.replaceChildren(h("ui5-text", {}, [t("settings.triggers.empty")]));
            return;
        }
        triggerList.replaceChildren(...tokens.map((token) => h("ui5-tag", {}, [describeToken(token)])));
    }

    /**
     * Copia o estado atual para os controles.
     * @returns {void}
     */
    function syncControls() {
        const settings = ctx.getSettings();
        beforeInput.setAttribute("value", String(settings.beforeSeconds));
        afterInput.setAttribute("value", String(settings.afterSeconds));
        resolutionSelect.setAttribute("value", settings.resolution);
        frameRateSelect.setAttribute("value", String(settings.frameRate));
        facingSelect.setAttribute("value", settings.facingMode);
        engineSelect.setAttribute("value", settings.engine);
        themeSelect.setAttribute("value", settings.theme);
        keyboardSwitch.toggleAttribute("checked", settings.keyboardEnabled);
        gamepadSwitch.toggleAttribute("checked", settings.gamepadEnabled);
        mediaSessionSwitch.toggleAttribute("checked", settings.mediaSessionEnabled);
        audioSwitch.toggleAttribute("checked", settings.audioEnabled);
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
        learnButton.setAttribute("disabled", "");
        ctx.showToast(t("settings.learn.waiting"));
        const token = await ctx.triggers.learnNext();
        learnButton.removeAttribute("disabled");
        if (token === null) {
            ctx.showToast(t("settings.learn.timeout"));
            return;
        }
        ctx.updateSettings({ triggerTokens: [...ctx.getSettings().triggerTokens, token] });
        ctx.showToast(t("settings.learn.added"));
    }

    learnButton.addEventListener("click", () => void learnTrigger());
    restoreButton.addEventListener("click", () => {
        ctx.updateSettings({ triggerTokens: [...DEFAULT_SETTINGS.triggerTokens] });
        ctx.showToast(t("settings.restored"));
    });
    ctx.events.addEventListener("settings-changed", syncControls);

    const captureGroup = h("ui5-form-group", { "header-text": t("settings.section.capture") }, [
        formItem(t("settings.before"), [beforeInput]),
        formItem(t("settings.after"), [afterInput]),
        formItem(t("settings.resolution"), [resolutionSelect]),
        formItem(t("settings.fps"), [frameRateSelect]),
        formItem(t("settings.facing"), [facingSelect]),
        formItem(t("settings.engine"), [engineSelect, engineHelp]),
        formItem(t("settings.audio"), [audioSwitch, h("ui5-text", {}, [t("settings.audio.help")])])
    ]);
    const triggerGroup = h("ui5-form-group", { "header-text": t("settings.section.triggers") }, [
        formItem(t("settings.keyboard"), [keyboardSwitch, h("ui5-text", {}, [t("settings.keyboard.help")])]),
        formItem(t("settings.gamepad"), [gamepadSwitch, h("ui5-text", {}, [t("settings.gamepad.help")])]),
        formItem(t("settings.mediaSession"), [mediaSessionSwitch, h("ui5-text", {}, [t("settings.mediaSession.help")])]),
        formItem(t("settings.triggers.current"), [triggerList, learnButton, restoreButton])
    ]);
    const appGroup = h("ui5-form-group", { "header-text": t("settings.section.app") }, [
        formItem(t("settings.theme"), [themeSelect])
    ]);
    const root = h("section", { class: "view settings-view" }, [
        h("ui5-form", {}, [captureGroup, triggerGroup, appGroup])
    ]);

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
