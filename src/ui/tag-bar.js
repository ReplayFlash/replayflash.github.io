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
 * Estado da barra: replay em anotação (null quando fechada) e a ação escolhida.
 * @typedef {{ summary: ReplaySummary | null, action: string, saving: boolean }} TagBarState
 */

const VIEWPORT_MARGIN_PX = 8;
const BLUR_RESUME_MS = 300;

/**
 * Chip de escolha (alvo de toque de 36px). Com `selected`, vira o chip de seleção de ação.
 * @param {string} label
 * @param {() => void} onClick
 * @param {boolean} [selected]
 * @returns {HTMLButtonElement}
 */
function createChip(label, onClick, selected) {
    const chip = /** @type {HTMLButtonElement} */ (h("button", {
        type: "button",
        class: "tag-chip",
        "aria-pressed": selected === undefined ? undefined : String(selected)
    }, [label]));
    chip.addEventListener("click", onClick);
    return chip;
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
 * Barra de anotação sobreposta ao palco: ação, jogador e (em futebol/basquete) assistência.
 * Não foca nenhum campo sozinha, para não abrir o teclado no celular; só o "Outro nome" foca, a pedido do toque.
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

    const status = h("p", { class: "tag-bar-status is-hidden", role: "status" });
    const title = h("span", { class: "tag-bar-title" }, [t("tag.bar.title")]);
    const skip = h("button", { type: "button", class: "tag-bar-skip" }, [t("tag.bar.skip")]);
    skip.addEventListener("click", close);
    const actionRow = h("div", { class: "tag-bar-row", role: "group", "aria-label": t("tag.action") });
    const whoLabel = h("span", { class: "tag-bar-label" });
    const whoRow = h("div", { class: "tag-bar-row", role: "group" });
    const otherInput = h("ui5-input", { placeholder: t("tag.bar.otherName"), maxlength: PLAYER_NAME_MAX, "accessible-name": t("tag.bar.otherName") });
    const otherCancel = h("ui5-button", { design: "Transparent", class: "tag-bar-cancel" }, [t("tag.bar.cancel")]);
    const otherConfirm = h("ui5-button", { design: "Emphasized", class: "tag-bar-confirm" }, [t("tag.bar.confirm")]);
    const otherActions = h("div", { class: "tag-bar-other-actions" }, [otherCancel, otherConfirm]);
    const otherForm = h("div", { class: "tag-bar-other is-hidden" }, [otherInput, otherActions]);
    const head = h("div", { class: "tag-bar-head" }, [title, skip]);
    const element = h("section", { class: "tag-bar is-hidden", "aria-label": t("tag.bar.title") }, [
        status, head, actionRow, whoLabel, whoRow, otherForm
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
     * Chips das ações do esporte; a ação escolhida fica marcada.
     * @returns {void}
     */
    function renderActions() {
        const actions = SPORT_ACTIONS[ctx.getSettings().sport];
        actionRow.replaceChildren(...actions.map((action) => createChip(actionLabel(action), () => {
            state.action = action;
            renderActions();
            restartTimer();
        }, action === state.action)));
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
     * Passo "quem fez": jogadores ativos e "Outro nome". O "Pular" fica fixo no cabeçalho.
     * @returns {void}
     */
    function showPlayerStep() {
        setVisible(whoLabel, false);
        hideOtherForm();
        const other = createChip(t("tag.bar.otherName"), showOtherForm);
        const players = activePlayers(ctx.getSettings()).map((name) => createChip(name, () => choosePlayer(name)));
        whoRow.replaceChildren(other, ...players);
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
     * Passo "Assistência?": outros jogadores ativos e "Sem assistência".
     * @param {string} player
     * @param {string[]} others
     * @returns {void}
     */
    function showAssistStep(player, others) {
        whoLabel.textContent = t("tag.bar.assist");
        setVisible(whoLabel, true);
        hideOtherForm();
        const assists = others.map((name) => createChip(name, () => void save(player, name)));
        assists.push(createChip(t("tag.bar.noAssist"), () => void save(player, "")));
        whoRow.replaceChildren(...assists);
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
     * Grava a anotação no replay e fecha a barra. Erro: avisa e mantém a barra aberta para tentar de novo.
     * @param {string} player
     * @param {string} assist
     * @returns {Promise<void>}
     */
    async function save(player, assist) {
        const summary = state.summary;
        if (summary === null || state.saving) {
            return;
        }
        state.saving = true;
        try {
            const updated = await updateReplayTag(summary.id, { action: state.action, player, assist, note: "" });
            emit(ctx.events, "replay-updated", updated);
            ctx.showToast(t("tag.saved", `${actionLabel(state.action)} — ${player}`));
            if (state.summary === summary) {
                close();
            }
        } catch {
            ctx.showToast(t("tag.saveError"));
            restartTimer();
        } finally {
            state.saving = false;
        }
    }

    /**
     * Abre a barra para um replay; se já havia outro aberto, ele é substituído.
     * @param {ReplaySummary} summary
     * @param {string} [message] texto de status no topo da barra (ex.: confirmação do salvamento)
     * @returns {void}
     */
    function open(summary, message = "") {
        state.summary = summary;
        setStatus(message);
        state.saving = false;
        state.action = SPORT_ACTIONS[ctx.getSettings().sport][0];
        asUiInput(otherInput).value = "";
        renderActions();
        showPlayerStep();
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
