// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Dialog.js";
import "@ui5/webcomponents/dist/SegmentedButton.js";
import "@ui5/webcomponents/dist/SegmentedButtonItem.js";
import "@ui5/webcomponents-icons/dist/add.js";
import "@ui5/webcomponents-icons/dist/delete.js";
import "@ui5/webcomponents-icons/dist/edit.js";
import { dayKey, formatDayLabel, playSearchText } from "../core/match-report.js";
import { t } from "../i18n/i18n.js";
import { h } from "./dom.js";
import { createCloseButton } from "./close-button.js";
import { closeDialog, openDialog } from "./settings-controls.js";
import { createSearchableList } from "./search-list.js";
import { playItem } from "./summary-play-item.js";

/** @typedef {import("../core/play-store.js").Play} Play */
/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {import("./replay-tag-editor.js").PlayPreset} PlayPreset */
/**
 * Lista aberta a partir de um card: título, dia das Estatísticas (ou "all"), como escolher os lances entre todos os
 * lances já filtrados por esporte e time, e os valores iniciais para "+ Adicionar".
 * @typedef {{ title: string, day: string, select: (plays: Play[]) => Play[], preset: PlayPreset }} PlayListScope
 */
/**
 * Ações da lista: editar, excluir e adicionar são opcionais (sem elas a lista é só leitura); abrir o vídeo é obrigatório.
 * missingVideoText troca o texto dos lances sem vídeo publicado (link público).
 * @typedef {{
 *   onEdit?: (play: Play) => void,
 *   onDelete?: (play: Play) => void,
 *   onOpenReplay: (id: string) => void,
 *   onAdd?: (preset: PlayPreset, day: string) => void,
 *   missingVideoText?: string
 * }} PlayListActions
 */
/**
 * Estado da lista para restaurar depois (ao voltar do vídeo): modo, dia mostrado e posição de rolagem.
 * @typedef {{ mode: string, day: string, scrollTop: number }} PlayListState
 */
/**
 * @typedef {{
 *   element: HTMLElement,
 *   open: (scope: PlayListScope, saved?: PlayListState) => void,
 *   setData: (plays: Play[], replays: ReplaySummary[]) => void,
 *   state: () => PlayListState,
 *   close: () => void
 * }} PlayList
 */

const ALL_DAYS = "all";
const MODE_DAY = "day";
const MODE_ALL = "all";

/**
 * Dia mais recente com lances na lista; sem lances, hoje.
 * @param {Play[]} plays
 * @returns {string} AAAA-MM-DD
 */
function latestDayOf(plays) {
    const days = plays.map((play) => dayKey(play.createdAt)).sort();
    return days.length > 0 ? days[days.length - 1] : dayKey(Date.now());
}

/**
 * Rótulo do seletor para um dia: Hoje, Ontem ou a data.
 * @param {string} day AAAA-MM-DD
 * @returns {string}
 */
function dayLabel(day) {
    const now = new Date();
    if (day === dayKey(now.getTime())) {
        return t("replays.day.today");
    }
    if (day === dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime())) {
        return t("replays.day.yesterday");
    }
    return formatDayLabel(day);
}

/**
 * Lances da lista no modo escolhido, do mais antigo para o mais recente (como a linha do tempo).
 * @param {PlayListScope} scope
 * @param {string} mode
 * @param {Play[]} plays todos os lances
 * @param {string} day dia do modo "dia selecionado"
 * @returns {Play[]}
 */
