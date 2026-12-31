// @ts-check

import "@ui5/webcomponents/dist/Icon.js";
import "@ui5/webcomponents/dist/Toast.js";
import "@ui5/webcomponents-icons/dist/action-settings.js";
import "@ui5/webcomponents-icons/dist/camera.js";
import "@ui5/webcomponents-icons/dist/video.js";
import { setTheme } from "@ui5/webcomponents-base/dist/config/Theme.js";
import { createTriggerController } from "../core/triggers.js";
import { loadSettings, saveSettings } from "../core/settings.js";
import { t } from "../i18n/i18n.js";
import { isSyncAction } from "../core/google-auth.js";
import { setPendingLink, sharedFileIdFromHash } from "../core/publication.js";
import { createCameraView } from "./camera-view.js";
import { emit, h, setVisible } from "./dom.js";
import { getHelpReturn } from "./help-button.js";
import { createHelpView } from "./help-view.js";
import { createPublishDialog } from "./publish-dialog.js";
import { createReplayBubble } from "./replay-bubble.js";
import { createReplaysView } from "./replays-view.js";
import { createSettingsView } from "./settings-view.js";
import { createSummaryView } from "./summary-view.js";
import { applyTheme } from "./theme.js";

/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {import("./update-manager.js").UpdateManager} UpdateManager */
/** @typedef {{ element: HTMLElement, onShow: (params: URLSearchParams) => void, onHide: () => void }} View */
/** @typedef {{ route: string, icon: string, labelKey: string }} NavItem */
/** @typedef {{ route: string, params: URLSearchParams }} Route */
/** @typedef {import("../core/google-auth.js").AuthRedirectResult} AuthRedirectResult */
/** @typedef {import("./publish-dialog.js").PublishDialog} PublishDialog */
/** @typedef {import("../core/publication.js").LinkFilter} LinkFilter */

const DEFAULT_ROUTE = "camera";
/** @type {NavItem[]} */
const NAV_ITEMS = [
    { route: "camera", icon: "camera", labelKey: "nav.camera" },
    { route: "replays", icon: "video", labelKey: "nav.replays" },
    { route: "settings", icon: "action-settings", labelKey: "nav.settings" }
];
/** Telas fora das abas; a aba indicada fica marcada enquanto a tela está aberta. */
/** @type {Record<string, string>} */
const SUB_ROUTES = { summary: "replays", help: "settings" };
/** Para onde o "Voltar" da Ajuda vai quando não há tela anterior (ex.: a página abriu direto em #/help). */
const HELP_FALLBACK_HASH = "#/settings";

/**
 * Rota e parâmetros da hash, por exemplo "#/summary?day=2026-12-29" vira "summary" com day.
 * @returns {Route}
 */
