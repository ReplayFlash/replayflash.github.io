// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Dialog.js";
import "@ui5/webcomponents/dist/Icon.js";
import "@ui5/webcomponents-icons/dist/camera.js";
import "@ui5/webcomponents-icons/dist/decline.js";
import "@ui5/webcomponents-icons/dist/delete.js";
import "@ui5/webcomponents-icons/dist/download.js";
import "@ui5/webcomponents-icons/dist/play.js";
import "@ui5/webcomponents-icons/dist/share.js";
import "@ui5/webcomponents-icons/dist/video.js";
import { canShareFile, buildReplayFileName, downloadBlob, shareFile } from "../core/share.js";
import { deleteReplay, getPlaybackStartSeconds, getReplayBlob, getStorageEstimate, listReplays } from "../core/replay-store.js";
import { t } from "../i18n/i18n.js";
import { formatBytes, formatDateTime, formatDuration } from "./format.js";
import { h, setVisible } from "./dom.js";

/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {{ usage: number, quota: number } | null} StorageEstimate */

const NARROW_SCREEN_QUERY = "(max-width: 600px)";

/**
 * Duração exibida: nunca mais que o pedido, mesmo que o trecho gravado tenha passado um pouco.
 * @param {ReplaySummary} replay
 * @returns {number}
 */
function shownDurationMs(replay) {
    return Math.min(replay.durationMs, replay.targetDurationMs);
}

/**
 * @param {number} count
 * @returns {string}
 */
function countText(count) {
    return count === 1 ? t("replays.count.one") : t("replays.count.many", count);
}

/**
 * Título, resumo e barra fina de armazenamento.
 * @returns {{ header: HTMLElement, summary: HTMLElement, storageBar: HTMLElement, storageFill: HTMLElement }}
 */
function createHeader() {
    const summary = h("p", { class: "view-subtitle" });
    const storageFill = h("span", { class: "storage-fill" });
    const storageBar = h("div", {
        class: "storage-bar",
        role: "progressbar",
        "aria-label": t("replays.storageLabel"),
        "aria-valuemin": 0,
        "aria-valuemax": 100
    }, [storageFill]);
    const header = h("header", { class: "replays-header" }, [
        h("h1", { class: "view-title" }, [t("replays.title")]),
        summary,
        storageBar
    ]);
    return { header, summary, storageBar, storageFill };
}

/**
 * Estado vazio: ícone, texto e atalho para a câmera.
 * @returns {{ empty: HTMLElement, emptyAction: HTMLElement }}
 */
function createEmptyState() {
    const emptyAction = h("ui5-button", { design: "Emphasized", icon: "camera", class: "empty-action" }, [t("replays.empty.action")]);
    const empty = h("div", { class: "replays-empty" }, [
        h("ui5-icon", { name: "video", class: "empty-icon" }),
        h("h2", { class: "empty-title" }, [t("replays.empty.title")]),
        h("p", { class: "empty-text" }, [t("replays.empty.subtitle")]),
        emptyAction
    ]);
    return { empty, emptyAction };
}

/**
 * Ação do player: botão nativo com ícone e rótulo; em telas muito estreitas só o ícone aparece (title e aria-label continuam).
 * @param {string} icon
 * @param {string} labelKey
 * @param {boolean} [danger]
 * @returns {HTMLElement}
 */
function playerAction(icon, labelKey, danger = false) {
    const label = t(labelKey);
    return h("button", {
        type: "button",
        class: danger ? "player-action player-action--danger" : "player-action",
        "aria-label": label,
        title: label
    }, [h("ui5-icon", { name: icon }), h("span", { class: "action-label" }, [label])]);
}

/**
 * Diálogo de reprodução: X no topo e ações grandes embaixo.
 * @returns {{
 *   player: HTMLElement, playerVideo: HTMLVideoElement, playerTitle: HTMLElement, closeButton: HTMLElement,
 *   shareButton: HTMLElement, downloadButton: HTMLElement, deleteButton: HTMLElement
 * }}
 */
function createPlayer() {
    const playerVideo = /** @type {HTMLVideoElement} */ (h("video", { controls: true, playsinline: true, autoplay: true }));
    const playerTitle = h("span", { class: "player-title" });
    const closeButton = h("ui5-button", { design: "Transparent", icon: "decline", class: "player-close", tooltip: t("replays.close") });
    const header = h("div", { slot: "header", class: "player-header" }, [playerTitle, closeButton]);
    const shareButton = playerAction("share", "replays.share");
    const downloadButton = playerAction("download", "replays.download");
    const deleteButton = playerAction("delete", "replays.delete", true);
    const actions = h("div", { class: "player-actions" }, [shareButton, downloadButton, deleteButton]);
    const player = h("ui5-dialog", { class: "replay-dialog" }, [
        header,
        h("div", { class: "replay-player" }, [playerVideo]),
        actions
    ]);
    return { player, playerVideo, playerTitle, closeButton, shareButton, downloadButton, deleteButton };
}

