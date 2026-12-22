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
import { buildReplaysArchive, loadReplayFiles } from "../core/export.js";
import {
    buildArchiveFileName, buildReplayFileName, canShareFile, canShareFiles, downloadBlob, shareFile, shareFiles
} from "../core/share.js";
import { ARCHIVE_TOO_LARGE } from "../core/zip.js";
import {
    deleteReplay, deleteReplays, filterByKind, getPlaybackStartSeconds, getReplayBlob, getStorageEstimate, listReplays
} from "../core/replay-store.js";
import { t } from "../i18n/i18n.js";
import { formatBytes, formatDateTime, formatDuration } from "./format.js";
import { h, setVisible } from "./dom.js";

/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {import("../core/replay-store.js").MediaKindFilter} MediaKindFilter */
/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {{ usage: number, quota: number } | null} StorageEstimate */

const NARROW_SCREEN_QUERY = "(max-width: 600px)";
/** @type {{ value: MediaKindFilter, labelKey: string }[]} */
const FILTER_OPTIONS = [
    { value: "all", labelKey: "replays.filter.all" },
    { value: "video", labelKey: "replays.filter.videos" },
    { value: "photo", labelKey: "replays.filter.photos" }
];
/** @type {Record<MediaKindFilter, string>} */
const EMPTY_TITLE_KEYS = { all: "replays.empty.title", video: "replays.empty.videos", photo: "replays.empty.photos" };
/** @type {Record<MediaKindFilter, string>} */
const DELETE_ALL_TITLE_KEYS = {
    all: "replays.deleteAll.title",
    video: "replays.deleteAll.titleVideos",
    photo: "replays.deleteAll.titlePhotos"
};
/** @type {Record<MediaKindFilter, { one: string, many: string }>} */
const COUNT_KEYS = {
    all: { one: "replays.count.items.one", many: "replays.count.items.many" },
    video: { one: "replays.count.videos.one", many: "replays.count.videos.many" },
    photo: { one: "replays.count.photos.one", many: "replays.count.photos.many" }
};

/**
 * Duração exibida: nunca mais que o pedido, mesmo que o trecho gravado tenha passado um pouco.
 * @param {ReplaySummary} replay
 * @returns {number}
 */
function shownDurationMs(replay) {
    return Math.min(replay.durationMs, replay.targetDurationMs);
}

/**
 * Contagem do filtro atual: "N itens", "N vídeos" ou "N fotos" (com singular).
 * @param {MediaKindFilter} filter
 * @param {number} count
 * @returns {string}
 */
function countText(filter, count) {
    const keys = COUNT_KEYS[filter];
    return count === 1 ? t(keys.one) : t(keys.many, count);
}

/**
 * @param {ReplaySummary[]} replays
 * @returns {number}
 */
