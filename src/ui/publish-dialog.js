// @ts-check

import "@ui5/webcomponents/dist/Dialog.js";
import "../styles/publish.css";
import { listPlays } from "../core/play-store.js";
import { DriveError } from "../core/drive.js";
import { clearAccessToken, getAccessToken, signOut, startGoogleLogin } from "../core/google-auth.js";
import { createDraftLink, loadLinks, PublicationError, PublishAllError, publishAllLinks, publishLink, removeLink, sameFilter, setPendingLink, takePendingLink, upsertLink } from "../core/publication.js";
import { listReplays } from "../core/replay-store.js";
import { copyText, shareLink } from "../core/share.js";
import { t } from "../i18n/i18n.js";
import { createConfirmDialog } from "./confirm-dialog.js";
import { emit, h } from "./dom.js";
import { createLinkEditor } from "./publish-editor.js";
import { listNodes } from "./publish-list.js";
import { publishedText } from "./publish-format.js";
import { closeDialog, openDialog } from "./settings-controls.js";

/** @typedef {import("../core/google-auth.js").AuthAction} AuthAction */
/** @typedef {import("../core/publication.js").LinkFilter} LinkFilter */
/** @typedef {import("../core/publication.js").PublishedLink} PublishedLink */
/** @typedef {import("../core/publication.js").PublishSource} PublishSource */
/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {import("./publish-format.js").PublishContents} PublishContents */
/** @typedef {{ resume?: AuthAction, filter?: LinkFilter | null }} PublishOpenOptions */
/** @typedef {{ element: HTMLElement, open: (options?: PublishOpenOptions) => void }} PublishDialog */

/** Pendência do login que publica (ou atualiza) todos os links publicados. */
const PENDING_ALL = "all";

/**
 * Lances e replays do aparelho (para as contagens e para publicar).
 * @returns {Promise<PublishContents>}
 */
async function loadContents() {
    const [plays, replays] = await Promise.all([listPlays(), listReplays()]);
    return { plays, replays };
}

/**
 * Texto aviso para um erro do Drive (sessão vencida limpa o token).
 * @param {AuthAction} action
 * @param {unknown} error
 * @returns {string}
 */
function driveFailureText(action, error) {
    const code = error instanceof DriveError ? error.code : "failed";
    if (code === "unauthorized") {
        clearAccessToken();
        return t("publish.sessionExpired");
    }
    if (code === "network") {
        return t("publish.offline");
    }
    return t(action === "publish" ? "publish.error" : "publish.stopError");
}

/**
 * Texto do aviso para um erro de ação. Atualização de todos com parte feita ganha o "X de Y" antes do erro.
 * @param {AuthAction} action
 * @param {unknown} error
 * @returns {string}
 */
function failureText(action, error) {
    if (error instanceof PublicationError && error.code === "storage") {
        return t("publish.storageError");
    }
    if (error instanceof PublishAllError) {
        const partial = error.updated > 0 ? `${t("publish.updatedPartial", error.updated, error.total)} ` : "";
        return `${partial}${failureText(action, error.cause)}`;
    }
    return driveFailureText(action, error);
}

/**
 * Diálogo "Links públicos": lista de links com filtro e editor. O fluxo cuida de login, pendência e toasts.
 * O elemento devolvido é um wrapper com o diálogo e a confirmação de "Parar" (irmãos, sem aninhar).
 * @param {AppContext} ctx
 * @returns {PublishDialog}
 */