/**
 * Confirmação antes de excluir.
 * @returns {{ dialog: HTMLElement, confirmDeleteButton: HTMLElement, cancelDeleteButton: HTMLElement }}
 */
function createConfirmDialog() {
    const confirmDeleteButton = h("ui5-button", { design: "Negative" }, [t("replays.deleteConfirm.confirm")]);
    const cancelDeleteButton = h("ui5-button", { design: "Transparent" }, [t("replays.cancel")]);
    const dialog = h("ui5-dialog", {
        state: "Critical",
        "header-text": t("replays.deleteConfirm.title")
    }, [
        h("p", { class: "confirm-text" }, [t("replays.deleteConfirm.text")]),
        h("div", { slot: "footer", class: "dialog-footer" }, [confirmDeleteButton, cancelDeleteButton])
    ]);
    return { dialog, confirmDeleteButton, cancelDeleteButton };
}

/**
 * Tela de replays: grade de cards, reprodução em diálogo, compartilhar, baixar e excluir.
 * @param {AppContext} ctx
 * @returns {{ element: HTMLElement, onShow: () => void, onHide: () => void }}
 */
export function createReplaysView(ctx) {
    /** @type {string[]} */
    let thumbnailUrls = [];
    /** @type {string | null} */
    let playerUrl = null;
    /** @type {ReplaySummary | null} */
    let selected = null;
    /** @type {Blob | null} */
    let selectedBlob = null;

    const { header, summary, storageBar, storageFill } = createHeader();
    const grid = h("div", { class: "replay-grid" });
    const { empty, emptyAction } = createEmptyState();
    const {
        player, playerVideo, playerTitle, closeButton, shareButton, downloadButton, deleteButton
    } = createPlayer();
    const { dialog: confirmDialog, confirmDeleteButton, cancelDeleteButton } = createConfirmDialog();
    const root = h("section", { class: "view replays-view" }, [header, grid, empty, player, confirmDialog]);
    const narrowScreen = window.matchMedia(NARROW_SCREEN_QUERY);

    /**
     * @returns {void}
     */
    function revokeThumbnails() {
        thumbnailUrls.forEach((url) => URL.revokeObjectURL(url));
        thumbnailUrls = [];
    }

    /**
     * @param {ReplaySummary} replay
     * @returns {HTMLElement}
     */
    function createThumbnail(replay) {
        if (!replay.thumbnail) {
            return h("span", { class: "card-thumb card-thumb-empty" });
        }
        const url = URL.createObjectURL(replay.thumbnail);
        thumbnailUrls.push(url);
        return h("img", { class: "card-thumb", src: url, alt: "" });
    }

    /**
     * Card inteiro clicável: miniatura com duração e ícone de play, data e tamanho.
     * @param {ReplaySummary} replay
     * @returns {HTMLElement}
     */
    function createCard(replay) {
        const durationBadge = h("span", { class: "card-duration" }, [formatDuration(shownDurationMs(replay))]);
        const playMark = h("span", { class: "card-play" }, [h("ui5-icon", { name: "play" })]);
        const media = h("span", { class: "card-media" }, [createThumbnail(replay), playMark, durationBadge]);
        const card = h("button", { class: "replay-card", type: "button" }, [
            media,
            h("span", { class: "card-date" }, [formatDateTime(replay.createdAt)]),
            h("span", { class: "card-meta" }, [formatBytes(replay.size)])
        ]);
        card.addEventListener("click", () => void openReplay(replay));
        return card;
    }

    /**
     * @param {ReplaySummary[]} replays
     * @returns {void}
     */
    function renderList(replays) {
        revokeThumbnails();
        grid.replaceChildren(...replays.map(createCard));
        setVisible(grid, replays.length > 0);
        setVisible(empty, replays.length === 0);
    }

    /**
     * Resumo "N replays · uso de Y de Z" e a barra de uso.
     * @param {number} count
     * @param {StorageEstimate} estimate
     * @returns {void}
     */
    function renderHeader(count, estimate) {
        const text = countText(count);
        setVisible(storageBar, estimate !== null);
        if (!estimate) {
            summary.textContent = text;
            return;
        }
        const percent = estimate.quota > 0 ? Math.round((estimate.usage / estimate.quota) * 100) : 0;
        storageFill.style.width = `${percent}%`;
        storageBar.setAttribute("aria-valuenow", String(percent));
        summary.textContent = t("replays.summary", text, formatBytes(estimate.usage), formatBytes(estimate.quota));
    }

    /**
     * @returns {Promise<void>}
     */
    async function refresh() {
        try {
            const replays = await listReplays();
            renderList(replays);
            renderHeader(replays.length, await getStorageEstimate());
        } catch {
            ctx.showToast(t("replays.loadError"));
        }
    }

    /**
     * Pula para o início do lance quando o vídeo termina de carregar.
     * @returns {void}
     */
    function seekToPlaybackStart() {
        if (selected) {
            playerVideo.currentTime = getPlaybackStartSeconds(selected, playerVideo.duration);
        }
    }

    /**
     * @returns {void}
     */
    function revokePlayerUrl() {
        if (playerUrl) {
            URL.revokeObjectURL(playerUrl);
            playerUrl = null;
        }
    }

    /**
     * Carrega o blob e abre o diálogo de reprodução.
     * @param {ReplaySummary} replay
     * @returns {Promise<void>}
     */
    async function openReplay(replay) {
        try {
            const blob = await getReplayBlob(replay.id);
            if (!blob) {
                ctx.showToast(t("replays.loadError"));
                return;
            }
            revokePlayerUrl();
            selected = replay;
            selectedBlob = blob;
            playerUrl = URL.createObjectURL(blob);
            playerVideo.src = playerUrl;
            playerTitle.textContent = formatDateTime(replay.createdAt);
            setVisible(shareButton, canShareFile(toFile(replay, blob)));
            player.toggleAttribute("stretch", narrowScreen.matches);
            player.setAttribute("open", "");
        } catch {
            ctx.showToast(t("replays.loadError"));
        }
    }

    /**
     * @param {ReplaySummary} replay
     * @param {Blob} blob
     * @returns {File}
     */
    function toFile(replay, blob) {
        return new File([blob], buildReplayFileName(replay.createdAt, replay.mimeType), { type: replay.mimeType });
    }

    /**
     * Libera o player: pausa, limpa a fonte e revoga a URL.
     * @returns {void}
     */
    function releasePlayer() {
        playerVideo.pause();
        playerVideo.removeAttribute("src");
        playerVideo.load();
        revokePlayerUrl();
        selected = null;
        selectedBlob = null;
    }

    /**
     * @returns {void}
     */
    function closePlayer() {
        player.removeAttribute("open");
    }

    /**
     * @returns {Promise<void>}
     */
    async function share() {
        if (!selected || !selectedBlob) {
            return;
        }
        try {
            await shareFile(toFile(selected, selectedBlob));
        } catch {
            ctx.showToast(t("replays.shareError"));
        }
    }

    /**
     * @returns {void}
     */
    function download() {
        if (!selected || !selectedBlob) {
            return;
        }
        downloadBlob(selectedBlob, buildReplayFileName(selected.createdAt, selected.mimeType));
    }

    /**
     * @returns {Promise<void>}
     */
    async function confirmDelete() {
        if (!selected) {
            return;
        }
        const replayId = selected.id;
        confirmDialog.removeAttribute("open");
        closePlayer();
        try {
            await deleteReplay(replayId);
            ctx.showToast(t("replays.deleted"));
        } catch {
            ctx.showToast(t("replays.deleteError"));
        }
        await refresh();
    }

    emptyAction.addEventListener("click", () => {
        window.location.hash = "/camera";
    });
    playerVideo.addEventListener("loadedmetadata", seekToPlaybackStart);
    shareButton.addEventListener("click", () => void share());
    downloadButton.addEventListener("click", download);
    deleteButton.addEventListener("click", () => confirmDialog.setAttribute("open", ""));
    closeButton.addEventListener("click", closePlayer);
    cancelDeleteButton.addEventListener("click", () => confirmDialog.removeAttribute("open"));
    confirmDeleteButton.addEventListener("click", () => void confirmDelete());
    player.addEventListener("close", releasePlayer);
    ctx.events.addEventListener("replay-saved", () => void refresh());

    return {
        element: root,
        onShow() {
            void refresh();
        },
        onHide() {
            closePlayer();
        }
    };
}