function parseHash() {
    const [path = "", query = ""] = window.location.hash.replace(/^#\//, "").split("?");
    const known = NAV_ITEMS.some((item) => item.route === path) || Object.hasOwn(SUB_ROUTES, path);
    return { route: known ? path : DEFAULT_ROUTE, params: new URLSearchParams(query) };
}

/**
 * Aba que fica marcada enquanto a Ajuda está aberta: a aba da tela de origem (Câmera, Replays ou Configurações).
 * @returns {string}
 */
function helpOriginTab() {
    const path = getHelpReturn().replace(/^#\//, "").split("?")[0];
    const tab = SUB_ROUTES[path] ?? path;
    return NAV_ITEMS.some((item) => item.route === tab) ? tab : "settings";
}

/**
 * Topo com a logo e o nome do app.
 * @returns {HTMLElement}
 */
function createHeader() {
    const logo = h("img", { class: "brand-logo", src: "./icon.svg", alt: "" });
    const name = h("span", { class: "brand-name" }, [
        t("app.brandName"),
        " ",
        h("span", { class: "brand-accent" }, [t("app.brandAccent")])
    ]);
    return h("header", { class: "app-header" }, [logo, name]);
}

/**
 * Aba da navegação inferior: ícone + rótulo, área de toque inteira.
 * @param {NavItem} item
 * @returns {HTMLButtonElement}
 */
function createTab(item) {
    const tab = /** @type {HTMLButtonElement} */ (h("button", { class: "app-tab", type: "button" }, [
        h("ui5-icon", { name: item.icon }),
        h("span", { class: "app-tab-label" }, [t(item.labelKey)])
    ]));
    tab.dataset.route = item.route;
    tab.addEventListener("click", () => {
        window.location.hash = `/${item.route}`;
    });
    return tab;
}

/**
 * A câmera nunca vira display:none (o <video> perde o tamanho ao voltar de outra aba no Android):
 * ela só sai de cena e continua com o mesmo layout.
 * @param {string} name
 * @param {HTMLElement} element
 * @param {boolean} active
 * @returns {void}
 */
function showView(name, element, active) {
    if (name === "camera") {
        element.classList.toggle("view-offstage", !active);
        return;
    }
    setVisible(element, active);
}

/**
 * Volta do login do Google: publicação abre o diálogo para concluir a ação; sincronização avisa a seção de
 * Configurações para rodar; entrar só avisa. Todo login bem-sucedido avisa a seção Conta Google. Login negado ou falho vira aviso.
 * @param {AuthRedirectResult | null} authResult
 * @param {PublishDialog} publishDialog
 * @param {EventTarget} events
 * @param {(text: string) => void} showToast
 * @returns {void}
 */
function resumePublish(authResult, publishDialog, events, showToast) {
    if (authResult === null) {
        return;
    }
    if (authResult.ok) {
        emit(events, "google-account-changed", null);
        if (authResult.action === "signIn") {
            showToast(t("account.signedIn"));
            return;
        }
        if (isSyncAction(authResult.action)) {
            emit(events, "sync-resume", authResult.action);
            return;
        }
        publishDialog.open({ resume: authResult.action });
        return;
    }
    if (authResult.action !== "signIn" && (authResult.action === null || !isSyncAction(authResult.action))) {
        setPendingLink(null);
    }
    showToast(t(authResult.error === "denied" ? "publish.loginCancelled" : "publish.loginFailed"));
}

/**
 * Monta a aplicação dentro de root: topo, telas, navegação inferior e toast.
 * @param {HTMLElement} root
 * @param {UpdateManager} updates
 * @param {AuthRedirectResult | null} [authResult] resultado da volta do login do Google (null se não houve volta)
 * @returns {void}
 */
export function mountApp(root, updates, authResult = null) {
    const events = new EventTarget();
    let settings = loadSettings();
    const toast = h("ui5-toast", { placement: "TopCenter", duration: 2500 });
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
            const result = saveSettings({ ...settings, ...patch });
            settings = result.settings;
            if (!result.saved) {
                showToast(t("settings.saveQuota"));
            }
            if (patch.theme) {
                void setTheme(settings.theme);
                applyTheme(settings.theme);
            }
            emit(events, "settings-changed", settings);
            triggers.updateSettings(settings);
            return settings;
        },
        triggers,
        events,
        showToast
    };
    const publishDialog = createPublishDialog(ctx);
    events.addEventListener("publish-request", (event) => {
        publishDialog.open({ filter: /** @type {CustomEvent<LinkFilter | null>} */ (event).detail });
    });

    /** @type {Partial<Record<string, View>>} */
    const views = {
        camera: createCameraView(ctx),
        help: createHelpView(() => {
            window.location.hash = getHelpReturn() || HELP_FALLBACK_HASH;
        }),
        replays: createReplaysView(ctx),
        settings: createSettingsView(ctx),
        summary: createSummaryView(ctx)
    };
    const content = h("main", { class: "app-content" });
    for (const view of Object.values(views)) {
        if (view) {
            content.append(view.element);
        }
    }

    const tabs = NAV_ITEMS.map(createTab);
    const tabbar = h("nav", { class: "app-tabbar", "aria-label": t("nav.label") }, tabs);
    const bubble = createReplayBubble({ ctx, area: content });

    let currentRoute = "";
    let currentKey = "";
    /**
     * @param {string} route
     * @returns {void}
     */
    function syncNavigation(route) {
        const tabRoute = route === "help" ? helpOriginTab() : (SUB_ROUTES[route] ?? route);
        for (const tab of tabs) {
            if (tab.dataset.route === tabRoute) {
                tab.setAttribute("aria-current", "page");
            } else {
                tab.removeAttribute("aria-current");
            }
        }
    }

    /**
     * Troca a tela visível: onHide da atual e onShow da nova. Mudança só de parâmetros (ex.: resumo
     * de outro dia) chama onShow de novo, sem trocar a tela.
     * @returns {void}
     */
    function showRoute() {
        const { route, params } = parseHash();
        const key = `${route}?${params.toString()}`;
        if (key === currentKey) {
            return;
        }
        const routeChanged = route !== currentRoute;
        currentKey = key;
        if (routeChanged) {
            views[currentRoute]?.onHide();
            currentRoute = route;
            bubble.setRoute(route);
            for (const [name, view] of Object.entries(views)) {
                if (view) {
                    showView(name, view.element, name === route);
                }
            }
        }
        views[route]?.onShow(params);
        syncNavigation(route);
    }

    /**
     * Link compartilhado colado numa aba já aberta: recarrega para abrir a tela pública; senão troca a rota.
     * @returns {void}
     */
    function onHashChange() {
        if (sharedFileIdFromHash(window.location.hash) !== null) {
            window.location.reload();
            return;
        }
        showRoute();
    }

    const shell = h("div", { class: "app-shell" }, [createHeader(), content, tabbar, toast, publishDialog.element, bubble.element]);
    root.append(shell);
    window.addEventListener("hashchange", onHashChange);
    showRoute();
    resumePublish(authResult, publishDialog, events, showToast);
}
