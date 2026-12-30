// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/ComboBox.js";
import "@ui5/webcomponents/dist/ComboBoxItem.js";
import "@ui5/webcomponents/dist/Dialog.js";
import "@ui5/webcomponents/dist/Option.js";
import "@ui5/webcomponents/dist/Select.js";
import "@ui5/webcomponents/dist/TextArea.js";
import { metricLabel, playRolesText, secondQuestion, secondTitle, teamLabel, thirdQuestion, thirdTitle } from "../core/metric-labels.js";
import { metricsFor, sameName, teamsFor, withMetric, withPlayer } from "../core/settings.js";
import { deletePlay, savePlay } from "../core/play-store.js";
import { cleanName } from "../core/player-list.js";
import { METRIC_LABEL_MAX } from "../config/constants.js";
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
 * Valores iniciais de um lance novo (sem vídeo), vindos da tela do jogador ou do card. sport null = esporte das
 * configurações. Campos vazios ficam vazios; a 2ª e a 3ª pessoa só valem quando o tipo de lance tem essa função.
 * @typedef {{ sport: Sport | null, metricId: string, player: string, second: string, third: string }} PlayPreset
 */
/**
 * Alvo do editor: lance de um replay (replayId) ou lance sem vídeo (replayId null); play é null em lance novo.
 * createdAt é a data que o lance terá ao gravar.
 * @typedef {{ replayId: string | null, play: Play | null, createdAt: number }} EditTarget
 */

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
    const items = options.map((option) => h("ui5-option", { value: option.value }, [option.label]));
    select.replaceChildren(...items);
    options.forEach((option, index) => {
        /** @type {HTMLElement & { selected: boolean }} */ (items[index]).selected = option.value === current;
    });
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

const NEW_METRIC = "__new__";

/**
 * Pessoa já cadastrada em algum time do esporte (sem diferenciar maiúsculas).
 * @param {Settings} settings
 * @param {Sport} sport
 * @param {string} name
 * @returns {boolean}
 */
function isRegistered(settings, sport, name) {
    return teamWithPlayer(teamsFor(settings, sport), name) !== null;
}

/**
 * Cadastra no time do lance os nomes que ainda não estão em nenhum time: jogador e 2ª pessoa vão para o time escolhido;
 * a 3ª pessoa só entra no time dela (o do goleiro) quando ele já é conhecido. Sem time, nada é cadastrado.
 * @param {Settings} settings
 * @param {PlayInput} input
 * @returns {Settings | null} configurações novas; null quando o limite de times ou jogadores foi atingido
 */
function withNewPeople(settings, input) {
    /** @type {[string, string][]} */
    const pairs = [[input.teamId, input.player], [input.teamId, input.second], [input.thirdTeamId, input.third]];
    let next = settings;
    for (const [teamId, name] of pairs) {
        const knownTeam = teamsFor(next, input.sport).some((team) => team.id === teamId);
        if (!knownTeam || name === "" || isRegistered(next, input.sport, name)) {
            continue;
        }
        const result = withPlayer(next, input.sport, teamId, name);
        if (result.teamId === null) {
            return null;
        }
        next = result.settings;
    }
    return next;
}

/**
 * Grava o alvo: lance de replay usa setReplayPlay (devolve o resumo do replay); lance sem vídeo usa savePlay ou
 * deletePlay. input null remove o lance.
 * @param {EditTarget} target
 * @param {PlayInput | null} input
 * @returns {Promise<ReplaySummary | null>} resumo do replay quando o lance tinha vídeo, senão null
 */
async function writeTarget(target, input) {
    if (target.replayId !== null) {
        return setReplayPlay(target.replayId, input);
    }
    if (input !== null) {
        await savePlay(input, target.play?.id);
    } else if (target.play) {
        await deletePlay(target.play.id);
    }
    return null;
}

/**
 * Diálogo de edição do lance: lance, time, jogador, 2ª e 3ª pessoa e observação. Serve para o lance de um replay
 * (createTagEditor.open) e para lance sem vídeo (openPlay e openNew). Salvar e remover avisam "replay-updated" quando
 * o lance tinha vídeo; onClose roda sempre que o diálogo fecha (salvar, cancelar ou fechamento pela tela).
 * @param {AppContext} ctx
 * @param {() => void} [onClose]
 * @returns {{
 *   element: HTMLElement,
 *   open: (replay: ReplaySummary) => void,
 *   openPlay: (play: Play) => void,
 *   openNew: (createdAt: number, preset: PlayPreset) => void,
 *   close: () => void
 * }}
 */
