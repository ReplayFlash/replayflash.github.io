// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Dialog.js";
import "@ui5/webcomponents/dist/Input.js";
import "@ui5/webcomponents/dist/Option.js";
import "@ui5/webcomponents/dist/Select.js";
import "@ui5/webcomponents/dist/SegmentedButton.js";
import "@ui5/webcomponents/dist/SegmentedButtonItem.js";
import "@ui5/webcomponents/dist/TextArea.js";
import "@ui5/webcomponents-icons/dist/video.js";
import { metricLabel, personalName, playMetricTitle, playRolesText, secondQuestion, sportLabel, teamLabel, thirdQuestion } from "../core/metric-labels.js";
import { metricsFor, opponentTeamId, sameName, teamsFor, withMetric, withPlayer } from "../core/settings.js";
import { deletePlay, isEmptyPersonLabel, savePlay } from "../core/play-store.js";
import { cleanName } from "../core/player-list.js";
import { linkPlayIds, resolvePlay } from "../core/play-names.js";
import { dayKey, withDay } from "../core/match-report.js";
import { METRIC_LABEL_MAX, PLAYER_NAME_MAX, SPORTS } from "../config/constants.js";
import { setReplayPlay } from "../core/replay-store.js";
import { parseYoutubeId } from "../core/youtube.js";
import { saveVideoPlay } from "../core/play-video.js";
import { t } from "../i18n/i18n.js";
import { asUiInput, emit, h, setVisible } from "./dom.js";
import { createConfirmDialog } from "./confirm-dialog.js";

/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {import("../core/play-store.js").Play} Play */
/** @typedef {import("../core/play-store.js").PlayInput} PlayInput */
/** @typedef {import("../core/play-store.js").PlayOutcome} PlayOutcome */
/** @typedef {import("../core/settings.js").MetricDef} MetricDef */
/** @typedef {import("../core/settings.js").Settings} Settings */
/** @typedef {import("../core/settings.js").Sport} Sport */
/** @typedef {import("../core/settings.js").Team} Team */
/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {import("../core/play-video.js").PlayVideo} PlayVideo */
/**
 * Valores iniciais de um lance novo (sem vídeo), vindos da tela do jogador ou do card. sport null = esporte das
 * configurações. Campos vazios ficam vazios; a 2ª e a 3ª pessoa só valem quando o tipo de lance tem essa função.
 * @typedef {{ sport: Sport | null, metricId: string, player: string, second: string, third: string }} PlayPreset
 */
/**
 * Alvo do editor: lance de um replay (replayId) ou lance sem vídeo (replayId null); play é null em lance novo.
 * createdAt é a data que o lance terá ao gravar (só o dia muda; a hora vem daqui).
 * @typedef {{ replayId: string | null, play: Play | null, createdAt: number }} EditTarget
 */
/**
 * Campo de pessoa do lance (jogador, 2ª ou 3ª pessoa): a lista, o campo do nome novo e a ajuda ou o erro embaixo.
 * @typedef {{ element: HTMLElement, label: HTMLElement, select: HTMLElement, newInput: HTMLElement, help: HTMLElement }} PersonRole
 */
/**
 * Resultado de cadastrar as pessoas novas: configurações novas, um texto por pessoa cadastrada ("Marcos (Azul)") e
 * os nomes que ficaram de fora por não ter time conhecido.
 * `input` é o lance com o time que recebeu os nomes (null quando o lance é apagado).
 * @typedef {{ settings: Settings, input: PlayInput | null, added: string[], skipped: string[] }} NewPeople
 */
/** @typedef {NewPeople & { input: PlayInput }} PeopleStep */

const NEW_METRIC = "__new__";
const NEW_PERSON = "__new_person__";
/**
 * Valor da opção vazia nos ui5-select. O ui5-select não casa value "" (cai no texto da opção), então a opção vazia usa
 * este valor e volta a ser "" na leitura (selectValue).
 */
const EMPTY_OPTION = "__none__";

/**
 * Texto curto do lance: "Gol — Ailson (assist. James · goleiro Lucas)". Vazio quando o replay não tem lance.
 * @param {Play | null} play
 * @returns {string}
 */
