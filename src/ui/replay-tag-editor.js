// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/ComboBox.js";
import "@ui5/webcomponents/dist/ComboBoxItem.js";
import "@ui5/webcomponents/dist/Dialog.js";
import "@ui5/webcomponents/dist/Option.js";
import "@ui5/webcomponents/dist/Select.js";
import "@ui5/webcomponents/dist/TextArea.js";
import { metricLabel, playRolesText, secondQuestion, secondTitle, teamLabel, thirdQuestion, thirdTitle } from "../core/metric-labels.js";
import { metricsFor, playingTeams, sameName, teamsFor } from "../core/settings.js";
import { setReplayPlay } from "../core/replay-store.js";
import { t } from "../i18n/i18n.js";
import { asUiInput, emit, h, setVisible } from "./dom.js";
import { createConfirmDialog } from "./confirm-dialog.js";

/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {import("../core/play-store.js").Play} Play */
/** @typedef {import("../core/play-store.js").PlayInput} PlayInput */
/** @typedef {import("../core/settings.js").MetricDef} MetricDef */
/** @typedef {import("../core/settings.js").Settings} Settings */
/** @typedef {import("../core/settings.js").Sport} Sport */
/** @typedef {import("../core/settings.js").Team} Team */
/** @typedef {import("./app-context.js").AppContext} AppContext */

/**
 * Texto curto do lance: "Gol — Ailson (assist. James · goleiro Lucas)". Vazio quando o replay não tem lance.
 * @param {Play | null} play
 * @returns {string}
 */
export function playSummaryText(play) {
    if (play === null) {
        return "";
    }
    const main = [play.metricLabel, play.player].filter((part) => part.length > 0).join(" — ");
    const roles = playRolesText(play);
    return roles === "" ? main : `${main} ${roles}`;
}

/**
 * Rótulo visível acima do campo, com a referência para atualizar o texto depois.
 * @param {string} labelText
 * @param {HTMLElement} control
 * @returns {{ element: HTMLElement, label: HTMLElement }}
 */
function field(labelText, control) {
    const label = h("span", { class: "tag-editor-label", "aria-hidden": "true" }, [labelText]);
    return { element: h("div", { class: "tag-editor-field" }, [label, control]), label };
}

/**
 * Nomes de todos os times do esporte (sem repetir, sem diferenciar maiúsculas) para a 3ª pessoa.
 * @param {Team[]} teams
 * @returns {string[]}
 */
function allPlayerNames(teams) {
    /** @type {string[]} */
    const names = [];
    for (const team of teams) {
        for (const name of playerNames(team)) {
            if (!names.some((item) => sameName(item, name))) {
                names.push(name);
            }
        }
    }
    return names;
}

/**
 * Time que tem o jogador com esse nome (sem diferenciar maiúsculas); null quando o nome não está em time nenhum.
 * @param {Team[]} teams
 * @param {string} name
 * @returns {Team | null}
 */
function teamWithPlayer(teams, name) {
    return teams.find((team) => team.players.some((player) => sameName(player.name, name))) ?? null;
}

/**
 * Time da 3ª pessoa: o time que contém o nome; se nenhum contém e o nome não mudou em relação ao lance salvo,
 * mantém o time que ele já tinha. Sem nome, ou nome novo fora de qualquer time, fica vazio.
 * @param {Team[]} teams
 * @param {Play | null} previous lance salvo antes desta edição
 * @param {string} third nome da 3ª pessoa escolhido agora ("" quando não há)
 * @returns {{ id: string, name: string }}
 */
function thirdTeamOf(teams, previous, third) {
    const team = third === "" ? null : teamWithPlayer(teams, third);
    if (team) {
        return { id: team.id, name: teamLabel(team) };
    }
    const kept = previous !== null && third !== "" && sameName(previous.third, third);
    return kept ? { id: previous.thirdTeamId, name: previous.thirdTeamName } : { id: "", name: "" };
}

/**
 * @param {HTMLElement} element
 * @returns {string}
 */
function textOf(element) {
    return String(asUiInput(element).value ?? "");
}

/**
 * Nomes do time para as sugestões: quem está jogando hoje vem primeiro.
 * @param {Team | undefined} team
 * @returns {string[]}
 */
function playerNames(team) {
    if (!team) {
        return [];
    }
    return [...team.players].sort((a, b) => Number(b.active) - Number(a.active)).map((player) => player.name);
}

/**
 * Tipos de lance do editor; se o lance usa um tipo que já foi removido, ele entra no fim para não se perder.
 * @param {Settings} settings
 * @param {Sport} sport
 * @param {Play | null} play
 * @returns {MetricDef[]}
 */
function metricChoices(settings, sport, play) {
    const defs = [...metricsFor(settings, sport)];
    if (play && !defs.some((def) => def.id === play.metricId)) {
        defs.push({
            id: play.metricId, label: play.metricLabel, askWho: true, second: play.secondRole, secondLabel: play.secondLabel,
            third: play.thirdRole, thirdLabel: play.thirdLabel
        });
    }
    return defs;
}

