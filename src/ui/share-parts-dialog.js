// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Dialog.js";
import "@ui5/webcomponents-icons/dist/download.js";
import "@ui5/webcomponents-icons/dist/share.js";
import { loadReplayFiles } from "../core/export.js";
import { shareFiles } from "../core/share.js";
import { t } from "../i18n/i18n.js";
import { h } from "./dom.js";
import { formatBytes } from "./format.js";

/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {import("./app-context.js").AppContext} AppContext */

/**
 * @param {ReplaySummary[]} replays
 * @returns {number}
 */
function totalBytes(replays) {
    return replays.reduce((sum, replay) => sum + replay.size, 0);
}

/**
 * Diálogo "Compartilhar em partes": lê só a parte atual, envia no clique e libera antes da próxima.
 * Só uma parte fica em memória por vez; fechar o diálogo cancela tudo.
 * @param {AppContext} ctx
 * @param {{ onZip: (replays: ReplaySummary[]) => Promise<unknown>, onDone: () => void }} options
 * @returns {{
 *   element: HTMLElement,
 *   open: (replays: ReplaySummary[], parts: ReplaySummary[][]) => void,
 *   close: () => void
 * }}
 */
export function createSharePartsDialog(ctx, options) {
    /** Muda a cada abertura ou fechamento; resultados de uma sessão antiga são descartados. */
    let session = 0;
    /** @type {ReplaySummary[]} */
    let targets = [];
    /** @type {ReplaySummary[][]} */
    let parts = [];
    let index = 0;
    /** @type {File[] | null} */
    let readyFiles = null;

    const body = h("p", { class: "share-parts-body" });
    const hint = h("p", { class: "share-parts-hint" }, [t("share.parts.zipHint")]);
    const shareButton = h("ui5-button", { design: "Emphasized", icon: "share" });
    const zipButton = h("ui5-button", { design: "Transparent", icon: "download" }, [t("replays.downloadAll")]);
    const cancelButton = h("ui5-button", { design: "Transparent" }, [t("replays.cancel")]);
    const footer = h("div", { slot: "footer", class: "dialog-footer" }, [shareButton, zipButton, cancelButton]);
    const dialog = h("ui5-dialog", { class: "share-parts-dialog", "header-text": t("share.parts.title") }, [body, hint, footer]);

    /**
     * Texto e estado do botão principal: "Preparando parte N..." (desabilitado) ou "Compartilhar parte N de T".
     * @param {boolean} ready
     * @returns {void}
     */
    function setShareButton(ready) {
        shareButton.toggleAttribute("disabled", !ready);
        shareButton.textContent = ready
            ? t("share.parts.button", index + 1, parts.length)
            : t("share.parts.preparing", index + 1);
    }

    /**
     * @returns {void}
     */
    function close() {
        dialog.removeAttribute("open");
        release();
    }

    /**
     * Fechou (ou foi fechado): cancela pendências e solta as referências.
     * @returns {void}
     */
    function release() {
        if (dialog.hasAttribute("open")) {
            return;
        }
        session += 1;
        readyFiles = null;
        targets = [];
        parts = [];
        index = 0;
    }

    /**
     * Passa para a próxima parte; quando não há mais, avisa e fecha.
     * @returns {void}
     */
    function advance() {
        readyFiles = null;
        index += 1;
        if (index >= parts.length) {
            ctx.showToast(t("share.parts.done"));
            options.onDone();
            close();
            return;
        }
        prepareCurrentPart();
    }

    /**
     * Mantém a parte pronta para tentar de novo (cancelou ou falhou).
     * @param {File[]} files
     * @returns {void}
     */
    function restore(files) {
        readyFiles = files;
        setShareButton(true);
    }

    /**
     * Lê os arquivos da parte atual enquanto o botão mostra "Preparando...".
     * @returns {void}
     */
    function prepareCurrentPart() {
        const token = session;
        readyFiles = null;
        setShareButton(false);
        loadReplayFiles(parts[index]).then(
            (files) => onPartPrepared(token, files),
            () => onPrepareFailed(token)
        );
    }

    /**
     * @param {number} token
     * @param {File[]} files
     * @returns {void}
     */
    function onPartPrepared(token, files) {
        if (token !== session) {
            return;
        }
        if (files.length === 0) {
            advance();
            return;
        }
        restore(files);
    }

    /**
     * @param {number} token
     * @returns {void}
     */
    function onPrepareFailed(token) {
        if (token !== session) {
            return;
        }
        ctx.showToast(t("replays.loadError"));
        close();
    }

    /**
     * Envia a parte pronta. shareFiles é chamado direto no clique, sem await antes (gesto do iOS).
     * Cancelar (AbortError vira "cancelled" em shareFiles) mantém a mesma parte pronta.
     * @returns {void}
     */
    function shareCurrentPart() {
        const files = readyFiles;
        if (files === null) {
            return;
        }
        const token = session;
        readyFiles = null;
        setShareButton(false);
        shareFiles(files).then(
            (result) => onShareSettled(token, files, result === "shared"),
            () => onShareFailed(token, files)
        );
    }

    /**
     * @param {number} token
     * @param {File[]} files
     * @param {boolean} shared
     * @returns {void}
     */
    function onShareSettled(token, files, shared) {
        if (token !== session) {
            return;
        }
        if (shared) {
            advance();
            return;
        }
        restore(files);
    }

    /**
     * @param {number} token
     * @param {File[]} files
     * @returns {void}
     */
    function onShareFailed(token, files) {
        if (token !== session) {
            return;
        }
        ctx.showToast(t("replays.shareAllError"));
        restore(files);
    }

    /**
     * Abre o diálogo com as partes já calculadas e prepara a primeira.
     * @param {ReplaySummary[]} replays itens-alvo
     * @param {ReplaySummary[][]} planned resultado de planShareParts(replays), com mais de uma parte
     * @returns {void}
     */
    function open(replays, planned) {
        session += 1;
        targets = replays;
        parts = planned;
        index = 0;
        body.textContent = t("share.parts.body", replays.length, formatBytes(totalBytes(replays)), planned.length);
        dialog.setAttribute("open", "");
        prepareCurrentPart();
    }

    shareButton.addEventListener("click", shareCurrentPart);
    zipButton.addEventListener("click", () => void options.onZip(targets));
    cancelButton.addEventListener("click", close);
    dialog.addEventListener("close", release);

    return { element: dialog, open, close };
}
