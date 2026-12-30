// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents-icons/dist/share-2.js";
import { loadLinks } from "../core/publication.js";
import { t } from "../i18n/i18n.js";
import { emit, h } from "./dom.js";
import { settingsCard } from "./settings-controls.js";

/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {{ element: HTMLElement, refresh: () => void }} PublishSection */

/**
 * Status dos links publicados: nenhum, um ou vários.
 * @param {number} count
 * @returns {string}
 */
function statusText(count) {
    if (count === 0) {
        return t("publish.statusNone");
    }
    return count === 1 ? t("publish.statusOne") : t("publish.statusCount", count);
}

/**
 * Card "Link público" nas Configurações: quantos links estão publicados e o botão que abre o diálogo.
 * Atualiza sozinho quando o diálogo muda algum link.
 * @param {AppContext} ctx
 * @returns {PublishSection}
 */
export function createPublishSection(ctx) {
    const status = h("p", { class: "card-note" });
    const button = h("ui5-button", { design: "Emphasized", icon: "share-2", class: "publish-card-button" });
    button.addEventListener("click", () => emit(ctx.events, "publish-request", null));
    const element = settingsCard(t("settings.section.publish"), [status, button]);

    /**
     * Redesenha o status e o texto do botão conforme os links salvos.
     * @returns {void}
     */
    function refresh() {
        const links = loadLinks();
        const published = links.filter((link) => link.fileId !== null).length;
        status.textContent = statusText(published);
        button.textContent = t(links.length === 0 ? "publish.create" : "publish.manage");
    }

    ctx.events.addEventListener("publish-changed", refresh);
    refresh();
    return { element, refresh };
}
