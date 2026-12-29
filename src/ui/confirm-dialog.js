// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Dialog.js";
import { t } from "../i18n/i18n.js";
import { h } from "./dom.js";

/**
 * @typedef {{ title: string, text: string, confirmText: string, negative?: boolean, onConfirm: () => void }} ConfirmOptions
 */

/**
 * @typedef {{ element: HTMLElement, open: (options: ConfirmOptions) => void }} ConfirmDialog
 */

/**
 * Diálogo de confirmação com Cancelar e a ação; a ação só roda ao confirmar.
 * @returns {ConfirmDialog}
 */
export function createConfirmDialog() {
    /** @type {(() => void) | null} */
    let pending = null;
    const text = h("p", { class: "confirm-text" });
    const cancelButton = h("ui5-button", { design: "Transparent" }, [t("replays.cancel")]);
    const confirmButton = h("ui5-button", { design: "Emphasized" });
    const footer = h("div", { slot: "footer", class: "dialog-footer" }, [cancelButton, confirmButton]);
    const dialog = h("ui5-dialog", { class: "confirm-dialog" }, [text, footer]);

    /**
     * @returns {void}
     */
    function close() {
        dialog.removeAttribute("open");
    }

    /**
     * @returns {void}
     */
    function cancel() {
        pending = null;
        close();
    }

    /**
     * @returns {void}
     */
    function confirm() {
        const action = pending;
        pending = null;
        close();
        action?.();
    }

    /**
     * @param {ConfirmOptions} options
     * @returns {void}
     */
    function open(options) {
        dialog.setAttribute("header-text", options.title);
        text.textContent = options.text;
        confirmButton.textContent = options.confirmText;
        confirmButton.setAttribute("design", options.negative ? "Negative" : "Emphasized");
        pending = options.onConfirm;
        dialog.setAttribute("open", "");
    }

    cancelButton.addEventListener("click", cancel);
    confirmButton.addEventListener("click", confirm);
    return { element: dialog, open };
}
