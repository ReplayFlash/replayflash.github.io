// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/CheckBox.js";
import "@ui5/webcomponents/dist/Dialog.js";
import "@ui5/webcomponents/dist/Icon.js";
import "@ui5/webcomponents-icons/dist/accept.js";
import "@ui5/webcomponents-icons/dist/camera.js";
import "@ui5/webcomponents-icons/dist/chain-link.js";
import "@ui5/webcomponents-icons/dist/play.js";
import "@ui5/webcomponents-icons/dist/tag.js";
import "@ui5/webcomponents-icons/dist/upload.js";
import "@ui5/webcomponents-icons/dist/video.js";
import { buildReplaysArchive, loadReplayFiles, planShareParts } from "../core/export.js";
import { dayKey, playSearchText } from "../core/match-report.js";
import { matchesSearch } from "../core/text-search.js";
import {
    buildArchiveFileName, buildReplayFileName, canShareFile, canShareFiles, downloadBlob, shareFile, shareFiles, shareLink,
    toReplayFile
} from "../core/share.js";
import { ARCHIVE_TOO_LARGE } from "../core/zip.js";
import {
    deleteReplay, deleteReplays, filterByKind, getPlaybackStartSeconds, getReplayBlob, getStorageEstimate, listReplays
} from "../core/replay-store.js";
import { resolveReplay, resolveReplays } from "../core/play-names.js";
import { youtubeWatchUrl } from "../core/youtube.js";
import { t } from "../i18n/i18n.js";
import { formatBytes, formatDateTime, formatDuration, formatTime } from "./format.js";
import { asUiInput, emit, h, setVisible } from "./dom.js";
import { bindLongPress } from "./long-press.js";
import { createCloseButton } from "./close-button.js";
import { createHeader, playerAction, setBatchLabels } from "./replays-header.js";
import { createSearchField } from "./search-list.js";
import {
    areAllSelected, pruneSelection, selectionTitle, toggleSelectedId
} from "./replay-selection.js";
import { createDayGroup, groupReplaysByDay, youtubeBadges } from "./replay-day-group.js";
import { ALL, matchesPlayFilter, sanitizeFilter, summaryHash } from "./replay-play-filter.js";
import { createSharePartsDialog } from "./share-parts-dialog.js";
import { createTagEditor, playSummaryText } from "./replay-tag-editor.js";
import { createYoutubeDialog } from "./youtube-dialog.js";
import { createYoutubeFrame } from "./youtube-frame.js";
import { createPlaybackSpeed } from "./playback-speed.js";

/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {import("../core/replay-store.js").MediaKindFilter} MediaKindFilter */
/** @typedef {import("./replay-play-filter.js").PlayFilter} PlayFilter */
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
 * Proporção do player do YouTube: a do próprio replay; sem medida, 16:9.
 * @param {ReplaySummary} replay
 * @returns {string}
 */
function frameRatio(replay) {
    return replay.width > 0 && replay.height > 0 ? `${replay.width} / ${replay.height}` : "16 / 9";
}

/**
 * Tamanho no card. Replay só no YouTube não tem arquivo no aparelho: mostra "YouTube" no lugar de "0 B".
 * @param {ReplaySummary} replay
 * @returns {string}
 */
