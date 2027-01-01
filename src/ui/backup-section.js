// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/CheckBox.js";
import "@ui5/webcomponents/dist/Dialog.js";
import "@ui5/webcomponents-icons/dist/download.js";
import "@ui5/webcomponents-icons/dist/upload.js";
import { applyBackup, backupFileName, buildFullBackup, buildPlaysBackup, buildSettingsBackup, describeBackup, readBackup } from "../core/backup.js";
import { relinkPlayIds } from "../core/play-edits.js";
import { listPlays } from "../core/play-store.js";
import { listReplays } from "../core/replay-store.js";
import { canShareFile, downloadBlob, shareFile } from "../core/share.js";
import { t } from "../i18n/i18n.js";
import { asUiInput, emit, h, setVisible } from "./dom.js";
import { formatBytes } from "./format.js";
import { closeDialog, openDialog, settingRow, settingsCard } from "./settings-controls.js";

/** @typedef {import("../core/backup.js").BackupContents} BackupContents */
/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {import("./confirm-dialog.js").ConfirmDialog} ConfirmDialog */
/** @typedef {{ blob: Blob, fileName: string }} ExportFile */

const IMPORT_ACCEPT = ".json,.zip,application/json,application/zip";

/**
 * Resumo da importação: se os links não couberam, avisa isso; backup sem o campo links (antigo) sem a contagem de links.
 * @param {BackupContents} contents
 * @param {{ plays: number, replays: number, links: number, linksFailed: boolean }} result
 * @returns {string}
 */
function importSummaryText(contents, result) {
    if (result.linksFailed) {
        return t("backup.links.saveError");
    }
    if (contents.links === null) {
        return t("backup.importedPlays", result.plays, result.replays);
    }
    return t("backup.importedLinks", result.plays, result.replays, result.links);
}

/**
 * Mensagem para um erro de leitura ou importação do backup.
 * @param {unknown} error
 * @returns {string}
 */
function backupErrorText(error) {
    const reason = error instanceof Error ? error.message : "";
    if (reason === "invalidBackup") {
        return t("backup.invalid");
    }
    if (reason === "unsupportedZip") {
        return t("backup.unsupportedZip");
    }
    return t("backup.error.generic");
}

/**
 * Entrega o arquivo: compartilha quando o aparelho permite; senão, ou se o compartilhamento falhar, baixa.
 * Tem que ser chamada direto no toque (sem await antes), senão o iOS não abre a folha de compartilhar.
 * @param {ExportFile} file
 * @returns {void}
 */
function deliverFile(file) {
    const copy = new File([file.blob], file.fileName, { type: file.blob.type });
    if (!canShareFile(copy)) {
        downloadBlob(copy, file.fileName);
        return;
    }
    shareFile(copy).catch(() => downloadBlob(copy, file.fileName));
}

/**
 * Exportação em duas etapas: "Exportar" gera o arquivo; quando fica pronto o botão vira "Compartilhar"
 * e o toque seguinte entrega o arquivo na hora (gesto do usuário preservado).
 * @param {AppContext} ctx
 * @param {string} startText
 * @param {() => void} onStart chamado no primeiro toque (ou depois da confirmação do backup completo)
 * @returns {{ element: HTMLElement, prepare: (produce: () => Promise<ExportFile>) => Promise<void> }}
 */
function createExportAction(ctx, startText, onStart) {
    /** @type {ExportFile | null} */
    let ready = null;
    const button = h("ui5-button", { design: "Transparent", icon: "download" }, [startText]);

    /**
     * @returns {void}
     */
    function share() {
        const file = ready;
        ready = null;
        button.textContent = startText;
        if (file !== null) {
            deliverFile(file);
        }
    }

    button.addEventListener("click", () => (ready === null ? onStart() : share()));

    /**
     * Gera o arquivo e troca o botão para "Compartilhar". Erro: volta ao início e avisa.
     * @param {() => Promise<ExportFile>} produce
     * @returns {Promise<void>}
     */
    async function prepare(produce) {
        button.textContent = t("replays.preparingArchive");
        button.setAttribute("disabled", "");
        try {
            ready = await produce();
            button.textContent = t("replays.share");
        } catch {
            ready = null;
            button.textContent = startText;
            ctx.showToast(t("backup.error.export"));
        } finally {
            button.removeAttribute("disabled");
        }
    }

    return { element: button, prepare };
}

