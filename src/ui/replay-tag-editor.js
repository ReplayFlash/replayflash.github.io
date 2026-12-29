// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/ComboBox.js";
import "@ui5/webcomponents/dist/ComboBoxItem.js";
import "@ui5/webcomponents/dist/Dialog.js";
import "@ui5/webcomponents/dist/Option.js";
import "@ui5/webcomponents/dist/Select.js";
import "@ui5/webcomponents/dist/TextArea.js";
import { SPORT_ACTIONS, SPORTS_WITH_ASSIST } from "../config/constants.js";
import { actionLabel } from "../core/action-labels.js";
import { activePlayers } from "../core/settings.js";
import { updateReplayTag } from "../core/replay-store.js";
import { t } from "../i18n/i18n.js";
import { asUiInput, emit, h, setVisible } from "./dom.js";

/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {import("../core/replay-store.js").ReplayTag} ReplayTag */
/** @typedef {import("../core/settings.js").Settings} Settings */
/** @typedef {import("./app-context.js").AppContext} AppContext */

const NOTE_PREVIEW_MAX = 40;
/** @type {ReplayTag} */
const EMPTY_TAG = { action: "", player: "", assist: "", note: "" };

/**
 * @param {string} text
 * @param {number} max
 * @returns {string}
 */
function truncate(text, max) {
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * Linha curta do card: "Gol — João". Sem ação nem jogador, mostra a observação truncada; sem anotação, vazio.
 * @param {ReplayTag | null} tag
 * @returns {string}
 */
export function tagSummaryText(tag) {
    if (tag === null) {
        return "";
    }
    const parts = [tag.action ? actionLabel(tag.action) : "", tag.player].filter((part) => part.length > 0);
    return parts.length > 0 ? parts.join(" — ") : truncate(tag.note, NOTE_PREVIEW_MAX);
}

/**
 * Remove espaços, vazios e repetidos, mantendo a ordem.
 * @param {string[]} names
 * @returns {string[]}
 */
function uniqueNames(names) {
    /** @type {string[]} */
    const unique = [];
    for (const name of names) {
        const trimmed = name.trim();
        if (trimmed.length > 0 && !unique.includes(trimmed)) {
            unique.push(trimmed);
        }
    }
    return unique;
}

/**
 * Nomes para os combobox: jogadores ativos primeiro, depois os demais cadastrados e por fim os já usados em anotações.
 * @param {Settings} settings
 * @param {ReplaySummary[]} replays
 * @returns {string[]}
 */
export function suggestedNames(settings, replays) {
    const inactive = settings.players.filter((player) => !player.active).map((player) => player.name);
    const used = replays.flatMap((replay) => (replay.tag === null ? [] : [replay.tag.player, replay.tag.assist]));
    return uniqueNames([...activePlayers(settings), ...inactive, ...used]);
}

/**
 * Tipos de lance do esporte; a anotação atual entra no fim se não estiver na lista, para não se perder.
 * @param {Settings["sport"]} sport
 * @param {string} current
 * @returns {string[]}
 */
function actionChoices(sport, current) {
    const actions = [...SPORT_ACTIONS[sport]];
    if (current && !actions.includes(current)) {
        actions.push(current);
    }
    return actions;
}

/**
 * Opções do select: primeiro "Sem anotação", depois os tipos de lance.
 * @param {HTMLElement} select
 * @param {string[]} actions
 * @param {string} current
 * @returns {void}
 */
function renderActionOptions(select, actions, current) {
    const none = h("ui5-option", { value: "", selected: current === "" }, [t("tag.none")]);
    const options = actions.map((action) => h("ui5-option", { value: action, selected: action === current }, [actionLabel(action)]));
    select.replaceChildren(none, ...options);
}

/**
 * Preenche as sugestões do combobox e define o texto digitado.
 * @param {HTMLElement} combo
 * @param {string[]} names
 * @param {string} value
 * @returns {void}
 */
function fillCombo(combo, names, value) {
    combo.replaceChildren(...names.map((name) => h("ui5-cb-item", { text: name })));
    asUiInput(combo).value = value;
}

/**
 * @param {HTMLElement} element
 * @returns {string}
 */
function textOf(element) {
    return String(asUiInput(element).value ?? "");
}

/**
 * Rótulo visível acima do campo (o nome acessível fica no próprio componente).
 * @param {string} labelText
 * @param {HTMLElement} control
 * @returns {HTMLElement}
 */
function field(labelText, control) {
    return h("div", { class: "tag-editor-field" }, [h("span", { class: "tag-editor-label", "aria-hidden": "true" }, [labelText]), control]);
}

/**
 * Diálogo de anotação do lance: tipo, jogador, assistência e observação.
 * Salvar (ou limpar) grava no armazenamento e emite "replay-updated" com o resumo novo.
 * @param {AppContext} ctx
 * @returns {{ element: HTMLElement, open: (replay: ReplaySummary, names: string[]) => void, close: () => void }}
 */
export function createTagEditor(ctx) {
    /** @type {ReplaySummary | null} */
    let current = null;
    let selectedAction = "";
    let assistEnabled = false;
    let busy = false;

    const actionSelect = h("ui5-select", { "accessible-name": t("tag.action") });
    const playerInput = h("ui5-combobox", { "accessible-name": t("tag.player") });
    const assistInput = h("ui5-combobox", { "accessible-name": t("tag.assist") });
    const assistRow = field(t("tag.assist"), assistInput);
    const noteInput = h("ui5-textarea", { "accessible-name": t("tag.note"), rows: 3 });
    const saveButton = h("ui5-button", { design: "Emphasized" }, [t("tag.save")]);
    const clearButton = h("ui5-button", { design: "Transparent" }, [t("tag.clear")]);
    const cancelButton = h("ui5-button", { design: "Transparent" }, [t("replays.cancel")]);
    const body = h("div", { class: "tag-editor-body" }, [
        field(t("tag.action"), actionSelect),
        field(t("tag.player"), playerInput),
        assistRow,
        field(t("tag.note"), noteInput)
    ]);
    const footer = h("div", { slot: "footer", class: "dialog-footer" }, [saveButton, clearButton, cancelButton]);
    const dialog = h("ui5-dialog", { class: "tag-editor", "header-text": t("tag.edit") }, [body, footer]);

    /**
     * @returns {ReplayTag}
     */
    function readTag() {
        return {
            action: selectedAction,
            player: textOf(playerInput),
            assist: assistEnabled ? textOf(assistInput) : "",
            note: textOf(noteInput)
        };
    }

    /**
     * @returns {void}
     */
    function close() {
        dialog.removeAttribute("open");
    }

    /**
     * Grava a anotação (ou remove, com null) e avisa as outras partes por "replay-updated".
     * @param {ReplayTag | null} tag
     * @returns {Promise<void>}
     */
    async function persist(tag) {
        if (current === null || busy) {
            return;
        }
        const id = current.id;
        busy = true;
        try {
            const summary = await updateReplayTag(id, tag);
            close();
            emit(ctx.events, "replay-updated", summary);
        } catch {
            ctx.showToast(t("tag.saveError"));
        } finally {
            busy = false;
        }
    }

    /**
     * Abre o editor preenchido com a anotação atual do replay.
     * @param {ReplaySummary} replay
     * @param {string[]} names sugestões para jogador e assistência
     * @returns {void}
     */
    function open(replay, names) {
        current = replay;
        const tag = replay.tag ?? EMPTY_TAG;
        const { sport } = ctx.getSettings();
        selectedAction = tag.action;
        assistEnabled = SPORTS_WITH_ASSIST.includes(sport) || tag.assist !== "";
        renderActionOptions(actionSelect, actionChoices(sport, tag.action), tag.action);
        fillCombo(playerInput, names, tag.player);
        fillCombo(assistInput, names, tag.assist);
        setVisible(assistRow, assistEnabled);
        asUiInput(noteInput).value = tag.note;
        dialog.setAttribute("open", "");
    }

    actionSelect.addEventListener("change", (event) => {
        const { selectedOption } = /** @type {CustomEvent<{ selectedOption: HTMLElement }>} */ (event).detail;
        selectedAction = selectedOption.getAttribute("value") ?? "";
    });
    saveButton.addEventListener("click", () => void persist(readTag()));
    clearButton.addEventListener("click", () => void persist(null));
    cancelButton.addEventListener("click", close);
    dialog.addEventListener("close", () => {
        if (!dialog.hasAttribute("open")) {
            current = null;
        }
    });

    return { element: dialog, open, close };
}
