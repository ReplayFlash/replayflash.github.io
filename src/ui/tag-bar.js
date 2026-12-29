// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Input.js";
import { PLAYER_NAME_MAX, SPORT_ACTIONS, SPORTS_WITH_ASSIST, TAG_BAR_TIMEOUT_MS } from "../config/constants.js";
import { actionLabel } from "../core/action-labels.js";
import { activePlayers } from "../core/settings.js";
import { updateReplayTag } from "../core/replay-store.js";
import { t } from "../i18n/i18n.js";
import { asUiInput, emit, h, setVisible } from "./dom.js";

/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {{ element: HTMLElement, open(summary: ReplaySummary, message?: string): void, close(): void }} TagBar */
/**
 * Estado da barra: replay em anotação (null quando fechada) e o tipo de lance escolhido no primeiro passo.
 * @typedef {{ summary: ReplaySummary | null, action: string, saving: boolean }} TagBarState
 */

const VIEWPORT_MARGIN_PX = 8;
const BLUR_RESUME_MS = 300;

/**
 * Chip de escolha (alvo de toque de 36px).
 * @param {string} label
 * @param {() => void} onClick
 * @returns {HTMLButtonElement}
 */
function createChip(label, onClick) {
    const chip = /** @type {HTMLButtonElement} */ (h("button", { type: "button", class: "tag-chip" }, [label]));
    chip.addEventListener("click", onClick);
    return chip;
}

/**
 * Botão de texto do rodapé (mesmo estilo do "Pular"): alvo de toque de 40px.
 * @param {string} label
 * @param {() => void} onClick
 * @returns {HTMLButtonElement}
 */
function createTextButton(label, onClick) {
    const button = /** @type {HTMLButtonElement} */ (h("button", { type: "button", class: "tag-bar-text" }, [label]));
    button.addEventListener("click", onClick);
    return button;
}

/**
 * Assistência só é perguntada em esportes que a usam e quando há outros jogadores ativos.
 * @param {string} sport
 * @param {string[]} others
 * @returns {boolean}
 */
function needsAssist(sport, others) {
    return SPORTS_WITH_ASSIST.includes(sport) && others.length > 0;
}

/**
 * Título do passo: primeiro o tipo de lance; depois "Quem fez?", com gol ou cesta quando a ação for essa.
 * @param {"action" | "player"} step
 * @param {string} action
 * @returns {string}
 */
function stepTitle(step, action) {
    if (step === "action") {
        return t("tag.bar.title.action");
    }
    if (action === "goal") {
        return t("tag.bar.title.goal");
    }
    if (action === "basket") {
        return t("tag.bar.title.basket");
    }
    return t("tag.bar.title.who");
}

/**
 * Texto do aviso de salvo: "Gol — João", ou só "Gol" quando não há jogador.
 * @param {string} action
 * @param {string} player
 * @returns {string}
 */
function savedLabel(action, player) {
    const label = actionLabel(action);
    return player === "" ? label : `${label} — ${player}`;
}

/**
 * Barra de anotação sobreposta ao palco. Passos: tipo de lance, quem fez (jogador ou sem jogador) e,
 * em futebol/basquete com outros jogadores, assistência. Não foca nenhum campo sozinha, para não abrir o
 * teclado no celular; só o "Outro nome" foca, a pedido do toque.
 * @param {AppContext} ctx
 * @returns {TagBar}
 */
