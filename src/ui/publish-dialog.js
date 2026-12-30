// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Dialog.js";
import "@ui5/webcomponents/dist/Input.js";
import "@ui5/webcomponents-icons/dist/chain-link.js";
import "@ui5/webcomponents-icons/dist/copy.js";
import "@ui5/webcomponents-icons/dist/delete.js";
import "@ui5/webcomponents-icons/dist/log.js";
import "@ui5/webcomponents-icons/dist/refresh.js";
import "@ui5/webcomponents-icons/dist/share-2.js";
import "@ui5/webcomponents-icons/dist/upload.js";
import "../styles/publish.css";
import { listPlays } from "../core/play-store.js";
import { listReplays } from "../core/replay-store.js";
import { clearAccessToken, getAccessToken, signOut, startGoogleLogin } from "../core/google-auth.js";
import { DriveError } from "../core/drive.js";
import { cleanTitle, loadPublishState, publishNow, savePublishState, sharedLink, TITLE_MAX, unpublish } from "../core/publication.js";
import { copyText, shareLink } from "../core/share.js";
import { t } from "../i18n/i18n.js";
import { asUiInput, emit, h } from "./dom.js";
import { formatDateTime } from "./format.js";
import { createConfirmDialog } from "./confirm-dialog.js";
import { closeDialog, fieldBlock, openDialog } from "./settings-controls.js";

/** @typedef {import("../core/google-auth.js").AuthAction} AuthAction */
/** @typedef {import("../core/play-store.js").Play} Play */
/** @typedef {import("../core/publication.js").PublishOutcome} PublishOutcome */
/** @typedef {import("../core/publication.js").PublishState} PublishState */
/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {"Default" | "Emphasized" | "Transparent" | "Negative"} ButtonDesign */
/** @typedef {{ plays: Play[], replays: ReplaySummary[] }} PublishContents */
/** @typedef {{ element: HTMLElement, open: (options?: { resume?: AuthAction }) => void }} PublishDialog */

/**
 * Lances e replays do aparelho (o que pode ir para o link).
 * @returns {Promise<PublishContents>}
 */
async function loadContents() {
    const [plays, replays] = await Promise.all([listPlays(), listReplays()]);
    return { plays, replays };
}

/**
 * Vídeos com link do YouTube (os só no aparelho não entram no link).
 * @param {ReplaySummary[]} replays
 * @returns {number}
 */
function youtubeVideoCount(replays) {
    return replays.filter((replay) => replay.kind === "video" && replay.youtubeId !== null).length;
}

/**
 * Aviso do resultado: link novo (o antigo tinha sumido), criado ou atualizado.
 * @param {PublishOutcome} outcome
 * @returns {string}
 */
function publishedText(outcome) {
    if (outcome.replaced) {
        return t("publish.newLink");
    }
    return t(outcome.created ? "publish.done" : "publish.updated");
}

/**
 * Campo do nome do link, já com o valor dado.
 * @param {string} name
 * @returns {HTMLElement}
 */
function createNameInput(name) {
    const input = h("ui5-input", {
        placeholder: t("publish.namePlaceholder"),
        maxlength: TITLE_MAX,
        "accessible-name": t("publish.nameLabel")
    });
    asUiInput(input).value = name;
    return input;
}

/**
 * Botão largo com ícone; o clique vai para onClick.
 * @param {string} icon
 * @param {string} labelText
 * @param {() => void} onClick
 * @param {ButtonDesign} [design]
 * @returns {HTMLElement}
 */
function actionButton(icon, labelText, onClick, design = "Emphasized") {
    const button = h("ui5-button", { design, icon }, [labelText]);
    button.addEventListener("click", onClick);
    return button;
}

/**
 * Texto de privacidade com o link para a política (abre em outra aba).
 * @returns {HTMLElement}
 */
function privacyNote() {
    const link = h("a", { href: "./privacidade.html", target: "_blank", rel: "noopener" }, [t("publish.privacyLink")]);
    return h("p", { class: "publish-hint" }, [t("publish.privacy"), " ", link]);
}

/**
 * Erro do Drive: sessão vencida limpa o token; sem internet ou falha, avisa de forma específica.
 * @param {AppContext} ctx
 * @param {AuthAction} action
 * @param {unknown} error
 * @returns {void}
 */
