// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Input.js";
import {
    MAX_METRICS_PER_SPORT, MAX_PLAYERS, MAX_TEAMS, METRIC_LABEL_MAX, PLAYER_NAME_MAX, TAG_BAR_TIMEOUT_MS
} from "../config/constants.js";
import { metricLabel, secondQuestion, secondTitle, teamLabel, thirdQuestion, thirdTitle } from "../core/metric-labels.js";
import { cleanName } from "../core/player-list.js";
import { setReplayPlay } from "../core/replay-store.js";
import { activePlayersOf, metricsFor, newId, playingTeams, sameName, teamsFor } from "../core/settings.js";
import { t } from "../i18n/i18n.js";
import { asUiInput, emit, h, setVisible } from "./dom.js";

/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {import("../core/play-store.js").PlayInput} PlayInput */
/** @typedef {import("../core/settings.js").MetricDef} MetricDef */
/** @typedef {import("../core/settings.js").Settings} Settings */
/** @typedef {import("../core/settings.js").Sport} Sport */
/** @typedef {import("../core/settings.js").Team} Team */
/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {{ element: HTMLElement, open(summary: ReplaySummary, message?: string): void, close(): void }} TagBar */
/** Passos da barra: tipo de lance, quem fez, a 2ª pessoa e a 3ª pessoa (quem sofreu). @typedef {"metric" | "who" | "second" | "third"} Step */
/**
 * Estado da barra: replay em anotação (null quando fechada), passo, tipo e respostas já escolhidas, times de quem fez
 * e da 3ª pessoa, e se está salvando.
 * @typedef {{ summary: ReplaySummary | null, step: Step, metric: MetricDef | null, player: string, second: string, teamId: string, thirdTeamId: string, saving: boolean }} TagBarState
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
 * Chip de ação "+ Novo lance" / "+ Outro nome": mesmo chip, com borda tracejada para parecer um botão de adicionar.
 * @param {string} label
 * @param {() => void} onClick
 * @returns {HTMLButtonElement}
 */
