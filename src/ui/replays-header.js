// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents-icons/dist/delete.js";
import "@ui5/webcomponents-icons/dist/document-text.js";
import "@ui5/webcomponents-icons/dist/download.js";
import "@ui5/webcomponents-icons/dist/share.js";
import { t } from "../i18n/i18n.js";
import { h } from "./dom.js";
import { createHelpButton } from "./help-button.js";
import { createPlayFilterBar } from "./replay-play-filter.js";

/** @typedef {import("../core/replay-store.js").MediaKindFilter} MediaKindFilter */
/** @typedef {import("./replay-play-filter.js").PlayFilter} PlayFilter */
/** @typedef {ReturnType<typeof createPlayFilterBar>} PlayFilterBar */
/** @typedef {ReturnType<typeof createKindFilter>} KindFilter */
/** @typedef {ReturnType<typeof createBatchActions>} BatchActions */
/** @typedef {ReturnType<typeof createSelectRow>} SelectRow */

/** @type {{ value: MediaKindFilter, labelKey: string }[]} */
const FILTER_OPTIONS = [
    { value: "all", labelKey: "replays.filter.all" },
    { value: "video", labelKey: "replays.filter.videos" },
    { value: "photo", labelKey: "replays.filter.photos" }
];

/**
 * Ação do player e das ações em lote: botão nativo com ícone e rótulo; em telas muito estreitas só o ícone aparece.
 * @param {string} icon
 * @param {string} labelKey
 * @param {boolean} [danger]
 * @param {string} [shortKey] chave do rótulo curto (telas até 480px)
 * @returns {HTMLElement}
 */
export function playerAction(icon, labelKey, danger = false, shortKey = "") {
    const label = t(labelKey);
    const classes = ["player-action", danger ? "player-action--danger" : "", shortKey ? "player-action-short" : ""];
    const children = [h("ui5-icon", { name: icon }), h("span", { class: "action-label" }, [label])];
    if (shortKey) {
        children.push(h("span", { class: "action-label-short" }, [t(shortKey)]));
    }
    return h("button", {
        type: "button",
        class: classes.filter((name) => name !== "").join(" "),
        "aria-label": label,
        title: label
    }, children);
}

/**
 * Troca o rótulo de uma ação (texto, aria-label e title).
 * @param {HTMLElement} button
 * @param {string} labelKey
 * @returns {void}
 */
function setActionLabel(button, labelKey) {
    const label = t(labelKey);
    button.setAttribute("aria-label", label);
    button.setAttribute("title", label);
    const text = button.querySelector(".action-label");
    if (text) {
        text.textContent = label;
    }
}

/**
 * Ações em lote no mesmo estilo dos botões do player.
 * Fora do modo seleção: "Compartilhar tudo" etc.; no modo seleção: "Compartilhar", "Baixar", "Excluir".
 * @returns {{ row: HTMLElement, shareButton: HTMLElement, downloadButton: HTMLElement, deleteButton: HTMLElement }}
 */
export function createBatchActions() {
    const shareButton = playerAction("share", "replays.shareAll", false, "replays.short.share");
    const downloadButton = playerAction("download", "replays.downloadAll", false, "replays.short.download");
    const deleteButton = playerAction("delete", "replays.deleteAll", true, "replays.short.delete");
    const row = h("div", { class: "batch-actions" }, [shareButton, downloadButton, deleteButton]);
    return { row, shareButton, downloadButton, deleteButton };
}

/**
 * Rótulos das ações em lote conforme o modo.
 * @param {BatchActions} batch
 * @param {boolean} selecting
 * @returns {void}
 */
export function setBatchLabels(batch, selecting) {
    setActionLabel(batch.shareButton, selecting ? "replays.share" : "replays.shareAll");
    setActionLabel(batch.downloadButton, selecting ? "replays.download" : "replays.downloadAll");
    setActionLabel(batch.deleteButton, selecting ? "replays.delete" : "replays.deleteAll");
}

/**
 * Filtro segmentado Todos / Vídeos / Fotos (radiogroup com botões radio).
 * @param {(filter: MediaKindFilter) => void} onChange
 * @returns {{ row: HTMLElement, buttons: { value: MediaKindFilter, element: HTMLElement }[] }}
 */
export function createKindFilter(onChange) {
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
 * Linha das estatísticas: texto à esquerda; à direita, "Selecionar" (fora do modo) ou "Selecionar tudo" + "Cancelar" (no modo).
 * @returns {{
 *   row: HTMLElement, summary: HTMLElement, selectButton: HTMLElement,
 *   selectAllButton: HTMLElement, cancelButton: HTMLElement
 * }}
 */
export function createSelectRow() {
    const summary = h("p", { class: "view-subtitle" });
    const selectButton = h("button", { type: "button", class: "select-action" }, [t("replays.select")]);
    const selectAllButton = h("button", { type: "button", class: "select-action" }, [t("replays.selectAll")]);
    const cancelButton = h("button", { type: "button", class: "select-action" }, [t("replays.cancel")]);
    const actions = h("div", { class: "select-actions" }, [selectButton, selectAllButton, cancelButton]);
    const row = h("div", { class: "select-row" }, [summary, actions]);
    return { row, summary, selectButton, selectAllButton, cancelButton };
}

/**
 * Título com o botão "Estatísticas" (vai às estatísticas de hoje), filtro por tipo, filtro por esporte e time, linha das estatísticas,
 * barra fina de armazenamento e ações em lote.
 * @param {(filter: MediaKindFilter) => void} onFilter
 * @param {(filter: PlayFilter) => void} onPlayFilter
 * @param {() => void} onSummary
 * @returns {{
 *   header: HTMLElement, title: HTMLElement, storageBar: HTMLElement, storageFill: HTMLElement,
 *   kindFilter: KindFilter, playFilter: PlayFilterBar, summaryButton: HTMLElement, select: SelectRow, batch: BatchActions
 * }}
 */
export function createHeader(onFilter, onPlayFilter, onSummary) {
    const title = h("h1", { class: "view-title" }, [t("replays.title")]);
    const summaryButton = h("ui5-button", { design: "Transparent", icon: "document-text", class: "replays-summary-action" }, [t("replays.day.summary")]);
    summaryButton.addEventListener("click", onSummary);
    const titleGroup = h("div", { class: "replays-title-group" }, [title, createHelpButton("storage")]);
    const titleRow = h("div", { class: "replays-title-row" }, [titleGroup, summaryButton]);
    const storageFill = h("span", { class: "storage-fill" });
    const storageBar = h("div", {
        class: "storage-bar",
        role: "progressbar",
        "aria-label": t("replays.storageLabel"),
        "aria-valuemin": 0,
        "aria-valuemax": 100
    }, [storageFill]);
    const kindFilter = createKindFilter(onFilter);
    const playFilter = createPlayFilterBar(onPlayFilter);
    const select = createSelectRow();
    const batch = createBatchActions();
    const header = h("header", { class: "replays-header" }, [
        titleRow,
        kindFilter.row,
        playFilter.element,
        select.row,
        storageBar,
        batch.row
    ]);
    return { header, title, storageBar, storageFill, kindFilter, playFilter, summaryButton, select, batch };
}
