// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Dialog.js";
import { playMetricTitle } from "../core/metric-labels.js";
import { t } from "../i18n/i18n.js";
import { h } from "./dom.js";
import { createYoutubeFrame } from "./youtube-frame.js";
import { closeDialog, openDialog } from "./settings-controls.js";
import { openYoutubeVideo } from "./youtube-open.js";

/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */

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
 * Diálogo que toca o vídeo do YouTube por cima do resumo do link público (só leitura). O contêiner do YouTube
 * mostra carregador até o vídeo aparecer; ao fechar, solta o iframe (para parar o áudio) e os listeners.
 * @returns {{ element: HTMLElement, open: (replay: ReplaySummary) => void, close: () => void }}
 */
export function createSharedVideoDialog() {
    /** @type {string | null} */
    let videoId = null;
    const video = createYoutubeFrame(t("shared.videoOffline"));
    const body = h("div", { class: "shared-video-body" }, [video.element]);
    const openButton = h("ui5-button", { design: "Transparent", class: "shared-video-open" }, [t("shared.openYoutube")]);
    const closeButton = h("ui5-button", { design: "Emphasized" }, [t("shared.close")]);
    const footer = h("div", { slot: "footer", class: "dialog-footer shared-video-footer" }, [openButton, closeButton]);
    const dialog = h("ui5-dialog", { class: "match-dialog shared-video-dialog" }, [body, footer]);

    /**
     * Fecha o diálogo e libera o vídeo.
     * @returns {void}
     */
    function close() {
        video.release();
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
        video.show(replay.youtubeId, ratioOf(replay), title);
        openDialog(dialog);
    }

    openButton.addEventListener("click", () => {
        if (videoId !== null) {
            openYoutubeVideo(videoId);
        }
    });
    closeButton.addEventListener("click", close);
    dialog.addEventListener("close", () => video.release());
    return { element: dialog, open, close };
}