/**
 * Arquivo de configurações (rápido, sem await: o compartilhamento sai direto no toque).
 * @param {AppContext} ctx
 * @returns {void}
 */
function exportSettings(ctx) {
    deliverFile({ blob: buildSettingsBackup(ctx.getSettings()), fileName: backupFileName("settings") });
}

/**
 * Arquivo de lances (sem vídeos), com os nomes atuais das configurações.
 * @param {AppContext} ctx
 * @returns {Promise<ExportFile>}
 */
async function playsFile(ctx) {
    return { blob: buildPlaysBackup(await listPlays(), ctx.getSettings()), fileName: backupFileName("plays") };
}

/**
 * Backup completo (ZIP com vídeos, miniaturas, lances e configurações).
 * @param {AppContext} ctx
 * @param {ReplaySummary[]} summaries
 * @returns {Promise<ExportFile>}
 */
async function fullFile(ctx, summaries) {
    const blob = await buildFullBackup(summaries, await listPlays(), ctx.getSettings());
    return { blob, fileName: backupFileName("full") };
}

/**
 * Antes do backup completo: quantos vídeos e o tamanho somado. Só ao confirmar começa a gerar.
 * @param {AppContext} ctx
 * @param {ConfirmDialog} confirm
 * @param {(summaries: ReplaySummary[]) => Promise<void>} prepareFull
 * @returns {Promise<void>}
 */
async function askFullBackup(ctx, confirm, prepareFull) {
    try {
        const summaries = await listReplays();
        const bytes = summaries.reduce((sum, replay) => sum + replay.size, 0);
        confirm.open({
            title: t("backup.fullWarning.title"),
            text: summaries.length === 0
                ? t("backup.fullWarning.none")
                : t("backup.fullWarning.text", summaries.length, formatBytes(bytes)),
            confirmText: t("backup.fullWarning.confirm"),
            onConfirm: () => void prepareFull(summaries)
        });
    } catch {
        ctx.showToast(t("backup.error.export"));
    }
}

/**
 * Diálogo de importação: mostra o que tem no arquivo, opção de trocar as configurações e Importar.
 * Usado pelo backup e pela sincronização com o Drive. onImported roda depois de uma importação concluída. Em options,
 * title troca o título (padrão: importar backup) e onClose roda uma vez quando o diálogo termina (importou, cancelou ou
 * foi fechado).
 * @param {AppContext} ctx
 * @param {() => void} [onImported]
 * @param {{ title?: string, onClose?: () => void }} [options]
 * @returns {{ element: HTMLElement, open: (contents: BackupContents) => void }}
 */
