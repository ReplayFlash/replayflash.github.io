// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Dialog.js";
import "@ui5/webcomponents/dist/Input.js";
import "@ui5/webcomponents-icons/dist/accept.js";
import "@ui5/webcomponents-icons/dist/chain-link.js";
import "@ui5/webcomponents-icons/dist/copy.js";
import "@ui5/webcomponents-icons/dist/delete.js";
import "@ui5/webcomponents-icons/dist/download.js";
import "@ui5/webcomponents-icons/dist/paste.js";
import "@ui5/webcomponents-icons/dist/upload.js";
import "@ui5/webcomponents-icons/dist/video.js";
import { parseYoutubeId, youtubeWatchUrl } from "../core/youtube.js";
import { removeLocalVideo, setReplayYoutube } from "../core/replay-store.js";
import { canShareFile, copyText, downloadBlob, shareFile, toReplayFile } from "../core/share.js";
import { getLanguage, t } from "../i18n/i18n.js";
import { createConfirmDialog } from "./confirm-dialog.js";
import { asUiInput, h } from "./dom.js";
import { formatBytes, formatTime } from "./format.js";
import { playSummaryText } from "./replay-tag-editor.js";
import { closeDialog, openDialog } from "./settings-controls.js";
import { openYoutubeVideo } from "./youtube-open.js";

/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {{ element: HTMLElement, open: (replay: ReplaySummary, blob: Blob | null) => void }} YoutubeDialog */
/**
 * onChanged avisa a tela de Replays; releaseLocalMedia pede ao player para soltar a mídia local (blob) antes de apagá-la.
 * @typedef {{ onChanged: (summary: ReplaySummary) => void, releaseLocalMedia?: (replayId: string) => void }} YoutubeDialogOptions
 */
/** @typedef {{ title: string, children: HTMLElement[] }} SendStep */
/** @typedef {"Default" | "Emphasized" | "Transparent" | "Negative"} ButtonDesign */

const YOUTUBE_TITLE_MAX = 100;
const DROP_WAIT_MS = 150;
const DROP_RETRY_MS = 300;
const DETERMINISTIC_DROP_ERRORS = ["notFound", "noYoutube"];

/**
 * Espera o tempo dado (0 cede a vez ao navegador, para o Safari soltar o blob).
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/**
 * Erro que vai se repetir igual (replay sumiu ou não tem link): não adianta tentar de novo.
 * @param {unknown} error
 * @returns {boolean}
 */
function isDeterministicDropError(error) {
    return error instanceof Error && DETERMINISTIC_DROP_ERRORS.includes(error.message);
}

/**
 * Apaga a cópia local; uma falha passível de repetir (o Safari pode segurar o blob um instante) tenta de novo
 * depois de um intervalo. Erros determinísticos saem direto.
 * @param {string} id
 * @returns {Promise<ReplaySummary>}
 */
async function removeLocalWithRetry(id) {
    try {
        return await removeLocalVideo(id);
    } catch (error) {
        if (isDeterministicDropError(error)) {
            throw error;
        }
        await sleep(DROP_RETRY_MS);
        return removeLocalVideo(id);
    }
}

/**
 * Data curta no idioma atual (ex.: 30/12/2026).
 * @param {number} timestamp
 * @returns {string}
 */
function formatDay(timestamp) {
    const locale = getLanguage() === "pt" ? "pt-BR" : "en-US";
    return new Intl.DateTimeFormat(locale, { dateStyle: "short" }).format(timestamp);
}

/**
 * Título sugerido: o lance com a data; sem lance, "Replay" com data e hora. Limitado a 100 caracteres (limite do YouTube).
 * @param {ReplaySummary} replay
 * @returns {string}
 */
function suggestedTitle(replay) {
    const title = replay.play === null
        ? `${t("youtube.titleReplay")} · ${formatDay(replay.createdAt)} ${formatTime(replay.createdAt)}`
        : `${playSummaryText(replay.play)} · ${formatDay(replay.createdAt)}`;
    return Array.from(title).slice(0, YOUTUBE_TITLE_MAX).join("");
}

/**
 * Botão grande com ícone e texto.
 * @param {string} icon
 * @param {string} labelText
 * @param {() => void} onClick
 * @param {ButtonDesign} [design]
 * @returns {HTMLElement}
 */
