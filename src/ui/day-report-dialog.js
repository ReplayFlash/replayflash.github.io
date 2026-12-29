// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Dialog.js";
import "@ui5/webcomponents-icons/dist/copy.js";
import "@ui5/webcomponents-icons/dist/download.js";
import "@ui5/webcomponents-icons/dist/share.js";
import { buildCsv, buildDaySummaryText } from "../core/match-report.js";
import { downloadBlob } from "../core/share.js";
import { t } from "../i18n/i18n.js";
import { h, setVisible } from "./dom.js";

/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {{ day: string, replays: ReplaySummary[] }} DayReport */

/**
 * Seleciona o texto do resumo para o usuário copiar na mão (fallback quando o clipboard não funciona).
 * @param {HTMLElement} element
 * @returns {void}
 */
function selectText(element) {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
}

/**
 * Diálogo do resumo de um dia: texto para WhatsApp, copiar, planilha CSV e ZIP do dia.
 * @param {AppContext} ctx
 * @param {{ onZip: (replays: ReplaySummary[]) => Promise<unknown> }} options onZip baixa o ZIP dos replays informados
 * @returns {{ element: HTMLElement, open: (day: string, replays: ReplaySummary[]) => void, close: () => void }}
 */
export function createDayReportDialog(ctx, options) {
    /** @type {DayReport | null} */
    let report = null;

    const reportText = h("pre", { class: "day-report-text" });
    const copyButton = h("ui5-button", { design: "Emphasized", icon: "copy" }, [t("report.copy")]);
    const shareButton = h("ui5-button", { design: "Transparent", icon: "share" }, [t("report.shareText")]);
    const csvButton = h("ui5-button", { design: "Transparent", icon: "download" }, [t("report.csv")]);
    const zipButton = h("ui5-button", { design: "Transparent", icon: "download" }, [t("report.zip")]);
    const closeButton = h("ui5-button", { design: "Transparent" }, [t("replays.close")]);
    setVisible(shareButton, typeof navigator.share === "function");
    const actions = h("div", { class: "day-report-actions" }, [copyButton, shareButton, csvButton, zipButton]);
    const footer = h("div", { slot: "footer", class: "dialog-footer" }, [closeButton]);
    const dialog = h("ui5-dialog", { class: "day-report-dialog", "header-text": t("report.title") }, [reportText, actions, footer]);

    /**
     * Copia o texto; sem permissão ou sem clipboard, seleciona o texto para copiar na mão.
     * @returns {Promise<void>}
     */
    async function copyReport() {
        try {
            await navigator.clipboard.writeText(reportText.textContent ?? "");
            ctx.showToast(t("report.copied"));
        } catch {
            selectText(reportText);
        }
    }

    /**
     * Chama navigator.share direto no clique, sem await antes (gesto do usuário).
     * @returns {void}
     */
    function shareText() {
        navigator.share({ text: reportText.textContent ?? "" }).catch((error) => {
            if (!(error instanceof DOMException && error.name === "AbortError")) {
                ctx.showToast(t("replays.shareError"));
            }
        });
    }

    /**
     * @returns {void}
     */
    function downloadCsv() {
        if (report === null) {
            return;
        }
        const blob = new Blob([buildCsv(report.replays)], { type: "text/csv;charset=utf-8" });
        downloadBlob(blob, `lances-${report.day}.csv`);
    }

    /**
     * @returns {void}
     */
    function downloadZip() {
        if (report !== null) {
            void options.onZip(report.replays);
        }
    }

    /**
     * Abre o resumo do dia com os replays informados.
     * @param {string} day AAAA-MM-DD
     * @param {ReplaySummary[]} replays replays desse dia
     * @returns {void}
     */
    function open(day, replays) {
        report = { day, replays };
        reportText.textContent = buildDaySummaryText(day, replays);
        dialog.setAttribute("open", "");
    }

    /**
     * @returns {void}
     */
    function close() {
        dialog.removeAttribute("open");
    }

    copyButton.addEventListener("click", () => void copyReport());
    shareButton.addEventListener("click", shareText);
    csvButton.addEventListener("click", downloadCsv);
    zipButton.addEventListener("click", downloadZip);
    closeButton.addEventListener("click", close);
    dialog.addEventListener("close", () => {
        if (!dialog.hasAttribute("open")) {
            report = null;
            reportText.textContent = "";
        }
    });

    return { element: dialog, open, close };
}
