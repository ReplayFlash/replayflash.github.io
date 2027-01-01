// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Dialog.js";
import "@ui5/webcomponents/dist/Input.js";
import { PLAYER_NAME_MAX } from "../config/constants.js";
import { cleanName } from "../core/player-list.js";
import { t } from "../i18n/i18n.js";
import { asUiInput, h, setVisible } from "./dom.js";
import { createTeamPhotoField } from "./team-photo-field.js";
import { closeDialog, fieldBlock, openDialog } from "./settings-controls.js";

/** @typedef {(name: string) => string} NameCheck */
/** @typedef {{ name: string, photo: string }} PlayerEdit */
/**
 * @typedef {{ element: HTMLElement, ask: (current: PlayerEdit, validate: NameCheck) => Promise<PlayerEdit | null> }} PlayerEditDialog
 */

/**
 * Editar jogador: nome e foto. validate recebe o nome já limpo (cleanName) e devolve "" ou o texto do erro, que aparece
 * embaixo do campo com value-state Negative. Salvar ou Enter confirmam; Cancelar, Esc ou fechar devolvem null.
 * onError mostra o aviso da foto (imagem que não abre, arquivo que não serve).
 * @param {(message: string) => void} onError
 * @returns {PlayerEditDialog}
 */
export function createPlayerEditDialog(onError) {
    /** @type {((edit: PlayerEdit | null) => void) | null} */
    let settle = null;
    /** @type {NameCheck} */
    let check = () => "";
    const placeholder = t("settings.players.placeholder");
    const input = h("ui5-input", { maxlength: PLAYER_NAME_MAX, placeholder, "accessible-name": placeholder });
    const error = h("p", { class: "tag-editor-help", "aria-live": "assertive" });
    const photoField = createTeamPhotoField(onError, "player");
    const cancelButton = h("ui5-button", { design: "Transparent" }, [t("replays.cancel")]);
    const saveButton = h("ui5-button", { design: "Emphasized" }, [t("dialog.save")]);
    const footer = h("div", { slot: "footer", class: "dialog-footer" }, [cancelButton, saveButton]);
    const body = h("div", { class: "match-dialog-body" }, [
        fieldBlock(placeholder, input, t("team.player.renameHelp")),
        error,
        photoField.element
    ]);
    const dialog = h("ui5-dialog", { class: "confirm-dialog player-edit-dialog", "header-text": t("team.player.editTitle") }, [body, footer]);

    /**
     * Mostra o erro embaixo do campo (com value-state Negative) ou limpa o erro quando message é "".
     * @param {string} message
     * @returns {void}
     */
    function showError(message) {
        error.textContent = message;
        error.classList.toggle("is-negative", message !== "");
        setVisible(error, message !== "");
        input.setAttribute("value-state", message === "" ? "None" : "Negative");
    }

    /**
     * @param {PlayerEdit | null} edit
     * @returns {void}
     */
    function finish(edit) {
        const resolve = settle;
        settle = null;
        closeDialog(dialog);
        resolve?.(edit);
    }

    /**
     * Confirma o nome e a foto; com problema no nome, mostra o erro e continua aberto.
     * @returns {void}
     */
    function confirm() {
        const name = cleanName(String(asUiInput(input).value));
        const problem = check(name);
        if (problem !== "") {
            showError(problem);
            return;
        }
        finish({ name, photo: photoField.photo() });
    }

    /**
     * @param {PlayerEdit} current nome e foto atuais, já preenchidos no bloco
     * @param {NameCheck} validate
     * @returns {Promise<PlayerEdit | null>}
     */
    function ask(current, validate) {
        settle?.(null);
        check = validate;
        asUiInput(input).value = current.name;
        photoField.show(current.name, current.photo);
        showError("");
        return new Promise((resolve) => {
            settle = resolve;
            openDialog(dialog);
        });
    }

    cancelButton.addEventListener("click", () => finish(null));
    saveButton.addEventListener("click", confirm);
    input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
            confirm();
        }
    });
    input.addEventListener("input", () => {
        showError("");
        photoField.setName(String(asUiInput(input).value).trim());
    });
    dialog.addEventListener("close", () => finish(null));
    return { element: dialog, ask };
}