function createActionButton(icon, labelText, onClick, design = "Emphasized") {
    const button = h("ui5-button", { design, icon }, [labelText]);
    button.addEventListener("click", onClick);
    return button;
}

/**
 * Envia o arquivo pelo menu do aparelho (o share é a primeira coisa do clique).
 * @param {AppContext} ctx
 * @param {File} file
 * @returns {Promise<void>}
 */
async function sendFile(ctx, file) {
    try {
        await shareFile(file);
    } catch {
        ctx.showToast(t("replays.shareError"));
    }
}

/**
 * Copia e avisa o resultado com um toast.
 * @param {AppContext} ctx
 * @param {string} text
 * @param {string} doneKey
 * @returns {Promise<void>}
 */
async function copyWithToast(ctx, text, doneKey) {
    const copied = await copyText(text);
    ctx.showToast(copied ? t(doneKey) : t("youtube.copyFail"));
}

/**
 * Passo com número, título e conteúdo.
 * @param {number} number
 * @param {string} titleText
 * @param {HTMLElement[]} children
 * @returns {HTMLElement}
 */
function stepSection(number, titleText, children) {
    const numberBadge = h("span", { class: "youtube-step-num" }, [String(number)]);
    const title = h("h3", { class: "youtube-step-title" }, [numberBadge, titleText]);
    return h("section", { class: "youtube-step" }, [title, ...children]);
}

/**
 * Passo 1 com cópia no aparelho: compartilhar o arquivo; sem suporte a compartilhar arquivo, baixar e enviar pelo site.
 * @param {AppContext} ctx
 * @param {ReplaySummary} replay
 * @param {Blob} blob
 * @returns {SendStep}
 */
function sendStep(ctx, replay, blob) {
    const file = toReplayFile(replay, blob);
    if (canShareFile(file)) {
        return {
            title: t("youtube.step1"),
            children: [createActionButton("upload", t("youtube.sendButton"), () => void sendFile(ctx, file))]
        };
    }
    return {
        title: t("youtube.downloadStep1"),
        children: [
            createActionButton("download", t("youtube.downloadButton"), () => downloadBlob(blob, file.name)),
            h("p", { class: "youtube-hint" }, [t("youtube.uploadSiteHint")])
        ]
    };
}

/**
 * Conteúdo do passo 2: o título sugerido e o botão de copiar.
 * @param {AppContext} ctx
 * @param {ReplaySummary} replay
 * @returns {HTMLElement[]}
 */
function titleChildren(ctx, replay) {
    const title = suggestedTitle(replay);
    return [
        h("p", { class: "youtube-title-text" }, [title]),
        createActionButton("copy", t("youtube.copyTitle"), () => void copyWithToast(ctx, title, "youtube.titleCopied"), "Transparent")
    ];
}

/**
 * Campo do link. Com o link inválido, o aviso aparece no próprio campo (value-state Negative).
 * @param {string} prefill
 * @returns {HTMLElement}
 */
function createLinkInput(prefill) {
    const invalidMessage = h("div", { slot: "valueStateMessage" }, [t("youtube.invalidLink")]);
    const input = h("ui5-input", {
        class: "youtube-link-input",
        placeholder: t("youtube.linkPlaceholder"),
        "accessible-name": t("youtube.linkLabel")
    }, [invalidMessage]);
    asUiInput(input).value = prefill;
    input.addEventListener("input", () => input.setAttribute("value-state", "None"));
    return input;
}

/**
 * Lê o link colado pelo botão Colar (se o aparelho deixar); se falhar, pede para colar à mão.
 * @param {AppContext} ctx
 * @param {HTMLElement} input
 * @returns {Promise<void>}
 */
async function pasteLink(ctx, input) {
    try {
        asUiInput(input).value = await navigator.clipboard.readText();
        input.setAttribute("value-state", "None");
    } catch {
        ctx.showToast(t("youtube.pasteManual"));
    }
}

/**
 * Valida o link e grava. Link inválido mostra o aviso e não grava.
 * @param {AppContext} ctx
 * @param {string} replayId
 * @param {HTMLElement} input
 * @param {(summary: ReplaySummary) => void} onSaved
 * @returns {Promise<void>}
 */
