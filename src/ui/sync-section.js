// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents-icons/dist/download.js";
import "@ui5/webcomponents-icons/dist/upload.js";
import { readBackup } from "../core/backup.js";
import { DriveError } from "../core/drive.js";
import { clearAccessToken, getAccessToken, isSyncAction, startGoogleLogin } from "../core/google-auth.js";
import { listPlays } from "../core/play-store.js";
import { listReplays } from "../core/replay-store.js";
import { downloadSync, findSyncFile, loadSyncState, markDownloaded, markUploaded, uploadSync } from "../core/sync.js";
import { t } from "../i18n/i18n.js";
import { h } from "./dom.js";
import { createImportDialog } from "./backup-section.js";
import { formatDateTime } from "./format.js";
import { settingsCard } from "./settings-controls.js";

/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {import("./confirm-dialog.js").ConfirmDialog} ConfirmDialog */
/** @typedef {import("../core/google-auth.js").AuthAction} AuthAction */
/** @typedef {import("../core/sync.js").SyncFile} SyncFile */
/** @typedef {import("../core/sync.js").SyncState} SyncState */
/** @typedef {"syncUpload" | "syncDownload"} SyncAction */

const RETURN_HASH = "#/settings";

/**
 * Linha de status: o evento mais recente deste aparelho (envio ou trazido do Drive).
 * @param {SyncState} state
 * @returns {string}
 */
function statusText(state) {
    const { uploadedAt, downloadedAt } = state;
    if (uploadedAt !== null && (downloadedAt === null || uploadedAt >= downloadedAt)) {
        return t("sync.status.uploaded", formatDateTime(uploadedAt));
    }
    if (downloadedAt !== null) {
        return t("sync.status.downloaded", formatDateTime(downloadedAt));
    }
    return t("sync.status.never");
}

/**
 * Aviso para um erro de sincronização. Sessão vencida limpa o token, então o próximo toque pede login.
 * @param {unknown} error
 * @returns {string}
 */
function syncErrorText(error) {
    const code = error instanceof DriveError ? error.code : "failed";
    if (code === "unauthorized") {
        clearAccessToken();
        return t("publish.sessionExpired");
    }
    if (code === "network") {
        return t("publish.offline");
    }
    return t("sync.error");
}

/**
 * Pede confirmação antes de substituir só quando o Drive tem uma cópia mais nova que o último envio deste aparelho
 * (ou quando este aparelho nunca enviou).
 * @param {SyncFile} remote
 * @param {SyncState} state
 * @returns {boolean}
 */
function needsOverwriteConfirm(remote, state) {
    return state.uploadedAt === null || remote.modifiedAt > state.uploadedAt;
}

/**
 * Card "Sincronizar com o Google Drive" nas Configurações: envia ou traz configurações, lances e vídeos do YouTube.
 * Volta do login (evento "sync-resume") roda a ação que ficou pendente.
 * @param {AppContext} ctx
 * @param {ConfirmDialog} confirm
 * @returns {{ element: HTMLElement }}
 */
