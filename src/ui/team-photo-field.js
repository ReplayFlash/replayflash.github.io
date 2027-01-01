// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Input.js";
import "@ui5/webcomponents-icons/dist/add-photo.js";
import "@ui5/webcomponents-icons/dist/chain-link.js";
import "@ui5/webcomponents-icons/dist/delete.js";
import { isValidPhotoUrl, resizePlayerPhoto, resizeTeamPhoto } from "../core/team-photo.js";
import { t } from "../i18n/i18n.js";
import { asUiInput, h, setVisible } from "./dom.js";
import { personAvatar, teamBadge } from "./team-badge.js";

/** @typedef {"team" | "player"} PhotoKind */

const PREVIEW_SIZE = 72;
const LOAD_TIMEOUT_MS = 10000;
const TITLE_KEYS = Object.freeze({ team: "team.photo.title", player: "team.player.photo" });

/**
 * Carrega a imagem do link; resolve quando o navegador consegue abri-la.
 * @param {string} url
 * @returns {Promise<void>}
 */
function loadImage(url) {
    return new Promise((resolve, reject) => {
        const image = new Image();
        const timer = setTimeout(() => reject(new Error("image-timeout")), LOAD_TIMEOUT_MS);
        image.referrerPolicy = "no-referrer";
        image.onload = () => {
            clearTimeout(timer);
            resolve();
        };
        image.onerror = () => {
            clearTimeout(timer);
            reject(new Error("image-load"));
        };
        image.src = url;
    });
}

/**
 * Bloco "Foto do time" (ou "Foto do jogador") do editor: pré-visualização, escolher arquivo, colar link ou remover.
 * A foto escolhida é reduzida no aparelho; o link é guardado como texto (não pesa no aparelho).
 * @param {(message: string) => void} onError mostra o aviso ao usuário
 * @param {PhotoKind} [kind] "team" (padrão) ou "player": texto do bloco, prévia (escudo ou avatar) e redução
 * @returns {{ element: HTMLElement, show: (name: string, photo: string) => void, setName: (name: string) => void, photo: () => string }}
 */
export function createTeamPhotoField(onError, kind = "team") {
    let name = "";
    let photo = "";
    const resize = kind === "player" ? resizePlayerPhoto : resizeTeamPhoto;
    const preview = h("div", { class: "team-photo-preview" });
    const fileInput = /** @type {HTMLInputElement} */ (h("input", { type: "file", accept: "image/*", class: "visually-hidden", tabindex: "-1", "aria-hidden": "true" }));
    const chooseButton = h("ui5-button", { icon: "add-photo" }, [t("team.photo.choose")]);
    const linkButton = h("ui5-button", { design: "Transparent", icon: "chain-link" }, [t("team.photo.pasteLink")]);
    const removeButton = h("ui5-button", { design: "Transparent", icon: "delete" }, [t("team.photo.remove")]);
    const linkInput = h("ui5-input", { placeholder: "https://", "accessible-name": t("team.photo.pasteLink") });
    const useLinkButton = h("ui5-button", { design: "Emphasized" }, [t("team.photo.useLink")]);
    const linkRow = h("div", { class: "action-row is-hidden" }, [linkInput, useLinkButton]);
    const element = h("div", { class: "match-field team-photo-field" }, [
        h("span", { class: "setting-label" }, [t(TITLE_KEYS[kind])]),
        h("div", { class: "team-photo-row" }, [
            preview,
            h("div", { class: "action-row" }, [chooseButton, linkButton, removeButton])
        ]),
        h("p", { class: "card-note" }, [t("team.photo.help")]),
        linkRow,
        fileInput
    ]);

    /**
     * Escudo do time ou avatar do jogador, conforme o tipo do bloco.
     * @returns {HTMLElement}
     */
    function badge() {
        return kind === "player" ? personAvatar(name, photo, PREVIEW_SIZE) : teamBadge({ name, photo }, PREVIEW_SIZE);
    }

    /**
     * Desenha a pré-visualização e ajusta o botão de remover.
     * @returns {void}
     */
    function render() {
        preview.replaceChildren(badge());
        removeButton.toggleAttribute("disabled", photo === "");
    }

    /**
     * @param {string} value
     * @returns {void}
     */
    function setPhoto(value) {
        photo = value;
        setVisible(linkRow, false);
        render();
    }

    /**
     * Lê o arquivo escolhido e reduz a foto; libera o input para escolher o mesmo arquivo de novo.
     * @returns {Promise<void>}
     */
    async function loadFile() {
        const file = fileInput.files?.[0];
        fileInput.value = "";
        if (file === undefined) {
            return;
        }
        try {
            setPhoto(await resize(file));
        } catch {
            onError(t("team.photo.error"));
        }
    }

    /**
     * Confere o link e só aceita se a imagem abrir de verdade.
     * @returns {Promise<void>}
     */
    async function useLink() {
        const url = String(asUiInput(linkInput).value).trim();
        if (!isValidPhotoUrl(url)) {
            onError(t("team.photo.linkError"));
            return;
        }
        try {
            await loadImage(url);
            setPhoto(url);
        } catch {
            onError(t("team.photo.linkError"));
        }
    }

    chooseButton.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", () => void loadFile());
    linkButton.addEventListener("click", () => setVisible(linkRow, linkRow.classList.contains("is-hidden")));
    useLinkButton.addEventListener("click", () => void useLink());
    removeButton.addEventListener("click", () => setPhoto(""));

    return {
        element,
        show: (value, currentPhoto) => {
            name = value;
            asUiInput(linkInput).value = "";
            setVisible(linkRow, false);
            setPhoto(currentPhoto);
        },
        setName: (value) => {
            name = value;
            render();
        },
        photo: () => photo
    };
}