function cardSizeText(replay) {
    return replay.hasLocalVideo ? formatBytes(replay.size) : t("youtube.action");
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
 * Diálogo de confirmação com botão vermelho, cancelar e a caixa "também apagar a anotação" (escondida sem lance).
 * @param {string} headerText
 * @param {string} bodyText
 * @returns {{ dialog: HTMLElement, text: HTMLElement, checkbox: HTMLElement, confirmButton: HTMLElement, cancelButton: HTMLElement }}
 */
function createConfirmDialog(headerText, bodyText) {
    const text = h("p", { class: "confirm-text" }, [bodyText]);
    const checkbox = h("ui5-checkbox", { class: "delete-plays-check", text: t("replays.delete.withPlays") });
    const confirmButton = h("ui5-button", { design: "Negative" }, [t("replays.deleteConfirm.confirm")]);
    const cancelButton = h("ui5-button", { design: "Transparent" }, [t("replays.cancel")]);
    const dialog = h("ui5-dialog", {
        state: "Critical",
        "header-text": headerText
    }, [
        text,
        checkbox,
        h("div", { slot: "footer", class: "dialog-footer" }, [confirmButton, cancelButton])
    ]);
    return { dialog, text, checkbox, confirmButton, cancelButton };
}

/**
 * A caixa de anotação aparece só se algum item tem lance, e sempre abre desmarcada.
 * @param {{ checkbox: HTMLElement }} confirm
 * @param {ReplaySummary[]} replays
 * @returns {void}
 */
function setPlaysCheckbox(confirm, replays) {
    asUiInput(confirm.checkbox).checked = false;
    setVisible(confirm.checkbox, replays.some((replay) => replay.play !== null));
}

/**
 * Lances apagados junto com os replays: avisa a tela Estatísticas e as outras telas com plays-changed (um evento basta).
 * @param {ReplaySummary[]} replays itens que tinham lance
 * @param {EventTarget} events
 * @returns {void}
 */
function announcePlaysRemoved(replays, events) {
    if (replays.length > 0) {
        emit(events, "plays-changed", null);
    }
}

/**
 * Texto de exclusão: com algum replay que tem link do YouTube, avisa que o vídeo lá continua.
 * @param {string} text
 * @param {ReplaySummary[]} replays
 * @returns {string}
 */
function withYoutubeNote(text, replays) {
    return replays.some((replay) => replay.youtubeId) ? `${text} ${t("youtube.deleteNote")}` : text;
}

/**
 * Texto em que a busca da aba Replays procura: o lance do replay (tipo, pessoas, times e observação). Sem lance, vazio.
 * @param {ReplaySummary} replay
 * @returns {string}
 */
function replaySearchText(replay) {
    return replay.play ? playSearchText(replay.play) : "";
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
 * Diálogo de reprodução: X no topo e ações grandes embaixo. Mostra vídeo ou foto; sem cópia no aparelho, o YouTube embutido.
 * @returns {{
 *   player: HTMLElement, playerVideo: HTMLVideoElement, playerImage: HTMLImageElement, youtubeFrame: import("./youtube-frame.js").YoutubeFrame,
 *   playerTitle: HTMLElement, playerTag: HTMLElement, closeButton: HTMLElement,
 *   playerSpeed: import("./playback-speed.js").PlaybackSpeed,
 *   shareButton: HTMLElement, tagButton: HTMLElement, youtubeButton: HTMLElement, downloadButton: HTMLElement,
 *   deleteButton: HTMLElement
 * }}
 */
function createPlayer() {
    const playerVideo = /** @type {HTMLVideoElement} */ (h("video", { controls: true, playsinline: true, autoplay: true }));
    const playerImage = /** @type {HTMLImageElement} */ (h("img", { class: "player-image", alt: "" }));
    const youtubeFrame = createYoutubeFrame(t("youtube.offline"));
    const playerTitle = h("span", { class: "player-title" });
    const playerTag = h("span", { class: "player-tag" });
    const closeButton = createCloseButton(t("replays.close"));
    closeButton.classList.add("player-close");
    const header = h("div", { slot: "header", class: "player-header" }, [
        h("div", { class: "player-heading" }, [playerTitle, playerTag]),
        closeButton
    ]);
    const shareButton = playerAction("share", "replays.share", false, "replays.short.share");
    const tagButton = playerAction("tag", "tag.edit", false, "replays.short.tag");
    const youtubeButton = playerAction("upload", "youtube.action", false, "youtube.action");
    const downloadButton = playerAction("download", "replays.download", false, "replays.short.download");
    const deleteButton = playerAction("delete", "replays.delete", true, "replays.short.delete");
    const actions = h("div", { class: "player-actions" }, [shareButton, tagButton, youtubeButton, downloadButton, deleteButton]);
    const playerSpeed = createPlaybackSpeed(playerVideo);
    const player = h("ui5-dialog", { class: "replay-dialog" }, [
        header,
        h("div", { class: "replay-player" }, [playerVideo, playerImage, youtubeFrame.element, playerSpeed.element]),
        h("div", { class: "player-footer" }, [actions])
    ]);
    return {
        player, playerVideo, playerImage, youtubeFrame, playerTitle, playerTag, closeButton, playerSpeed,
        shareButton, tagButton, youtubeButton, downloadButton, deleteButton
    };
}

/**
 * Texto de uma linha que some quando vazia.
 * @param {HTMLElement} element
 * @param {string} text
 * @returns {void}
 */
function setText(element, text) {
    element.textContent = text;
    setVisible(element, text.length > 0);
}

/**
 * Linhas do card: o lance ("Gol — João") e, com o filtro de time em "Todos", o time em texto pequeno.
 * @param {HTMLElement} card
 * @param {ReplaySummary} replay
 * @param {boolean} showTeam
 * @returns {void}
 */
function applyCardPlay(card, replay, showTeam) {
    const tagLine = card.querySelector(".card-tag");
    const teamLine = card.querySelector(".card-team");
    if (tagLine instanceof HTMLElement) {
        setText(tagLine, playSummaryText(replay.play));
    }
    if (teamLine instanceof HTMLElement) {
        const teamName = replay.play?.teamName ?? "";
        teamLine.textContent = teamName;
        setVisible(teamLine, showTeam && teamName !== "");
    }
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
    /** Hash da tela que pediu o replay (Estatísticas); ao fechar o player, volta para ela. */
    /** @type {string | null} */
    let requesterHash = null;
    /** @type {ReplaySummary[]} */
    let rawReplays = [];
    /** @type {ReplaySummary[]} */
    let allReplays = [];
    /** @type {ReplaySummary[]} */
    let currentReplays = [];
    /** @type {StorageEstimate} */
    let estimate = null;
    /** @type {MediaKindFilter} */
    let filter = "all";
    /** @type {PlayFilter} Esporte e time da aba; ficam lembrados enquanto o app está aberto. */
    let playFilter = { sport: ALL, team: ALL };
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
    /** Abertura mais recente do player: uma abertura antiga que termina depois não sobrescreve a atual. */
    let openToken = 0;

    const {
        header, title, storageBar, storageFill, kindFilter, playFilter: playFilterBar, summaryButton, select, batch
    } = createHeader((value) => {
        filter = value;
        render();
    }, (next) => {
        playFilter = next;
        render();
    }, () => openSummary(dayKey(Date.now())));
    const search = createSearchField(t("search.plays"), onSearchInput);
    const grid = h("div", { class: "day-list" });
    const { empty, emptyTitle, emptyAction } = createEmptyState();
    const {
        player, playerVideo, playerImage, youtubeFrame, playerTitle, playerTag, closeButton, playerSpeed,
        shareButton, tagButton, youtubeButton, downloadButton, deleteButton
    } = createPlayer();
    const deleteDialog = createConfirmDialog(t("replays.deleteConfirm.title"), t("replays.deleteConfirm.text"));
    const deleteAllDialog = createConfirmDialog(t("replays.deleteAll.title"), "");
    const tagEditor = createTagEditor(ctx, onTagEditorClose);
    const youtubeDialog = createYoutubeDialog(ctx, { onChanged: onYoutubeChanged, releaseLocalMedia });
    const sharePartsDialog = createSharePartsDialog(ctx, { onZip: saveArchive, onDone: () => { if (selectMode) { exitSelectMode(); } } });
    const liveRegion = h("p", { class: "visually-hidden", "aria-live": "polite" });
    const root = h("section", { class: "view replays-view" }, [
        header, search.element, liveRegion, grid, empty, player, deleteDialog.dialog, deleteAllDialog.dialog,
        tagEditor.element, youtubeDialog.element, sharePartsDialog.element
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
     * Alvos com cópia no aparelho: só eles são compartilhados ou baixados (replays só no YouTube ficam de fora).
     * @returns {ReplaySummary[]}
     */
    function localTargets() {
        return batchTargets().filter((replay) => replay.hasLocalVideo);
    }

    /**
     * Mais de uma parte: o envio passa pelo diálogo de partes e não carrega tudo na memória de uma vez.
     * @returns {boolean}
     */
    function needsParts() {
        return planShareParts(localTargets()).length > 1;
    }

    /**
     * Habilita ou desabilita as ações em lote. Compartilhar só fica liberado com os arquivos prontos
     * (ou sempre que o envio for em partes, porque o diálogo prepara cada parte).
     * @returns {void}
     */
    function updateBatchButtons() {
        const noLocal = localTargets().length === 0;
        const sharePending = readyFiles === null && !needsParts();
        batch.shareButton.toggleAttribute("disabled", batchBusy || noLocal || sharePending);
        batch.downloadButton.toggleAttribute("disabled", batchBusy || noLocal);
        batch.deleteButton.toggleAttribute("disabled", batchBusy || batchTargets().length === 0);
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
        const pending = loadReplayFiles(localTargets());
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
        renderSummaryButton();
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
        return h("span", { class: "card-media" }, [createThumbnail(replay), ...createOverlays(replay), ...youtubeBadges(replay), selectBadge]);
    }

    /**
     * Card inteiro clicável: miniatura, data e tamanho. Toque abre (ou marca, no modo seleção); segurar entra no modo.
     * @param {ReplaySummary} replay
     * @returns {HTMLElement}
     */
    function createCard(replay) {
        const card = h("button", { class: "replay-card", type: "button" }, [
            createCardMedia(replay),
            h("span", { class: "card-date" }, [formatTime(replay.createdAt)]),
            h("span", { class: "card-tag" }),
            h("span", { class: "card-team" }),
            h("span", { class: "card-meta" }, [cardSizeText(replay)])
        ]);
        applyCardPlay(card, replay, playFilter.team === ALL);
        card.dataset.id = replay.id;
        bindLongPress(card, {
            onLongPress: () => enterSelectMode(replay.id),
            onTap: () => onCardClick(replay),
            isEnabled: () => !selectMode
        });
        return card;
    }

    /**
     * Seção de um dia: cabeçalho com rótulo, contagem e "Estatísticas", e os cards do dia.
     * @param {{ day: string, replays: ReplaySummary[] }} group
     * @returns {HTMLElement}
     */
    function createDayBlock({ day, replays }) {
        return createDayGroup({
            day,
            count: countText(filter, replays.length),
            cards: replays.map(createCard),
            onSummary: () => openSummary(day)
        });
    }

    /**
     * Abre o resumo do dia na tela própria, já com o esporte e o time filtrados nesta aba.
     * @param {string} day AAAA-MM-DD
     * @returns {void}
     */
    function openSummary(day) {
        window.location.hash = summaryHash(day, playFilter);
    }

    /**
     * Botões do filtro: o ativo fica destacado com a borda amarela.
     * @returns {void}
     */
    function renderFilter() {
        setVisible(kindFilter.row, allReplays.length > 0);
        setVisible(search.element, allReplays.length > 0);
        for (const option of kindFilter.buttons) {
            const active = option.value === filter;
            option.element.classList.toggle("is-active", active);
            option.element.setAttribute("aria-checked", String(active));
        }
        playFilterBar.render(filterByKind(allReplays, filter), playFilter);
        renderSummaryButton();
    }

    /**
     * Botão Estatísticas: some só no modo seleção, para o título ter a linha toda. Sem replays continua visível,
     * porque lances sem vídeo ainda aparecem nas Estatísticas.
     * @returns {void}
     */
    function renderSummaryButton() {
        setVisible(summaryButton, !selectMode);
    }

    /**
     * Estatísticas: com filtro, contagem e tamanho da lista filtrada; sem filtro, uso de armazenamento.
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
        const byKind = filterByKind(allReplays, filter);
        playFilter = sanitizeFilter(playFilter, byKind);
        const query = search.query();
        currentReplays = byKind.filter((replay) => matchesPlayFilter(replay, playFilter) && matchesSearch(replaySearchText(replay), query));
        selectedIds = pruneSelection(selectedIds, currentReplays.map((replay) => replay.id));
        if (currentReplays.length === 0) {
            selectMode = false;
        }
        grid.replaceChildren(...groupReplaysByDay(currentReplays).map(createDayBlock));
        setVisible(grid, currentReplays.length > 0);
        setVisible(empty, currentReplays.length === 0);
        const searching = query.trim() !== "" && currentReplays.length === 0;
        emptyTitle.textContent = searching ? t("search.none", query.trim()) : t(EMPTY_TITLE_KEYS[filter]);
        setVisible(emptyAction, !searching);
        setVisible(batch.row, currentReplays.length > 0);
    }

    /**
     * Cada tecla da busca: refaz só a grade, o resumo e a seleção. Não recarrega o estado do filtro nem o render completo,
     * e o preparo dos arquivos do compartilhamento é adiado (com debounce e descarte de cargas antigas).
     * @returns {void}
     */
    function onSearchInput() {
        renderList();
        renderSummary();
        renderSelection();
        scheduleSharePrepare();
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
        rawReplays = replays;
        allReplays = resolveReplays(rawReplays, ctx.getSettings());
        estimate = loadedEstimate;
        render();
    }

    /**
     * Configurações mudaram (nome de tipo de lance, time ou jogador): resolve de novo a lista crua, sem reler o banco
     * nem recarregar mídia. Com o player aberto, atualiza só se o lance mudou.
     * @returns {void}
     */
    function onSettingsChanged() {
        allReplays = resolveReplays(rawReplays, ctx.getSettings());
        const open = selected;
        const fresh = open ? allReplays.find((replay) => replay.id === open.id) : undefined;
        if (open && fresh && player.hasAttribute("open") && JSON.stringify(fresh.play) !== JSON.stringify(open.play)) {
            refreshOpenPlayer(fresh);
        }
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
        playerSpeed.show(!photo);
        if (photo) {
            playerImage.src = url;
            return;
        }
        playerSpeed.reset();
        playerVideo.src = url;
    }

    /**
     * Botão YouTube só para vídeo; o ícone mostra se já há link (corrente) ou se falta subir (nuvem).
     * @param {ReplaySummary} replay
     * @returns {void}
     */
    function updateYoutubeAction(replay) {
        setVisible(youtubeButton, replay.kind === "video");
        youtubeButton.querySelector("ui5-icon")?.setAttribute("name", replay.youtubeId ? "chain-link" : "upload");
    }

    /**
     * Com cópia no aparelho: vídeo ou foto, com o compartilhar pelo arquivo e o baixar.
     * @param {ReplaySummary} replay
     * @param {Blob} blob
     * @returns {void}
     */
    function showLocalMedia(replay, blob) {
        playerUrl = URL.createObjectURL(blob);
        showMedia(replay, playerUrl);
        youtubeFrame.release();
        setVisible(downloadButton, true);
        setVisible(shareButton, canShareFile(toReplayFile(replay, blob)));
    }

    /**
     * Sem cópia no aparelho: o YouTube embutido, ou o aviso quando não há internet. Só compartilha o link (sem baixar).
     * @param {ReplaySummary} replay
     * @returns {void}
     */
    function showYoutubeMedia(replay) {
        setVisible(playerVideo, false);
        setVisible(playerImage, false);
        playerSpeed.show(false);
        setVisible(downloadButton, false);
        setVisible(shareButton, true);
        youtubeFrame.show(replay.youtubeId, frameRatio(replay), t("youtube.playerTitle"));
    }

    /**
     * Escolhe o modo do player: cópia local quando existe, senão o YouTube.
     * @param {ReplaySummary} replay
     * @param {Blob | null} blob
     * @returns {void}
     */
    function showPlayerMedia(replay, blob) {
        updateYoutubeAction(replay);
        if (blob) {
            showLocalMedia(replay, blob);
            return;
        }
        showYoutubeMedia(replay);
    }

    /**
     * Carrega o blob (se houver) e abre o diálogo de reprodução. Sem cópia, toca pelo YouTube (com link).
     * @param {ReplaySummary} replay
     * @returns {Promise<void>}
     */
    async function openReplay(replay) {
        const token = ++openToken;
        try {
            const blob = await getReplayBlob(replay.id);
            if (token !== openToken) {
                return;
            }
            if (!blob && !replay.youtubeId) {
                ctx.showToast(t("replays.loadError"));
                returnToRequester();
                return;
            }
            clearMedia();
            selected = replay;
            selectedBlob = blob;
            showPlayerMedia(replay, blob);
            playerTitle.textContent = formatDateTime(replay.createdAt);
            setText(playerTag, playSummaryText(replay.play));
            player.toggleAttribute("stretch", narrowScreen.matches);
            player.setAttribute("open", "");
        } catch {
            ctx.showToast(t("replays.loadError"));
            returnToRequester();
        }
    }

    /**
     * Volta para a tela que pediu o replay (ex.: Estatísticas, mesmo dia e filtros) e esquece o pedido.
     * Sem pedido pendente, não faz nada.
     * @returns {void}
     */
    function returnToRequester() {
        const hash = requesterHash;
        requesterHash = null;
        if (hash) {
            window.location.replace(`${window.location.pathname}${window.location.search}${hash}`);
        }
    }

    /**
     * Editor de lance fechado: sem o player aberto, volta para a tela que pediu a anotação (se houver).
     * @returns {void}
     */
    function onTagEditorClose() {
        if (!player.hasAttribute("open")) {
            returnToRequester();
        }
    }

    /**
     * Abre o editor de anotação do replay aberto no player.
     * @returns {void}
     */
    function openTagEditor() {
        if (selected) {
            tagEditor.open(selected);
        }
    }

    /**
     * Anotação salva (no editor ou na barra da câmera): troca o resumo em memória e atualiza só a linha do card.
     * Não recria as miniaturas; se o item estiver num compartilhamento preparado, prepara de novo os arquivos.
     * @param {ReplaySummary} summary
     * @returns {void}
     */
    function onReplayUpdated(summary) {
        summary = resolveReplay(summary, ctx.getSettings());
        if (!allReplays.some((replay) => replay.id === summary.id)) {
            return;
        }
        allReplays = allReplays.map((replay) => (replay.id === summary.id ? summary : replay));
        rawReplays = rawReplays.map((replay) => (replay.id === summary.id ? summary : replay));
        currentReplays = currentReplays.map((replay) => (replay.id === summary.id ? summary : replay));
        if (selected?.id === summary.id) {
            selected = summary;
            setText(playerTag, playSummaryText(summary.play));
        }
        const card = grid.querySelector(`.replay-card[data-id="${summary.id}"]`);
        if (card instanceof HTMLElement) {
            applyCardPlay(card, summary, playFilter.team === ALL);
        }
        if (batchTargets().some((replay) => replay.id === summary.id)) {
            scheduleSharePrepare();
        }
        void refresh();
    }

    /**
     * Pedido de outra tela (ex.: resumo) para abrir um vídeo: leva à aba, atualiza a lista se preciso e abre o replay.
     * Com returnHash, o player volta para essa tela ao fechar.
     * @param {string} id
     * @param {string | undefined} returnHash
     * @returns {Promise<void>}
     */
    async function openRequested(id, returnHash) {
        requesterHash = returnHash ?? null;
        if (window.location.hash !== "#/replays") {
            window.location.hash = "/replays";
        }
        const replay = await findReplay(id);
        if (!replay) {
            ctx.showToast(t("replays.missingVideo"));
            returnToRequester();
            return;
        }
        await openReplay(replay);
    }

    /**
     * Acha o replay pelo id; se a lista ainda não o tem, recarrega antes.
     * @param {string} id
     * @returns {Promise<ReplaySummary | null>}
     */
    async function findReplay(id) {
        if (!allReplays.some((replay) => replay.id === id)) {
            await refresh();
        }
        return allReplays.find((item) => item.id === id) ?? null;
    }

    /**
     * Pedido da bolinha para anotar o replay salvo: leva à aba Replays e abre o editor de lance.
     * Com returnHash (outra tela), o editor volta para ela ao fechar; a partir de Replays não há retorno.
     * @param {string} id
     * @param {string | undefined} returnHash
     * @returns {Promise<void>}
     */
    async function openTagRequested(id, returnHash) {
        if (window.location.hash !== "#/replays") {
            requesterHash = returnHash ?? null;
            window.location.hash = "/replays";
        }
        const replay = await findReplay(id);
        if (!replay) {
            ctx.showToast(t("replays.missingVideo"));
            returnToRequester();
            return;
        }
        tagEditor.open(replay);
    }

    /**
     * Para a mídia (vídeo, foto ou o YouTube embutido) e revoga a URL do blob; o som para na hora.
     * @returns {void}
     */
    function clearMedia() {
        playerSpeed.show(false);
        playerVideo.pause();
        playerVideo.removeAttribute("src");
        playerVideo.load();
        playerImage.removeAttribute("src");
        youtubeFrame.release();
        revokePlayerUrl();
        selectedBlob = null;
    }

    /**
     * Libera o player ao fechar: mídia parada e replay esquecido.
     * @returns {void}
     */
    function releasePlayer() {
        clearMedia();
        selected = null;
    }

    /**
     * Link ou cópia local mudou no diálogo do YouTube: com o player aberto, ajusta o modo e avisa as outras telas.
     * @param {ReplaySummary} summary
     * @returns {void}
     */
    function onYoutubeChanged(summary) {
        if (selected?.id === summary.id && player.hasAttribute("open")) {
            refreshOpenPlayer(summary);
        }
        emit(ctx.events, "replay-updated", summary);
    }

    /**
     * Cópia local apagada com o player aberto: passa a tocar pelo YouTube. Com cópia, só atualiza o botão.
     * @param {ReplaySummary} summary
     * @returns {void}
     */
    function refreshOpenPlayer(summary) {
        summary = resolveReplay(summary, ctx.getSettings());
        selected = summary;
        if (!summary.hasLocalVideo) {
            clearMedia();
            showYoutubeMedia(summary);
        } else if (selectedBlob === null) {
            void reloadLocalMedia(summary);
        }
        updateYoutubeAction(summary);
    }

    /**
     * Mídia local solta (apagar que falhou): recarrega o blob do banco e volta a tocar a cópia; sem ele, toca pelo YouTube.
     * @param {ReplaySummary} replay
     * @returns {Promise<void>}
     */
    async function reloadLocalMedia(replay) {
        const blob = await getReplayBlob(replay.id).catch(() => null);
        if (selected?.id !== replay.id || !player.hasAttribute("open")) {
            return;
        }
        clearMedia();
        if (blob === null) {
            showYoutubeMedia(replay);
            return;
        }
        selectedBlob = blob;
        showLocalMedia(replay, blob);
    }

    /**
     * Pede a soltura da mídia local do replay aberto no player (chamado antes de apagar o arquivo).
     * @param {string} replayId
     * @returns {void}
     */
    function releaseLocalMedia(replayId) {
        if (selected?.id === replayId) {
            clearMedia();
        }
    }

    /**
     * Abre o diálogo "Subir no YouTube" do replay aberto no player.
     * @returns {void}
     */
    function openYoutubeDialog() {
        if (selected) {
            youtubeDialog.open(selected, selectedBlob);
        }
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
        deleteDialog.text.textContent = withYoutubeNote(t("replays.deleteConfirm.text"), selected ? [selected] : []);
        setPlaysCheckbox(deleteDialog, selected ? [selected] : []);
        deleteDialog.dialog.setAttribute("open", "");
    }

    /**
     * Com cópia no aparelho, compartilha o arquivo; só no YouTube, compartilha o link.
     * @returns {Promise<void>}
     */
    async function share() {
        if (!selected) {
            return;
        }
        if (!selectedBlob) {
            await shareYoutubeLink(selected);
            return;
        }
        try {
            await shareFile(toReplayFile(selected, selectedBlob));
        } catch {
            ctx.showToast(t("replays.shareError"));
        }
    }

    /**
     * Compartilha só o link do YouTube: menu do aparelho, ou cópia quando não há suporte.
     * @param {ReplaySummary} replay
     * @returns {Promise<void>}
     */
    async function shareYoutubeLink(replay) {
        if (!replay.youtubeId) {
            return;
        }
        const result = await shareLink(youtubeWatchUrl(replay.youtubeId));
        if (result === "copied") {
            ctx.showToast(t("youtube.linkCopied"));
        }
        if (result === "failed") {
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
        downloadBlob(selectedBlob, buildReplayFileName(selected.createdAt, selected.mimeType, selected.play));
    }

    /**
     * Exclui o item aberto no player (vídeo ou foto), com a mensagem certa para cada tipo.
     * @returns {Promise<void>}
     */
    async function confirmDelete() {
        if (!selected) {
            return;
        }
        const replay = selected;
        const photo = replay.kind === "photo";
        const withPlays = asUiInput(deleteDialog.checkbox).checked;
        deleteDialog.dialog.removeAttribute("open");
        closePlayer();
        try {
            await deleteReplay(replay.id, { withPlays });
            ctx.showToast(photo ? t("replays.photoDeleted") : t("replays.deleted"));
            if (withPlays) {
                announcePlaysRemoved([replay], ctx.events);
            }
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
        const targets = localTargets();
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
            downloadBlob(blob, buildReplayFileName(replay.createdAt, replay.mimeType, replay.play));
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
        const targets = localTargets();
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
        const base = count === 1 ? t("replays.deleteAll.textOne") : t("replays.deleteAll.text", count);
        deleteAllDialog.text.textContent = withYoutubeNote(base, batchTargets());
        setPlaysCheckbox(deleteAllDialog, batchTargets());
        deleteAllDialog.dialog.setAttribute("open", "");
    }

    /**
     * Exclui os itens-alvo (selecionados ou lista filtrada). Com a caixa marcada, apaga também as anotações.
     * @returns {Promise<void>}
     */
    async function confirmDeleteAll() {
        const withPlays = asUiInput(deleteAllDialog.checkbox).checked;
        const withPlaysReplays = allReplays.filter((replay) => pendingDeleteIds.includes(replay.id) && replay.play !== null);
        try {
            await deleteReplays(pendingDeleteIds, { withPlays });
            ctx.showToast(t("replays.deletedAll"));
            if (withPlays) {
                announcePlaysRemoved(withPlaysReplays, ctx.events);
            }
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
    youtubeButton.addEventListener("click", openYoutubeDialog);
    downloadButton.addEventListener("click", download);
    deleteButton.addEventListener("click", openSingleDelete);
    closeButton.addEventListener("click", closePlayer);
    deleteDialog.cancelButton.addEventListener("click", () => deleteDialog.dialog.removeAttribute("open"));
    deleteDialog.confirmButton.addEventListener("click", () => void confirmDelete());
    player.addEventListener("close", () => {
        releasePlayer();
        returnToRequester();
    });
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
    ctx.events.addEventListener("plays-changed", () => void refresh());
    ctx.events.addEventListener("settings-changed", onSettingsChanged);
    ctx.events.addEventListener("replay-open-request", (event) => {
        const { id, returnHash } = /** @type {CustomEvent<{ id: string, returnHash?: string }>} */ (event).detail;
        void openRequested(id, returnHash);
    });
    ctx.events.addEventListener("replay-tag-request", (event) => {
        const { id, returnHash } = /** @type {CustomEvent<{ id: string, returnHash?: string }>} */ (event).detail;
        void openTagRequested(id, returnHash);
    });
    ctx.events.addEventListener("replay-updated", (event) => onReplayUpdated(/** @type {CustomEvent<ReplaySummary>} */ (event).detail));
    setVisible(batch.shareButton, canShareAll);

    return {
        element: root,
        onShow() {
            void refresh();
        },
        onHide() {
            requesterHash = null;
            closePlayer();
            tagEditor.close();
            sharePartsDialog.close();
            exitSelectMode();
        }
    };
}