export function createSyncSection(ctx, confirm) {
    let busy = false;
    let waiting = false;
    const status = h("p", { class: "card-note" });
    const uploadButton = h("ui5-button", { design: "Emphasized", icon: "upload" }, [t("sync.upload")]);
    const downloadButton = h("ui5-button", { design: "Transparent", icon: "download" }, [t("sync.download")]);
    const importDialog = createImportDialog(ctx, () => {
        markDownloaded();
        refresh();
    }, { title: t("sync.importTitle"), onClose: endWait });

    /**
     * @returns {void}
     */
    function refresh() {
        status.textContent = statusText(loadSyncState());
    }

    /**
     * Trava os botões enquanto trabalha.
     * @param {boolean} value
     * @returns {void}
     */
    function setBusy(value) {
        busy = value;
        for (const button of [uploadButton, downloadButton]) {
            if (value) {
                button.setAttribute("disabled", "");
            } else {
                button.removeAttribute("disabled");
            }
        }
    }

    /**
     * Libera os botões quando o diálogo que os travou (substituir ou trazer) termina.
     * @returns {void}
     */
    function endWait() {
        waiting = false;
        setBusy(false);
    }

    /**
     * Roda uma tarefa com os botões travados; erro vira aviso. Se a tarefa abre um diálogo, os botões seguem travados
     * até o diálogo terminar (endWait).
     * @param {() => Promise<void>} task
     * @returns {Promise<void>}
     */
    async function runTask(task) {
        if (busy) {
            return;
        }
        setBusy(true);
        try {
            await task();
        } catch (error) {
            ctx.showToast(syncErrorText(error));
        } finally {
            if (!waiting) {
                setBusy(false);
            }
        }
    }

    /**
     * @param {string} token
     * @param {string | null} existingId
     * @returns {Promise<void>}
     */
    async function sendUpload(token, existingId) {
        const [summaries, plays] = await Promise.all([listReplays(), listPlays()]);
        await uploadSync(token, { summaries, plays, settings: ctx.getSettings() }, existingId);
        markUploaded();
        refresh();
        ctx.showToast(t("sync.uploaded"));
    }

    /**
     * Envia para o Drive; se a cópia do Drive for mais nova, pede confirmação antes de substituir.
     * @param {string} token
     * @returns {Promise<void>}
     */
    async function upload(token) {
        const remote = await findSyncFile(token);
        if (remote === null || !needsOverwriteConfirm(remote, loadSyncState())) {
            await sendUpload(token, remote?.id ?? null);
            return;
        }
        waiting = true;
        confirm.open({
            title: t("sync.overwrite.title"),
            text: t("sync.overwrite.text", formatDateTime(remote.modifiedAt)),
            confirmText: t("sync.overwrite.confirm"),
            onConfirm: () => {
                endWait();
                void runTask(() => sendUpload(token, remote.id));
            },
            onCancel: endWait
        });
    }

    /**
     * Baixa do Drive e abre o mesmo diálogo de importação do backup; a confirmação fica com o usuário.
     * @param {string} token
     * @returns {Promise<void>}
     */
    async function download(token) {
        const remote = await findSyncFile(token);
        if (remote === null) {
            ctx.showToast(t("sync.nothingInDrive"));
            return;
        }
        const file = await downloadSync(token, remote.id);
        const contents = await readBackup(file);
        waiting = true;
        importDialog.open(contents);
    }

    /**
     * @param {SyncAction} action
     * @param {string} token
     * @returns {void}
     */
    function runAction(action, token) {
        const job = action === "syncUpload" ? upload : download;
        void runTask(() => job(token));
    }

    /**
     * Botão: sem conta, guarda a intenção e leva ao login do Google; com conta, roda a ação.
     * @param {SyncAction} action
     * @returns {void}
     */
    function start(action) {
        if (busy) {
            return;
        }
        if (!navigator.onLine) {
            ctx.showToast(t("publish.offline"));
            return;
        }
        const token = getAccessToken();
        if (token === null) {
            ctx.showToast(t("publish.signingIn"));
            startGoogleLogin(action, RETURN_HASH);
            return;
        }
        runAction(action, token);
    }

    /**
     * Volta do login: roda a ação pendente. Sem token nesse momento avisa, em vez de pedir login de novo (evita laço).
     * @param {SyncAction} action
     * @returns {void}
     */
    function resume(action) {
        const token = getAccessToken();
        if (token === null) {
            ctx.showToast(t("publish.loginFailed"));
            return;
        }
        runAction(action, token);
    }

    uploadButton.addEventListener("click", () => start("syncUpload"));
    downloadButton.addEventListener("click", () => start("syncDownload"));
    ctx.events.addEventListener("sync-resume", (event) => {
        const action = /** @type {CustomEvent<AuthAction>} */ (event).detail;
        if (isSyncAction(action)) {
            resume(action);
        }
    });

    const card = settingsCard(t("sync.title"), [
        h("p", { class: "card-note" }, [t("sync.help")]),
        status,
        h("div", { class: "button-row" }, [uploadButton, downloadButton])
    ]);
    refresh();
    return { element: h("div", { class: "dialog-host" }, [card, importDialog.element]) };
}