export function createImportDialog(ctx, onImported = () => undefined, options = {}) {
    /** @type {BackupContents | null} */
    let pending = null;
    const description = h("p", { class: "backup-summary" });
    const replaceCheck = h("ui5-checkbox", { text: t("backup.importReplace") });
    const addsNote = h("p", { class: "card-note" }, [t("backup.importAddsNote")]);
    const cancelButton = h("ui5-button", { design: "Transparent" }, [t("replays.cancel")]);
    const importButton = h("ui5-button", { design: "Emphasized", icon: "upload" }, [t("backup.importConfirm")]);
    const body = h("div", { class: "match-dialog-body" }, [description, replaceCheck, addsNote]);
    const footer = h("div", { slot: "footer", class: "dialog-footer" }, [cancelButton, importButton]);
    const dialog = h("ui5-dialog", { class: "match-dialog backup-import-dialog", "header-text": options.title ?? t("backup.importTitle") }, [body, footer]);

    /**
     * @param {BackupContents} contents
     * @returns {void}
     */
    function open(contents) {
        pending = contents;
        description.textContent = describeBackup(contents);
        const hasSettings = contents.settings !== null;
        setVisible(replaceCheck, hasSettings);
        asUiInput(replaceCheck).checked = hasSettings;
        openDialog(dialog);
    }

    /**
     * Importa o que está pendente. Os lances entram por id e os vídeos só se ainda não existirem.
     * @returns {Promise<void>}
     */
    async function importPending() {
        const contents = pending;
        if (contents === null) {
            return;
        }
        const replace = contents.settings !== null && asUiInput(replaceCheck).checked;
        pending = null;
        closeDialog(dialog);
        try {
            const result = await applyBackup(contents, { settings: replace, replaceLinks: replace });
            if (replace && contents.settings !== null) {
                ctx.updateSettings(contents.settings);
            }
            await relinkPlayIds(ctx.getSettings()).catch(() => undefined);
            if (result.plays + result.replays > 0) {
                emit(ctx.events, "plays-changed", null);
            }
            emit(ctx.events, "publish-changed", null);
            onImported();
            ctx.showToast(importSummaryText(contents, result));
        } catch (error) {
            ctx.showToast(backupErrorText(error));
        } finally {
            options.onClose?.();
        }
    }

    cancelButton.addEventListener("click", () => {
        pending = null;
        closeDialog(dialog);
        options.onClose?.();
    });
    dialog.addEventListener("close", () => {
        if (pending !== null) {
            pending = null;
            options.onClose?.();
        }
    });
    importButton.addEventListener("click", () => void importPending());
    return { element: dialog, open };
}

/**
 * Lê o arquivo escolhido e abre o diálogo de importação; libera o input para escolher o mesmo arquivo de novo.
 * @param {AppContext} ctx
 * @param {HTMLInputElement} input
 * @param {(contents: BackupContents) => void} onRead
 * @returns {Promise<void>}
 */
async function loadBackupFile(ctx, input, onRead) {
    const file = input.files?.[0];
    input.value = "";
    if (file === undefined) {
        return;
    }
    try {
        onRead(await readBackup(file));
    } catch (error) {
        ctx.showToast(backupErrorText(error));
    }
}

/**
 * Botão de ação simples da linha (sem preparo de arquivo).
 * @param {string} text
 * @param {string} icon
 * @param {() => void} onClick
 * @param {"Transparent" | "Emphasized"} [design]
 * @returns {HTMLElement}
 */
function actionButton(text, icon, onClick, design = "Transparent") {
    const button = h("ui5-button", { design, icon }, [text]);
    button.addEventListener("click", onClick);
    return button;
}

/**
 * Seção "Backup e outros aparelhos": exportar configurações, lances e backup completo; importar um arquivo.
 * @param {AppContext} ctx
 * @param {ConfirmDialog} confirm
 * @returns {{ element: HTMLElement }}
 */
export function createBackupSection(ctx, confirm) {
    const importDialog = createImportDialog(ctx);
    const fileInput = /** @type {HTMLInputElement} */ (h("input", { type: "file", accept: IMPORT_ACCEPT, hidden: true }));
    fileInput.addEventListener("change", () => void loadBackupFile(ctx, fileInput, importDialog.open));
    const playsAction = createExportAction(ctx, t("backup.exportJson"), () => void playsAction.prepare(() => playsFile(ctx)));
    const fullAction = createExportAction(ctx, t("backup.exportZip"), () => {
        void askFullBackup(ctx, confirm, (summaries) => fullAction.prepare(() => fullFile(ctx, summaries)));
    });
    const card = settingsCard(t("settings.section.backup"), [
        h("p", { class: "card-note" }, [t("backup.help")]),
        settingRow(t("backup.settings.label"), [actionButton(t("backup.exportJson"), "download", () => exportSettings(ctx))], t("backup.settings.help")),
        settingRow(t("backup.plays.label"), [playsAction.element], t("backup.plays.help")),
        settingRow(t("backup.full.label"), [fullAction.element], t("backup.full.help")),
        settingRow(t("backup.import.label"), [actionButton(t("backup.import.choose"), "upload", () => fileInput.click(), "Emphasized")], t("backup.import.help"))
    ]);
    return { element: h("div", { class: "dialog-host" }, [card, fileInput, importDialog.element]) };
}
