// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Dialog.js";
import "@ui5/webcomponents-icons/dist/copy.js";
import { buildCameraReport } from "../core/camera-diagnostics.js";
import { getCameraSession } from "../core/camera-session.js";
import { t } from "../i18n/i18n.js";
import { h } from "./dom.js";
import { closeDialog, openDialog } from "./settings-controls.js";

/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {import("../core/camera-diagnostics.js").CameraReport} CameraReport */
/** @typedef {import("../core/camera-diagnostics.js").ReportRow} ReportRow */
/** @typedef {{ element: HTMLElement, open: () => void }} CameraDiagnostics */

/**
 * Linhas de um grupo. Os rótulos das linhas são nomes técnicos (da API ou das métricas do app), sem tradução;
 * só os rótulos de grupo são traduzidos.
 * @param {ReportRow[]} rows
 * @returns {string[]}
 */
function rowLines(rows) {
    return rows.map((row) => `  ${row.label}: ${row.value}`);
}

/**
 * Texto do diagnóstico com os rótulos traduzidos.
 * @param {CameraReport} report
 * @returns {string}
 */
export function formatReport(report) {
    return [
        `${t("diagnostics.label.device")}: ${report.device}`,
        `${t("diagnostics.label.userAgent")}: ${report.userAgent}`,
        `${t("diagnostics.label.engine")}: ${report.engine}`,
        `${t("diagnostics.label.zoomInUse")}: ${report.zoomInUse}`,
        "",
        `${t("diagnostics.label.requested")}:`,
        ...rowLines(report.requested),
        "",
        `${t("diagnostics.label.applied")}:`,
        ...rowLines(report.applied),
        "",
        `${t("diagnostics.label.capabilities")}:`,
        ...rowLines(report.capabilities),
        "",
        `${t("diagnostics.label.zoomStats")}:`,
        ...rowLines(report.zoomStats)
    ].join("\n");
}

/**
 * Diálogo "Diagnóstico da câmera": texto somente leitura e selecionável, com botão Copiar.
 * Sem câmera ligada, não abre e avisa.
 * @param {AppContext} ctx
 * @returns {CameraDiagnostics}
 */
export function createCameraDiagnostics(ctx) {
    const text = h("pre", { class: "diagnostics-text" });
    const copyButton = h("ui5-button", { design: "Emphasized", icon: "copy" }, [t("diagnostics.copy")]);
    const closeButton = h("ui5-button", { design: "Transparent" }, [t("shared.close")]);
    const footer = h("div", { slot: "footer", class: "dialog-footer" }, [closeButton, copyButton]);
    const dialog = h("ui5-dialog", { class: "match-dialog diagnostics-dialog", "header-text": t("diagnostics.title") }, [text, footer]);

    /**
     * @returns {void}
     */
    function open() {
        const session = getCameraSession();
        if (session === null) {
            ctx.showToast(t("diagnostics.cameraOff"));
            return;
        }
        text.textContent = formatReport(buildCameraReport(session, ctx.getSettings(), navigator));
        openDialog(dialog);
    }

    /**
     * @param {string} value
     * @returns {Promise<void>}
     */
    async function copyText(value) {
        try {
            await navigator.clipboard.writeText(value);
            ctx.showToast(t("diagnostics.copied"));
        } catch {
            ctx.showToast(t("diagnostics.copyFail"));
        }
    }

    copyButton.addEventListener("click", () => void copyText(text.textContent ?? ""));
    closeButton.addEventListener("click", () => closeDialog(dialog));
    return { element: dialog, open };
}
