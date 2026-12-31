// @ts-check

import "@ui5/webcomponents/dist/BusyIndicator.js";
import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Toast.js";
import "@ui5/webcomponents-icons/dist/refresh.js";
import { DriveError } from "../core/drive.js";
import {
    coverTeamsOf, loadSharedPublication, PublicationError, publicationReplays, publicationSettings, sharedFileIdFromHash
} from "../core/publication.js";
import { buildTeamHighlights, dayKey, formatDayLabel } from "../core/match-report.js";
import { normalizeSettings } from "../core/settings.js";
import { t } from "../i18n/i18n.js";
import { h, setVisible } from "./dom.js";
import { formatDateTime } from "./format.js";
import { createSharedCover } from "./shared-cover.js";
import { createSharedVideoDialog } from "./shared-video-dialog.js";
import { createSummaryView } from "./summary-view.js";

/** @typedef {import("../core/publication.js").Publication} Publication */
/** @typedef {import("../core/settings.js").Settings} Settings */
/** @typedef {import("./summary-view.js").SharedSummarySource} SharedSummarySource */
/** @typedef {import("./summary-view.js").SummaryContext} SummaryContext */

/**
 * Cabeçalho fixo: título da publicação, data da última atualização e o botão Atualizar.
 * @typedef {{ element: HTMLElement, show: (publication: Publication) => void }} SharedHeader
 */

/**
 * Tela de carregamento e de erro (ocupa o lugar do resumo até a publicação chegar).
 * @typedef {{ element: HTMLElement, loading: () => void, failed: (message: string) => void }} StatePanel
 */

/**
 * Parâmetros da hash depois do "?" (ex.: "#/shared/<id>?day=2026-12-29").
 * @param {string} hash
 * @returns {URLSearchParams}
 */
function paramsOf(hash) {
    const index = hash.indexOf("?");
    return new URLSearchParams(index < 0 ? "" : hash.slice(index + 1));
}

/**
 * Mensagem do erro de carregamento: sem internet, link inexistente, arquivo que não é resumo, ou erro genérico.
 * @param {unknown} error
 * @returns {string}
 */
function messageFor(error) {
    if (navigator.onLine === false || (error instanceof DriveError && error.code === "network")) {
        return t("shared.offline");
    }
    if (error instanceof DriveError && error.code === "notFound") {
        return t("shared.notFound");
    }
    if (error instanceof PublicationError) {
        return t("shared.invalid");
    }
    return t("shared.error");
}

/**
 * Cabeçalho com título, data da publicação e Atualizar.
 * @param {() => void} onRefresh
 * @returns {SharedHeader}
 */
function createSharedHeader(onRefresh) {
    const titleText = h("h1", { class: "shared-title" });
    const updatedText = h("p", { class: "shared-updated" });
    const refreshButton = h("ui5-button", { design: "Transparent", icon: "refresh", class: "shared-refresh" }, [t("shared.refresh")]);
    refreshButton.addEventListener("click", onRefresh);
    const element = h("header", { class: "shared-header" }, [h("div", { class: "shared-heading" }, [titleText, updatedText]), refreshButton]);
    /**
     * @param {Publication} publication
     * @returns {void}
     */
    function show(publication) {
        const published = publication.publishedAt > 0;
        titleText.textContent = publication.title;
        updatedText.textContent = published ? t("shared.updatedAt", formatDateTime(publication.publishedAt)) : "";
        setVisible(updatedText, published);
        document.title = `${publication.title} · ${t("app.title")}`;
    }
    return { element, show };
}

/**
 * Painel de carregamento (busy) e de erro com "Tentar de novo".
 * @param {() => void} onRetry
 * @returns {StatePanel}
 */
function createStatePanel(onRetry) {
    const busy = h("ui5-busy-indicator", { active: true, class: "shared-busy", text: t("shared.loading") });
    const message = h("p", { class: "shared-state-text" });
    const retryButton = h("ui5-button", { design: "Emphasized", class: "shared-retry" }, [t("shared.retry")]);
    retryButton.addEventListener("click", onRetry);
    const element = h("section", { class: "shared-state" }, [busy, message, retryButton]);
    /**
     * @returns {void}
     */
    function loading() {
        setVisible(element, true);
        setVisible(busy, true);
        setVisible(message, false);
        setVisible(retryButton, false);
    }
    /**
     * @param {string} text
     * @returns {void}
     */
    function failed(text) {
        message.textContent = text;
        setVisible(busy, false);
        setVisible(message, true);
        setVisible(retryButton, true);
    }
    return { element, loading, failed };
}

/**
 * Período dos lances para a capa: um dia ("28/12/2026") ou o intervalo entre o primeiro e o último dia; sem lances, "".
 * @param {{ createdAt: number }[]} plays
 * @returns {string}
 */