function notifyError(ctx, action, error) {
    const code = error instanceof DriveError ? error.code : "failed";
    if (code === "unauthorized") {
        clearAccessToken();
        ctx.showToast(t("publish.sessionExpired"));
        return;
    }
    if (code === "network") {
        ctx.showToast(t("publish.offline"));
        return;
    }
    ctx.showToast(t(action === "publish" ? "publish.error" : "publish.stopError"));
}

/**
 * Diálogo "Link público": publicar, compartilhar, atualizar e desativar o link do resumo no Drive do dono.
 * O elemento devolvido é um wrapper com o diálogo e a confirmação de "Parar de publicar" (irmãos, sem aninhar).
 * @param {AppContext} ctx
 * @returns {PublishDialog}
 */
export function createPublishDialog(ctx) {
    let busy = false;
    /** @type {PublishContents} */
    let contents = { plays: [], replays: [] };
    /** @type {HTMLElement} */
    let nameInput = createNameInput("");
    const confirm = createConfirmDialog();
    const body = h("div", { class: "match-dialog-body" });
    const closeButton = h("ui5-button", { design: "Transparent" }, [t("publish.close")]);
    const dialog = h("ui5-dialog", { class: "match-dialog publish-dialog", "header-text": t("publish.title") }, [
        body,
        h("div", { slot: "footer", class: "dialog-footer" }, [closeButton])
    ]);
    const element = h("div", { class: "dialog-host" }, [dialog, confirm.element]);

    /**
     * @returns {string}
     */
    function readName() {
        return String(asUiInput(nameInput).value);
    }

    /**
     * Desabilita os botões do corpo enquanto a ação roda.
     * @param {boolean} value
     * @returns {void}
     */
    function setBusy(value) {
        for (const button of body.querySelectorAll("ui5-button")) {
            button.toggleAttribute("disabled", value);
        }
    }

    /**
     * Publica (ou atualiza) com os lances e vídeos do aparelho agora.
     * @param {string} token
     * @param {string} title
     * @returns {Promise<void>}
     */
    async function publish(token, title) {
        contents = await loadContents();
        const outcome = await publishNow(token, { title, plays: contents.plays, replays: contents.replays, settings: ctx.getSettings() });
        ctx.showToast(publishedText(outcome));
    }

    /**
     * Desativa o link: apaga o arquivo do Drive.
     * @param {string} token
     * @returns {Promise<void>}
     */
    async function stopPublishing(token) {
        await unpublish(token);
        ctx.showToast(t("publish.stopped"));
    }

    /**
     * Executa a ação; erro vira aviso. Devolve se deu certo.
     * @param {AuthAction} action
     * @param {string} token
     * @param {string} title
     * @returns {Promise<boolean>}
     */
    async function attempt(action, token, title) {
        try {
            if (action === "publish") {
                await publish(token, title);
            } else {
                await stopPublishing(token);
            }
            return true;
        } catch (error) {
            notifyError(ctx, action, error);
            return false;
        }
    }

    /**
     * Sem token: guarda o nome digitado e leva ao login do Google; ao voltar, o diálogo retoma a ação.
     * @param {AuthAction} action
     * @param {string} typed
     * @returns {void}
     */
    function startLogin(action, typed) {
        savePublishState({ ...loadPublishState(), title: cleanTitle(typed) });
        ctx.showToast(t("publish.signingIn"));
        startGoogleLogin(action, window.location.hash || "#/settings");
    }

    /**
     * Roda a ação (publicar, atualizar ou parar). Sem sessão, começa pelo login.
     * @param {AuthAction} action
     * @returns {Promise<void>}
     */
    async function run(action) {
        if (busy) {
            return;
        }
        const typed = readName();
        const token = getAccessToken();
        if (token === null) {
            startLogin(action, typed);
            return;
        }
        busy = true;
        setBusy(true);
        const ok = await attempt(action, token, cleanTitle(typed));
        busy = false;
        render(ok ? undefined : typed);
        if (ok) {
            emit(ctx.events, "publish-changed", null);
        }
    }

    /**
     * Pergunta antes de desativar o link.
     * @returns {void}
     */
    function confirmStop() {
        confirm.open({
            title: t("publish.stopTitle"),
            text: t("publish.stopText"),
            confirmText: t("publish.stopConfirm"),
            negative: true,
            onConfirm: () => void run("unpublish")
        });
    }

    /**
     * Encerra a conta Google neste aparelho e redesenha.
     * @returns {Promise<void>}
     */
    async function signOutNow() {
        const typed = readName();
        await signOut();
        ctx.showToast(t("publish.signedOut"));
        render(typed);
        emit(ctx.events, "publish-changed", null);
    }

    /**
     * Compartilha pelo menu do aparelho (o clique chama shareLink direto, sem await antes).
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
     * Sem sessão, o aviso de login aparece antes do botão de publicar.
     * @returns {HTMLElement[]}
     */
    function loginNote() {
        return getAccessToken() === null ? [h("p", { class: "publish-hint" }, [t("publish.loginHint")])] : [];
    }

    /**
     * Estado A: ainda não publicado. Explica o que vai, pede o nome e publica.
     * @returns {HTMLElement[]}
     */
    function draftContent() {
        const videos = youtubeVideoCount(contents.replays);
        const notes = [
            h("p", { class: "publish-text" }, [t("publish.intro")]),
            h("p", { class: "publish-text" }, [t("publish.counts", contents.plays.length, videos)])
        ];
        if (videos === 0) {
            notes.push(h("p", { class: "publish-hint" }, [t("publish.noVideosHint")]));
        }
        return [
            ...notes,
            fieldBlock(t("publish.nameLabel"), nameInput),
            privacyNote(),
            ...loginNote(),
            actionButton("upload", t("publish.publish"), () => void run("publish")),
            ...draftSignOut()
        ];
    }

    /**
     * Sair da conta no estado A, separado do botão de publicar, só quando há sessão.
     * @returns {HTMLElement[]}
     */
    function draftSignOut() {
        const buttons = signOutButton();
        return buttons.length === 0 ? [] : [h("div", { class: "publish-actions publish-danger" }, buttons)];
    }

    /**
     * Ações do link: compartilhar, copiar e abrir; atualizar com o nome atual; desativar e sair da conta.
     * @param {string} fileId
     * @param {PublishState} state
     * @returns {HTMLElement[]}
     */
    function publishedContent(fileId, state) {
        const url = sharedLink(fileId);
        const updated = state.publishedAt === null
            ? []
            : [h("p", { class: "publish-hint" }, [t("publish.updatedAt", formatDateTime(state.publishedAt))])];
        return [
            h("p", { class: "publish-label" }, [t("publish.linkLabel")]),
            h("div", { class: "publish-link-box" }, [h("p", { class: "publish-link-text" }, [url])]),
            ...updated,
            h("div", { class: "publish-actions" }, [
                actionButton("share-2", t("publish.share"), () => void shareUrl(url)),
                actionButton("copy", t("publish.copy"), () => void copyUrl(url), "Default"),
                actionButton("chain-link", t("publish.open"), () => openUrl(url), "Default")
            ]),
            fieldBlock(t("publish.nameLabel"), nameInput),
            actionButton("refresh", t("publish.update"), () => void run("publish"), "Default"),
            h("p", { class: "publish-hint" }, [t("publish.manualNote")]),
            h("div", { class: "publish-actions publish-danger" }, [
                actionButton("delete", t("publish.stop"), confirmStop, "Negative"),
                ...signOutButton()
            ])
        ];
    }

    /**
     * Botão de sair da conta Google, só quando há sessão.
     * @returns {HTMLElement[]}
     */
    function signOutButton() {
        if (getAccessToken() === null) {
            return [];
        }
        return [actionButton("log", t("publish.signOut"), () => void signOutNow(), "Transparent")];
    }

    /**
     * Redesenha o corpo conforme o estado salvo. O nome vem do argumento (ex.: o que foi digitado antes de um erro).
     * @param {string} [name]
     * @returns {void}
     */
    function render(name = loadPublishState().title) {
        const state = loadPublishState();
        nameInput = createNameInput(name);
        body.replaceChildren(...(state.fileId === null ? draftContent() : publishedContent(state.fileId, state)));
    }

    /**
     * Carrega lances e vídeos para as contagens; com o resumo já carregado, retoma a ação pedida.
     * @param {AuthAction | undefined} resume
     * @returns {Promise<void>}
     */
    async function refreshCounts(resume) {
        contents = await loadContents().catch(() => contents);
        render(readName());
        if (resume !== undefined) {
            await run(resume);
        }
    }

    /**
     * Abre o diálogo. Com resume (volta do login), executa a ação sozinha quando as contagens carregam.
     * @param {{ resume?: AuthAction }} [options]
     * @returns {void}
     */
    function open(options = {}) {
        render();
        openDialog(dialog);
        void refreshCounts(options.resume);
    }

    closeButton.addEventListener("click", () => closeDialog(dialog));
    return { element, open };
}