function createAddChip(label, onClick) {
    const chip = createChip(label, onClick);
    chip.classList.add("tag-chip-add");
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
 * Título do passo: o tipo de lance; depois "Quem fez?" (gol ou cesta quando for essa a ação); na 2ª e 3ª pessoa, a pergunta do tipo.
 * @param {Step} step
 * @param {MetricDef | null} metric
 * @returns {string}
 */
function stepTitle(step, metric) {
    if (step === "metric" || metric === null) {
        return t("tag.bar.title.action");
    }
    if (step === "second") {
        return secondQuestion(metric);
    }
    if (step === "third") {
        return thirdQuestion(metric);
    }
    if (metric.id === "goal") {
        return t("tag.bar.title.goal");
    }
    if (metric.id === "basket") {
        return t("tag.bar.title.basket");
    }
    return t("tag.bar.title.who");
}

/**
 * Texto do aviso de salvo: "Gol — João", ou só "Gol" quando não há jogador.
 * @param {MetricDef} metric
 * @param {string} player
 * @returns {string}
 */
function savedLabel(metric, player) {
    const label = metricLabel(metric);
    return player === "" ? label : `${label} — ${player}`;
}

/**
 * Time com o nome como jogador ativo; se já existe (sem diferenciar maiúsculas), reaproveita e ativa.
 * @param {Team} team
 * @param {string} name
 * @returns {Team}
 */
function withPlayer(team, name) {
    if (!team.players.some((player) => sameName(player.name, name))) {
        return { ...team, players: [...team.players, { name, active: true }] };
    }
    return { ...team, players: team.players.map((player) => (sameName(player.name, name) ? { ...player, active: true } : player)) };
}

/**
 * Time padrão do esporte, criado quando não há nenhum para receber o jogador.
 * @param {Sport} sport
 * @returns {Team}
 */
function newDefaultTeam(sport) {
    return { id: newId("t"), name: "", sport, active: true, players: [] };
}

/**
 * Cópia do mapa de tipos de lance com a lista nova para o esporte.
 * @param {Settings} settings
 * @param {Sport} sport
 * @param {MetricDef[]} list
 * @returns {Record<Sport, MetricDef[]>}
 */
function metricsWith(settings, sport, list) {
    const metrics = { ...settings.metrics };
    metrics[sport] = list;
    return metrics;
}

/**
 * Time do esporte atual pelo id, ou null.
 * @param {Settings} settings
 * @param {string} teamId
 * @returns {Team | null}
 */
function findSportTeam(settings, teamId) {
    return teamsFor(settings, settings.sport).find((team) => team.id === teamId) ?? null;
}

/**
 * Jogadores ativos do time pelo id; vazio quando o time não existe.
 * @param {Settings} settings
 * @param {string} teamId
 * @returns {string[]}
 */
function namesOfTeam(settings, teamId) {
    const team = findSportTeam(settings, teamId);
    return team ? activePlayersOf(team) : [];
}

/**
 * Tira o nome do autor da lista (sem diferenciar maiúsculas).
 * @param {string[]} names
 * @param {string} name
 * @returns {string[]}
 */
function othersThan(names, name) {
    return names.filter((item) => !sameName(item, name));
}

/**
 * Time padrão da 3ª pessoa: o primeiro que joga e não é o do autor (o adversário); "" quando não há outro time jogando.
 * @param {Team[]} playing
 * @param {string} authorTeamId
 * @returns {string}
 */
function opponentTeamId(playing, authorTeamId) {
    return playing.find((team) => team.id !== authorTeamId)?.id ?? "";
}

/**
 * Barra de anotação sobreposta ao palco. Passos: tipo de lance, quem fez (time e jogador), a 2ª pessoa quando o tipo
 * pergunta e a 3ª pessoa (ex.: goleiro que sofreu o gol). "Outro…", "Outro nome" cadastram na hora (tipo, jogador no
 * time). Não foca nenhum campo sozinha, para não abrir o teclado no celular; só o campo "Outro" foca, a pedido do toque.
 * @param {AppContext} ctx
 * @returns {TagBar}
 */
export function createTagBar(ctx) {
    /** @type {TagBarState} */
    const state = { summary: null, step: "metric", metric: null, player: "", second: "", teamId: "", thirdTeamId: "", saving: false };
    /** @type {number | undefined} */
    let timer;
    /** @type {number | undefined} */
    let blurTimer;

    const status = h("p", { class: "tag-bar-status is-hidden", role: "status" });
    const title = h("span", { class: "tag-bar-title" });
    const skip = h("button", { type: "button", class: "tag-bar-skip" }, [t("tag.bar.skip")]);
    skip.addEventListener("click", skipStep);
    const metricRow = h("div", { class: "tag-bar-row tag-bar-players", role: "group", "aria-label": t("tag.action") });
    const teamRow = h("div", { class: "tag-bar-row tag-bar-teams is-hidden", role: "group", "aria-label": t("tag.bar.teams") });
    const whoRow = h("div", { class: "tag-bar-row tag-bar-players", role: "group" });
    const hint = h("p", { class: "tag-bar-hint is-hidden" }, [t("tag.bar.noPlayers")]);
    const footer = h("div", { class: "tag-bar-footer is-hidden" });
    const otherInput = h("ui5-input", { placeholder: t("tag.bar.playerName"), maxlength: PLAYER_NAME_MAX, "accessible-name": t("tag.bar.playerName") });
    const otherCancel = h("ui5-button", { design: "Transparent", class: "tag-bar-cancel" }, [t("tag.bar.cancel")]);
    const otherConfirm = h("ui5-button", { design: "Emphasized", class: "tag-bar-confirm" }, [t("tag.bar.confirm")]);
    const otherActions = h("div", { class: "tag-bar-other-actions" }, [otherCancel, otherConfirm]);
    const otherForm = h("div", { class: "tag-bar-other is-hidden" }, [otherInput, otherActions]);
    const head = h("div", { class: "tag-bar-head" }, [title, skip]);
    const element = h("section", { class: "tag-bar is-hidden" }, [
        status, head, metricRow, teamRow, whoRow, hint, otherForm, footer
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
        if (!isTyping()) {
            armCloseTimer();
        }
    }

    /**
     * Agenda o fechamento automático.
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
     * Marca as listas de chips que têm mais conteúdo do que cabe (mostra o degradê embaixo).
     * @returns {void}
     */
    function refreshScrollHint() {
        for (const row of [metricRow, whoRow]) {
            row.classList.toggle("is-scrollable", row.scrollHeight > row.clientHeight + 1);
        }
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
     * Título visível e rótulo acessível da seção, conforme o passo atual.
     * @returns {void}
     */
    function setStep() {
        const text = stepTitle(state.step, state.metric);
        title.textContent = text;
        element.setAttribute("aria-label", text);
    }

    /**
     * Campo "Outro…" aberto e focado (o toque conta como gesto para abrir o teclado). Nome do lance ou do jogador, conforme o passo.
     * @returns {void}
     */
    function showOtherForm() {
        pauseCloseTimers();
        const forMetric = state.step === "metric";
        const label = t(forMetric ? "tag.bar.metricName" : "tag.bar.playerName");
        otherInput.setAttribute("placeholder", label);
        otherInput.setAttribute("accessible-name", label);
        otherInput.setAttribute("maxlength", String(forMetric ? METRIC_LABEL_MAX : PLAYER_NAME_MAX));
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
     * Esconde o campo "Outro…" e devolve a barra ao normal.
     * @returns {void}
     */
    function hideOtherForm() {
        setVisible(otherForm, false);
        placeForTyping(false);
    }

    /**
     * Rodapé: "‹ Voltar" à esquerda e a opção final à direita. Sem botões, o rodapé some.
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
     * Linha de status acima da pergunta (ex.: "Replay salvo, 30 s"); sem texto, a linha some.
     * @param {string} message
     * @returns {void}
     */
    function setStatus(message) {
        status.textContent = message;
        setVisible(status, message !== "");
    }

    /**
     * Time em uso: o escolhido nesta sessão se ainda estiver jogando; senão o primeiro que joga.
     * @param {Settings} settings
     * @returns {Team | null}
     */
    function activeTeam(settings) {
        const playing = playingTeams(settings);
        return playing.find((team) => team.id === state.teamId) ?? playing[0] ?? null;
    }

    /**
     * Zera as respostas do lance em anotação (jogador, 2ª pessoa e time da 3ª pessoa).
     * @returns {void}
     */
    function resetAnswers() {
        state.player = "";
        state.second = "";
        state.thirdTeamId = "";
    }

    /**
     * Monta a entrada do lance com os nomes resolvidos no momento (o histórico não muda se renomear depois).
     * @param {ReplaySummary} summary
     * @param {MetricDef} metric
     * @param {{ player: string, second: string, third: string }} answers
     * @returns {PlayInput}
     */
    function buildInput(summary, metric, answers) {
        const settings = ctx.getSettings();
        const team = activeTeam(settings);
        const thirdTeam = answers.third === "" ? null : findSportTeam(settings, state.thirdTeamId);
        const hasSecond = metric.second !== "none";
        const hasThird = metric.third !== "none";
        return {
            replayId: summary.id,
            createdAt: summary.createdAt,
            sport: settings.sport,
            metricId: metric.id,
            metricLabel: metricLabel(metric),
            teamId: team?.id ?? "",
            teamName: team ? teamLabel(team) : "",
            player: answers.player,
            secondRole: metric.second,
            secondLabel: hasSecond ? secondTitle(metric.second, metric.secondLabel) : "",
            second: hasSecond ? answers.second : "",
            thirdRole: metric.third,
            thirdLabel: hasThird ? thirdTitle(metric.third, metric.thirdLabel) : "",
            third: hasThird ? answers.third : "",
            thirdTeamId: thirdTeam?.id ?? "",
            thirdTeamName: thirdTeam ? teamLabel(thirdTeam) : "",
            note: ""
        };
    }

    /**
     * Grava a anotação no replay e fecha a barra. Erro: avisa e mantém a barra aberta para tentar de novo.
     * @param {string} player vazio quando o lance não tem jogador
     * @param {string} second vazio quando não há 2ª pessoa
     * @param {string} third vazio quando não há 3ª pessoa
     * @returns {Promise<void>}
     */
    async function save(player, second, third) {
        const summary = state.summary;
        const metric = state.metric;
        if (summary === null || metric === null || state.saving) {
            return;
        }
        state.saving = true;
        try {
            const updated = await setReplayPlay(summary.id, buildInput(summary, metric, { player, second, third }));
            emit(ctx.events, "replay-updated", updated);
            ctx.showToast(t("tag.saved", savedLabel(metric, player)));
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
     * Primeiro passo: chips dos tipos de lance do esporte e "Outro…". Tocar num tipo avança na hora.
     * @returns {void}
     */
    function showMetricStep() {
        hideOtherForm();
        setFooter(null, null);
        state.step = "metric";
        state.metric = null;
        resetAnswers();
        setStep();
        const settings = ctx.getSettings();
        const chips = metricsFor(settings, settings.sport).map((def) => createChip(metricLabel(def), () => chooseMetric(def)));
        metricRow.replaceChildren(...chips, createAddChip(t("tag.bar.otherMetric"), showOtherForm));
        setVisible(metricRow, true);
        setVisible(teamRow, false);
        setVisible(whoRow, false);
        setVisible(hint, false);
        setVisible(status, status.textContent !== "");
        refreshScrollHint();
    }

    /**
     * Chips dos times que jogam hoje (só quando há 2 ou mais); o time selecionado fica marcado.
     * @param {Team[]} playing
     * @param {string} selectedId
     * @param {(teamId: string) => void} onPick
     * @returns {void}
     */
    function renderTeamChips(playing, selectedId, onPick) {
        const chips = playing.map((team) => {
            const chip = createChip(teamLabel(team), () => onPick(team.id));
            chip.setAttribute("aria-pressed", String(team.id === selectedId));
            return chip;
        });
        teamRow.replaceChildren(...chips);
        setVisible(teamRow, playing.length >= 2);
    }

    /**
     * Chips de pessoas (jogadores ativos) com "+ Outro nome" no fim.
     * @param {string[]} names
     * @param {(name: string) => void} pick
     * @returns {void}
     */
    function renderPersonRow(names, pick) {
        whoRow.replaceChildren(...names.map((name) => createChip(name, () => pick(name))), createAddChip(t("tag.bar.otherName"), showOtherForm));
        setVisible(whoRow, true);
    }

    /**
     * Segundo passo: "Quem fez?" com os times (se há mais de um), os jogadores ativos do time, "Outro nome" e "Sem jogador".
     * @returns {void}
     */
    function showWhoStep() {
        hideOtherForm();
        state.step = "who";
        state.player = "";
        setStep();
        setVisible(status, false);
        setVisible(metricRow, false);
        const settings = ctx.getSettings();
        const current = activeTeam(settings);
        renderTeamChips(playingTeams(settings), current?.id ?? "", selectTeam);
        const names = namesOfTeam(settings, current?.id ?? "");
        renderPersonRow(names, choosePlayer);
        setVisible(hint, names.length === 0);
        setFooter(
            { label: t("tag.bar.back"), onClick: showMetricStep },
            { label: t("tag.bar.noPlayer"), onClick: chooseNoPlayer }
        );
        refreshScrollHint();
    }

    /**
     * "Sem jogador" em "Quem fez?": o tipo com 3ª pessoa segue para o passo do goleiro (sem autor, sem 2ª pessoa);
     * senão salva só o tipo.
     * @returns {void}
     */
    function chooseNoPlayer() {
        restartTimer();
        if (state.metric !== null && state.metric.third !== "none") {
            state.player = "";
            state.second = "";
            state.thirdTeamId = "";
            showThirdStep();
            return;
        }
        void save("", "", "");
    }

    /**
     * Terceiro passo (só quando o tipo pergunta a 2ª pessoa): jogadores do mesmo time menos quem fez, "Outro nome" e "Ninguém".
     * @returns {void}
     */
    function showSecondStep() {
        hideOtherForm();
        if (state.metric === null) {
            return;
        }
        state.step = "second";
        setStep();
        setVisible(status, false);
        setVisible(metricRow, false);
        setVisible(teamRow, false);
        setVisible(hint, false);
        const settings = ctx.getSettings();
        const current = activeTeam(settings);
        renderPersonRow(othersThan(namesOfTeam(settings, current?.id ?? ""), state.player), pickSecond);
        setFooter(
            { label: t("tag.bar.back"), onClick: showWhoStep },
            { label: t("tag.bar.nobody"), onClick: () => pickSecond("") }
        );
        refreshScrollHint();
    }

    /**
     * Quarto passo (só quando o tipo tem 3ª pessoa, ex.: goleiro): time (o adversário por padrão), jogadores ativos
     * desse time menos quem fez, "Outro nome" e "Ninguém". "Voltar" vai ao passo da 2ª pessoa, ou a "Quem fez?".
     * @returns {void}
     */
    function showThirdStep() {
        hideOtherForm();
        const metric = state.metric;
        if (metric === null) {
            return;
        }
        state.step = "third";
        setStep();
        setVisible(status, false);
        setVisible(metricRow, false);
        setVisible(hint, false);
        const settings = ctx.getSettings();
        const playing = playingTeams(settings);
        const authorTeamId = activeTeam(settings)?.id ?? "";
        if (!playing.some((team) => team.id === state.thirdTeamId)) {
            state.thirdTeamId = opponentTeamId(playing, authorTeamId);
        }
        renderTeamChips(playing, state.thirdTeamId, selectThirdTeam);
        const all = namesOfTeam(settings, state.thirdTeamId);
        renderPersonRow(othersThan(all, state.player), pickThird);
        setVisible(hint, all.length === 0);
        const back = metric.second !== "none" && state.player !== "" ? showSecondStep : showWhoStep;
        setFooter(
            { label: t("tag.bar.back"), onClick: back },
            { label: t("tag.bar.nobody"), onClick: () => void save(state.player, state.second, "") }
        );
        refreshScrollHint();
    }

    /**
     * Escolheu o tipo de lance: vai para "Quem fez?" (ou salva na hora, se o tipo não pergunta quem fez).
     * @param {MetricDef} metric
     * @returns {void}
     */
    function chooseMetric(metric) {
        state.metric = metric;
        restartTimer();
        if (!metric.askWho) {
            void save("", "", "");
            return;
        }
        showWhoStep();
    }

    /**
     * Escolheu o time em "Quem fez?" e segue com os jogadores dele.
     * @param {string} teamId
     * @returns {void}
     */
    function selectTeam(teamId) {
        state.teamId = teamId;
        restartTimer();
        showWhoStep();
    }

    /**
     * Escolheu o time da 3ª pessoa e segue com os jogadores dele.
     * @param {string} teamId
     * @returns {void}
     */
    function selectThirdTeam(teamId) {
        state.thirdTeamId = teamId;
        restartTimer();
        showThirdStep();
    }

    /**
     * Escolheu quem fez: segue para a 2ª pessoa quando o tipo pergunta; senão para a 3ª ou salva.
     * @param {string} name
     * @returns {void}
     */
    function choosePlayer(name) {
        state.player = name;
        state.second = "";
        state.thirdTeamId = "";
        restartTimer();
        if (state.metric !== null && state.metric.second !== "none") {
            showSecondStep();
            return;
        }
        continueAfterSecond();
    }

    /**
     * Escolheu a 2ª pessoa ("" para "Ninguém"): segue para a 3ª pessoa quando o tipo pergunta; senão salva.
     * @param {string} name
     * @returns {void}
     */
    function pickSecond(name) {
        state.second = name;
        restartTimer();
        continueAfterSecond();
    }

    /**
     * Depois da 2ª pessoa: a 3ª pessoa quando o tipo pergunta; senão salva com o que já foi escolhido.
     * @returns {void}
     */
    function continueAfterSecond() {
        if (state.metric !== null && state.metric.third !== "none") {
            showThirdStep();
            return;
        }
        void save(state.player, state.second, "");
    }

    /**
     * Escolheu a 3ª pessoa ("" para "Ninguém"): salva o lance completo.
     * @param {string} name
     * @returns {void}
     */
    function pickThird(name) {
        restartTimer();
        void save(state.player, state.second, name);
    }

    /**
     * Cadastra o tipo digitado em "Outro…" (ou reaproveita um igual) e segue para "Quem fez?".
     * @param {string} name
     * @returns {void}
     */
    function addMetric(name) {
        const settings = ctx.getSettings();
        const list = metricsFor(settings, settings.sport);
        const label = Array.from(name).slice(0, METRIC_LABEL_MAX).join("");
        const existing = list.find((def) => sameName(metricLabel(def), label));
        if (existing) {
            chooseMetric(existing);
            return;
        }
        if (list.length >= MAX_METRICS_PER_SPORT) {
            ctx.showToast(t("tag.bar.limit"));
            restartTimer();
            return;
        }
        /** @type {MetricDef} */
        const def = { id: newId("m"), label, askWho: true, second: "none", secondLabel: "", third: "none", thirdLabel: "" };
        ctx.updateSettings({ metrics: metricsWith(settings, settings.sport, [...list, def]) });
        chooseMetric(def);
    }

    /**
     * Cadastra o nome no time indicado: o time, senão o primeiro do esporte (que passa a jogar hoje), senão cria o time padrão.
     * @param {string} name
     * @param {string} teamId time escolhido na tela ("" quando não há nenhum jogando)
     * @returns {string | null} id do time que recebeu o nome; null quando o limite de times ou jogadores foi atingido (com aviso)
     */
    function addPlayerToTeam(name, teamId) {
        const settings = ctx.getSettings();
        const sportTeams = teamsFor(settings, settings.sport);
        const existing = sportTeams.find((team) => team.id === teamId) ?? sportTeams[0] ?? null;
        const base = existing ?? newDefaultTeam(settings.sport);
        const full = base.players.length >= MAX_PLAYERS && !base.players.some((player) => sameName(player.name, name));
        if (full || (existing === null && settings.teams.length >= MAX_TEAMS)) {
            ctx.showToast(t("tag.bar.limit"));
            return null;
        }
        const next = { ...withPlayer(base, name), active: true };
        const teams = existing ? settings.teams.map((team) => (team.id === next.id ? next : team)) : [...settings.teams, next];
        ctx.updateSettings({ teams });
        return next.id;
    }

    /**
     * Time que recebe o nome digitado no passo atual: o da 3ª pessoa no quarto passo; senão o de quem fez.
     * @returns {string}
     */
    function targetTeamId() {
        if (state.step === "third") {
            return state.thirdTeamId;
        }
        return activeTeam(ctx.getSettings())?.id ?? "";
    }

    /**
     * Guarda o time que recebeu o nome digitado (o da 3ª pessoa no quarto passo; senão o de quem fez).
     * @param {string} teamId
     * @returns {void}
     */
    function rememberTeam(teamId) {
        if (state.step === "third") {
            state.thirdTeamId = teamId;
            return;
        }
        state.teamId = teamId;
    }

    /**
     * Segue com o nome escolhido no passo atual (quem fez, 2ª pessoa ou 3ª pessoa).
     * @param {string} name
     * @returns {void}
     */
    function pickName(name) {
        if (state.step === "who") {
            choosePlayer(name);
            return;
        }
        if (state.step === "second") {
            pickSecond(name);
            return;
        }
        pickThird(name);
    }

    /**
     * Nome que não pode ser usado no passo atual: quem fez (no passo da 2ª e da 3ª pessoa) e, na 3ª pessoa, a 2ª pessoa.
     * @param {string} name
     * @returns {boolean}
     */
    function isTakenName(name) {
        if (state.step === "metric") {
            return false;
        }
        if (sameName(name, state.player)) {
            return true;
        }
        return state.step === "third" && state.second !== "" && sameName(name, state.second);
    }

    /**
     * Cadastra o nome digitado no time da etapa. Na 3ª pessoa sem time (só há um time jogando, ou nenhum) só registra
     * no lance, sem cadastrar em time nenhum.
     * @param {string} name
     * @returns {string | null} id do time (ou "" sem time); null quando o limite foi atingido
     */
    function registerName(name) {
        if (state.step === "third" && state.thirdTeamId === "") {
            return "";
        }
        return addPlayerToTeam(name, targetTeamId());
    }

    /**
     * Confirma o nome digitado (botão OK ou Enter). Nome vazio não faz nada.
     * Tipo: cadastra o lance. Jogador, 2ª ou 3ª pessoa: cadastra no time e segue. Quem fez não pode ser a 2ª ou 3ª pessoa.
     * @returns {void}
     */
    function confirmOther() {
        const input = asUiInput(otherInput);
        const name = cleanName(String(input.value));
        if (name === "") {
            return;
        }
        input.value = "";
        if (isTakenName(name)) {
            return;
        }
        hideOtherForm();
        if (state.step === "metric") {
            addMetric(name);
            return;
        }
        const teamId = registerName(name);
        if (teamId === null) {
            restartTimer();
            return;
        }
        rememberTeam(teamId);
        pickName(name);
    }

    /**
     * Cancela o nome digitado e volta aos chips.
     * @returns {void}
     */
    function cancelOther() {
        asUiInput(otherInput).value = "";
        hideOtherForm();
        restartTimer();
    }

    /**
     * "Pular" do cabeçalho: no tipo de lance fecha sem anotar; em "Quem fez?" salva só o tipo; na 2ª pessoa salva
     * tipo e jogador; na 3ª pessoa salva tipo, jogador e 2ª pessoa, sem a 3ª.
     * @returns {void}
     */
    function skipStep() {
        if (state.step === "metric") {
            close();
            return;
        }
        if (state.step === "who") {
            void save("", "", "");
            return;
        }
        void save(state.player, state.step === "third" ? state.second : "", "");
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
        asUiInput(otherInput).value = "";
        showMetricStep();
        setVisible(element, true);
        refreshScrollHint();
        restartTimer();
    }

    /**
     * Fecha a barra e cancela o tempo de fechamento automático.
     * @returns {void}
     */
    function close() {
        pauseCloseTimers();
        state.summary = null;
        state.metric = null;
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
    window.addEventListener("resize", refreshScrollHint);
    window.visualViewport?.addEventListener("resize", onViewportChange);
    window.visualViewport?.addEventListener("scroll", onViewportChange);

    return { element, open, close };
}
