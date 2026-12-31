// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Dialog.js";
import { playMetricTitle } from "../core/metric-labels.js";
import { youtubeEmbedUrl, youtubeWatchUrl } from "../core/youtube.js";
import { t } from "../i18n/i18n.js";
import { h, setVisible } from "./dom.js";
import { closeDialog, openDialog } from "./settings-controls.js";

/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */

const FRAME_ALLOW = "autoplay; encrypted-media; picture-in-picture; fullscreen";
const FALLBACK_RATIO = "16 / 9";

/**
 * Cabeçalho: "<lance> · <jogador>" (sem jogador, só o lance); sem lance, "Vídeo".
 * @param {ReplaySummary} replay
 * @returns {string}
 */
function headerOf(replay) {
    if (replay.play === null) {
        return t("shared.videoTitle");
    }
    const text = [playMetricTitle(replay.play), replay.play.player].filter((part) => part.length > 0).join(" · ");
    return text === "" ? t("shared.videoTitle") : text;
}

/**
 * Proporção do vídeo: a do próprio replay; sem medida, 16:9.
 * @param {ReplaySummary} replay
 * @returns {string}
 */
function ratioOf(replay) {
    return replay.width > 0 && replay.height > 0 ? `${replay.width} / ${replay.height}` : FALLBACK_RATIO;
}

/**
 * Diálogo que toca o vídeo do YouTube por cima do resumo do link público (só leitura). O iframe só carrega com
 * internet; ao fechar, sai o src (para parar o áudio) e os listeners de conexão são removidos.
 * @returns {{ element: HTMLElement, open: (replay: ReplaySummary) => void, close: () => void }}
 */
export function createSharedVideoDialog() {
    /** @type {string | null} */
    let videoId = null;
    const frame = h("iframe", {
        class: "player-frame is-hidden",
        allow: FRAME_ALLOW,
        allowfullscreen: true,
        referrerpolicy: "strict-origin-when-cross-origin"
    });
    const offline = h("div", { class: "player-offline is-hidden" }, [t("shared.videoOffline")]);
    const body = h("div", { class: "shared-video-body" }, [frame, offline]);
    const openButton = h("ui5-button", { design: "Transparent", class: "shared-video-open" }, [t("shared.openYoutube")]);
    const closeButton = h("ui5-button", { design: "Emphasized" }, [t("shared.close")]);
    const footer = h("div", { slot: "footer", class: "dialog-footer shared-video-footer" }, [openButton, closeButton]);
    const dialog = h("ui5-dialog", { class: "match-dialog shared-video-dialog" }, [body, footer]);

    /**
     * Com internet, o iframe do YouTube; sem internet, o aviso (e sem src).
     * @returns {void}
     */
    function showConnection() {
        const online = navigator.onLine;
        setVisible(frame, online);
        setVisible(offline, !online);
        if (!online) {
            frame.removeAttribute("src");
        } else if (videoId !== null && !frame.hasAttribute("src")) {
            frame.setAttribute("src", youtubeEmbedUrl(videoId));
        }
    }

    /**
     * Solta o iframe e os listeners de conexão; chamado ao fechar (botão, Esc ou evento do diálogo).
     * @returns {void}
     */
    function release() {
        frame.removeAttribute("src");
        window.removeEventListener("online", showConnection);
        window.removeEventListener("offline", showConnection);
    }

    /**
     * Fecha o diálogo e libera o vídeo.
     * @returns {void}
     */
    function close() {
        release();
        closeDialog(dialog);
    }

    /**
     * Abre o vídeo do replay (sem YouTube, não faz nada).
     * @param {ReplaySummary} replay
     * @returns {void}
     */
    function open(replay) {
        if (replay.youtubeId === null) {
            return;
        }
        videoId = replay.youtubeId;
        const title = headerOf(replay);
        dialog.setAttribute("header-text", title);
        frame.setAttribute("title", title);
        frame.style.aspectRatio = ratioOf(replay);
        frame.removeAttribute("src");
        showConnection();
        window.addEventListener("online", showConnection);
        window.addEventListener("offline", showConnection);
        openDialog(dialog);
    }

    openButton.addEventListener("click", () => {
        if (videoId !== null) {
            window.open(youtubeWatchUrl(videoId), "_blank", "noopener");
        }
    });
    closeButton.addEventListener("click", close);
    dialog.addEventListener("close", release);
    return { element: dialog, open, close };
}
