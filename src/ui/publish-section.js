// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents-icons/dist/share-2.js";
import { loadPublishState } from "../core/publication.js";
import { t } from "../i18n/i18n.js";
import { emit, h } from "./dom.js";
import { formatDateTime } from "./format.js";
import { settingsCard } from "./settings-controls.js";

/** @typedef {import("../core/publication.js").PublishState} PublishState */
/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {{ element: HTMLElement, refresh: () => void }} PublishSection */

/**
 * Status do link: nada publicado ou a data da última publicação.
 * @param {PublishState} state
 * @returns {string}
 */
function statusText(state) {
    if (state.fileId === null) {
        return t("publish.statusNone");
    }
    return t("publish.statusPublished", state.publishedAt === null ? "" : formatDateTime(state.publishedAt));
}

/**
 * Card "Link público" nas Configurações: mostra o status e abre o diálogo (publicar ou ver o link).
 * Atualiza sozinho quando o diálogo publica, atualiza ou desativa o link.
 * @param {AppContext} ctx
 * @returns {PublishSection}
 */
export function createPublishSection(ctx) {
    const status = h("p", { class: "card-note" });
    const button = h("ui5-button", { design: "Emphasized", icon: "share-2", class: "publish-card-button" });
    button.addEventListener("click", () => emit(ctx.events, "publish-request", null));
    const element = settingsCard(t("settings.section.publish"), [status, button]);

    /**
     * Redesenha o status e o texto do botão conforme o link salvo.
     * @returns {void}
     */
    function refresh() {
        const state = loadPublishState();
        status.textContent = statusText(state);
        button.textContent = t(state.fileId === null ? "publish.create" : "publish.manage");
    }

    ctx.events.addEventListener("publish-changed", refresh);
    refresh();
    return { element, refresh };
}
