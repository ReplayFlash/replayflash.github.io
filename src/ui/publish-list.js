// @ts-check

import { sharedLink } from "../core/publication.js";
import { t } from "../i18n/i18n.js";
import { h } from "./dom.js";
import { actionButton, hintNote, privacyNote } from "./publish-controls.js";
import { filterText, linkStatus, linkTitle } from "./publish-format.js";

/** @typedef {import("../core/publication.js").PublishedLink} PublishedLink */
/** @typedef {import("../core/settings.js").Team} Team */

/**
 * Ações da lista; o diálogo decide como cada uma roda (login, confirmação, toasts).
 * @typedef {{
 *   publish: (link: PublishedLink) => void,
 *   edit: (link: PublishedLink) => void,
 *   deleteDraft: (link: PublishedLink) => void,
 *   stop: (link: PublishedLink) => void,
 *   share: (url: string) => void,
 *   copy: (url: string) => void,
 *   open: (url: string) => void,
 *   addLink: () => void,
 *   updateAll: () => void,
 *   signOut: () => void
 * }} ListActions
 */

/**
 * O que a lista mostra: links, times (para o resumo do filtro), o link a destacar e se há conta Google.
 * @typedef {{ links: PublishedLink[], teams: Team[], highlightId: string | null, hasToken: boolean, actions: ListActions }} ListView
 */

/**
 * Botões de um rascunho: publicar, editar e excluir.
 * @param {PublishedLink} link
 * @param {ListActions} actions
 * @returns {HTMLElement[]}
 */
function draftButtons(link, actions) {
    return [
        actionButton("upload", t("publish.publish"), () => actions.publish(link)),
        actionButton("edit", t("publish.edit"), () => actions.edit(link), "Default"),
        actionButton("delete", t("publish.delete"), () => actions.deleteDraft(link), "Negative")
    ];
}

/**
 * Botões de um link publicado: compartilhar, copiar, abrir, atualizar, editar e parar.
 * @param {PublishedLink} link
 * @param {string} url
 * @param {ListActions} actions
 * @returns {HTMLElement[]}
 */
function publishedButtons(link, url, actions) {
    return [
        actionButton("share-2", t("publish.share"), () => actions.share(url)),
        actionButton("copy", t("publish.copy"), () => actions.copy(url), "Default"),
        actionButton("chain-link", t("publish.open"), () => actions.open(url), "Default"),
        actionButton("refresh", t("publish.updateShort"), () => actions.publish(link), "Default"),
        actionButton("edit", t("publish.edit"), () => actions.edit(link), "Default"),
        actionButton("delete", t("publish.stopShort"), () => actions.stop(link), "Negative")
    ];
}

/**
 * Card de um link: nome, filtro, status e botões.
 * @param {PublishedLink} link
 * @param {ListView} view
 * @returns {HTMLElement}
 */
function linkCard(link, view) {
    const buttons = link.fileId === null
        ? draftButtons(link, view.actions)
        : publishedButtons(link, sharedLink(link.fileId), view.actions);
    const cardClass = link.id === view.highlightId ? "publish-card publish-card-highlight" : "publish-card";
    return h("section", { class: cardClass }, [
        h("p", { class: "publish-card-name" }, [linkTitle(link)]),
        hintNote(filterText(link.filter, view.teams)),
        hintNote(linkStatus(link)),
        h("div", { class: "publish-grid" }, buttons)
    ]);
}

/**
 * Sair da conta Google (só com sessão).
 * @param {() => void} onSignOut
 * @returns {HTMLElement[]}
 */
function signOutRow(onSignOut) {
    const button = actionButton("log", t("publish.signOut"), onSignOut, "Transparent");
    return [h("div", { class: "publish-actions publish-danger" }, [button])];
}

/**
 * Conteúdo da lista: intro, cards, novo link, atualizar todos e avisos.
 * @param {ListView} view
 * @returns {HTMLElement[]}
 */
export function listNodes(view) {
    const published = view.links.filter((link) => link.fileId !== null).length;
    const nodes = [h("p", { class: "publish-text" }, [t("publish.intro")])];
    if (!view.hasToken) {
        nodes.push(hintNote(t("publish.loginHint")));
    }
    if (view.links.length === 0) {
        nodes.push(hintNote(t("publish.linkEmpty")));
    }
    nodes.push(...view.links.map((link) => linkCard(link, view)));
    nodes.push(actionButton("add", t("publish.addLink"), view.actions.addLink));
    if (published >= 2) {
        nodes.push(actionButton("refresh", t("publish.updateAll"), view.actions.updateAll, "Default"));
    }
    nodes.push(hintNote(t("publish.manualNote")), privacyNote());
    if (view.hasToken) {
        nodes.push(...signOutRow(view.actions.signOut));
    }
    return nodes;
}