function listFor(scope, mode, plays, day) {
    const selected = scope.select(plays);
    const inPeriod = mode === MODE_DAY ? selected.filter((play) => dayKey(play.createdAt) === day) : selected;
    return [...inPeriod].sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * Lista de lances de um card ou de uma pessoa, em dialog centralizado. Cada lance tem Editar e
 * Excluir; "+ Adicionar" cria um lance sem vídeo com os valores do card. Os dados vêm de setData (a tela do resumo
 * chama a cada atualização).
 * @param {PlayListActions} actions
 * @returns {PlayList}
 */
export function createPlayListDialog(actions) {
    /** @type {PlayListScope | null} */
    let scope = null;
    let mode = MODE_ALL;
    let dayTarget = dayKey(Date.now());
    /**
     * Dia restaurado ao voltar do vídeo; em escopo "todos os dias" substitui o dia mais recente.
     * @type {string | null}
     */
    let pinnedDay = null;
    let scrollTarget = 0;
    /** @type {Play[]} */
    let allPlays = [];
    /** @type {Set<string>} */
    let availableIds = new Set();

    const titleText = h("span", { class: "play-list-title" });
    const closeButton = createCloseButton(t("replays.close"));
    const header = h("div", { slot: "header", class: "play-list-header" }, [titleText, closeButton]);
    const dayItem = h("ui5-segmented-button-item", { "data-mode": MODE_DAY });
    const allItem = h("ui5-segmented-button-item", { "data-mode": MODE_ALL }, [t("summary.allDays")]);
    const modeSwitch = h("ui5-segmented-button", { class: "play-list-mode", "accessible-name": t("summary.play.modeDay") }, [dayItem, allItem]);
    const countText = h("p", { class: "play-list-count" });
    const listSearch = createSearchableList({ placeholder: t("search.plays"), className: "play-list-items", tag: "ol" });
    const body = h("div", { class: "play-list-body" }, [modeSwitch, countText, listSearch.element]);
    const addButton = h("ui5-button", { design: "Emphasized", icon: "add", class: "play-list-add" }, [t("summary.play.add")]);
    const footer = h("div", { slot: "footer", class: "dialog-footer" }, [addButton]);
    const dialogChildren = actions.onAdd ? [header, body, footer] : [header, body];
    const dialog = h("ui5-dialog", { class: "match-dialog play-list-dialog" }, dialogChildren);

    /**
     * Botão de Editar de um lance (só quando a lista tem edição).
     * @param {Play} play
     * @param {(play: Play) => void} onEdit
     * @returns {HTMLElement}
     */
    function editButton(play, onEdit) {
        const edit = h("ui5-button", { design: "Transparent", icon: "edit", tooltip: t("summary.play.edit"), "accessible-name": t("summary.play.edit"), class: "play-row-action" });
        edit.addEventListener("click", () => onEdit(play));
        return edit;
    }

    /**
     * Botão de Excluir de um lance (só quando a lista tem exclusão).
     * @param {Play} play
     * @param {(play: Play) => void} onDelete
     * @returns {HTMLElement}
     */
    function deleteButton(play, onDelete) {
        const remove = h("ui5-button", { design: "Transparent", icon: "delete", tooltip: t("summary.play.delete"), "accessible-name": t("summary.play.delete"), class: "play-row-action" });
        remove.addEventListener("click", () => onDelete(play));
        return remove;
    }

    /**
     * Editar e Excluir de um lance; null quando a lista é só leitura.
     * @param {Play} play
     * @returns {HTMLElement | null}
     */
    function rowActions(play) {
        const buttons = [];
        if (actions.onEdit) {
            buttons.push(editButton(play, actions.onEdit));
        }
        if (actions.onDelete) {
            buttons.push(deleteButton(play, actions.onDelete));
        }
        return buttons.length > 0 ? h("div", { class: "play-row-actions" }, buttons) : null;
    }

    /**
     * @param {Play} play
     * @param {boolean} withDate
     * @returns {HTMLElement}
     */
    function playRow(play, withDate) {
        const item = playItem(play, availableIds, actions.onOpenReplay, withDate, actions.missingVideoText ?? null);
        const rowAction = rowActions(play);
        return h("li", { class: "play-list-item" }, rowAction ? [item, rowAction] : [item]);
    }

    /**
     * Marca o modo escolhido nos botões do segmentado.
     * @returns {void}
     */
    function markMode() {
        dayItem.toggleAttribute("selected", mode === MODE_DAY);
        allItem.toggleAttribute("selected", mode === MODE_ALL);
    }

    /**
     * Área que rola: o conteúdo do diálogo (parte "content" do UI5, no shadow root).
     * @returns {Element | null}
     */
    function scrollArea() {
        return dialog.shadowRoot?.querySelector("[part~='content']") ?? null;
    }

    /**
     * Estado atual para restaurar depois.
     * @returns {PlayListState}
     */
    function state() {
        return { mode, day: dayTarget, scrollTop: scrollArea()?.scrollTop ?? 0 };
    }

    /**
     * Redesenha título, seletor, contagem e lista com os dados atuais; sem dialog aberto não faz nada.
     * @returns {void}
     */
    function render() {
        if (scope === null || !dialog.hasAttribute("open")) {
            return;
        }
        dayTarget = scope.day === ALL_DAYS ? (pinnedDay ?? latestDayOf(scope.select(allPlays))) : scope.day;
        const plays = listFor(scope, mode, allPlays, dayTarget);
        titleText.textContent = scope.title;
        dayItem.textContent = dayLabel(dayTarget);
        markMode();
        countText.textContent = t("summary.playsCount", plays.length);
        const withDate = mode === MODE_ALL;
        listSearch.setItems(plays.map((play) => ({ text: playSearchText(play), node: playRow(play, withDate) })), t("summary.play.empty"));
    }

    /**
     * Troca o modo (dia selecionado ou todos os dias) pelo segmentado.
     * @param {Event} event
     * @returns {void}
     */
    function onModeChange(event) {
        const selected = /** @type {CustomEvent<{ selectedItems: HTMLElement[] }>} */ (event).detail.selectedItems[0];
        mode = selected?.dataset.mode === MODE_ALL ? MODE_ALL : MODE_DAY;
        render();
    }

    /**
     * Adiciona um lance no dia escolhido na lista (ou em todos os dias, agora).
     * @returns {void}
     */
    function onAdd() {
        if (scope === null || !actions.onAdd) {
            return;
        }
        actions.onAdd(scope.preset, mode === MODE_DAY ? dayTarget : ALL_DAYS);
    }

    /**
     * Rola de volta à posição salva, depois que o diálogo foi desenhado.
     * @returns {void}
     */
    function restoreScroll() {
        requestAnimationFrame(() => {
            const area = scrollArea();
            if (area) {
                area.scrollTop = scrollTarget;
            }
        });
    }

    /**
     * Abre a lista do card ou da pessoa. Sem estado salvo, o modo começa em "dia selecionado" se as Estatísticas estão num
     * dia, senão em "todos". Com estado salvo (volta do vídeo), reabre no mesmo modo, dia e posição.
     * @param {PlayListScope} next
     * @param {PlayListState} [saved]
     * @returns {void}
     */
    function open(next, saved) {
        scope = next;
        mode = saved?.mode ?? (next.day === ALL_DAYS ? MODE_ALL : MODE_DAY);
        pinnedDay = saved?.day ?? null;
        scrollTarget = saved?.scrollTop ?? 0;
        openDialog(dialog);
        render();
        restoreScroll();
    }

    /**
     * Dados novos vindos da tela do resumo (lance salvo, excluído ou replay atualizado).
     * @param {Play[]} plays
     * @param {ReplaySummary[]} replays
     * @returns {void}
     */
    function setData(plays, replays) {
        allPlays = plays;
        availableIds = new Set(replays.map((replay) => replay.id));
        render();
    }

    modeSwitch.addEventListener("selection-change", onModeChange);
    addButton.addEventListener("click", onAdd);
    closeButton.addEventListener("click", () => closeDialog(dialog));
    return { element: dialog, open, setData, state, close: () => closeDialog(dialog) };
}
