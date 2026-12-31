// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Dialog.js";
import "@ui5/webcomponents/dist/Option.js";
import "@ui5/webcomponents/dist/Select.js";
import "@ui5/webcomponents-icons/dist/delete.js";
import { t } from "../i18n/i18n.js";
import { asUiInput, h, setVisible } from "./dom.js";
import { closeDialog, fieldBlock, openDialog } from "./settings-controls.js";

/** @typedef {{ value: string, label: string }} ReassignOption */
/**
 * @typedef {{ title: string, message: string, options: ReassignOption[], reassignLabel: string, deleteLabel: string }} ReassignRequest
 */
/** @typedef {{ action: "reassign", to: string } | { action: "delete" }} ReassignChoice */
/**
 * @typedef {{ element: HTMLElement, ask: (request: ReassignRequest) => Promise<ReassignChoice | null> }} PlayReassignDialog
 */

/**
 * Pergunta o que fazer com os lances de um tipo ou jogador que vai ser excluído: mudar para outro (quando há outro) ou
 * apagar os lances. Cancelar, Esc ou fechar devolvem null.
 * @returns {PlayReassignDialog}
 */
export function createPlayReassignDialog() {
    /** @type {((choice: ReassignChoice | null) => void) | null} */
    let settle = null;
    const text = h("p", { class: "confirm-text" });
    const select = h("ui5-select", { "accessible-name": t("reassign.moveTo") });
    const selectBlock = fieldBlock(t("reassign.moveTo"), select);
    const cancelButton = h("ui5-button", { design: "Transparent" }, [t("replays.cancel")]);
    const deleteButton = h("ui5-button", { design: "Transparent", icon: "delete" });
    const moveButton = h("ui5-button", { design: "Emphasized" });
    const footer = h("div", { slot: "footer", class: "dialog-footer" }, [cancelButton, deleteButton, moveButton]);
    const dialog = h("ui5-dialog", { class: "confirm-dialog play-reassign-dialog" }, [text, selectBlock, footer]);

    /**
     * @param {ReassignChoice | null} choice
     * @returns {void}
     */
    function finish(choice) {
        const resolve = settle;
        settle = null;
        closeDialog(dialog);
        resolve?.(choice);
    }

    /**
     * @param {ReassignOption[]} options
     * @returns {void}
     */
    function renderOptions(options) {
        const items = options.map((option) => h("ui5-option", { value: option.value }, [option.label]));
        select.replaceChildren(...items);
        asUiInput(select).value = options[0]?.value ?? "";
    }

    /**
     * @param {ReassignRequest} request
     * @returns {Promise<ReassignChoice | null>}
     */
    function ask(request) {
        settle?.(null);
        const hasOptions = request.options.length > 0;
        text.textContent = request.message;
        dialog.setAttribute("header-text", request.title);
        renderOptions(request.options);
        setVisible(selectBlock, hasOptions);
        setVisible(moveButton, hasOptions);
        moveButton.textContent = request.reassignLabel;
        deleteButton.textContent = request.deleteLabel;
        return new Promise((resolve) => {
            settle = resolve;
            openDialog(dialog);
        });
    }

    cancelButton.addEventListener("click", () => finish(null));
    deleteButton.addEventListener("click", () => finish({ action: "delete" }));
    moveButton.addEventListener("click", () => finish({ action: "reassign", to: String(asUiInput(select).value) }));
    dialog.addEventListener("close", () => finish(null));
    return { element: dialog, ask };
}