function periodOf(plays) {
    if (plays.length === 0) {
        return "";
    }
    const days = plays.map((play) => dayKey(play.createdAt)).sort();
    const first = formatDayLabel(days[0] ?? "");
    const last = formatDayLabel(days[days.length - 1] ?? "");
    return first === last ? first : t("shared.cover.period", first, last);
}

/**
 * Tela do link público (#/shared/<id>): o resumo do dono em modo somente leitura, sem câmera, abas ou edição.
 * @param {HTMLElement} root
 * @param {string} fileId id do arquivo no Drive
 * @returns {void}
 */
export function mountSharedApp(root, fileId) {
    const events = new EventTarget();
    const toast = h("ui5-toast", { placement: "TopCenter", duration: 2500 });
    /** @type {Publication | null} */
    let publication = null;
    /** @type {Settings} */
    let settings = normalizeSettings({});
    let loaded = false;

    /**
     * @param {string} text
     * @returns {void}
     */
    function showToast(text) {
        toast.textContent = text;
        toast.setAttribute("open", "");
    }

    /** @type {SummaryContext} */
    const ctx = {
        getSettings: () => settings,
        updateSettings: () => settings,
        events,
        showToast
    };
    const videoDialog = createSharedVideoDialog();
    const header = createSharedHeader(() => void refreshPublication());
    const state = createStatePanel(() => void start());
    /** @type {SharedSummarySource} */
    const source = {
        load: async () => {
            const current = publication ?? (await fetchPublication());
            return { plays: current.plays, replays: publicationReplays(current), settings: publicationSettings(current) };
        },
        openVideo
    };
    const summary = createSummaryView(ctx, source);
    const openAppButton = h("ui5-button", { design: "Transparent", class: "shared-open-app" }, [t("shared.openApp")]);
    openAppButton.addEventListener("click", () => {
        window.location.hash = "#/camera";
    });
    const footer = h("footer", { class: "shared-footer" }, [openAppButton]);
    const coverHost = h("div", { class: "shared-cover-host" });
    const main = h("main", { class: "shared-main" }, [state.element, coverHost, summary.element, footer]);
    root.replaceChildren(h("div", { class: "shared-app" }, [header.element, main, videoDialog.element, toast]));

    /**
     * Capa do link: com um time, a capa completa com os destaques dele; com vários, a faixa de times.
     * @param {Publication} current
     * @returns {void}
     */
    function renderCover(current) {
        const teams = coverTeamsOf(current);
        const only = teams.length === 1 ? teams[0] : undefined;
        const highlights = only ? buildTeamHighlights(current.plays.filter((play) => play.teamId === only.id), publicationSettings(current)) : [];
        const cover = createSharedCover(teams, highlights, periodOf(current.plays));
        coverHost.replaceChildren(...(cover ? [cover] : []));
    }

    /**
     * Baixa a publicação, guarda para o resumo e atualiza o cabeçalho.
     * @returns {Promise<Publication>}
     */
    async function fetchPublication() {
        const next = await loadSharedPublication(fileId);
        publication = next;
        settings = publicationSettings(next);
        header.show(next);
        renderCover(next);
        return next;
    }

    /**
     * Primeira carga: antes do resumo, para o erro aparecer em tela cheia.
     * @returns {Promise<void>}
     */
    async function start() {
        state.loading();
        setVisible(summary.element, false);
        try {
            await fetchPublication();
        } catch (error) {
            state.failed(messageFor(error));
            return;
        }
        loaded = true;
        setVisible(state.element, false);
        setVisible(summary.element, true);
        summary.onShow(paramsOf(window.location.hash));
    }

    /**
     * Atualizar: baixa de novo e redesenha o resumo com a hash atual.
     * @returns {Promise<void>}
     */
    async function refreshPublication() {
        try {
            await fetchPublication();
            summary.onShow(paramsOf(window.location.hash));
        } catch (error) {
            showToast(messageFor(error));
        }
    }

    /**
     * Abre o vídeo do YouTube do replay publicado, por cima do resumo.
     * @param {string} id
     * @returns {void}
     */
    function openVideo(id) {
        const replay = publication ? publicationReplays(publication).find((item) => item.id === id) : undefined;
        if (replay) {
            videoDialog.open(replay);
        }
    }

    /**
     * Mesmo link com outros filtros (dia, esporte, time): redesenha. Outro endereço recarrega o app.
     * @returns {void}
     */
    function onHashChange() {
        if (sharedFileIdFromHash(window.location.hash) !== fileId) {
            window.location.reload();
            return;
        }
        if (loaded) {
            summary.onShow(paramsOf(window.location.hash));
        }
    }

    window.addEventListener("hashchange", onHashChange);
    void start();
}
