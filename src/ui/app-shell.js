// @ts-check

import "@ui5/webcomponents-fiori/dist/ShellBar.js";
import "@ui5/webcomponents/dist/SegmentedButton.js";
import "@ui5/webcomponents/dist/SegmentedButtonItem.js";
import "@ui5/webcomponents/dist/Toast.js";
import "@ui5/webcomponents-icons/dist/action-settings.js";
import "@ui5/webcomponents-icons/dist/camera.js";
import "@ui5/webcomponents-icons/dist/video.js";
import { setTheme } from "@ui5/webcomponents-base/dist/config/Theme.js";
import { createTriggerController } from "../core/triggers.js";
import { loadSettings, saveSettings } from "../core/settings.js";
import { t } from "../i18n/i18n.js";
import { createCameraView } from "./camera-view.js";
import { emit, h, setVisible } from "./dom.js";
import { createReplaysView } from "./replays-view.js";
import { createSettingsView } from "./settings-view.js";

/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {import("./update-manager.js").UpdateManager} UpdateManager */
/** @typedef {{ element: HTMLElement, onShow: () => void, onHide: () => void }} View */

const DEFAULT_ROUTE = "camera";
const NAV_ITEMS = [
    { route: "camera", icon: "camera", labelKey: "nav.camera" },
    { route: "replays", icon: "video", labelKey: "nav.replays" },
    { route: "settings", icon: "action-settings", labelKey: "nav.settings" }
];

/**
 * @returns {string}
 */
function routeFromHash() {
    const route = window.location.hash.replace(/^#\//, "");
    return NAV_ITEMS.some((item) => item.route === route) ? route : DEFAULT_ROUTE;
}

/**
 * Monta a aplicação dentro de root: barra superior, navegação, telas e toast.
 * @param {HTMLElement} root
 * @param {UpdateManager} updates
 * @returns {void}
 */
export function mountApp(root, updates) {
    const events = new EventTarget();
    let settings = loadSettings();
    const toast = h("ui5-toast", { placement: "MiddleCenter", duration: 2500 });
    events.addEventListener("camera-state", (event) => {
        updates.setCameraBusy(/** @type {CustomEvent<{ running: boolean }>} */ (event).detail.running);
    });

    /**
     * @param {string} text
     * @returns {void}
     */
    const showToast = (text) => {
        toast.textContent = text;
        toast.setAttribute("open", "");
    };

    const triggers = createTriggerController({
        settings,
        onTrigger: (source) => emit(events, "trigger", source),
        mediaTitle: t("app.title")
    });

    /** @type {AppContext} */
    const ctx = {
        getSettings: () => settings,
        updateSettings(patch) {
            settings = saveSettings({ ...settings, ...patch });
            if (patch.theme) {
                void setTheme(settings.theme);
            }
            emit(events, "settings-changed", settings);
            triggers.updateSettings(settings);
            return settings;
        },
        triggers,
        events,
        showToast
    };

    /** @type {Partial<Record<string, View>>} */
    const views = {
        camera: createCameraView(ctx),
        replays: createReplaysView(ctx),
        settings: createSettingsView(ctx)
    };
    const content = h("main", { class: "app-content" });
    for (const view of Object.values(views)) {
        if (view) {
            content.append(view.element);
        }
    }

    const navigation = h("ui5-segmented-button", { class: "app-nav" });
    for (const item of NAV_ITEMS) {
        const navItem = h("ui5-segmented-button-item", { icon: item.icon }, [t(item.labelKey)]);
        navItem.dataset.route = item.route;
        navigation.append(navItem);
    }
    navigation.addEventListener("selection-change", (event) => {
        const { selectedItems } = /** @type {CustomEvent<{ selectedItems: HTMLElement[] }>} */ (event).detail;
        const route = selectedItems[0]?.dataset.route;
        if (route) {
            window.location.hash = `/${route}`;
        }
    });

    let currentRoute = "";
    /**
     * @param {string} route
     * @returns {void}
     */
    function syncNavigation(route) {
        for (const item of navigation.querySelectorAll("ui5-segmented-button-item")) {
            item.toggleAttribute("selected", /** @type {HTMLElement} */ (item).dataset.route === route);
        }
    }

    /**
     * Troca a tela visível. onHide da atual, onShow da nova.
     * @returns {void}
     */
    function showRoute() {
        const route = routeFromHash();
        if (route === currentRoute) {
            return;
        }
        views[currentRoute]?.onHide();
        currentRoute = route;
        for (const [name, view] of Object.entries(views)) {
            if (view) {
                setVisible(view.element, name === route);
            }
        }
        views[route]?.onShow();
        syncNavigation(route);
    }

    const shell = h("div", { class: "app-shell" }, [
        h("ui5-shellbar", { "primary-title": t("app.title") }),
        h("nav", { class: "app-nav-bar" }, [navigation]),
        content,
        toast
    ]);
    root.append(shell);
    window.addEventListener("hashchange", showRoute);
    showRoute();
}