export function createTagEditor(ctx, onClose) {
    /** @type {EditTarget | null} */
    let target = null;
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
    const metricNameInput = h("ui5-input", { class: "tag-editor-new-metric", maxlength: METRIC_LABEL_MAX, "accessible-name": t("tag.editor.newMetric") });
    const metricNameField = field(t("tag.editor.newMetric"), metricNameInput);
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
        metricField.element, metricNameField.element, teamField.element, playerField.element, secondField.element, thirdField.element,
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
        const creating = isNewMetric();
        setVisible(metricNameField.element, creating);
        saveButton.toggleAttribute("disabled", def === null && !creating);
    }

    /**
     * @returns {boolean} true quando o lance escolhido é "+ Novo lance" (nome digitado)
     */
    function isNewMetric() {
        return textOf(metricSelect) === NEW_METRIC;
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
     * @param {EditTarget} current
     * @returns {PlayInput}
     */
    function buildInput(def, current) {
        const team = selectedTeam();
        const hasSecond = def.second !== "none";
        const hasThird = def.third !== "none";
        const third = hasThird ? textOf(thirdInput) : "";
        const thirdTeam = thirdTeamOf(teams, current.play, third);
        return {
            replayId: current.replayId,
            createdAt: current.createdAt,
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
            onConfirm: () => void persist(null, ctx.getSettings())
        });
    }

    /**
     * Lance do editor: o escolhido, ou um novo cadastrado nas configurações do esporte (igual à barra).
     * @returns {{ def: MetricDef, settings: Settings } | null} null sem lance, com nome vazio ou sem espaço para tipo novo
     */
    function resolveMetric() {
        const settings = ctx.getSettings();
        if (!isNewMetric()) {
            const def = selectedDef();
            return def ? { def, settings } : null;
        }
        const name = cleanName(textOf(metricNameInput));
        if (name === "") {
            return null;
        }
        const result = withMetric(settings, sport, name);
        if (result.metric === null) {
            ctx.showToast(t("tag.bar.limit"));
            return null;
        }
        return { def: result.metric, settings: result.settings };
    }

    /**
     * Grava (ou remove, com null) o alvo atual e avisa "replay-updated" quando o lance tinha vídeo. Antes de gravar,
     * salva no esporte o tipo novo e as pessoas que ainda não estão em time nenhum.
     * @param {PlayInput | null} input
     * @param {Settings} settings configurações já com o tipo novo (se houver)
     * @returns {Promise<void>}
     */
    async function persist(input, settings) {
        if (target === null || busy) {
            return;
        }
        const current = target;
        busy = true;
        try {
            const next = input === null ? settings : withNewPeople(settings, input);
            if (next === null) {
                ctx.showToast(t("tag.bar.limit"));
                return;
            }
            const summary = await writeTarget(current, input);
            if (next !== ctx.getSettings()) {
                ctx.updateSettings({ metrics: next.metrics, teams: next.teams });
            }
            close();
            if (summary) {
                emit(ctx.events, "replay-updated", summary);
            } else {
                emit(ctx.events, "plays-changed", null);
            }
        } catch {
            ctx.showToast(t("tag.saveError"));
        } finally {
            busy = false;
        }
    }

    /**
     * Salvar: exige um tipo de lance escolhido (ou um nome novo).
     * @returns {void}
     */
    function onSave() {
        if (target === null) {
            return;
        }
        const choice = resolveMetric();
        if (choice !== null) {
            void persist(buildInput(choice.def, target), choice.settings);
        }
    }

    /**
     * Preenche os campos com o lance atual ou, sem lance, com os valores iniciais (preset) do lance novo.
     * @param {Play | null} play
     * @param {PlayPreset | null} preset
     * @returns {void}
     */
    function fillFields(play, preset) {
        const settings = ctx.getSettings();
        sport = play?.sport ?? preset?.sport ?? settings.sport;
        defs = metricChoices(settings, sport, play);
        teams = teamChoices(settings, sport, play);
        const metricId = play?.metricId ?? preset?.metricId ?? "";
        const metricOptions = defs.map((def) => ({ value: def.id, label: metricLabel(def) }));
        const placeholder = metricId === "" ? [{ value: "", label: t("tag.editor.pickMetric") }] : [];
        const newOption = [{ value: NEW_METRIC, label: t("tag.bar.otherMetric") }];
        renderOptions(metricSelect, [...placeholder, ...metricOptions, ...newOption], metricId);
        asUiInput(metricNameInput).value = "";
        const teamId = play ? play.teamId : (teams.find((team) => team.active)?.id ?? "");
        const teamOptions = teams.map((team) => ({ value: team.id, label: teamLabel(team) }));
        renderOptions(teamSelect, [{ value: "", label: t("tag.editor.noTeam") }, ...teamOptions], teamId);
        asUiInput(noteInput).value = play?.note ?? "";
        refreshPlayerNames();
        asUiInput(playerInput).value = play?.player ?? preset?.player ?? "";
        asUiInput(secondInput).value = play?.second ?? preset?.second ?? "";
        asUiInput(thirdInput).value = play?.third ?? preset?.third ?? "";
        setVisible(removeButton, play !== null);
    }

    /**
     * Abre o editor com o alvo dado.
     * @param {EditTarget} next
     * @param {PlayPreset | null} preset
     * @param {string} headerText
     * @returns {void}
     */
    function show(next, preset, headerText) {
        target = next;
        fillFields(next.play, preset);
        refreshFields();
        dialog.setAttribute("header-text", headerText);
        dialog.setAttribute("open", "");
    }

    /**
     * Abre o editor preenchido com o lance atual do replay.
     * @param {ReplaySummary} replay
     * @returns {void}
     */
    function open(replay) {
        const play = replay.play;
        show({ replayId: replay.id, play, createdAt: play?.createdAt ?? replay.createdAt }, null, t("tag.edit"));
    }

    /**
     * Abre o editor com um lance existente (com ou sem vídeo).
     * @param {Play} play
     * @returns {void}
     */
    function openPlay(play) {
        show({ replayId: play.replayId, play, createdAt: play.createdAt }, null, t("tag.edit"));
    }

    /**
     * Abre o editor para um lance novo sem vídeo, com a data dada e os valores iniciais.
     * @param {number} createdAt
     * @param {PlayPreset} preset
     * @returns {void}
     */
    function openNew(createdAt, preset) {
        show({ replayId: null, play: null, createdAt }, preset, t("summary.addPlayTitle"));
    }

    metricSelect.addEventListener("change", refreshFields);
    teamSelect.addEventListener("change", refreshPlayerNames);
    saveButton.addEventListener("click", onSave);
    removeButton.addEventListener("click", askRemove);
    cancelButton.addEventListener("click", close);
    dialog.addEventListener("close", () => {
        target = null;
        onClose?.();
    });

    return { element: host, open, openPlay, openNew, close };
}
