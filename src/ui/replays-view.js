// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Dialog.js";
import "@ui5/webcomponents/dist/List.js";
import "@ui5/webcomponents/dist/ListItemCustom.js";
import "@ui5/webcomponents/dist/ProgressIndicator.js";
import "@ui5/webcomponents/dist/Text.js";
import "@ui5/webcomponents-fiori/dist/IllustratedMessage.js";
import "@ui5/webcomponents-fiori/dist/illustrations/NoData.js";
import "@ui5/webcomponents-icons/dist/download.js";
import "@ui5/webcomponents-icons/dist/share.js";
import "@ui5/webcomponents-icons/dist/delete.js";
import { canShareFile, buildReplayFileName, downloadBlob, shareFile } from "../core/share.js";
import { deleteReplay, getReplayBlob, getStorageEstimate, listReplays } from "../core/replay-store.js";
import { t } from "../i18n/i18n.js";
import { formatBytes, formatDateTime, formatDuration } from "./format.js";
import { h, setVisible } from "./dom.js";

/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {import("./app-context.js").AppContext} AppContext */

const NARROW_SCREEN_QUERY = "(max-width: 600px)";

/**
 * Tela de replays: lista, reprodução em diálogo, compartilhar, baixar e excluir.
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
    /** @type {ReplaySummary[]} */
    let currentReplays = [];

    const list = h("ui5-list", { separators: "Inner", "accessible-name": t("replays.title") });
    const emptyMessage = h("ui5-illustrated-message", {
        name: "NoData",
        "title-text": t("replays.empty.title"),
        "subtitle-text": t("replays.empty.subtitle")
    });
    const storageBar = h("ui5-progress-indicator", { "display-value": "", value: 0 });
    const storageBox = h("div", { class: "replays-storage" }, [
        h("ui5-text", {}, [t("replays.storageLabel")]),
        storageBar
    ]);
    const playerVideo = /** @type {HTMLVideoElement} */ (h("video", { controls: true, playsinline: true, autoplay: true }));
    const shareButton = h("ui5-button", { icon: "share" }, [t("replays.share")]);
    const downloadButton = h("ui5-button", { icon: "download" }, [t("replays.download")]);
    const deleteButton = h("ui5-button", { design: "Negative", icon: "delete" }, [t("replays.delete")]);
    const closeButton = h("ui5-button", { design: "Transparent" }, [t("replays.close")]);
    const playerFooter = h("div", { slot: "footer", class: "replay-dialog-footer" }, [
        shareButton, downloadButton, deleteButton, closeButton
    ]);
    const player = h("ui5-dialog", { class: "replay-dialog" }, [
        h("div", { class: "replay-player" }, [playerVideo]),
        playerFooter
    ]);

    const confirmDeleteButton = h("ui5-button", { design: "Negative" }, [t("replays.deleteConfirm.confirm")]);
    const cancelDeleteButton = h("ui5-button", { design: "Transparent" }, [t("replays.cancel")]);
    const confirmDialog = h("ui5-dialog", {
        state: "Critical",
        "header-text": t("replays.deleteConfirm.title")
    }, [
        h("ui5-text", {}, [t("replays.deleteConfirm.text")]),
        h("div", { slot: "footer", class: "replay-dialog-footer" }, [confirmDeleteButton, cancelDeleteButton])
    ]);

    const root = h("section", { class: "view replays-view" }, [
        storageBox, list, emptyMessage, player, confirmDialog
    ]);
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
            return h("div", { class: "replay-thumb replay-thumb-empty" });
        }
        const url = URL.createObjectURL(replay.thumbnail);
        thumbnailUrls.push(url);
        return h("img", { class: "replay-thumb", src: url, alt: "" });
    }

    /**
     * @param {ReplaySummary} replay
     * @returns {HTMLElement}
     */
    function createItem(replay) {
        const details = h("div", { class: "replay-item-details" }, [
            h("span", { class: "replay-item-title" }, [formatDateTime(replay.createdAt)]),
            h("span", { class: "replay-item-meta" }, [
                `${formatDuration(replay.durationMs)} · ${formatBytes(replay.size)}`
            ])
        ]);
        const item = h("ui5-li-custom", { type: "Active" }, [
            h("div", { class: "replay-item-content" }, [createThumbnail(replay), details])
        ]);
        item.dataset.replayId = replay.id;
        return item;
    }

    /**
     * @param {ReplaySummary[]} replays
     * @returns {void}
     */
    function renderList(replays) {
        currentReplays = replays;
        revokeThumbnails();
        list.replaceChildren(...replays.map(createItem));
        setVisible(list, replays.length > 0);
        setVisible(emptyMessage, replays.length === 0);
    }

    /**
     * @returns {Promise<void>}
     */
    async function renderStorage() {
        const estimate = await getStorageEstimate();
        setVisible(storageBox, estimate !== null);
        if (!estimate) {
            return;
        }
        const percent = estimate.quota > 0 ? Math.round((estimate.usage / estimate.quota) * 100) : 0;
        storageBar.setAttribute("value", String(percent));
        storageBar.setAttribute("display-value", t("replays.storage", formatBytes(estimate.usage), formatBytes(estimate.quota)));
    }

    /**
     * @returns {Promise<void>}
     */
    async function refresh() {
        try {
            renderList(await listReplays());
            await renderStorage();
        } catch {
            ctx.showToast(t("replays.loadError"));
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
            player.setAttribute("header-text", formatDateTime(replay.createdAt));
            setVisible(shareButton, canShareFile(toFile(replay, blob)));
            player.toggleAttribute("stretch", narrowScreen.matches);
            player.setAttribute("open", "");
        } catch {
            ctx.showToast(t("replays.loadError"));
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

    list.addEventListener("item-click", (event) => {
        const item = /** @type {CustomEvent<{ item: HTMLElement }>} */ (event).detail.item;
        const replay = currentReplays.find((entry) => entry.id === item.dataset.replayId);
        if (replay) {
            void openReplay(replay);
        }
    });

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
