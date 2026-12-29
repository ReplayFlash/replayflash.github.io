// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Dialog.js";
import "@ui5/webcomponents/dist/Icon.js";
import "@ui5/webcomponents-icons/dist/accept.js";
import "@ui5/webcomponents-icons/dist/camera.js";
import "@ui5/webcomponents-icons/dist/decline.js";
import "@ui5/webcomponents-icons/dist/play.js";
import "@ui5/webcomponents-icons/dist/tag.js";
import "@ui5/webcomponents-icons/dist/video.js";
import { buildReplaysArchive, loadReplayFiles, planShareParts } from "../core/export.js";
import { dayKey, groupByDay } from "../core/match-report.js";
import {
    buildArchiveFileName, buildReplayFileName, canShareFile, canShareFiles, downloadBlob, shareFile, shareFiles
} from "../core/share.js";
import { ARCHIVE_TOO_LARGE } from "../core/zip.js";
import {
    deleteReplay, deleteReplays, filterByKind, getPlaybackStartSeconds, getReplayBlob, getStorageEstimate, listReplays
} from "../core/replay-store.js";
import { t } from "../i18n/i18n.js";
import { formatBytes, formatDateTime, formatDuration, formatTime } from "./format.js";
import { h, setVisible } from "./dom.js";
import { bindLongPress } from "./long-press.js";
import { createHeader, playerAction, setBatchLabels } from "./replays-header.js";
import {
    areAllSelected, pruneSelection, selectionTitle, toggleSelectedId
} from "./replay-selection.js";
import { createDayGroup } from "./replay-day-group.js";
import { createDayReportDialog } from "./day-report-dialog.js";
import { createSharePartsDialog } from "./share-parts-dialog.js";
import { createTagEditor, suggestedNames, tagSummaryText } from "./replay-tag-editor.js";

/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {import("../core/replay-store.js").MediaKindFilter} MediaKindFilter */
/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {{ usage: number, quota: number } | null} StorageEstimate */

const NARROW_SCREEN_QUERY = "(max-width: 600px)";
const PREPARE_DEBOUNCE_MS = 250;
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
 *   playerTag: HTMLElement,
 *   closeButton: HTMLElement, shareButton: HTMLElement, tagButton: HTMLElement, downloadButton: HTMLElement,
 *   deleteButton: HTMLElement
 * }}
 */
function createPlayer() {
    const playerVideo = /** @type {HTMLVideoElement} */ (h("video", { controls: true, playsinline: true, autoplay: true }));
    const playerImage = /** @type {HTMLImageElement} */ (h("img", { class: "player-image", alt: "" }));
    const playerTitle = h("span", { class: "player-title" });
    const playerTag = h("span", { class: "player-tag" });
    const closeButton = h("ui5-button", { design: "Transparent", icon: "decline", class: "player-close", tooltip: t("replays.close") });
    const header = h("div", { slot: "header", class: "player-header" }, [
        h("div", { class: "player-heading" }, [playerTitle, playerTag]),
        closeButton
    ]);
    const shareButton = playerAction("share", "replays.share");
    const tagButton = playerAction("tag", "tag.edit");
    const downloadButton = playerAction("download", "replays.download");
    const deleteButton = playerAction("delete", "replays.delete", true);
    const actions = h("div", { class: "player-actions" }, [shareButton, tagButton, downloadButton, deleteButton]);
    const player = h("ui5-dialog", { class: "replay-dialog" }, [
        header,
        h("div", { class: "replay-player" }, [playerVideo, playerImage]),
        actions
    ]);
    return { player, playerVideo, playerImage, playerTitle, playerTag, closeButton, shareButton, tagButton, downloadButton, deleteButton };
}

/**
 * Linha de anotação do card; some quando o replay não tem anotação.
 * @param {HTMLElement} element
 * @param {ReplaySummary} replay
 * @returns {void}
 */