/**
 * Times do esporte; se o lance aponta para um time apagado, ele entra no fim para não se perder.
 * @param {Settings} settings
 * @param {Sport} sport
 * @param {Play | null} play
 * @returns {Team[]}
 */
function teamChoices(settings, sport, play) {
    const teams = [...teamsFor(settings, sport)];
    if (play && play.teamId !== "" && !teams.some((team) => team.id === play.teamId)) {
        teams.push({ id: play.teamId, name: play.teamName, sport, active: false, players: [] });
    }
    return teams;
}

/**
 * Preenche um select com opções de valor e rótulo, marcando a atual.
 * @param {HTMLElement} select
 * @param {{ value: string, label: string }[]} options
 * @param {string} current
 * @returns {void}
 */
function renderOptions(select, options, current) {
    select.replaceChildren(...options.map((option) => h("ui5-option", { value: option.value, selected: option.value === current }, [option.label])));
    asUiInput(select).value = current;
}

/**
 * Preenche as sugestões do combobox e define o texto atual.
 * @param {HTMLElement} combo
 * @param {string[]} names
 * @param {string} value
 * @returns {void}
 */
function fillCombo(combo, names, value) {
    combo.replaceChildren(...names.map((name) => h("ui5-cb-item", { text: name })));
    asUiInput(combo).value = value;
}

/**
 * Diálogo de edição do lance do replay: lance, time, jogador, 2ª pessoa e observação.
 * Salvar grava pelo setReplayPlay e emite "replay-updated" com o resumo novo; "Remover lance" tira só o lance.
 * onClose roda sempre que o diálogo fecha (salvar, cancelar ou fechamento pela tela).
 * @param {AppContext} ctx
 * @param {() => void} [onClose]
 * @returns {{ element: HTMLElement, open: (replay: ReplaySummary) => void, close: () => void }}
 */