function totalSize(replays) {
    return replays.reduce((sum, replay) => sum + replay.size, 0);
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
 * Ações em lote (compartilhar, baixar e excluir tudo) no mesmo estilo dos botões do player.
 * @returns {{ row: HTMLElement, shareAllButton: HTMLElement, downloadAllButton: HTMLElement, deleteAllButton: HTMLElement }}
 */
function createBatchActions() {
    const shareAllButton = playerAction("share", "replays.shareAll");
    const downloadAllButton = playerAction("download", "replays.downloadAll");
    const deleteAllButton = playerAction("delete", "replays.deleteAll", true);
    const row = h("div", { class: "batch-actions" }, [shareAllButton, downloadAllButton, deleteAllButton]);
    return { row, shareAllButton, downloadAllButton, deleteAllButton };
}

/**
 * Filtro segmentado Todos / Vídeos / Fotos (radiogroup com botões radio).
 * @param {(filter: MediaKindFilter) => void} onChange
 * @returns {{ row: HTMLElement, buttons: { value: MediaKindFilter, element: HTMLElement }[] }}
 */
function createKindFilter(onChange) {
    const buttons = FILTER_OPTIONS.map((option) => {
        const element = h("button", {
            type: "button",
            role: "radio",
            class: "kind-filter-option",
            "aria-checked": "false"
        }, [t(option.labelKey)]);
        element.addEventListener("click", () => onChange(option.value));
        return { value: option.value, element };
    });
    const row = h("div", { class: "kind-filter", role: "radiogroup", "aria-label": t("replays.filter.label") }, buttons.map((button) => button.element));
    return { row, buttons };
}

/**
 * Título, filtro, resumo, barra fina de armazenamento e ações em lote.
 * @param {(filter: MediaKindFilter) => void} onFilter
 * @returns {{
 *   header: HTMLElement, summary: HTMLElement, storageBar: HTMLElement, storageFill: HTMLElement,
 *   kindFilter: ReturnType<typeof createKindFilter>, batch: ReturnType<typeof createBatchActions>
 * }}
 */
function createHeader(onFilter) {
    const summary = h("p", { class: "view-subtitle" });
    const storageFill = h("span", { class: "storage-fill" });
    const storageBar = h("div", {
        class: "storage-bar",
        role: "progressbar",
        "aria-label": t("replays.storageLabel"),
        "aria-valuemin": 0,
        "aria-valuemax": 100
    }, [storageFill]);
    const kindFilter = createKindFilter(onFilter);
    const batch = createBatchActions();
    const header = h("header", { class: "replays-header" }, [
        h("h1", { class: "view-title" }, [t("replays.title")]),
        kindFilter.row,
        summary,
        storageBar,
        batch.row
    ]);
    return { header, summary, storageBar, storageFill, kindFilter, batch };
}

/**
 * Estado vazio: ícone, texto e atalho para a câmera.
 * @returns {{ empty: HTMLElement, emptyTitle: HTMLElement, emptyAction: HTMLElement }}
 */
function createEmptyState() {
    const emptyTitle = h("h2", { class: "empty-title" }, [t("replays.empty.title")]);
    const emptyAction = h("ui5-button", { design: "Emphasized", icon: "camera", class: "empty-action" }, [t("replays.empty.action")]);
    const empty = h("div", { class: "replays-empty" }, [
        h("ui5-icon", { name: "video", class: "empty-icon" }),
        emptyTitle,
        h("p", { class: "empty-text" }, [t("replays.empty.subtitle")]),
        emptyAction
    ]);
    return { empty, emptyTitle, emptyAction };
}

/**
 * Diálogo de reprodução: X no topo e ações grandes embaixo. Mostra vídeo ou foto.
 * @returns {{
 *   player: HTMLElement, playerVideo: HTMLVideoElement, playerImage: HTMLImageElement, playerTitle: HTMLElement,
 *   closeButton: HTMLElement, shareButton: HTMLElement, downloadButton: HTMLElement, deleteButton: HTMLElement
 * }}
 */
function createPlayer() {
    const playerVideo = /** @type {HTMLVideoElement} */ (h("video", { controls: true, playsinline: true, autoplay: true }));
    const playerImage = /** @type {HTMLImageElement} */ (h("img", { class: "player-image", alt: "" }));
    const playerTitle = h("span", { class: "player-title" });
    const closeButton = h("ui5-button", { design: "Transparent", icon: "decline", class: "player-close", tooltip: t("replays.close") });
    const header = h("div", { slot: "header", class: "player-header" }, [playerTitle, closeButton]);
    const shareButton = playerAction("share", "replays.share");
    const downloadButton = playerAction("download", "replays.download");
    const deleteButton = playerAction("delete", "replays.delete", true);
    const actions = h("div", { class: "player-actions" }, [shareButton, downloadButton, deleteButton]);
    const player = h("ui5-dialog", { class: "replay-dialog" }, [
        header,
        h("div", { class: "replay-player" }, [playerVideo, playerImage]),
        actions
    ]);
    return { player, playerVideo, playerImage, playerTitle, closeButton, shareButton, downloadButton, deleteButton };
}

/**
 * Diálogo de confirmação com botão vermelho e cancelar.
 * @param {string} headerText
 * @param {string} bodyText
 * @returns {{ dialog: HTMLElement, text: HTMLElement, confirmButton: HTMLElement, cancelButton: HTMLElement }}
 */
function createConfirmDialog(headerText, bodyText) {
    const text = h("p", { class: "confirm-text" }, [bodyText]);
    const confirmButton = h("ui5-button", { design: "Negative" }, [t("replays.deleteConfirm.confirm")]);
    const cancelButton = h("ui5-button", { design: "Transparent" }, [t("replays.cancel")]);
    const dialog = h("ui5-dialog", {
        state: "Critical",
        "header-text": headerText
    }, [
        text,
        h("div", { slot: "footer", class: "dialog-footer" }, [confirmButton, cancelButton])
    ]);
    return { dialog, text, confirmButton, cancelButton };
}

/**
 * Mensagem de erro do download em lote: arquivo grande demais ou falha genérica.
 * @param {unknown} error
 * @returns {string}
 */
function archiveErrorText(error) {
    return error instanceof Error && error.message === ARCHIVE_TOO_LARGE
        ? t("replays.archiveTooLarge")
        : t("replays.downloadAllError");
}

/**
 * Tela de replays: filtro por tipo, grade de cards, reprodução em diálogo, compartilhar, baixar e excluir.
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
    let allReplays = [];
    /** @type {ReplaySummary[]} */
    let currentReplays = [];
    /** @type {StorageEstimate} */
    let estimate = null;
    /** @type {MediaKindFilter} */
    let filter = "all";
    let batchBusy = false;
    /** @type {Promise<File[]> | null} */
    let pendingFiles = null;
    /** @type {File[] | null} */
    let readyFiles = null;

    const { header, summary, storageBar, storageFill, kindFilter, batch } = createHeader((value) => {
        filter = value;
        render();
    });
    const grid = h("div", { class: "replay-grid" });
    const { empty, emptyTitle, emptyAction } = createEmptyState();
    const {
        player, playerVideo, playerImage, playerTitle, closeButton, shareButton, downloadButton, deleteButton
    } = createPlayer();
    const deleteDialog = createConfirmDialog(t("replays.deleteConfirm.title"), t("replays.deleteConfirm.text"));
    const deleteAllDialog = createConfirmDialog(t("replays.deleteAll.title"), "");
    const root = h("section", { class: "view replays-view" }, [
        header, grid, empty, player, deleteDialog.dialog, deleteAllDialog.dialog
    ]);
    const narrowScreen = window.matchMedia(NARROW_SCREEN_QUERY);
    const canShareAll = canShareFiles([new File([], "replay.mp4", { type: "video/mp4" })]);

    /**
     * @returns {void}
     */
    function revokeThumbnails() {
        thumbnailUrls.forEach((url) => URL.revokeObjectURL(url));
        thumbnailUrls = [];
    }

    /**
     * Habilita ou desabilita as ações em lote. Compartilhar só fica liberado com os arquivos prontos.
     * @returns {void}
     */
    function updateBatchButtons() {
        batch.shareAllButton.toggleAttribute("disabled", batchBusy || readyFiles === null);
        batch.downloadAllButton.toggleAttribute("disabled", batchBusy);
        batch.deleteAllButton.toggleAttribute("disabled", batchBusy);
    }

    /**
     * Executa uma ação em lote; enquanto uma roda, as outras são ignoradas.
     * @param {() => Promise<void>} task
     * @returns {Promise<void>}
     */
    async function runBatch(task) {
        if (batchBusy) {
            return;
        }
        batchBusy = true;
        updateBatchButtons();
        try {
            await task();
        } finally {
            batchBusy = false;
            updateBatchButtons();
        }
    }

    /**
     * Prepara os arquivos da lista atual antes do clique (o Safari perde o gesto depois de um await).
     * @returns {void}
     */
    function prepareShareFiles() {
        readyFiles = null;
        const pending = loadReplayFiles(currentReplays);
        pendingFiles = pending;
        pending.then(
            (files) => {
                if (pendingFiles === pending) {
                    readyFiles = files;
                    updateBatchButtons();
                }
            },
            () => {
                if (pendingFiles === pending) {
                    readyFiles = [];
                    updateBatchButtons();
                }
            }
        );
        updateBatchButtons();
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
     * Miniatura do card: vídeo com duração e play; foto com selo "Foto".
     * @param {ReplaySummary} replay
     * @returns {HTMLElement}
     */
    function createCardMedia(replay) {
        const thumb = createThumbnail(replay);
        if (replay.kind === "photo") {
            const badge = h("span", { class: "card-kind" }, [h("ui5-icon", { name: "camera" }), t("replays.photoBadge")]);
            return h("span", { class: "card-media" }, [thumb, badge]);
        }
        const playMark = h("span", { class: "card-play" }, [h("ui5-icon", { name: "play" })]);
        const durationBadge = h("span", { class: "card-duration" }, [formatDuration(shownDurationMs(replay))]);
        return h("span", { class: "card-media" }, [thumb, playMark, durationBadge]);
    }

    /**
     * Card inteiro clicável: miniatura, data e tamanho.
     * @param {ReplaySummary} replay
     * @returns {HTMLElement}
     */
    function createCard(replay) {
        const card = h("button", { class: "replay-card", type: "button" }, [
            createCardMedia(replay),
            h("span", { class: "card-date" }, [formatDateTime(replay.createdAt)]),
            h("span", { class: "card-meta" }, [formatBytes(replay.size)])
        ]);
        card.addEventListener("click", () => void openReplay(replay));
        return card;
    }

    /**
     * Botões do filtro: o ativo fica destacado com a borda amarela.
     * @returns {void}
     */
    function renderFilter() {
        setVisible(kindFilter.row, allReplays.length > 0);
        for (const option of kindFilter.buttons) {
            const active = option.value === filter;
            option.element.classList.toggle("is-active", active);
            option.element.setAttribute("aria-checked", String(active));
        }
    }

    /**
     * Resumo: com filtro, contagem e tamanho da lista filtrada; sem filtro, uso de armazenamento.
     * @returns {void}
     */
    function renderSummary() {
        const text = countText(filter, currentReplays.length);
        setVisible(storageBar, estimate !== null);
        if (filter !== "all") {
            summary.textContent = t("replays.summarySize", text, formatBytes(totalSize(currentReplays)));
            return;
        }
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
     * Monta a grade e o estado vazio (texto por filtro) a partir da lista filtrada.
     * @returns {void}
     */
    function renderList() {
        revokeThumbnails();
        currentReplays = filterByKind(allReplays, filter);
        grid.replaceChildren(...currentReplays.map(createCard));
        setVisible(grid, currentReplays.length > 0);
        setVisible(empty, currentReplays.length === 0);
        emptyTitle.textContent = t(EMPTY_TITLE_KEYS[filter]);
        setVisible(batch.row, currentReplays.length > 0);
    }

    /**
     * @returns {void}
     */
    function render() {
        renderList();
        renderFilter();
        renderSummary();
        prepareShareFiles();
    }

    /**
     * Uso de armazenamento. Se falhar, a lista continua sendo mostrada sem a barra.
     * @returns {Promise<StorageEstimate>}
     */
    async function loadEstimate() {
        try {
            return await getStorageEstimate();
        } catch {
            return null;
        }
    }

    /**
     * @returns {Promise<void>}
     */
    async function refresh() {
        try {
            allReplays = await listReplays();
        } catch {
            ctx.showToast(t("replays.loadError"));
            return;
        }
        estimate = await loadEstimate();
        render();
    }

    /**
     * Pula para o início do lance quando o vídeo termina de carregar (só vídeo).
     * @returns {void}
     */
    function seekToPlaybackStart() {
        if (selected && selected.kind === "video") {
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
     * Mostra o <video> para vídeo e o <img> para foto, com a mesma URL.
     * @param {ReplaySummary} replay
     * @param {string} url
     * @returns {void}
     */
    function showMedia(replay, url) {
        const photo = replay.kind === "photo";
        setVisible(playerVideo, !photo);
        setVisible(playerImage, photo);
        if (photo) {
            playerImage.src = url;
            return;
        }
        playerVideo.src = url;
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
            showMedia(replay, playerUrl);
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
     * Libera o player: pausa, limpa as fontes e revoga a URL.
     * @returns {void}
     */
    function releasePlayer() {
        playerVideo.pause();
        playerVideo.removeAttribute("src");
        playerVideo.load();
        playerImage.removeAttribute("src");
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
     * @returns {void}
     */
    function openSingleDelete() {
        const photo = selected?.kind === "photo";
        deleteDialog.dialog.setAttribute("header-text", photo ? t("replays.deleteConfirm.photoTitle") : t("replays.deleteConfirm.title"));
        deleteDialog.dialog.setAttribute("open", "");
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
     * Exclui o item aberto no player (vídeo ou foto), com a mensagem certa para cada tipo.
     * @returns {Promise<void>}
     */
    async function confirmDelete() {
        if (!selected) {
            return;
        }
        const replayId = selected.id;
        const photo = selected.kind === "photo";
        deleteDialog.dialog.removeAttribute("open");
        closePlayer();
        try {
            await deleteReplay(replayId);
            ctx.showToast(photo ? t("replays.photoDeleted") : t("replays.deleted"));
        } catch {
            ctx.showToast(photo ? t("replays.photoDeleteError") : t("replays.deleteError"));
        }
        await refresh();
    }

    /**
     * Compartilha os arquivos já preparados. Não há await antes de shareFiles, para manter o gesto do usuário.
     * @returns {Promise<void>}
     */
    async function shareAll() {
        const files = readyFiles ?? [];
        if (!canShareFiles(files)) {
            ctx.showToast(t("replays.shareAllError"));
            return;
        }
        try {
            await shareFiles(files);
        } catch {
            ctx.showToast(t("replays.shareAllError"));
        }
    }

    /**
     * Gera um zip com os itens da lista filtrada e baixa.
     * @returns {Promise<void>}
     */
    async function downloadAll() {
        ctx.showToast(t("replays.preparingArchive"));
        try {
            const archive = await buildReplaysArchive(currentReplays);
            downloadBlob(archive, buildArchiveFileName(Date.now()));
        } catch (error) {
            ctx.showToast(archiveErrorText(error));
        }
    }

    /**
     * Abre a confirmação com título e texto conforme o filtro e a quantidade.
     * @returns {void}
     */
    function openDeleteAll() {
        const count = currentReplays.length;
        deleteAllDialog.dialog.setAttribute("header-text", t(DELETE_ALL_TITLE_KEYS[filter]));
        deleteAllDialog.text.textContent = count === 1 ? t("replays.deleteAll.textOne") : t("replays.deleteAll.text", count);
        deleteAllDialog.dialog.setAttribute("open", "");
    }

    /**
     * Exclui só os itens visíveis (lista filtrada).
     * @returns {Promise<void>}
     */
    async function confirmDeleteAll() {
        try {
            await deleteReplays(currentReplays.map((replay) => replay.id));
            ctx.showToast(t("replays.deletedAll"));
        } catch {
            ctx.showToast(t("replays.deleteAllError"));
        }
        await refresh();
    }

    emptyAction.addEventListener("click", () => {
        window.location.hash = "/camera";
    });
    playerVideo.addEventListener("loadedmetadata", seekToPlaybackStart);
    shareButton.addEventListener("click", () => void share());
    downloadButton.addEventListener("click", download);
    deleteButton.addEventListener("click", openSingleDelete);
    closeButton.addEventListener("click", closePlayer);
    deleteDialog.cancelButton.addEventListener("click", () => deleteDialog.dialog.removeAttribute("open"));
    deleteDialog.confirmButton.addEventListener("click", () => void confirmDelete());
    player.addEventListener("close", releasePlayer);
    batch.shareAllButton.addEventListener("click", () => void runBatch(shareAll));
    batch.downloadAllButton.addEventListener("click", () => void runBatch(downloadAll));
    batch.deleteAllButton.addEventListener("click", openDeleteAll);
    deleteAllDialog.cancelButton.addEventListener("click", () => deleteAllDialog.dialog.removeAttribute("open"));
    deleteAllDialog.confirmButton.addEventListener("click", () => {
        deleteAllDialog.dialog.removeAttribute("open");
        void runBatch(confirmDeleteAll);
    });
    ctx.events.addEventListener("replay-saved", () => void refresh());
    setVisible(batch.shareAllButton, canShareAll);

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