function applyCardTag(element, replay) {
    const text = tagSummaryText(replay.tag);
    element.textContent = text;
    setVisible(element, text.length > 0);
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
 * Tela de replays: filtro por tipo, seleção múltipla, grade de cards, reprodução em diálogo e ações em lote.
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
    let prepareTimer = 0;
    let refreshGeneration = 0;
    /** @type {string[]} */
    let pendingDeleteIds = [];
    let selectMode = false;
    /** @type {Set<string>} */
    let selectedIds = new Set();
    /** @type {Promise<File[]> | null} */
    let pendingFiles = null;
    /** @type {File[] | null} */
    let readyFiles = null;

    const { header, title, storageBar, storageFill, kindFilter, select, batch } = createHeader((value) => {
        filter = value;
        render();
    });
    const grid = h("div", { class: "day-list" });
    const { empty, emptyTitle, emptyAction } = createEmptyState();
    const {
        player, playerVideo, playerImage, playerTitle, playerTag, closeButton, shareButton, tagButton, downloadButton, deleteButton
    } = createPlayer();
    const deleteDialog = createConfirmDialog(t("replays.deleteConfirm.title"), t("replays.deleteConfirm.text"));
    const deleteAllDialog = createConfirmDialog(t("replays.deleteAll.title"), "");
    const tagEditor = createTagEditor(ctx);
    const dayReport = createDayReportDialog(ctx, { onZip: saveArchive });
    const sharePartsDialog = createSharePartsDialog(ctx, { onZip: saveArchive, onDone: () => { if (selectMode) { exitSelectMode(); } } });
    const liveRegion = h("p", { class: "visually-hidden", "aria-live": "polite" });
    const root = h("section", { class: "view replays-view" }, [
        header, liveRegion, grid, empty, player, deleteDialog.dialog, deleteAllDialog.dialog,
        tagEditor.element, dayReport.element, sharePartsDialog.element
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
     * Itens que as ações em lote atingem: os marcados no modo seleção, ou a lista filtrada.
     * @returns {ReplaySummary[]}
     */
    function batchTargets() {
        return selectMode ? currentReplays.filter((replay) => selectedIds.has(replay.id)) : currentReplays;
    }

    /**
     * Mais de uma parte: o envio passa pelo diálogo de partes e não carrega tudo na memória de uma vez.
     * @returns {boolean}
     */
    function needsParts() {
        return planShareParts(batchTargets()).length > 1;
    }

    /**
     * Habilita ou desabilita as ações em lote. Compartilhar só fica liberado com os arquivos prontos
     * (ou sempre que o envio for em partes, porque o diálogo prepara cada parte).
     * @returns {void}
     */
    function updateBatchButtons() {
        const noTargets = batchTargets().length === 0;
        const sharePending = readyFiles === null && !needsParts();
        batch.shareButton.toggleAttribute("disabled", batchBusy || noTargets || sharePending);
        batch.downloadButton.toggleAttribute("disabled", batchBusy || noTargets);
        batch.deleteButton.toggleAttribute("disabled", batchBusy || noTargets);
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
     * Prepara os arquivos dos itens-alvo antes do clique (o Safari perde o gesto depois de um await).
     * @returns {void}
     */
    function prepareShareFiles() {
        readyFiles = null;
        pendingFiles = null;
        if (!canShareAll) {
            readyFiles = [];
            updateBatchButtons();
            return;
        }
        if (needsParts()) {
            updateBatchButtons();
            return;
        }
        const pending = loadReplayFiles(batchTargets());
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
     * Marca o card conforme a seleção; fora do modo ele volta a ser só um botão.
     * @param {HTMLElement} card
     * @returns {void}
     */
    function applyCardSelection(card) {
        const checked = selectMode && selectedIds.has(card.dataset.id ?? "");
        card.classList.toggle("is-selected", checked);
        if (selectMode) {
            card.setAttribute("role", "checkbox");
            card.setAttribute("aria-checked", String(checked));
        } else {
            card.removeAttribute("role");
            card.removeAttribute("aria-checked");
        }
    }

    /**
     * Título, seleção nos cards, textos e estado das ações do modo seleção.
     * @returns {void}
     */
    function renderSelection() {
        root.classList.toggle("is-selecting", selectMode);
        const selectionText = selectMode ? selectionTitle(batchTargets().length) : t("replays.title");
        title.textContent = selectionText;
        liveRegion.textContent = selectMode ? selectionText : "";
        const visibleIds = currentReplays.map((replay) => replay.id);
        setVisible(select.selectButton, !selectMode && currentReplays.length > 0);
        setVisible(select.selectAllButton, selectMode);
        setVisible(select.cancelButton, selectMode);
        select.selectAllButton.textContent = areAllSelected(selectedIds, visibleIds) ? t("replays.clearSelection") : t("replays.selectAll");
        setBatchLabels(batch, selectMode);
        grid.querySelectorAll(".replay-card").forEach((card) => applyCardSelection(/** @type {HTMLElement} */ (card)));
        updateBatchButtons();
    }

    /**
     * Agenda a preparação dos arquivos do alvo; até lá o compartilhar fica desabilitado.
     * @returns {void}
     */
    function scheduleSharePrepare() {
        readyFiles = null;
        updateBatchButtons();
        window.clearTimeout(prepareTimer);
        prepareTimer = window.setTimeout(prepareShareFiles, PREPARE_DEBOUNCE_MS);
    }

    /**
     * Mudou a seleção: atualiza a tela e prepara de novo os arquivos do alvo.
     * @returns {void}
     */
    function updateSelection() {
        renderSelection();
        scheduleSharePrepare();
    }

    /**
     * Entra no modo seleção; o card do long press já entra marcado.
     * @param {string} [replayId]
     * @returns {void}
     */
    function enterSelectMode(replayId) {
        selectMode = true;
        const visible = currentReplays.some((replay) => replay.id === replayId);
        if (replayId && visible) {
            selectedIds = new Set(selectedIds);
            selectedIds.add(replayId);
        }
        updateSelection();
    }

    /**
     * Sai do modo seleção e limpa a seleção.
     * @returns {void}
     */
    function exitSelectMode() {
        selectMode = false;
        selectedIds = new Set();
        updateSelection();
    }

    /**
     * @param {ReplaySummary} replay
     * @returns {void}
     */
    function toggleSelected(replay) {
        selectedIds = toggleSelectedId(selectedIds, replay.id);
        updateSelection();
    }

    /**
     * Marca todos os visíveis, ou limpa a seleção se já estiverem todos marcados.
     * @returns {void}
     */
    function toggleSelectAll() {
        const visibleIds = currentReplays.map((replay) => replay.id);
        selectedIds = areAllSelected(selectedIds, visibleIds) ? new Set() : new Set(visibleIds);
        updateSelection();
    }

    /**
     * Toque no card: no modo seleção alterna a marcação; fora dele abre o replay.
     * @param {ReplaySummary} replay
     * @returns {void}
     */
    function onCardClick(replay) {
        if (selectMode) {
            toggleSelected(replay);
            return;
        }
        void openReplay(latestReplay(replay));
    }

    /**
     * O card pode ter sido criado antes de uma anotação nova; usa sempre o resumo atual da lista.
     * @param {ReplaySummary} replay
     * @returns {ReplaySummary}
     */
    function latestReplay(replay) {
        return allReplays.find((item) => item.id === replay.id) ?? replay;
    }

    /**
     * Miniaturas de vídeo (duração e play) ou de foto (selo "Foto"), mais o círculo de seleção.
     * @param {ReplaySummary} replay
     * @returns {HTMLElement[]}
     */
    function createOverlays(replay) {
        if (replay.kind === "photo") {
            return [h("span", { class: "card-kind" }, [h("ui5-icon", { name: "camera", "aria-hidden": "true" }), t("replays.photoBadge")])];
        }
        const playMark = h("span", { class: "card-play" }, [h("ui5-icon", { name: "play", "aria-hidden": "true" })]);
        const durationBadge = h("span", { class: "card-duration" }, [formatDuration(shownDurationMs(replay))]);
        return [playMark, durationBadge];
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
        return h("img", { class: "card-thumb", src: url, alt: "", draggable: "false" });
    }

    /**
     * Miniatura do card com sobreposições e o círculo de seleção (canto superior esquerdo).
     * @param {ReplaySummary} replay
     * @returns {HTMLElement}
     */
    function createCardMedia(replay) {
        const selectBadge = h("span", { class: "select-badge" }, [h("ui5-icon", { name: "accept", "aria-hidden": "true" })]);
        return h("span", { class: "card-media" }, [createThumbnail(replay), ...createOverlays(replay), selectBadge]);
    }

    /**
     * Card inteiro clicável: miniatura, data e tamanho. Toque abre (ou marca, no modo seleção); segurar entra no modo.
     * @param {ReplaySummary} replay
     * @returns {HTMLElement}
     */
    function createCard(replay) {
        const tagLine = h("span", { class: "card-tag" });
        applyCardTag(tagLine, replay);
        const card = h("button", { class: "replay-card", type: "button" }, [
            createCardMedia(replay),
            h("span", { class: "card-date" }, [formatTime(replay.createdAt)]),
            tagLine,
            h("span", { class: "card-meta" }, [formatBytes(replay.size)])
        ]);
        card.dataset.id = replay.id;
        bindLongPress(card, {
            onLongPress: () => enterSelectMode(replay.id),
            onTap: () => onCardClick(replay),
            isEnabled: () => !selectMode
        });
        return card;
    }

    /**
     * Seção de um dia: cabeçalho com rótulo, contagem e "Resumo", e os cards do dia.
     * @param {{ day: string, replays: ReplaySummary[] }} group
     * @returns {HTMLElement}
     */
    function createDayBlock({ day, replays }) {
        return createDayGroup({
            day,
            count: countText(filter, replays.length),
            cards: replays.map(createCard),
            onSummary: () => openDayReport(day)
        });
    }

    /**
     * Resumo do dia com os replays da lista atual (respeita o filtro).
     * @param {string} day AAAA-MM-DD
     * @returns {void}
     */
    function openDayReport(day) {
        dayReport.open(day, currentReplays.filter((replay) => dayKey(replay.createdAt) === day));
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
            select.summary.textContent = t("replays.summarySize", text, formatBytes(totalSize(currentReplays)));
            return;
        }
        if (!estimate) {
            select.summary.textContent = text;
            return;
        }
        const percent = estimate.quota > 0 ? Math.round((estimate.usage / estimate.quota) * 100) : 0;
        storageFill.style.width = `${percent}%`;
        storageBar.setAttribute("aria-valuenow", String(percent));
        select.summary.textContent = t("replays.summary", text, formatBytes(estimate.usage), formatBytes(estimate.quota));
    }

    /**
     * Monta a grade e o estado vazio (texto por filtro). Ids que sumiram saem da seleção;
     * sem nenhum item visível o modo seleção também é encerrado.
     * @returns {void}
     */
    function renderList() {
        revokeThumbnails();
        currentReplays = filterByKind(allReplays, filter);
        selectedIds = pruneSelection(selectedIds, currentReplays.map((replay) => replay.id));
        if (currentReplays.length === 0) {
            selectMode = false;
        }
        grid.replaceChildren(...groupByDay(currentReplays).map(createDayBlock));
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
        renderSelection();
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
        const generation = ++refreshGeneration;
        let replays;
        try {
            replays = await listReplays();
        } catch {
            ctx.showToast(t("replays.loadError"));
            return;
        }
        const loadedEstimate = await loadEstimate();
        if (generation !== refreshGeneration) {
            return;
        }
        allReplays = replays;
        estimate = loadedEstimate;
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
            applyCardTag(playerTag, replay);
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
        return new File([blob], buildReplayFileName(replay.createdAt, replay.mimeType, replay.tag), { type: replay.mimeType });
    }

    /**
     * Abre o editor de anotação do replay aberto no player.
     * @returns {void}
     */
    function openTagEditor() {
        if (selected) {
            tagEditor.open(selected, suggestedNames(ctx.getSettings(), allReplays));
        }
    }

    /**
     * Anotação salva (no editor ou na barra da câmera): troca o resumo em memória e atualiza só a linha do card.
     * Não recria as miniaturas; se o item estiver num compartilhamento preparado, prepara de novo os arquivos.
     * @param {ReplaySummary} summary
     * @returns {void}
     */
    function onReplayUpdated(summary) {
        if (!allReplays.some((replay) => replay.id === summary.id)) {
            return;
        }
        allReplays = allReplays.map((replay) => (replay.id === summary.id ? summary : replay));
        currentReplays = currentReplays.map((replay) => (replay.id === summary.id ? summary : replay));
        if (selected?.id === summary.id) {
            selected = summary;
            applyCardTag(playerTag, summary);
        }
        const tagLine = grid.querySelector(`.replay-card[data-id="${summary.id}"] .card-tag`);
        if (tagLine instanceof HTMLElement) {
            applyCardTag(tagLine, summary);
        }
        if (batchTargets().some((replay) => replay.id === summary.id)) {
            scheduleSharePrepare();
        }
        void refresh();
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
        downloadBlob(selectedBlob, buildReplayFileName(selected.createdAt, selected.mimeType, selected.tag));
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
     * Mais de uma parte: abre o diálogo que envia uma parte por vez (sem carregar tudo de uma vez).
     * @returns {void}
     */
    function openShareParts() {
        if (!canShareAll) {
            ctx.showToast(t("replays.shareAllError"));
            return;
        }
        const targets = batchTargets();
        sharePartsDialog.open(targets, planShareParts(targets));
    }

    /**
     * Compartilha os arquivos já preparados. Não há await antes de shareFiles, para manter o gesto do usuário.
     * Com sucesso no modo seleção, sai do modo.
     * @returns {Promise<void>}
     */
    async function shareBatch() {
        if (needsParts()) {
            openShareParts();
            return;
        }
        const files = readyFiles ?? [];
        if (!canShareFiles(files)) {
            ctx.showToast(t("replays.shareAllError"));
            return;
        }
        try {
            const result = await shareFiles(files);
            if (result === "shared" && selectMode) {
                exitSelectMode();
            }
        } catch {
            ctx.showToast(t("replays.shareAllError"));
        }
    }

    /**
     * Um único item selecionado baixa o próprio arquivo, sem ZIP.
     * @param {ReplaySummary} replay
     * @returns {Promise<void>}
     */
    async function downloadSingle(replay) {
        try {
            const blob = await getReplayBlob(replay.id);
            if (!blob) {
                ctx.showToast(t("replays.loadError"));
                return;
            }
            downloadBlob(blob, buildReplayFileName(replay.createdAt, replay.mimeType, replay.tag));
            exitSelectMode();
        } catch {
            ctx.showToast(t("replays.loadError"));
        }
    }

    /**
     * Gera o ZIP dos replays e baixa. Falha vira aviso na tela (inclui arquivo grande demais).
     * @param {ReplaySummary[]} replays
     * @returns {Promise<boolean>} true quando o download foi disparado
     */
    async function saveArchive(replays) {
        ctx.showToast(t("replays.preparingArchive"));
        try {
            const archive = await buildReplaysArchive(replays);
            downloadBlob(archive, buildArchiveFileName(Date.now()));
            return true;
        } catch (error) {
            ctx.showToast(archiveErrorText(error));
            return false;
        }
    }

    /**
     * ZIP dos itens-alvo; no modo seleção, sai do modo depois de baixar.
     * @param {ReplaySummary[]} replays
     * @returns {Promise<void>}
     */
    async function downloadZip(replays) {
        if (await saveArchive(replays) && selectMode) {
            exitSelectMode();
        }
    }

    /**
     * Baixa: um item selecionado vai direto; dois ou mais (ou a lista toda) vão em ZIP.
     * @returns {Promise<void>}
     */
    async function downloadBatch() {
        const targets = batchTargets();
        if (selectMode && targets.length === 1) {
            await downloadSingle(targets[0]);
            return;
        }
        await downloadZip(targets);
    }

    /**
     * Abre a confirmação com título e texto conforme o modo, o filtro e a quantidade.
     * @returns {void}
     */
    function openDeleteAll() {
        pendingDeleteIds = batchTargets().map((replay) => replay.id);
        const count = pendingDeleteIds.length;
        const titleKey = selectMode ? "replays.deleteSelected.title" : DELETE_ALL_TITLE_KEYS[filter];
        deleteAllDialog.dialog.setAttribute("header-text", t(titleKey));
        deleteAllDialog.text.textContent = count === 1 ? t("replays.deleteAll.textOne") : t("replays.deleteAll.text", count);
        deleteAllDialog.dialog.setAttribute("open", "");
    }

    /**
     * Exclui os itens-alvo (selecionados ou lista filtrada).
     * @returns {Promise<void>}
     */
    async function confirmDeleteAll() {
        try {
            await deleteReplays(pendingDeleteIds);
            ctx.showToast(t("replays.deletedAll"));
            if (selectMode) {
                exitSelectMode();
            }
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
    tagButton.addEventListener("click", openTagEditor);
    downloadButton.addEventListener("click", download);
    deleteButton.addEventListener("click", openSingleDelete);
    closeButton.addEventListener("click", closePlayer);
    deleteDialog.cancelButton.addEventListener("click", () => deleteDialog.dialog.removeAttribute("open"));
    deleteDialog.confirmButton.addEventListener("click", () => void confirmDelete());
    player.addEventListener("close", releasePlayer);
    select.selectButton.addEventListener("click", () => enterSelectMode());
    select.selectAllButton.addEventListener("click", toggleSelectAll);
    select.cancelButton.addEventListener("click", exitSelectMode);
    batch.shareButton.addEventListener("click", () => void runBatch(shareBatch));
    batch.downloadButton.addEventListener("click", () => void runBatch(downloadBatch));
    batch.deleteButton.addEventListener("click", openDeleteAll);
    deleteAllDialog.cancelButton.addEventListener("click", () => deleteAllDialog.dialog.removeAttribute("open"));
    deleteAllDialog.confirmButton.addEventListener("click", () => {
        if (batchBusy) {
            return;
        }
        deleteAllDialog.dialog.removeAttribute("open");
        void runBatch(confirmDeleteAll);
    });
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && selectMode && !root.querySelector("[open]")) {
            exitSelectMode();
        }
    });
    ctx.events.addEventListener("replay-saved", () => void refresh());
    ctx.events.addEventListener("replay-updated", (event) => onReplayUpdated(/** @type {CustomEvent<ReplaySummary>} */ (event).detail));
    setVisible(batch.shareButton, canShareAll);

    return {
        element: root,
        onShow() {
            void refresh();
        },
        onHide() {
            closePlayer();
            tagEditor.close();
            dayReport.close();
            sharePartsDialog.close();
            exitSelectMode();
        }
    };
}