export function createTagEditor(ctx, onClose) {
    /** @type {ReplaySummary | null} */
    let current = null;
    /** @type {Sport} */
    let sport = "generic";
    /** @type {MetricDef[]} */
    let defs = [];
    /** @type {Team[]} */
    let teams = [];
    let busy = false;

    const metricSelect = h("ui5-select", { "accessible-name": t("tag.editor.metric") });
    const teamSelect = h("ui5-select", { "accessible-name": t("tag.editor.team") });
    const playerInput = h("ui5-combobox", { "accessible-name": t("tag.player") });
    const secondInput = h("ui5-combobox", { "accessible-name": t("tag.bar.playerName") });
    const metricField = field(t("tag.editor.metric"), metricSelect);
    const teamField = field(t("tag.editor.team"), teamSelect);
    const playerField = field(t("tag.player"), playerInput);
    const secondField = field("", secondInput);
    const thirdInput = h("ui5-combobox", { "accessible-name": t("tag.bar.playerName") });
    const thirdField = field("", thirdInput);
    const noteInput = h("ui5-textarea", { "accessible-name": t("tag.note"), rows: 3 });
    const saveButton = h("ui5-button", { design: "Emphasized" }, [t("tag.save")]);
    const removeButton = h("ui5-button", { design: "Transparent" }, [t("tag.remove")]);
    const cancelButton = h("ui5-button", { design: "Transparent" }, [t("replays.cancel")]);
    const body = h("div", { class: "tag-editor-body" }, [
        metricField.element, teamField.element, playerField.element, secondField.element, thirdField.element,
        field(t("tag.note"), noteInput).element
    ]);
    const footer = h("div", { slot: "footer", class: "dialog-footer" }, [saveButton, removeButton, cancelButton]);
    const dialog = h("ui5-dialog", { class: "tag-editor", "header-text": t("tag.edit") }, [body, footer]);
    const removeConfirm = createConfirmDialog();
    const host = h("div", { class: "tag-editor-host" }, [dialog, removeConfirm.element]);

    /**
     * @returns {MetricDef | null}
     */
    function selectedDef() {
        const id = textOf(metricSelect);
        return defs.find((def) => def.id === id) ?? null;
    }

    /**
     * @returns {Team | null}
     */
    function selectedTeam() {
        const id = textOf(teamSelect);
        return teams.find((team) => team.id === id) ?? null;
    }

    /**
     * Pergunta da 2ª e da 3ª pessoa só quando o tipo de lance tem uma; sem tipo escolhido, o salvar fica desabilitado.
     * @returns {void}
     */
    function refreshFields() {
        const def = selectedDef();
        const question = def ? secondQuestion(def) : "";
        secondField.label.textContent = question;
        secondInput.setAttribute("accessible-name", question);
        setVisible(secondField.element, question !== "");
        const thirdQuestionText = def ? thirdQuestion(def) : "";
        thirdField.label.textContent = thirdQuestionText;
        thirdInput.setAttribute("accessible-name", thirdQuestionText);
        setVisible(thirdField.element, thirdQuestionText !== "");
        saveButton.toggleAttribute("disabled", def === null);
    }

    /**
     * Sugestões de jogador e 2ª pessoa seguem o time escolhido; a 3ª pessoa usa os jogadores de todos os times do esporte.
     * O texto digitado é mantido.
     * @returns {void}
     */
    function refreshPlayerNames() {
        const names = playerNames(selectedTeam() ?? undefined);
        fillCombo(playerInput, names, textOf(playerInput));
        fillCombo(secondInput, names, textOf(secondInput));
        fillCombo(thirdInput, allPlayerNames(teams), textOf(thirdInput));
    }

    /**
     * Monta a entrada do lance a partir do que está no editor. A 3ª pessoa só vale quando o tipo de lance tem uma;
     * o time dela é o time que tem esse jogador (vazio quando não está em nenhum).
     * @param {MetricDef} def
     * @param {ReplaySummary} replay
     * @returns {PlayInput}
     */
    function buildInput(def, replay) {
        const team = selectedTeam();
        const hasSecond = def.second !== "none";
        const hasThird = def.third !== "none";
        const third = hasThird ? textOf(thirdInput) : "";
        const thirdTeam = thirdTeamOf(teams, replay.play, third);
        return {
            replayId: replay.id,
            createdAt: replay.play?.createdAt ?? replay.createdAt,
            sport,
            metricId: def.id,
            metricLabel: metricLabel(def),
            teamId: team?.id ?? "",
            teamName: team ? teamLabel(team) : "",
            player: textOf(playerInput),
            secondRole: def.second,
            secondLabel: hasSecond ? secondTitle(def.second, def.secondLabel) : "",
            second: hasSecond ? textOf(secondInput) : "",
            thirdRole: def.third,
            thirdLabel: hasThird ? thirdTitle(def.third, def.thirdLabel) : "",
            third,
            thirdTeamId: thirdTeam.id,
            thirdTeamName: thirdTeam.name,
            note: textOf(noteInput)
        };
    }

    /**
     * @returns {void}
     */
    function close() {
        dialog.removeAttribute("open");
        removeConfirm.element.removeAttribute("open");
    }

    /**
     * Pede confirmação antes de remover o lance (o replay continua, sem anotação).
     * @returns {void}
     */
    function askRemove() {
        removeConfirm.open({
            title: t("tag.remove"),
            text: t("replays.deleteConfirm.text"),
            confirmText: t("tag.remove"),
            negative: true,
            onConfirm: () => void persist(null)
        });
    }

    /**
     * Grava (ou remove, com null) o lance e avisa as outras partes por "replay-updated".
     * @param {PlayInput | null} input
     * @returns {Promise<void>}
     */
    async function persist(input) {
        if (current === null || busy) {
            return;
        }
        const id = current.id;
        busy = true;
        try {
            const summary = await setReplayPlay(id, input);
            close();
            emit(ctx.events, "replay-updated", summary);
        } catch {
            ctx.showToast(t("tag.saveError"));
        } finally {
            busy = false;
        }
    }

    /**
     * Salvar: exige um tipo de lance escolhido.
     * @returns {void}
     */
    function onSave() {
        const def = selectedDef();
        if (current === null || def === null) {
            return;
        }
        void persist(buildInput(def, current));
    }

    /**
     * Preenche os campos com o lance atual (ou com o padrão de um replay sem lance).
     * @param {ReplaySummary} replay
     * @returns {void}
     */
    function fillFields(replay) {
        const { play } = replay;
        const settings = ctx.getSettings();
        sport = play?.sport ?? settings.sport;
        defs = metricChoices(settings, sport, play);
        teams = teamChoices(settings, sport, play);
        const metricOptions = defs.map((def) => ({ value: def.id, label: metricLabel(def) }));
        const placeholder = play === null ? [{ value: "", label: t("tag.editor.pickMetric") }] : [];
        renderOptions(metricSelect, [...placeholder, ...metricOptions], play?.metricId ?? "");
        const teamId = play ? play.teamId : (playingTeams(settings)[0]?.id ?? "");
        const teamOptions = teams.map((team) => ({ value: team.id, label: teamLabel(team) }));
        renderOptions(teamSelect, [{ value: "", label: t("tag.editor.noTeam") }, ...teamOptions], teamId);
        asUiInput(noteInput).value = play?.note ?? "";
        refreshPlayerNames();
        asUiInput(playerInput).value = play?.player ?? "";
        asUiInput(secondInput).value = play?.second ?? "";
        asUiInput(thirdInput).value = play?.third ?? "";
        setVisible(removeButton, play !== null);
    }

    /**
     * Abre o editor preenchido com o lance atual do replay.
     * @param {ReplaySummary} replay
     * @returns {void}
     */
    function open(replay) {
        current = replay;
        fillFields(replay);
        refreshFields();
        dialog.setAttribute("open", "");
    }

    metricSelect.addEventListener("change", refreshFields);
    teamSelect.addEventListener("change", refreshPlayerNames);
    saveButton.addEventListener("click", onSave);
    removeButton.addEventListener("click", askRemove);
    cancelButton.addEventListener("click", close);
    dialog.addEventListener("close", () => {
        if (!dialog.hasAttribute("open")) {
            current = null;
            onClose?.();
        }
    });

    return { element: host, open, close };
}