export function createTagBar(ctx) {
    /** @type {TagBarState} */
    const state = { summary: null, action: "", saving: false };
    /** @type {number | undefined} */
    let timer;
    /** @type {number | undefined} */
    let blurTimer;
    /** Passo atual: o "Pular" do cabeçalho salva o que já foi escolhido. @type {"action" | "player" | "assist"} */
    let step = "action";
    /** Jogador escolhido antes da assistência (o "Pular" no passo 3 salva com ele). */
    let pendingPlayer = "";

    const status = h("p", { class: "tag-bar-status is-hidden", role: "status" });
    const title = h("span", { class: "tag-bar-title" });
    const skip = h("button", { type: "button", class: "tag-bar-skip" }, [t("tag.bar.skip")]);
    skip.addEventListener("click", skipStep);
    const actionRow = h("div", { class: "tag-bar-row", role: "group", "aria-label": t("tag.action") });
    const whoLabel = h("span", { class: "tag-bar-label" });
    const whoRow = h("div", { class: "tag-bar-row", role: "group" });
    const hint = h("p", { class: "tag-bar-hint is-hidden" }, [t("tag.bar.noPlayers")]);
    const footer = h("div", { class: "tag-bar-footer is-hidden" });
    const otherInput = h("ui5-input", { placeholder: t("tag.bar.otherName"), maxlength: PLAYER_NAME_MAX, "accessible-name": t("tag.bar.otherName") });
    const otherCancel = h("ui5-button", { design: "Transparent", class: "tag-bar-cancel" }, [t("tag.bar.cancel")]);
    const otherConfirm = h("ui5-button", { design: "Emphasized", class: "tag-bar-confirm" }, [t("tag.bar.confirm")]);
    const otherActions = h("div", { class: "tag-bar-other-actions" }, [otherCancel, otherConfirm]);
    const otherForm = h("div", { class: "tag-bar-other is-hidden" }, [otherInput, otherActions]);
    const head = h("div", { class: "tag-bar-head" }, [title, skip]);
    const element = h("section", { class: "tag-bar is-hidden" }, [
        status, head, actionRow, whoLabel, whoRow, hint, otherForm, footer
    ]);

    /**
     * Digitando o nome, a barra não fecha sozinha.
     * @returns {boolean}
     */
    function isTyping() {
        return !otherForm.classList.contains("is-hidden");
    }

    /**
     * Reinicia o tempo de fechamento automático (cada toque conta como interação). Parado enquanto digita o nome.
     * @returns {void}
     */
    function restartTimer() {
        if (isTyping()) {
            return;
        }
        armCloseTimer();
    }

    /**
     * Agenda o fechamento automático (sem checar se está digitando).
     * @returns {void}
     */
    function armCloseTimer() {
        window.clearTimeout(timer);
        timer = window.setTimeout(close, TAG_BAR_TIMEOUT_MS);
    }

    /**
     * Para todos os temporizadores de fechamento (foco no formulário ou barra fechando).
     * @returns {void}
     */
    function pauseCloseTimers() {
        window.clearTimeout(timer);
        window.clearTimeout(blurTimer);
        timer = undefined;
        blurTimer = undefined;
    }

    /**
     * Com o campo de nome aberto, a barra fica dentro da parte visível da tela (o teclado do iOS encolhe o visualViewport).
     * @param {boolean} typing
     * @returns {void}
     */
    function placeForTyping(typing) {
        element.classList.toggle("is-typing", typing);
        if (!typing) {
            element.style.removeProperty("top");
            element.style.removeProperty("max-height");
            return;
        }
        const viewport = window.visualViewport;
        if (viewport) {
            element.style.top = `${viewport.offsetTop + VIEWPORT_MARGIN_PX}px`;
            element.style.maxHeight = `${viewport.height - 2 * VIEWPORT_MARGIN_PX}px`;
        }
    }

    /**
     * Título visível e rótulo acessível da seção, conforme o passo.
     * @param {"action" | "player"} step
     * @returns {void}
     */
    function setStep(step) {
        const text = stepTitle(step, state.action);
        title.textContent = text;
        element.setAttribute("aria-label", text);
    }

    /**
     * Campo "Outro nome" aberto e focado (o toque conta como gesto para abrir o teclado). Pausa o fechamento automático.
     * @returns {void}
     */
    function showOtherForm() {
        pauseCloseTimers();
        setVisible(otherForm, true);
        placeForTyping(true);
        focusOtherInput();
    }

    /**
     * Foca o input interno de forma síncrona, dentro do gesto do toque (o iOS só abre o teclado assim).
     * @returns {void}
     */
    function focusOtherInput() {
        const nativeInput = otherInput.shadowRoot?.querySelector("input");
        if (nativeInput) {
            nativeInput.focus();
            return;
        }
        void otherInput.focus();
    }

    /**
     * Foco voltou ao formulário: pausa o fechamento automático.
     * @returns {void}
     */
    function onOtherFocusIn() {
        pauseCloseTimers();
    }

    /**
     * Foco saiu do formulário (ex.: "Concluído" do teclado) sem OK/Cancelar: o campo continua aberto e o
     * fechamento automático volta após uma pausa curta, para dar tempo de um novo foco ou de um clique em OK.
     * @returns {void}
     */
    function onOtherFocusOut() {
        window.clearTimeout(blurTimer);
        blurTimer = window.setTimeout(() => {
            if (isTyping()) {
                armCloseTimer();
            }
        }, BLUR_RESUME_MS);
    }

    /**
     * Esconde o campo "Outro nome" e devolve a barra ao normal.
     * @returns {void}
     */
    function hideOtherForm() {
        setVisible(otherForm, false);
        placeForTyping(false);
    }

    /**
     * Rodapé da barra: "‹ Voltar" à esquerda e a opção final (Sem jogador / Sem assistência) à direita.
     * Sem botões, o rodapé some.
     * @param {{ label: string, onClick: () => void } | null} back
     * @param {{ label: string, onClick: () => void } | null} end
     * @returns {void}
     */
    function setFooter(back, end) {
        /** @type {HTMLButtonElement[]} */
        const buttons = [];
        if (back !== null) {
            buttons.push(createTextButton(`\u2039 ${back.label}`, back.onClick));
        }
        if (end !== null) {
            buttons.push(createTextButton(end.label, end.onClick));
        }
        footer.replaceChildren(...buttons);
        setVisible(footer, buttons.length > 0);
    }

    /**
     * Primeiro passo: chips dos tipos de lance do esporte. Tocar numa ação avança na hora.
     * @returns {void}
     */
    function showActionStep() {
        hideOtherForm();
        setFooter(null, null);
        setVisible(status, status.textContent !== "");
        step = "action";
        pendingPlayer = "";
        setStep("action");
        const actions = SPORT_ACTIONS[ctx.getSettings().sport];
        actionRow.replaceChildren(...actions.map((action) => createChip(actionLabel(action), () => chooseAction(action))));
        setVisible(actionRow, true);
        setVisible(whoLabel, false);
        setVisible(whoRow, false);
        setVisible(hint, false);
    }

    /**
     * Escolheu o tipo de lance: vai para "Quem fez?".
     * @param {string} action
     * @returns {void}
     */
    function chooseAction(action) {
        state.action = action;
        showPlayerStep();
        restartTimer();
    }

    /**
     * Segundo passo: "Voltar", "Outro nome", jogadores ativos e "Sem jogador". Sem jogadores cadastrados, mostra a dica.
     * @returns {void}
     */
    function showPlayerStep() {
        hideOtherForm();
        setVisible(status, false);
        step = "player";
        setStep("player");
        setVisible(actionRow, false);
        setVisible(whoLabel, false);
        setVisible(whoRow, true);
        const players = activePlayers(ctx.getSettings());
        const other = createChip(t("tag.bar.otherName"), showOtherForm);
        const named = players.map((name) => createChip(name, () => choosePlayer(name)));
        whoRow.replaceChildren(...named, other);
        setVisible(hint, players.length === 0);
        setFooter(
            { label: t("tag.bar.back"), onClick: showActionStep },
            { label: t("tag.bar.noPlayer"), onClick: () => void save("", "") }
        );
    }

    /**
     * Linha de status acima da pergunta (ex.: "Replay salvo, 30 s"); sem texto, a linha some.
     * @param {string} message
     * @returns {void}
     */
    function setStatus(message) {
        status.textContent = message;
        setVisible(status, message !== "");
    }

    /**
     * Terceiro passo: "Voltar" (ao jogador), outros jogadores ativos e "Sem assistência".
     * @param {string} player
     * @param {string[]} others
     * @returns {void}
     */
    function showAssistStep(player, others) {
        step = "assist";
        pendingPlayer = player;
        setVisible(status, false);
        whoLabel.textContent = t("tag.bar.assist");
        setVisible(whoLabel, true);
        setVisible(hint, false);
        hideOtherForm();
        const assists = others.map((name) => createChip(name, () => void save(player, name)));
        whoRow.replaceChildren(...assists);
        setFooter(
            { label: t("tag.bar.back"), onClick: showPlayerStep },
            { label: t("tag.bar.noAssist"), onClick: () => void save(player, "") }
        );
    }

    /**
     * Escolheu o jogador: vai para a assistência quando o esporte usa e há outros jogadores; senão salva.
     * @param {string} player
     * @returns {void}
     */
    function choosePlayer(player) {
        const others = activePlayers(ctx.getSettings()).filter((name) => name.toLowerCase() !== player.toLowerCase());
        if (needsAssist(ctx.getSettings().sport, others)) {
            restartTimer();
            showAssistStep(player, others);
            return;
        }
        void save(player, "");
    }

    /**
     * Confirma o nome digitado em "Outro nome" (botão OK ou Enter) como jogador. Nome vazio não faz nada.
     * @returns {void}
     */
    function confirmOther() {
        const input = asUiInput(otherInput);
        const name = String(input.value).trim();
        if (name === "") {
            return;
        }
        input.value = "";
        hideOtherForm();
        choosePlayer(name);
    }

    /**
     * Cancela o nome digitado e volta aos chips de jogador.
     * @returns {void}
     */
    function cancelOther() {
        asUiInput(otherInput).value = "";
        hideOtherForm();
        restartTimer();
    }

    /**
     * "Pular" do cabeçalho: no tipo de lance fecha sem anotar; quem fez salva só a ação; assistência salva ação e jogador.
     * @returns {void}
     */
    function skipStep() {
        if (step === "action") {
            close();
            return;
        }
        void save(step === "assist" ? pendingPlayer : "", "");
    }

    /**
     * Grava a anotação no replay e fecha a barra. Erro: avisa e mantém a barra aberta para tentar de novo.
     * @param {string} player vazio quando o lance não tem jogador
     * @param {string} assist
     * @returns {Promise<void>}
     */
    async function save(player, assist) {
        const summary = state.summary;
        if (summary === null || state.saving) {
            return;
        }
        state.saving = true;
        const action = state.action;
        try {
            const updated = await updateReplayTag(summary.id, { action, player, assist, note: "" });
            emit(ctx.events, "replay-updated", updated);
            ctx.showToast(t("tag.saved", savedLabel(action, player)));
            if (state.summary === summary) {
                close();
            }
        } catch {
            ctx.showToast(t("tag.saveError"));
            if (state.summary !== null) {
                restartTimer();
            }
        } finally {
            state.saving = false;
        }
    }

    /**
     * Abre a barra para um replay (começa no tipo de lance); se já havia outro aberto, ele é substituído.
     * @param {ReplaySummary} summary
     * @param {string} [message] texto de status no topo da barra (ex.: confirmação do salvamento)
     * @returns {void}
     */
    function open(summary, message = "") {
        state.summary = summary;
        setStatus(message);
        state.action = "";
        asUiInput(otherInput).value = "";
        showActionStep();
        setVisible(element, true);
        restartTimer();
    }

    /**
     * Fecha a barra e cancela o tempo de fechamento automático.
     * @returns {void}
     */
    function close() {
        pauseCloseTimers();
        state.summary = null;
        asUiInput(otherInput).value = "";
        hideOtherForm();
        setVisible(element, false);
    }

    /**
     * Acompanha o visualViewport enquanto o teclado abre, fecha ou rola a página.
     * @returns {void}
     */
    function onViewportChange() {
        if (isTyping()) {
            placeForTyping(true);
        }
    }

    element.addEventListener("pointerdown", restartTimer);
    element.addEventListener("keydown", restartTimer);
    element.addEventListener("input", restartTimer);
    otherInput.addEventListener("keydown", (event) => {
        if (/** @type {KeyboardEvent} */ (event).key === "Enter") {
            confirmOther();
        }
    });
    otherConfirm.addEventListener("click", confirmOther);
    otherCancel.addEventListener("click", cancelOther);
    otherForm.addEventListener("focusin", onOtherFocusIn);
    otherForm.addEventListener("focusout", onOtherFocusOut);
    window.visualViewport?.addEventListener("resize", onViewportChange);
    window.visualViewport?.addEventListener("scroll", onViewportChange);

    return { element, open, close };
}
