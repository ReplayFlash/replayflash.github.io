// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Input.js";
import "@ui5/webcomponents-icons/dist/accept.js";
import { PLAYER_NAME_MAX, SPORT_ACTIONS, SPORTS_WITH_ASSIST, TAG_BAR_TIMEOUT_MS } from "../config/constants.js";
import { actionLabel } from "../core/action-labels.js";
import { activePlayers } from "../core/settings.js";
import { updateReplayTag } from "../core/replay-store.js";
import { t } from "../i18n/i18n.js";
import { asUiInput, emit, h, setVisible } from "./dom.js";

/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {{ element: HTMLElement, open(summary: ReplaySummary): void, close(): void }} TagBar */
/**
 * Estado da barra: replay em anotação (null quando fechada) e a ação escolhida.
 * @typedef {{ summary: ReplaySummary | null, action: string, saving: boolean }} TagBarState
 */

/**
 * Chip grande (alvo de toque de 44px). Com `selected`, vira o chip de seleção de ação.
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
 * Não foca nenhum campo sozinha, para não abrir o teclado no celular.
 * @param {AppContext} ctx
 * @returns {TagBar}
 */
export function createTagBar(ctx) {
    /** @type {TagBarState} */
    const state = { summary: null, action: "", saving: false };
    /** @type {number | undefined} */
    let timer;

    const title = h("span", { class: "tag-bar-title" }, [t("tag.bar.title")]);
    const skip = h("button", { type: "button", class: "tag-chip tag-chip-ghost tag-bar-skip" }, [t("tag.bar.skip")]);
    skip.addEventListener("click", close);
    const actionRow = h("div", { class: "tag-bar-row", role: "group", "aria-label": t("tag.action") });
    const whoLabel = h("span", { class: "tag-bar-label" });
    const whoRow = h("div", { class: "tag-bar-row", role: "group" });
    const otherInput = h("ui5-input", { placeholder: t("tag.bar.otherName"), maxlength: PLAYER_NAME_MAX, "accessible-name": t("tag.bar.otherName") });
    const otherConfirm = h("ui5-button", { icon: "accept", design: "Emphasized", "accessible-name": t("tag.bar.otherName") });
    const otherForm = h("div", { class: "tag-bar-other is-hidden" }, [otherInput, otherConfirm]);
    const head = h("div", { class: "tag-bar-head" }, [title, skip]);
    const element = h("section", { class: "tag-bar is-hidden", "aria-label": t("tag.bar.title") }, [
        head, actionRow, whoLabel, whoRow, otherForm
    ]);

    /**
     * Reinicia o tempo de fechamento automático (cada toque conta como interação).
     * @returns {void}
     */
    function restartTimer() {
        window.clearTimeout(timer);
        timer = window.setTimeout(close, TAG_BAR_TIMEOUT_MS);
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
     * Passo "quem fez": jogadores ativos e "Outro nome". O "Pular" fica fixo no cabeçalho.
     * @returns {void}
     */
    function showPlayerStep() {
        setVisible(whoLabel, false);
        setVisible(otherForm, false);
        const players = activePlayers(ctx.getSettings()).map((name) => createChip(name, () => choosePlayer(name)));
        const other = createChip(t("tag.bar.otherName"), () => setVisible(otherForm, true));
        whoRow.replaceChildren(...players, other);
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
        setVisible(otherForm, false);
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
     * Confirma o nome digitado em "Outro nome" como jogador.
     * @returns {void}
     */
    function confirmOther() {
        const input = asUiInput(otherInput);
        const name = String(input.value).trim();
        if (name === "") {
            return;
        }
        input.value = "";
        choosePlayer(name);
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
     * @returns {void}
     */
    function open(summary) {
        state.summary = summary;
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
        window.clearTimeout(timer);
        timer = undefined;
        state.summary = null;
        setVisible(element, false);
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

    return { element, open, close };
}