export function playSummaryText(play) {
    if (play === null) {
        return "";
    }
    const main = [playMetricTitle(play), play.player].filter((part) => part.length > 0).join(" — ");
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
 * Opções do seletor de esporte, na ordem de SPORTS.
 * @returns {{ value: string, label: string }[]}
 */
function sportOptions() {
    return SPORTS.map((sport) => ({ value: sport, label: sportLabel(/** @type {Sport} */ (sport)) }));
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
 * @param {string | null} chosenTeamId time escolhido para a 3ª pessoa nova ("" = Sem time); null quando ela não é nova
 * @returns {{ id: string, name: string }}
 */
function thirdTeamOf(teams, previous, third, chosenTeamId) {
    const team = third === "" ? null : teamWithPlayer(teams, third);
    if (team) {
        return { id: team.id, name: teamLabel(team) };
    }
    if (chosenTeamId !== null) {
        return teamRef(teams, chosenTeamId);
    }
    const kept = previous !== null && third !== "" && sameName(previous.third, third);
    return kept ? { id: previous.thirdTeamId, name: previous.thirdTeamName } : { id: "", name: "" };
}

/**
 * Id e nome de exibição de um time do esporte; vazio quando o id não está entre os times.
 * @param {Team[]} teams
 * @param {string} teamId
 * @returns {{ id: string, name: string }}
 */
function teamRef(teams, teamId) {
    const team = teams.find((item) => item.id === teamId);
    return team ? { id: team.id, name: teamLabel(team) } : { id: "", name: "" };
}

/**
 * Opções de time: "Sem time" primeiro, depois os times do esporte.
 * @param {Team[]} teams
 * @returns {{ value: string, label: string }[]}
 */
function teamOptionsOf(teams) {
    return [{ value: "", label: t("tag.editor.noTeam") }, ...teams.map((team) => ({ value: team.id, label: teamLabel(team) }))];
}

/**
 * @param {HTMLElement} element
 * @returns {string}
 */
function textOf(element) {
    return String(asUiInput(element).value ?? "");
}

/**
 * Valor escolhido num ui5-select: a opção vazia (EMPTY_OPTION) volta a ser "".
 * @param {HTMLElement} select
 * @returns {string}
 */
function selectValue(select) {
    const value = textOf(select);
    return value === EMPTY_OPTION ? "" : value;
}

/**
 * Valor da ui5-option: "" vira EMPTY_OPTION.
 * @param {string} value
 * @returns {string}
 */
function optionValue(value) {
    return value === "" ? EMPTY_OPTION : value;
}

/**
 * Ordem alfabética dos nomes nos seletores: sem diferenciar maiúsculas nem acentos.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function compareNames(a, b) {
    return a.localeCompare(b, undefined, { sensitivity: "base" });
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
 * Tipo de defesa do goleiro ("saved"): o resultado (defesa ou para fora) é perguntado antes do goleiro.
 * @param {MetricDef | null} def
 * @returns {boolean}
 */
function asksOutcome(def) {
    return def !== null && def.third === "saved";
}

/**
 * A 3ª pessoa aparece quando o tipo tem uma. No tipo de defesa do goleiro, só com o resultado "Defesa do goleiro".
 * @param {MetricDef | null} def
 * @param {PlayOutcome} outcome
 * @returns {boolean}
 */
function showsThird(def, outcome) {
    if (def === null || def.third === "none") {
        return false;
    }
    return def.third !== "saved" || outcome === "saved";
}

/**
 * O lance só serve de base para tipos e times quando é do esporte escolhido; de outro esporte, não se aplica.
 * @param {Play | null} play
 * @param {Sport} sport
 * @returns {Play | null}
 */
function playInSport(play, sport) {
    return play !== null && play.sport === sport ? play : null;
}

/**
 * Tipos de lance do editor; se o lance usa um tipo que já foi removido, ele entra no fim para não se perder.
 * @param {Settings} settings
 * @param {Sport} sport
 * @param {Play | null} play lance do mesmo esporte (ou null)
 * @returns {MetricDef[]}
 */
function metricChoices(settings, sport, play) {
    const defs = [...metricsFor(settings, sport)];
    if (play && !defs.some((def) => def.id === play.metricId)) {
        defs.push({
            id: play.metricId, label: playMetricTitle(play), askWho: true, second: play.secondRole, secondLabel: play.secondLabel,
            third: play.thirdRole, thirdLabel: play.thirdLabel, emoji: "", secondEmoji: "", thirdEmoji: ""
        });
    }
    return defs;
}

/**
 * Times do esporte; se o lance aponta para um time apagado, ele entra no fim para não se perder.
 * @param {Settings} settings
 * @param {Sport} sport
 * @param {Play | null} play lance do mesmo esporte (ou null)
 * @returns {Team[]}
 */
function teamChoices(settings, sport, play) {
    const teams = [...teamsFor(settings, sport)];
    if (play && play.teamId !== "" && !teams.some((team) => team.id === play.teamId)) {
        teams.push({ id: play.teamId, name: play.teamName, sport, active: false, players: [], photo: "" });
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
    const items = options.map((option) => h("ui5-option", { value: optionValue(option.value) }, [option.label]));
    select.replaceChildren(...items);
    asUiInput(select).value = optionValue(current);
}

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
 * Texto do aviso de cadastro: "Marcos (Azul)".
 * @param {Settings} settings
 * @param {Sport} sport
 * @param {string} teamId
 * @param {string} name
 * @returns {string}
 */
function registeredText(settings, sport, teamId, name) {
    const team = teamsFor(settings, sport).find((item) => item.id === teamId);
    return t("tag.editor.registeredItem", name, team ? teamLabel(team) : "");
}

/**
 * Quem fez e a 2ª pessoa que ainda não estão em time nenhum entram num time, como na barra de lances. Se o time do lance
 * é conhecido, entram nele; senão entram no primeiro time do esporte (ou criam o padrão) e o lance passa a ser desse time.
 * A 3ª pessoa só entra no time dela (o do goleiro) quando ele já é conhecido; sem isso, fica só no lance (skipped).
 * @param {Settings} settings
 * @param {PlayInput} input
 * @returns {NewPeople | null} null quando o limite de times ou jogadores foi atingido
 */
function withNewPeople(settings, input) {
    /** @type {PeopleStep} */
    const start = { settings, input, added: [], skipped: [] };
    const afterPlayer = addOwnPerson(start, input.player);
    if (afterPlayer === null) {
        return null;
    }
    const afterSecond = addOwnPerson(afterPlayer, afterPlayer.input.second);
    if (afterSecond === null) {
        return null;
    }
    return addThirdPerson(afterSecond);
}

/**
 * Cadastra quem fez ou a 2ª pessoa, se ainda não está em time nenhum. Sem time conhecido no lance, usa o primeiro time
 * do esporte e o lance passa a ser desse time (teamId e teamName).
 * @param {PeopleStep} people
 * @param {string} name
 * @returns {PeopleStep | null} null quando o limite foi atingido
 */
function addOwnPerson(people, name) {
    const { settings, input } = people;
    if (name === "" || isRegistered(settings, input.sport, name)) {
        return people;
    }
    const known = teamsFor(settings, input.sport).some((team) => team.id === input.teamId);
    const result = withPlayer(settings, input.sport, known ? input.teamId : "", name);
    if (result.teamId === null) {
        return null;
    }
    const team = teamsFor(result.settings, input.sport).find((item) => item.id === result.teamId);
    return {
        settings: result.settings,
        input: { ...input, teamId: result.teamId, teamName: team ? teamLabel(team) : "" },
        added: [...people.added, registeredText(result.settings, input.sport, result.teamId, name)],
        skipped: people.skipped
    };
}

/**
 * Cadastra a 3ª pessoa no time dela quando ele é conhecido; sem time conhecido, só fica no lance (skipped).
 * @param {PeopleStep} people
 * @returns {NewPeople | null} null quando o limite foi atingido
 */
function addThirdPerson(people) {
    const { settings, input } = people;
    const name = input.third;
    if (name === "" || isRegistered(settings, input.sport, name)) {
        return people;
    }
    const known = teamsFor(settings, input.sport).some((team) => team.id === input.thirdTeamId);
    if (!known) {
        return { ...people, skipped: [...people.skipped, name] };
    }
    const result = withPlayer(settings, input.sport, input.thirdTeamId, name);
    if (result.teamId === null) {
        return null;
    }
    return {
        ...people,
        settings: result.settings,
        added: [...people.added, registeredText(result.settings, input.sport, result.teamId, name)]
    };
}

/**
 * Texto do toast depois de gravar: os cadastrados e os que ficaram de fora, juntos. "" quando não há nada a dizer.
 * @param {NewPeople} people
 * @returns {string}
 */
function peopleMessage(people) {
    const parts = [];
    if (people.added.length > 0) {
        parts.push(t(people.added.length === 1 ? "tag.editor.registeredOne" : "tag.editor.registeredMany", people.added.join(", ")));
    }
    if (people.skipped.length > 0) {
        parts.push(t("tag.editor.notRegistered", people.skipped.join(", ")));
    }
    return parts.join(" ");
}

/**
 * Grava o alvo: lance de replay usa setReplayPlay; lance sem vídeo usa savePlay ou deletePlay. Com vídeo escolhido, o
 * lance sem vídeo ganha o replay (saveVideoPlay, mesmo id do lance). input null remove o lance.
 * @param {EditTarget} target
 * @param {PlayInput | null} input
 * @param {PlayVideo | null} video vídeo escolhido para um lance sem vídeo
 * @returns {Promise<ReplaySummary | null>} resumo do replay quando o lance tem ou ganhou vídeo, senão null
 */
async function writeTarget(target, input, video) {
    if (target.replayId !== null) {
        return setReplayPlay(target.replayId, input);
    }
    if (input !== null && video !== null) {
        return saveVideoPlay(video, input, target.play ?? undefined);
    }
    if (input !== null) {
        await savePlay(input, target.play?.id);
    } else if (target.play) {
        await deletePlay(target.play.id);
    }
    return null;
}

/**
 * Toast do erro ao gravar: arquivo que o aparelho não consegue ler tem texto próprio; o resto é erro de gravação.
 * @param {unknown} error
 * @returns {string}
 */
function saveErrorText(error) {
    return error instanceof Error && error.message === "mediaError" ? t("tag.editor.videoReadError") : t("tag.saveError");
}

/**
 * Campo de pessoa (jogador, 2ª ou 3ª pessoa): lista com "Sem jogador", os nomes e "+ Novo jogador"; com ele escolhido,
 * aparece o campo do nome novo. A ajuda (ou o erro) fica embaixo do campo.
 * @param {string} labelText
 * @returns {PersonRole}
 */
function personRole(labelText) {
    const select = h("ui5-select", { "accessible-name": labelText });
    const newInput = h("ui5-input", {
        class: "tag-editor-new-person", maxlength: PLAYER_NAME_MAX, "accessible-name": t("tag.editor.newPlayerName")
    });
    const help = h("span", { class: "tag-editor-help", "aria-live": "polite" });
    const { element, label } = field(labelText, select);
    element.append(newInput, help);
    return { element, label, select, newInput, help };
}

/**
 * Nome escolhido no campo: o da lista, ou o digitado quando é "+ Novo jogador" (limpo). Nome digitado que já existe no
 * esporte com outra capitalização vira o nome cadastrado. "" quando não há jogador.
 * @param {PersonRole} role
 * @param {string[]} names nomes cadastrados no esporte
 * @returns {string}
 */
function personName(role, names) {
    const value = selectValue(role.select);
    if (value !== NEW_PERSON) {
        return value;
    }
    const typed = cleanName(textOf(role.newInput));
    if (isEmptyPersonLabel(typed)) {
        return "";
    }
    return names.find((name) => sameName(name, typed)) ?? typed;
}

/**
 * Campo de pessoa visível (o papel existe no lance atual).
 * @param {PersonRole} role
 * @returns {boolean}
 */
function isShown(role) {
    return !role.element.classList.contains("is-hidden");
}

/**
 * Refaz as opções da lista, em ordem alfabética: "Sem jogador" primeiro e "+ Novo jogador" no fim. O nome atual continua
 * selecionado; se não está na lista (outro time, nome antigo), entra como opção extra, para não se perder.
 * @param {PersonRole} role
 * @param {string[]} names
 * @param {string} current nome, "" (sem jogador) ou NEW_PERSON
 * @returns {void}
 */
function renderPersonOptions(role, names, current) {
    const listed = names.find((name) => sameName(name, current)) ?? null;
    const extra = current === "" || current === NEW_PERSON || listed !== null ? [] : [current];
    const options = [
        { value: "", label: t("tag.bar.noPlayer") },
        ...[...names, ...extra].sort(compareNames).map((name) => ({ value: name, label: name })),
        { value: NEW_PERSON, label: t("tag.editor.newPlayer") }
    ];
    renderOptions(role.select, options, listed ?? current);
}

/**
 * Mostra o campo do nome novo quando "+ Novo jogador" está escolhido e a ajuda quando o lance não tem time (o nome
 * novo só fica na lista com time). Limpa qualquer erro anterior.
 * @param {PersonRole} role
 * @param {boolean} noTeam true quando o time do lance é "Sem time"
 * @returns {void}
 */
function refreshPersonRole(role, noTeam) {
    const creating = selectValue(role.select) === NEW_PERSON;
    const hint = creating && noTeam;
    setVisible(role.newInput, creating);
    role.help.textContent = hint ? t("tag.editor.pickTeamForName") : "";
    role.help.classList.remove("is-negative");
    setVisible(role.help, hint);
    role.select.setAttribute("value-state", "None");
    role.newInput.setAttribute("value-state", "None");
}

/**
 * Erro no campo da pessoa (value-state Negative) com o texto embaixo.
 * @param {PersonRole} role
 * @param {string} message
 * @returns {void}
 */
function showPersonError(role, message) {
    role.help.textContent = message;
    role.help.classList.add("is-negative");
    setVisible(role.help, true);
    role.select.setAttribute("value-state", "Negative");
    role.newInput.setAttribute("value-state", "Negative");
}

/**
 * Conflito entre as pessoas do lance (sem diferenciar maiúsculas): jogador igual à 2ª ou à 3ª, e 2ª igual à 3ª.
 * O erro vai no campo que está errado.
 * @param {PlayInput} input
 * @param {PersonRole} playerRole
 * @param {PersonRole} thirdRole
 * @returns {{ role: PersonRole, message: string } | null} null quando não há conflito
 */
function clashOf(input, playerRole, thirdRole) {
    if (input.second !== "" && input.third !== "" && sameName(input.second, input.third)) {
        return { role: thirdRole, message: t("tag.editor.sameSecondThird") };
    }
    if (input.player !== "" && input.second !== "" && sameName(input.player, input.second)) {
        return { role: playerRole, message: t("tag.editor.sameAsSecond") };
    }
    if (input.player !== "" && input.third !== "" && sameName(input.player, input.third)) {
        return { role: playerRole, message: t("tag.editor.sameAsThird") };
    }
    return null;
}

/**
 * Diálogo de edição do lance: esporte, data, lance, time, jogador, 2ª e 3ª pessoa e observação. Serve para o lance de
 * um replay (createTagEditor.open) e para lance sem vídeo (openPlay e openNew). Salvar e remover avisam "replay-updated"
 * quando o lance tinha vídeo; onClose roda sempre que o diálogo fecha (salvar, cancelar ou fechamento pela tela).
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
    let thirdTeamPicked = false;
    /** Resultado do lance de goleiro escolhido nos botões ("" quando nenhum). @type {PlayOutcome} */
    let outcome = "";
    /** @type {File | null} */
    let videoFile = null;

    const sportSelect = h("ui5-select", { "accessible-name": t("settings.sport") });
    const sportField = field(t("settings.sport"), sportSelect);
    const dateInput = /** @type {HTMLInputElement} */ (h("input", {
        type: "date", class: "tag-editor-date", "aria-label": t("tag.editor.date")
    }));
    const dateField = field(t("tag.editor.date"), dateInput);
    const metricSelect = h("ui5-select", { "accessible-name": t("tag.editor.metric") });
    const teamSelect = h("ui5-select", { "accessible-name": t("tag.editor.team") });
    const metricField = field(t("tag.editor.metric"), metricSelect);
    const metricNameInput = h("ui5-input", { class: "tag-editor-new-metric", maxlength: METRIC_LABEL_MAX, "accessible-name": t("tag.editor.newMetric") });
    const metricNameField = field(t("tag.editor.newMetric"), metricNameInput);
    const metricHelp = h("span", { class: "tag-editor-help", "aria-live": "polite" });
    metricNameField.element.append(metricHelp);
    const teamField = field(t("tag.editor.team"), teamSelect);
    const playerRole = personRole(t("tag.player"));
    const secondRole = personRole("");
    const thirdRole = personRole("");
    const thirdTeamSelect = h("ui5-select", { "accessible-name": t("tag.editor.newPlayerTeam") });
    const thirdTeamField = field(t("tag.editor.newPlayerTeam"), thirdTeamSelect);
    thirdRole.element.insertBefore(thirdTeamField.element, thirdRole.help);
    const savedItem = h("ui5-segmented-button-item", {}, [t("tag.outcome.saved")]);
    const offItem = h("ui5-segmented-button-item", {}, [t("tag.outcome.off")]);
    const outcomeSwitch = h("ui5-segmented-button", {
        class: "tag-editor-outcome", "selection-mode": "Multiple", "accessible-name": t("tag.outcome.question")
    }, [savedItem, offItem]);
    const outcomeField = field(t("tag.outcome.question"), outcomeSwitch);
    const roles = [playerRole, secondRole, thirdRole];
    const noteInput = h("ui5-textarea", { "accessible-name": t("tag.note"), rows: 3 });
    const saveButton = h("ui5-button", { design: "Emphasized" }, [t("tag.save")]);
    const removeButton = h("ui5-button", { design: "Transparent" }, [t("tag.remove")]);
    const cancelButton = h("ui5-button", { design: "Transparent" }, [t("replays.cancel")]);
    const videoPicker = /** @type {HTMLInputElement} */ (h("input", { type: "file", accept: "video/*", class: "tag-editor-file-input", tabindex: "-1", "aria-hidden": "true" }));
    const chooseVideoButton = h("ui5-button", { design: "Default", icon: "video" }, [t("tag.editor.chooseVideo")]);
    const videoName = h("span", { class: "tag-editor-video-name" });
    const removeVideoButton = h("ui5-button", { design: "Transparent" }, [t("tag.editor.videoRemove")]);
    const videoFileRow = h("div", { class: "tag-editor-video-row" }, [videoName, removeVideoButton]);
    const youtubeInput = h("ui5-input", { class: "tag-editor-youtube", "accessible-name": t("tag.editor.youtubeLink") });
    const youtubeField = field(t("tag.editor.youtubeLink"), youtubeInput);
    const videoHelp = h("span", { class: "tag-editor-help", "aria-live": "polite" }, [t("tag.editor.videoHelp")]);
    const videoSection = h("div", { class: "tag-editor-field tag-editor-video" }, [
        h("span", { class: "tag-editor-label", "aria-hidden": "true" }, [t("tag.editor.videoTitle")]),
        videoPicker, chooseVideoButton, videoFileRow, youtubeField.element, videoHelp
    ]);
    const body = h("div", { class: "tag-editor-body" }, [
        sportField.element, dateField.element, metricField.element, metricNameField.element, teamField.element,
        playerRole.element, secondRole.element, outcomeField.element, thirdRole.element, videoSection,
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
        const id = selectValue(metricSelect);
        return defs.find((def) => def.id === id) ?? null;
    }

    /**
     * @returns {Team | null}
     */
    function selectedTeam() {
        const id = selectValue(teamSelect);
        return teams.find((team) => team.id === id) ?? null;
    }

    /**
     * @returns {boolean} true quando o lance escolhido é "+ Novo lance" (nome digitado)
     */
    function isNewMetric() {
        return selectValue(metricSelect) === NEW_METRIC;
    }

    /**
     * Ajuda e campo do nome novo das pessoas (o time vale para jogador e 2ª pessoa; a 3ª usa o time escolhido quando é nova).
     * @returns {void}
     */
    function refreshPersonRoles() {
        const noTeam = selectValue(teamSelect) === "";
        refreshPersonRole(playerRole, noTeam);
        refreshPersonRole(secondRole, noTeam);
        refreshPersonRole(thirdRole, false);
        refreshThirdTeam();
    }

    /**
     * Time padrão da 3ª pessoa nova: o adversário entre os times que jogam (o do lance fica de fora); sem adversário, o
     * primeiro time do esporte que não é o do lance. "" quando não há outro time.
     * @returns {string}
     */
    function defaultThirdTeamId() {
        const authorTeamId = selectValue(teamSelect);
        const playing = teams.filter((team) => team.active);
        return opponentTeamId(playing, authorTeamId) || (teams.find((team) => team.id !== authorTeamId)?.id ?? "");
    }

    /**
     * Select do time da 3ª pessoa nova. Enquanto o usuário não escolheu, mostra o padrão (recalculado ao trocar o time do
     * lance); depois de escolher, mantém a escolha enquanto o time existe no esporte.
     * @returns {void}
     */
    function renderThirdTeam() {
        const current = selectValue(thirdTeamSelect);
        const kept = thirdTeamPicked && (current === "" || teams.some((team) => team.id === current));
        renderOptions(thirdTeamSelect, teamOptionsOf(teams), kept ? current : defaultThirdTeamId());
    }

    /**
     * Mostra o select do time quando "+ Novo jogador" está escolhido na 3ª pessoa, e o preenche.
     * @returns {void}
     */
    function refreshThirdTeam() {
        const creating = selectValue(thirdRole.select) === NEW_PERSON;
        setVisible(thirdTeamField.element, creating);
        if (creating) {
            renderThirdTeam();
        }
    }

    /**
     * Time escolhido para a 3ª pessoa nova; null quando ela não é nova (está na lista ou não existe).
     * @returns {string | null}
     */
    function newThirdTeamId() {
        return selectValue(thirdRole.select) === NEW_PERSON ? selectValue(thirdTeamSelect) : null;
    }

    /**
     * Botão do resultado que corresponde ao item (defesa do goleiro ou para fora).
     * @param {HTMLElement} item
     * @returns {PlayOutcome}
     */
    function outcomeOfItem(item) {
        return item === savedItem ? "saved" : "off";
    }

    /**
     * Marca o resultado nos botões ("" deixa os dois desmarcados).
     * @param {PlayOutcome} next
     * @returns {void}
     */
    function setOutcome(next) {
        outcome = next;
        savedItem.toggleAttribute("selected", next === "saved");
        offItem.toggleAttribute("selected", next === "off");
    }

    /**
     * Resultado mudou nos botões. Com seleção múltipla (para desmarcar tocando de novo), fica só o que difere do
     * resultado anterior; sem nenhum novo, o resultado fica vazio.
     * @param {Event} event evento "selection-change" do ui5-segmented-button
     * @returns {void}
     */
    function onOutcomeChange(event) {
        const items = /** @type {CustomEvent<{ selectedItems: HTMLElement[] }>} */ (event).detail.selectedItems;
        const picked = items.map(outcomeOfItem).find((value) => value !== outcome) ?? "";
        setOutcome(picked);
        refreshFields();
    }

    /**
     * Pergunta da 2ª e da 3ª pessoa só quando o tipo de lance tem uma; sem tipo escolhido, o salvar fica desabilitado.
     * O resultado do goleiro aparece só no tipo de defesa, e o goleiro só com o resultado "Defesa do goleiro".
     * @returns {void}
     */
    function refreshFields() {
        const def = selectedDef();
        const question = def ? secondQuestion(def) : "";
        secondRole.label.textContent = question;
        secondRole.select.setAttribute("accessible-name", question);
        setVisible(secondRole.element, question !== "");
        setVisible(outcomeField.element, asksOutcome(def));
        const thirdText = def !== null && showsThird(def, outcome) ? thirdQuestion(def) : "";
        thirdRole.label.textContent = thirdText;
        thirdRole.select.setAttribute("accessible-name", thirdText);
        setVisible(thirdRole.element, thirdText !== "");
        const creating = isNewMetric();
        clearMetricError();
        setVisible(metricNameField.element, creating);
        saveButton.toggleAttribute("disabled", def === null && !creating);
        refreshPersonRoles();
    }

    /**
     * Listas de jogador, 2ª e 3ª pessoa: as de jogador e 2ª pessoa seguem o time escolhido; a 3ª usa os jogadores de
     * todos os times do esporte.
     * @param {string} player nome, "" ou NEW_PERSON
     * @param {string} second nome, "" ou NEW_PERSON
     * @param {string} third nome, "" ou NEW_PERSON
     * @returns {void}
     */
    function fillPersonLists(player, second, third) {
        const names = playerNames(selectedTeam() ?? undefined);
        renderPersonOptions(playerRole, names, player);
        renderPersonOptions(secondRole, names, second);
        renderPersonOptions(thirdRole, allPlayerNames(teams), third);
    }

    /**
     * Refaz as listas mantendo a escolha atual de cada campo (troca de time ou de esporte).
     * @returns {void}
     */
    function refreshPersonLists() {
        fillPersonLists(selectValue(playerRole.select), selectValue(secondRole.select), selectValue(thirdRole.select));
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
        const thirdShown = showsThird(def, outcome);
        const names = allPlayerNames(teams);
        const third = thirdShown ? personName(thirdRole, names) : "";
        const thirdTeam = thirdTeamOf(teams, playInSport(current.play, sport), third, thirdShown ? newThirdTeamId() : null);
        return {
            replayId: current.replayId,
            createdAt: withDay(current.createdAt, textOf(dateInput)),
            sport,
            metricId: def.id,
            metricLabel: metricLabel(def),
            teamId: team?.id ?? "",
            teamName: team ? teamLabel(team) : "",
            player: personName(playerRole, names),
            playerId: "",
            secondRole: def.second,
            secondLabel: hasSecond ? personalName(def.second, def.secondLabel, "tag.second.title") : "",
            second: hasSecond ? personName(secondRole, names) : "",
            secondId: "",
            thirdRole: def.third,
            thirdLabel: hasThird ? personalName(def.third, def.thirdLabel, "tag.third.title") : "",
            third,
            thirdId: "",
            thirdTeamId: thirdTeam.id,
            thirdTeamName: thirdTeam.name,
            outcome: asksOutcome(def) ? outcome : "",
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
            onConfirm: () => void persist(null, ctx.getSettings(), null)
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
            showMetricError(t("tag.editor.newMetricEmpty"));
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
     * Erro no campo do nome do tipo de lance novo (value-state Negative) com o texto embaixo.
     * @param {string} message
     * @returns {void}
     */
    function showMetricError(message) {
        metricNameInput.setAttribute("value-state", "Negative");
        metricHelp.textContent = message;
        metricHelp.classList.add("is-negative");
        setVisible(metricHelp, true);
    }

    /**
     * Tira o erro do nome do tipo de lance novo.
     * @returns {void}
     */
    function clearMetricError() {
        metricNameInput.setAttribute("value-state", "None");
        metricHelp.textContent = "";
        metricHelp.classList.remove("is-negative");
        setVisible(metricHelp, false);
    }

    /**
     * Mostra o arquivo escolhido com o botão "Remover". Escolher um arquivo limpa o link do YouTube (só um por vez).
     * @param {File} file
     * @returns {void}
     */
    function setVideoFile(file) {
        videoFile = file;
        asUiInput(youtubeInput).value = "";
        clearVideoError();
        videoName.textContent = file.name;
        setVisible(videoFileRow, true);
    }

    /**
     * Limpa a escolha de vídeo (arquivo e link do YouTube), por exemplo depois de gravar ou ao abrir o editor.
     * @returns {void}
     */
    function clearVideoInput() {
        clearVideoFile();
        asUiInput(youtubeInput).value = "";
        clearVideoError();
    }

    /**
     * Tira o arquivo escolhido; o link do YouTube não muda.
     * @returns {void}
     */
    function clearVideoFile() {
        videoFile = null;
        videoName.textContent = "";
        setVisible(videoFileRow, false);
    }

    /**
     * Erro do link do YouTube (value-state Negative) com o texto embaixo.
     * @param {string} message
     * @returns {void}
     */
    function showVideoError(message) {
        youtubeInput.setAttribute("value-state", "Negative");
        videoHelp.textContent = message;
        videoHelp.classList.add("is-negative");
    }

    /**
     * Tira o erro do link do YouTube e volta a ajuda do vídeo.
     * @returns {void}
     */
    function clearVideoError() {
        youtubeInput.setAttribute("value-state", "None");
        videoHelp.textContent = t("tag.editor.videoHelp");
        videoHelp.classList.remove("is-negative");
    }

    /**
     * Link do YouTube digitado: com texto, o arquivo escolhido sai (só um vídeo por vez).
     * @returns {void}
     */
    function onYoutubeTyped() {
        if (textOf(youtubeInput) !== "") {
            clearVideoFile();
        }
        clearVideoError();
    }

    /**
     * Arquivo escolhido no seletor do aparelho (o mesmo arquivo pode ser escolhido de novo).
     * @returns {void}
     */
    function onVideoPicked() {
        const file = videoPicker.files?.[0] ?? null;
        videoPicker.value = "";
        if (file) {
            setVideoFile(file);
        }
    }

    /**
     * Confere o link do YouTube: vazio ou válido. Inválido mostra o erro no campo e não grava.
     * @returns {boolean}
     */
    function videoIsValid() {
        const text = textOf(youtubeInput).trim();
        if (text === "" || parseYoutubeId(text) !== null) {
            clearVideoError();
            return true;
        }
        showVideoError(t("tag.editor.youtubeInvalid"));
        return false;
    }

    /**
     * Vídeo escolhido: o arquivo, ou o link do YouTube (já validado). null quando não há vídeo.
     * @returns {PlayVideo | null}
     */
    function chosenVideo() {
        if (videoFile) {
            return { kind: "file", file: videoFile };
        }
        const youtubeId = parseYoutubeId(textOf(youtubeInput));
        return youtubeId === null ? null : { kind: "youtube", youtubeId };
    }

    /**
     * @returns {boolean} true quando há dia escolhido e ele não é depois de hoje (vazio ou futuro não grava)
     */
    function dateIsValid() {
        const day = textOf(dateInput);
        return day !== "" && day <= dayKey(Date.now());
    }

    /**
     * Confere as pessoas antes de gravar: "+ Novo jogador" sem nome, e conflito entre jogador, 2ª e 3ª pessoa. O erro
     * aparece no campo errado.
     * @param {PlayInput} input
     * @returns {boolean} true quando pode gravar
     */
    function peopleAreValid(input) {
        const empty = roles.find((role) => isShown(role) && selectValue(role.select) === NEW_PERSON && cleanName(textOf(role.newInput)) === "");
        if (empty) {
            showPersonError(empty, t("tag.editor.newPlayerEmpty"));
            return false;
        }
        const clash = clashOf(input, playerRole, thirdRole);
        if (clash) {
            showPersonError(clash.role, clash.message);
            return false;
        }
        return true;
    }

    /**
     * Grava (ou remove, com null) o alvo atual e avisa "replay-updated" quando o lance tinha vídeo; lance que ganhou
     * vídeo agora avisa "plays-changed" (a lista de replays recarrega). Antes de gravar, salva no esporte o tipo novo e
     * as pessoas que ainda não estão em time nenhum (só depois do lance gravar).
     * @param {PlayInput | null} input
     * @param {Settings} settings configurações já com o tipo novo (se houver)
     * @param {PlayVideo | null} video vídeo escolhido para um lance sem vídeo
     * @returns {Promise<void>}
     */
    async function persist(input, settings, video) {
        if (target === null || busy) {
            return;
        }
        const current = target;
        busy = true;
        saveButton.toggleAttribute("disabled", true);
        try {
            /** @type {NewPeople | null} */
            const people = input === null ? { settings, input: null, added: [], skipped: [] } : withNewPeople(settings, input);
            if (people === null) {
                ctx.showToast(t("tag.bar.limit"));
                return;
            }
            const linked = people.input === null ? null : linkPlayIds(people.input, people.settings);
            const summary = await writeTarget(current, linked, video);
            if (summary !== null && current.replayId === null) {
                target = { replayId: summary.id, play: summary.play, createdAt: summary.createdAt };
                clearVideoInput();
            }
            if (people.settings !== ctx.getSettings()) {
                ctx.updateSettings({ metrics: people.settings.metrics, teams: people.settings.teams });
            }
            close();
            const message = peopleMessage(people);
            if (message !== "") {
                ctx.showToast(message);
            }
            if (summary !== null && current.replayId !== null) {
                emit(ctx.events, "replay-updated", summary);
            } else {
                emit(ctx.events, "plays-changed", null);
            }
        } catch (error) {
            ctx.showToast(saveErrorText(error));
        } finally {
            busy = false;
            saveButton.toggleAttribute("disabled", false);
        }
    }

    /**
     * Salvar: data válida (hoje ou antes), tipo de lance escolhido (ou nome novo) e pessoas sem nome vazio ou repetido.
     * @returns {void}
     */
    function onSave() {
        if (target === null) {
            return;
        }
        refreshPersonRoles();
        if (!dateIsValid()) {
            ctx.showToast(t("tag.editor.dateInvalid"));
            return;
        }
        if (!videoIsValid()) {
            return;
        }
        const choice = resolveMetric();
        if (choice === null) {
            return;
        }
        const input = buildInput(choice.def, target);
        if (peopleAreValid(input)) {
            void persist(input, choice.settings, target.replayId === null ? chosenVideo() : null);
        }
    }

    /**
     * Opções do tipo de lance; sem tipo escolhido (metricId ""), entra "Escolha o lance".
     * @param {string} metricId
     * @returns {void}
     */
    function renderMetrics(metricId) {
        const placeholder = metricId === "" ? [{ value: "", label: t("tag.editor.pickMetric") }] : [];
        const metricOptions = defs.map((def) => ({ value: def.id, label: metricLabel(def) }));
        const newOption = [{ value: NEW_METRIC, label: t("tag.bar.otherMetric") }];
        renderOptions(metricSelect, [...placeholder, ...metricOptions, ...newOption], metricId);
    }

    /**
     * Opções de time: "Sem time" primeiro, depois os times do esporte.
     * @param {string} teamId
     * @returns {void}
     */
    function renderTeams(teamId) {
        renderOptions(teamSelect, teamOptionsOf(teams), teamId);
    }

    /**
     * @returns {string} id do primeiro time ativo do esporte, ou "" (Sem time)
     */
    function activeTeamId() {
        return teams.find((team) => team.active)?.id ?? "";
    }

    /**
     * Trocar o esporte refaz tipos e times. Tipo e time ficam quando existem no novo esporte (senão vão para
     * "Escolha o lance" e para o time ativo ou "Sem time"). Os nomes de jogador, 2ª e 3ª pessoa são mantidos.
     * @returns {void}
     */
    function onSportChange() {
        if (target === null) {
            return;
        }
        const settings = ctx.getSettings();
        const metricId = selectValue(metricSelect);
        const teamId = selectValue(teamSelect);
        sport = /** @type {Sport} */ (selectValue(sportSelect));
        const play = playInSport(target.play, sport);
        defs = metricChoices(settings, sport, play);
        teams = teamChoices(settings, sport, play);
        const keepMetric = metricId === NEW_METRIC || defs.some((def) => def.id === metricId);
        renderMetrics(keepMetric ? metricId : "");
        const keepTeam = teamId === "" || teams.some((team) => team.id === teamId);
        renderTeams(keepTeam ? teamId : activeTeamId());
        refreshPersonLists();
        refreshFields();
    }

    /**
     * Preenche os campos com o alvo: o lance atual ou, sem lance, os valores iniciais (preset) do lance novo.
     * @param {EditTarget} next
     * @param {PlayPreset | null} preset
     * @returns {void}
     */
    function fillFields(next, preset) {
        const play = next.play;
        const settings = ctx.getSettings();
        sport = play?.sport ?? preset?.sport ?? settings.sport;
        renderOptions(sportSelect, sportOptions(), sport);
        defs = metricChoices(settings, sport, play);
        teams = teamChoices(settings, sport, play);
        renderMetrics(play?.metricId ?? preset?.metricId ?? "");
        renderTeams(play ? play.teamId : activeTeamId());
        asUiInput(metricNameInput).value = "";
        asUiInput(noteInput).value = play?.note ?? "";
        dateInput.max = dayKey(Date.now());
        dateInput.value = dayKey(next.createdAt);
        thirdTeamPicked = false;
        setOutcome(play?.outcome ?? "");
        fillPersonLists(play?.player ?? preset?.player ?? "", play?.second ?? preset?.second ?? "", play?.third ?? preset?.third ?? "");
        for (const role of roles) {
            asUiInput(role.newInput).value = "";
        }
        setVisible(removeButton, play !== null);
        setVisible(videoSection, next.replayId === null);
        clearVideoInput();
    }

    /**
     * Abre o editor com o alvo dado.
     * @param {EditTarget} next
     * @param {PlayPreset | null} preset
     * @param {string} headerText
     * @returns {void}
     */
    function show(next, preset, headerText) {
        const resolved = next.play === null ? next : { ...next, play: resolvePlay(next.play, ctx.getSettings()) };
        target = resolved;
        fillFields(resolved, preset);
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

    sportSelect.addEventListener("change", onSportChange);
    metricSelect.addEventListener("change", refreshFields);
    teamSelect.addEventListener("change", () => {
        refreshPersonLists();
        refreshPersonRoles();
    });
    for (const role of roles) {
        role.select.addEventListener("change", refreshPersonRoles);
    }
    thirdTeamSelect.addEventListener("change", () => {
        thirdTeamPicked = true;
    });
    outcomeSwitch.addEventListener("selection-change", onOutcomeChange);
    chooseVideoButton.addEventListener("click", () => videoPicker.click());
    videoPicker.addEventListener("change", onVideoPicked);
    removeVideoButton.addEventListener("click", clearVideoFile);
    youtubeInput.addEventListener("input", onYoutubeTyped);
    saveButton.addEventListener("click", onSave);
    removeButton.addEventListener("click", askRemove);
    cancelButton.addEventListener("click", close);
    dialog.addEventListener("close", () => {
        target = null;
        clearVideoFile();
        onClose?.();
    });

    return { element: host, open, openPlay, openNew, close };
}