export function createPublishDialog(ctx) {
    let busy = false;
    /** @type {PublishContents} */
    let contents = { plays: [], replays: [] };
    /** @type {{ element: HTMLElement, setContents: (next: PublishContents) => void } | null} */
    let editor = null;
    const confirm = createConfirmDialog();
    const body = h("div", { class: "match-dialog-body" });
    const closeButton = h("ui5-button", { design: "Transparent" }, [t("publish.close")]);
    const dialog = h("ui5-dialog", { class: "match-dialog publish-dialog", "header-text": t("publish.linksTitle") }, [
        body,
        h("div", { slot: "footer", class: "dialog-footer" }, [closeButton])
    ]);
    const element = h("div", { class: "dialog-host" }, [dialog, confirm.element]);

    /**
     * @param {boolean} value
     * @returns {void}
     */
    function setBusy(value) {
        for (const button of body.querySelectorAll("ui5-button")) {
            button.toggleAttribute("disabled", value);
        }
    }

    /**
     * @returns {void}
     */
    function emitChanged() {
        emit(ctx.events, "publish-changed", null);
    }

    /**
     * @returns {Promise<PublishSource>}
     */
    async function loadSource() {
        return { ...(await loadContents()), settings: ctx.getSettings() };
    }

    /**
     * Publica (ou atualiza) um link pelo id. Link sumido vira erro.
     * @param {string} token
     * @param {string} id
     * @returns {Promise<void>}
     */
    async function publishOne(token, id) {
        const link = loadLinks().find((item) => item.id === id);
        if (link === undefined) {
            throw new Error("missing link");
        }
        const outcome = await publishLink(token, link, await loadSource());
        ctx.showToast(publishedText(outcome));
    }

    /**
     * Atualiza todos os links publicados (a regra fica no core).
     * @param {string} token
     * @returns {Promise<void>}
     */
    async function updateAll(token) {
        const result = await publishAllLinks(token, await loadSource());
        ctx.showToast(t("publish.updatedAll", result.updated));
    }

    /**
     * Remove o link: apaga o arquivo do Drive se estiver publicado; rascunho sai sem conta.
     * @param {string | null} token
     * @param {string} id
     * @returns {Promise<void>}
     */
    async function removeOne(token, id) {
        const link = loadLinks().find((item) => item.id === id);
        const wasPublished = link !== undefined && link.fileId !== null;
        await removeLink(token, id);
        ctx.showToast(t(wasPublished ? "publish.stopped" : "publish.draftDeleted"));
    }

    /**
     * Tarefa para a ação e o id (ou PENDING_ALL), com o token já na mão.
     * @param {AuthAction} action
     * @param {string} pending
     * @returns {(token: string) => Promise<void>}
     */
    function jobFor(action, pending) {
        if (action === "unpublish") {
            return (token) => removeOne(token, pending);
        }
        if (pending === PENDING_ALL) {
            return (token) => updateAll(token);
        }
        return (token) => publishOne(token, pending);
    }

    /**
     * Roda a tarefa; erro vira aviso. Devolve se deu certo.
     * @param {AuthAction} action
     * @param {() => Promise<void>} job
     * @returns {Promise<boolean>}
     */
    async function attempt(action, job) {
        try {
            await job();
            return true;
        } catch (error) {
            ctx.showToast(failureText(action, error));
            return false;
        }
    }

    /**
     * Sem conta: guarda o id pendente e leva ao login do Google. O botão fica travado (a página sai do app).
     * @param {AuthAction} action
     * @param {string} pending
     * @returns {void}
     */
    function startLogin(action, pending) {
        setPendingLink(pending);
        ctx.showToast(t("publish.signingIn"));
        startGoogleLogin(action, window.location.hash || "#/settings");
    }

    /**
     * Roda a ação com a conta Google. Trava contra duplo clique; sem conta, começa pelo login.
     * @param {AuthAction} action
     * @param {string} pending id do link ou PENDING_ALL
     * @returns {Promise<void>}
     */
    async function runWithAccount(action, pending) {
        if (busy) {
            return;
        }
        busy = true;
        const token = getAccessToken();
        if (token === null) {
            startLogin(action, pending);
            return;
        }
        setBusy(true);
        const job = jobFor(action, pending);
        const ok = await attempt(action, () => job(token));
        busy = false;
        showList();
        if (ok) {
            emitChanged();
        }
    }

    /**
     * Exclui um rascunho (sem publicação, não precisa de conta).
     * @param {string} id
     * @returns {Promise<void>}
     */
    async function deleteDraft(id) {
        const ok = await attempt("unpublish", () => removeOne(null, id));
        showList();
        if (ok) {
            emitChanged();
        }
    }

    /**
     * Pergunta antes de parar (apaga do Drive) um link publicado.
     * @param {string} id
     * @returns {void}
     */
    function confirmStop(id) {
        confirm.open({
            title: t("publish.stopTitle"),
            text: t("publish.stopText"),
            confirmText: t("publish.stopConfirm"),
            negative: true,
            onConfirm: () => void runWithAccount("unpublish", id)
        });
    }

    /**
     * Encerra a conta Google neste aparelho.
     * @returns {Promise<void>}
     */
    async function signOutNow() {
        await signOut();
        ctx.showToast(t("publish.signedOut"));
        showList();
        emitChanged();
    }

    /**
     * Compartilha pelo menu do aparelho (chamado direto no clique, sem await antes).
     * @param {string} url
     * @returns {Promise<void>}
     */
    async function shareUrl(url) {
        const result = await shareLink(url);
        if (result === "copied") {
            ctx.showToast(t("publish.copied"));
        } else if (result === "failed") {
            ctx.showToast(t("publish.copyFail"));
        }
    }

    /**
     * @param {string} url
     * @returns {Promise<void>}
     */
    async function copyUrl(url) {
        const copied = await copyText(url);
        ctx.showToast(t(copied ? "publish.copied" : "publish.copyFail"));
    }

    /**
     * @param {string} url
     * @returns {void}
     */
    function openUrl(url) {
        window.open(url, "_blank", "noopener");
    }

    /**
     * Grava um rascunho. Falha de armazenamento vira aviso e não segue.
     * @param {PublishedLink} link
     * @returns {boolean}
     */
    function saveLink(link) {
        try {
            upsertLink(link);
            return true;
        } catch {
            ctx.showToast(t("publish.storageError"));
            return false;
        }
    }

    /**
     * @param {PublishedLink} link
     * @returns {void}
     */
    function saveDraft(link) {
        if (saveLink(link)) {
            ctx.showToast(t("publish.saved"));
            showList();
            emitChanged();
        }
    }

    /**
     * Grava e publica (ou atualiza o mesmo link, se já estava publicado).
     * @param {PublishedLink} link
     * @returns {void}
     */
    function publishDraft(link) {
        if (saveLink(link)) {
            void runWithAccount("publish", link.id);
        }
    }

    /**
     * Ações da lista ligadas ao fluxo.
     * @returns {import("./publish-list.js").ListActions}
     */
    function listActions() {
        return {
            publish: (link) => void runWithAccount("publish", link.id),
            edit: (link) => showEditor(link),
            deleteDraft: (link) => void deleteDraft(link.id),
            stop: (link) => confirmStop(link.id),
            share: (url) => void shareUrl(url),
            copy: (url) => void copyUrl(url),
            open: (url) => openUrl(url),
            addLink: () => showEditor(createDraftLink()),
            updateAll: () => void runWithAccount("publish", PENDING_ALL),
            signOut: () => void signOutNow()
        };
    }

    /**
     * Mostra a lista de links; highlightId destaca um card e leva a ele.
     * @param {string | null} [highlightId]
     * @returns {void}
     */
    function showList(highlightId = null) {
        editor = null;
        body.replaceChildren(...listNodes({
            links: loadLinks(),
            teams: ctx.getSettings().teams,
            highlightId,
            hasToken: getAccessToken() !== null,
            actions: listActions()
        }));
        body.querySelector(".publish-card-highlight")?.scrollIntoView({ block: "center" });
    }

    /**
     * Abre o editor de um link (novo ou existente).
     * @param {PublishedLink} link
     * @returns {void}
     */
    function showEditor(link) {
        editor = createLinkEditor({
            link,
            teams: ctx.getSettings().teams,
            contents,
            onBack: () => showList(),
            onSave: saveDraft,
            onPublish: publishDraft
        });
        body.replaceChildren(editor.element);
    }

    /**
     * Com filtro de esporte (vindo do resumo): mostra o link com esse filtro, ou abre o editor com ele.
     * @param {LinkFilter | null} filter
     * @returns {void}
     */
    function openTarget(filter) {
        if (filter === null || filter.sport === "all") {
            showList();
            return;
        }
        const existing = loadLinks().find((link) => sameFilter(link.filter, filter));
        if (existing === undefined) {
            showEditor(createDraftLink(filter));
            return;
        }
        showList(existing.id);
    }

    /**
     * Retoma a ação pendente depois do login: link que sumiu vira erro de publicação.
     * @param {AuthAction} action
     * @param {string} pending
     * @returns {Promise<void>}
     */
    async function resumeAction(action, pending) {
        const missing = action === "publish" && pending !== PENDING_ALL && !loadLinks().some((link) => link.id === pending);
        if (missing) {
            ctx.showToast(t("publish.error"));
            return;
        }
        await runWithAccount(action, pending);
    }

    /**
     * Carrega lances e vídeos (contagens) e, se veio do login, retoma a ação.
     * @param {AuthAction | undefined} resume
     * @param {string | null} pending
     * @returns {Promise<void>}
     */
    async function refreshCounts(resume, pending) {
        contents = await loadContents().catch(() => {
            ctx.showToast(t("replays.loadError"));
            return contents;
        });
        editor?.setContents(contents);
        if (resume !== undefined && pending !== null) {
            await resumeAction(resume, pending);
        }
    }

    /**
     * Abre o diálogo. Com filter (esporte escolhido no resumo), mostra o link ou o editor. Com resume, retoma a ação.
     * @param {PublishOpenOptions} [options]
     * @returns {void}
     */
    function open(options = {}) {
        openDialog(dialog);
        const pending = options.resume === undefined ? null : takePendingLink();
        openTarget(options.filter ?? null);
        void refreshCounts(options.resume, pending);
    }

    closeButton.addEventListener("click", () => closeDialog(dialog));
    return { element, open };
}