async function saveLink(ctx, replayId, input, onSaved) {
    const youtubeId = parseYoutubeId(String(asUiInput(input).value));
    if (youtubeId === null) {
        input.setAttribute("value-state", "Negative");
        return;
    }
    let summary;
    try {
        summary = await setReplayYoutube(replayId, youtubeId);
    } catch {
        ctx.showToast(t("youtube.saveError"));
        return;
    }
    ctx.showToast(t("youtube.saved"));
    onSaved(summary);
}

/**
 * Conteúdo do passo 3: dica, campo do link, colar (se houver) e salvar.
 * @param {AppContext} ctx
 * @param {ReplaySummary} replay
 * @param {string} prefill
 * @param {(summary: ReplaySummary) => void} onSaved
 * @returns {HTMLElement[]}
 */
function linkChildren(ctx, replay, prefill, onSaved) {
    const input = createLinkInput(prefill);
    const buttons = [createActionButton("accept", t("youtube.save"), () => void saveLink(ctx, replay.id, input, onSaved))];
    if (typeof navigator.clipboard?.readText === "function") {
        buttons.unshift(createActionButton("paste", t("youtube.paste"), () => void pasteLink(ctx, input), "Transparent"));
    }
    return [
        h("p", { class: "youtube-hint" }, [t("youtube.copyHint")]),
        input,
        h("div", { class: "youtube-actions" }, buttons)
    ];
}

/**
 * Diálogo "Subir no YouTube". Sem link: passos para enviar pelo app do YouTube (não listado) e colar o link de volta.
 * Com link: abrir, copiar, trocar, remover o link e apagar a cópia do aparelho (com confirmação).
 * O elemento devolvido já inclui a confirmação, como irmã do diálogo (sem aninhar).
 * @param {AppContext} ctx
 * @param {YoutubeDialogOptions} options
 * @returns {YoutubeDialog}
 */
