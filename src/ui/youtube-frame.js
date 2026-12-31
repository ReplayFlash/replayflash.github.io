// @ts-check

import "@ui5/webcomponents/dist/BusyIndicator.js";
import { YOUTUBE_FRAME_ALLOW, YOUTUBE_REFERRER_POLICY, youtubeEmbedUrl } from "../core/youtube.js";
import { t } from "../i18n/i18n.js";
import { h, setVisible } from "./dom.js";

/** Sem o load do iframe nesse tempo, mostra o iframe mesmo assim (rede bloqueada ou lenta). */
const LOAD_TIMEOUT_MS = 12000;

/**
 * Contêiner do YouTube embutido. `show` carrega o vídeo (com carregador até o iframe disparar load);
 * sem internet mostra a mensagem offline e nada de carregador; `release` solta o iframe e os listeners.
 * @typedef {{ element: HTMLElement, show: (youtubeId: string | null, ratio: string, title: string) => void, release: () => void }} YoutubeFrame
 */

/**
 * Contêiner do vídeo do YouTube: iframe, carregador por cima (fundo preto, só na área do vídeo) e aviso offline.
 * O iframe fica com visibility:hidden até o load; ao trocar o src ou voltar a internet, o carregador reaparece.
 * @param {string} offlineText texto mostrado sem internet
 * @returns {YoutubeFrame}
 */
export function createYoutubeFrame(offlineText) {
    const frame = /** @type {HTMLIFrameElement} */ (h("iframe", {
        class: "player-frame",
        allow: YOUTUBE_FRAME_ALLOW,
        allowfullscreen: true,
        referrerpolicy: YOUTUBE_REFERRER_POLICY
    }));
    const busy = h("ui5-busy-indicator", {
        class: "youtube-frame-busy is-hidden",
        active: true,
        delay: 0,
        size: "M",
        text: t("youtube.loading")
    });
    const offline = h("p", { class: "player-offline is-hidden" }, [offlineText]);
    const element = h("div", { class: "youtube-frame is-hidden" }, [frame, busy, offline]);
    /** @type {string | null} */
    let youtubeId = null;
    /** @type {string | null} */
    let loadedSrc = null;
    /** Conta cada src gravado: o prazo só vale para o carregamento que o armou. */
    let loadCount = 0;
    let attached = false;
    let loadTimer = 0;

    /**
     * Carregando: carregador e iframe escondido, com um prazo (LOAD_TIMEOUT_MS). Qualquer outra chamada
     * cancela o prazo; ao estourar, `onLoadTimeout` mostra o iframe.
     * @param {boolean} loading
     * @returns {void}
     */
    function setLoading(loading) {
        window.clearTimeout(loadTimer);
        const load = loadCount;
        loadTimer = loading ? window.setTimeout(() => onLoadTimeout(load), LOAD_TIMEOUT_MS) : 0;
        element.classList.toggle("is-loading", loading);
        setVisible(busy, loading);
    }

    /**
     * O load não chegou no prazo: para de girar e mostra o iframe assim mesmo. Prazo de um src antigo é ignorado.
     * @param {number} load contador do carregamento que armou o prazo
     * @returns {void}
     */
    function onLoadTimeout(load) {
        if (load === loadCount) {
            setLoading(false);
        }
    }

    /**
     * Com internet, carrega o embed (se o src mudou); sem internet, tira o src e mostra o aviso.
     * @returns {void}
     */
    function sync() {
        if (youtubeId === null) {
            return;
        }
        const online = navigator.onLine;
        setVisible(frame, online);
        setVisible(offline, !online);
        if (!online) {
            frame.removeAttribute("src");
            loadedSrc = null;
            setLoading(false);
            return;
        }
        const src = youtubeEmbedUrl(youtubeId);
        if (loadedSrc !== src) {
            loadedSrc = src;
            loadCount += 1;
            setLoading(true);
            frame.setAttribute("src", src);
        }
    }

    /**
     * O load só conta para o src atual (o about:blank de quando o src some não esconde o carregador).
     * @returns {void}
     */
    function onFrameLoad() {
        if (loadedSrc !== null && frame.getAttribute("src") === loadedSrc) {
            setLoading(false);
        }
    }

    /**
     * @returns {void}
     */
    function attach() {
        if (attached) {
            return;
        }
        attached = true;
        window.addEventListener("online", sync);
        window.addEventListener("offline", sync);
        frame.addEventListener("load", onFrameLoad);
    }

    /**
     * @returns {void}
     */
    function detach() {
        if (!attached) {
            return;
        }
        attached = false;
        window.removeEventListener("online", sync);
        window.removeEventListener("offline", sync);
        frame.removeEventListener("load", onFrameLoad);
    }

    /**
     * @param {string | null} id
     * @param {string} ratio proporção do vídeo (CSS aspect-ratio)
     * @param {string} title título acessível do iframe
     * @returns {void}
     */
    function show(id, ratio, title) {
        if (id === null) {
            release();
            return;
        }
        youtubeId = id;
        frame.style.aspectRatio = ratio;
        frame.setAttribute("title", title);
        element.classList.remove("is-hidden");
        attach();
        sync();
    }

    /**
     * Solta o iframe (para o áudio), os listeners e esconde o contêiner (ex.: ao tocar a cópia local).
     * @returns {void}
     */
    function release() {
        detach();
        youtubeId = null;
        loadedSrc = null;
        frame.removeAttribute("src");
        setLoading(false);
        element.classList.add("is-hidden");
    }

    return { element, show, release };
}