export function createYoutubeDialog(ctx, { onChanged, releaseLocalMedia }) {
    /** @type {ReplaySummary | null} */
    let current = null;
    /** @type {Blob | null} */
    let blob = null;
    let changingLink = false;
    const confirm = createConfirmDialog();
    const body = h("div", { class: "match-dialog-body youtube-body" });
    const closeButton = h("ui5-button", { design: "Transparent" }, [t("replays.close")]);
    const dialog = h("ui5-dialog", { class: "match-dialog youtube-dialog" }, [
        body,
        h("div", { slot: "footer", class: "dialog-footer" }, [closeButton])
    ]);
    const element = h("div", { class: "dialog-host" }, [dialog, confirm.element]);

    /**
     * Gravou algo: guarda o resumo e refaz o painel; depois avisa a tela de Replays. O painel vem antes,
     * para continuar certo mesmo que a tela de Replays falhe ao reagir.
     * @param {ReplaySummary} summary
     * @returns {void}
     */
    function applySummary(summary) {
        current = summary;
        changingLink = false;
        render();
        onChanged(summary);
    }

    /**
     * @returns {void}
     */
    function startChangingLink() {
        changingLink = true;
        render();
    }

    /**
     * @param {ReplaySummary} summary
     * @returns {Promise<void>}
     */
    async function removeLink(summary) {
        let updated;
        try {
            updated = await setReplayYoutube(summary.id, null);
        } catch {
            ctx.showToast(t("youtube.removeError"));
            return;
        }
        ctx.showToast(t("youtube.removed"));
        applySummary(updated);
    }

    /**
     * Apaga a cópia do aparelho. Antes, solta o blob (dialog e player). Só a falha do banco (depois de tentar de novo)
     * mostra erro; nesse caso o resumo é reaplicado e o player volta a carregar a mídia local.
     * Com o banco feito, o aviso é de sucesso e a tela atualiza fora do try.
     * @param {ReplaySummary} summary resumo atual (o painel refaz os botões a cada gravação)
     * @returns {Promise<void>}
     */
    async function dropLocal(summary) {
        releaseLocalMedia?.(summary.id);
        await sleep(DROP_WAIT_MS);
        let updated;
        try {
            updated = await removeLocalWithRetry(summary.id);
        } catch {
            ctx.showToast(t("youtube.dropError"));
            applySummary(summary);
            return;
        }
        blob = null;
        ctx.showToast(t("youtube.droppedLocal"));
        applySummary(updated);
    }

    /**
     * @param {ReplaySummary} summary
     * @returns {void}
     */
    function confirmRemoveLink(summary) {
        confirm.open({
            title: t("youtube.removeLink.title"),
            text: t("youtube.removeLink.text"),
            confirmText: t("youtube.removeLink.confirm"),
            negative: true,
            onConfirm: () => void removeLink(summary)
        });
    }

    /**
     * @param {ReplaySummary} summary
     * @returns {void}
     */
    function confirmDropLocal(summary) {
        confirm.open({
            title: t("youtube.dropLocal.title"),
            text: t("youtube.dropLocal.text", formatBytes(summary.size)),
            confirmText: t("youtube.dropLocal.confirm"),
            negative: true,
            onConfirm: () => void dropLocal(summary)
        });
    }

    /**
     * Ações do link salvo: abrir, copiar, trocar; e, com cópia no aparelho, remover o link ou apagar a cópia.
     * @param {ReplaySummary} summary
     * @param {string} youtubeId
     * @returns {HTMLElement[]}
     */
    function linkedSteps(summary, youtubeId) {
        const watchUrl = youtubeWatchUrl(youtubeId);
        /** @type {HTMLElement[]} */
        const rows = [
            h("p", { class: "youtube-link-text" }, [watchUrl.replace("https://", "")]),
            h("div", { class: "youtube-actions" }, [
                createActionButton("video", t("youtube.open"), () => openYoutubeVideo(youtubeId), "Emphasized"),
                createActionButton("copy", t("youtube.copyLink"), () => void copyWithToast(ctx, watchUrl, "youtube.linkCopied"), "Default"),
                createActionButton("chain-link", t("youtube.changeLink"), startChangingLink, "Transparent")
            ])
        ];
        if (summary.hasLocalVideo) {
            rows.push(h("div", { class: "youtube-actions youtube-danger" }, [
                createActionButton("chain-link", t("youtube.removeLink"), () => confirmRemoveLink(summary), "Transparent"),
                createActionButton("delete", t("youtube.dropLocal"), () => confirmDropLocal(summary), "Negative")
            ]));
        }
        return rows;
    }

    /**
     * Passos de envio. Sem cópia no aparelho (só ao trocar o link), o passo 1 não aparece.
     * @param {ReplaySummary} summary
     * @returns {HTMLElement[]}
     */
    function sendSteps(summary) {
        /** @type {SendStep[]} */
        const steps = [];
        if (blob !== null) {
            steps.push(sendStep(ctx, summary, blob));
        }
        const prefill = changingLink && summary.youtubeId ? youtubeWatchUrl(summary.youtubeId) : "";
        steps.push({ title: t("youtube.step2"), children: titleChildren(ctx, summary) });
        steps.push({ title: t("youtube.step3"), children: linkChildren(ctx, summary, prefill, applySummary) });
        return steps.map((step, index) => stepSection(index + 1, step.title, step.children));
    }

    /**
     * Título e conteúdo conforme o estado: passos de envio ou ações do link salvo.
     * @returns {void}
     */
    function render() {
        if (current === null) {
            return;
        }
        const youtubeId = changingLink ? null : current.youtubeId;
        dialog.setAttribute("header-text", t(youtubeId === null ? "youtube.titleSend" : "youtube.titleLinked"));
        body.replaceChildren(...(youtubeId === null ? sendSteps(current) : linkedSteps(current, youtubeId)));
    }

    /**
     * Abre o diálogo. Sem link e sem cópia no aparelho não há o que subir.
     * @param {ReplaySummary} summary
     * @param {Blob | null} videoBlob
     * @returns {void}
     */
    function open(summary, videoBlob) {
        if (summary.youtubeId === null && videoBlob === null) {
            ctx.showToast(t("replays.loadError"));
            return;
        }
        current = summary;
        blob = videoBlob;
        changingLink = false;
        render();
        openDialog(dialog);
    }

    closeButton.addEventListener("click", () => closeDialog(dialog));
    dialog.addEventListener("close", () => {
        blob = null;
        changingLink = false;
    });
    return { element, open };
}
