// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/CheckBox.js";
import "@ui5/webcomponents/dist/Dialog.js";
import "@ui5/webcomponents/dist/Input.js";
import "@ui5/webcomponents/dist/TextArea.js";
import "@ui5/webcomponents-icons/dist/add.js";
import "@ui5/webcomponents-icons/dist/decline.js";
import "@ui5/webcomponents-icons/dist/delete.js";
import "@ui5/webcomponents-icons/dist/download.js";
import "@ui5/webcomponents-icons/dist/edit.js";
import "@ui5/webcomponents-icons/dist/upload.js";
import { MAX_PLAYERS, MAX_TEAMS, PLAYER_NAME_MAX, TEAM_NAME_MAX } from "../config/constants.js";
import { applyPlayerChanges, countPlayerPlays, relinkPlayIds } from "../core/play-edits.js";
import { isEmptyPersonLabel } from "../core/play-store.js";
import { cleanName, formatPlayerList, mergePlayers, parsePlayerNames, playerIdFor } from "../core/player-list.js";
import { sameName } from "../core/settings.js";
import { canShareFile, downloadBlob, shareFile } from "../core/share.js";
import { t } from "../i18n/i18n.js";
import { matchesSearch } from "../core/text-search.js";
import { asUiInput, emit, h, setVisible } from "./dom.js";
import { createSearchField } from "./search-list.js";
import { createTeamPhotoField } from "./team-photo-field.js";
import { personAvatar } from "./team-badge.js";
import { createPlayReassignDialog } from "./play-reassign-dialog.js";
import { createPlayerEditDialog } from "./player-edit-dialog.js";
import { closeDialog, fieldBlock, openDialog } from "./settings-controls.js";

/** @typedef {import("../core/play-edits.js").PlayerChange} PlayerChange */
/** @typedef {import("../core/play-edits.js").PlayerRef} PlayerRef */
/** @typedef {import("../core/settings.js").Player} Player */
/** @typedef {import("../core/settings.js").Team} Team */
/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {import("./confirm-dialog.js").ConfirmDialog} ConfirmDialog */
/** @typedef {import("./play-reassign-dialog.js").ReassignChoice} ReassignChoice */
/** @typedef {{ team: Team, players: Player[], playChanges: PlayerChange[] }} Draft */

const SEARCH_MIN_PLAYERS = 8;
const PLAYERS_FILE_NAME = "jogadores.txt";
const PLAYERS_FILE_TYPE = "text/plain;charset=utf-8";
const PLAYER_AVATAR_SIZE = 28;

/**
 * Jogador como o time o conhece: id e nome.
 * @param {Player} player
 * @returns {PlayerRef}
 */
function refOf(player) {
    return { id: player.id, name: player.name };
}

/**
 * Mudança de lances de um jogador tirado do time, no formato que o core aplica. O destino ("to") é um jogador do
 * rascunho (escolhido pelo id); null quando o destino não existe.
 * @param {PlayerRef} player jogador salvo que sai
 * @param {ReassignChoice} choice
 * @param {Player[]} others jogadores que continuam no rascunho
 * @returns {PlayerChange | null}
 */
function playerChangeOf(player, choice, others) {
    if (choice.action === "delete") {
        return { player, action: "delete" };
    }
    const target = others.find((other) => other.id === choice.to);
    return target === undefined ? null : { player, action: "reassign", to: refOf(target) };
}

/**
 * Troca um time pela versão com as alterações; os demais times ficam como estão.
 * @param {Team[]} teams
 * @param {string} teamId
 * @param {Partial<Team>} patch
 * @returns {Team[]}
 */
export function patchTeam(teams, teamId, patch) {
    return teams.map((team) => (team.id === teamId ? { ...team, ...patch } : team));
}

/**
 * Painel de importação de nomes: colar a lista ou abrir um .txt; "Adicionar à lista" manda o texto adiante.
 * @param {AppContext} ctx
 * @param {(text: string) => void} onImport
 * @returns {{ element: HTMLElement, toggle: () => void, reset: () => void }}
 */
function createImportPanel(ctx, onImport) {
    const placeholder = t("settings.players.importPlaceholder");
    const textarea = h("ui5-textarea", { rows: 6, placeholder, "accessible-name": placeholder });
    const fileInput = /** @type {HTMLInputElement} */ (h("input", { type: "file", accept: ".txt,text/plain", hidden: true }));
    const openFileButton = h("ui5-button", { design: "Transparent", icon: "upload" }, [t("settings.players.openFile")]);
    const addButton = h("ui5-button", { design: "Emphasized", icon: "add" }, [t("team.importNow")]);
    const element = h("div", { class: "import-panel is-hidden" }, [
        textarea,
        h("div", { class: "action-row" }, [openFileButton, addButton]),
        fileInput
    ]);

    /**
     * @returns {void}
     */
    function toggle() {
        setVisible(element, element.classList.contains("is-hidden"));
    }

    /**
     * @returns {void}
     */
    function reset() {
        asUiInput(textarea).value = "";
        setVisible(element, false);
    }

    /**
     * Lê o .txt escolhido e coloca o texto no campo; libera o input para escolher o mesmo arquivo de novo.
     * @returns {Promise<void>}
     */
    async function loadFile() {
        const file = fileInput.files?.[0];
        fileInput.value = "";
        if (file === undefined) {
            return;
        }
        try {
            asUiInput(textarea).value = await file.text();
        } catch {
            ctx.showToast(t("settings.players.fileError"));
        }
    }

    openFileButton.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", () => void loadFile());
    addButton.addEventListener("click", () => onImport(String(asUiInput(textarea).value)));
    return { element, toggle, reset };
}

/**
 * Editor do time: nome, jogadores (adicionar, renomear, jogando hoje, remover), importar/exportar e excluir.
 * Trabalha num rascunho: Salvar grava tudo de uma vez; Fechar descarta. Jogador é identificado pelo id.
 * @param {AppContext} ctx
 * @param {ConfirmDialog} confirm
 * @returns {{ element: HTMLElement, open: (team: Team) => void }}
 */
export function createTeamEditorDialog(ctx, confirm) {
    /** @type {Draft} */
    let draft = { team: { id: "", name: "", sport: "generic", active: true, players: [], photo: "" }, players: [], playChanges: [] };
    let saving = false;
    const nameInput = h("ui5-input", { maxlength: TEAM_NAME_MAX, placeholder: t("team.namePlaceholder"), "accessible-name": t("team.name") });
    const playerInput = h("ui5-input", { maxlength: PLAYER_NAME_MAX, placeholder: t("settings.players.placeholder"), "accessible-name": t("settings.players.placeholder") });
    const playerSearch = createSearchField(t("search.players"), () => renderPlayers());
    const playerList = h("div", { class: "player-list" });
    const importPanel = createImportPanel(ctx, importText);
    const photoField = createTeamPhotoField((message) => ctx.showToast(message));
    const addPlayerButton = h("ui5-button", { icon: "add" }, [t("settings.players.add")]);
    const importButton = h("ui5-button", { design: "Transparent", icon: "upload" }, [t("settings.players.import")]);
    const exportButton = h("ui5-button", { design: "Transparent", icon: "download" }, [t("settings.players.export")]);
    const deleteButton = h("ui5-button", { design: "Negative", icon: "delete" }, [t("team.delete")]);
    const closeButton = h("ui5-button", { design: "Transparent" }, [t("replays.close")]);
    const saveButton = h("ui5-button", { design: "Emphasized" }, [t("dialog.save")]);
    const dangerZone = h("div", { class: "danger-zone" }, [deleteButton]);
    const body = h("div", { class: "match-dialog-body" }, [
        fieldBlock(t("team.name"), nameInput, t("team.nameHelp")),
        photoField.element,
        h("div", { class: "match-field" }, [
            h("span", { class: "setting-label" }, [t("settings.players")]),
            h("p", { class: "card-note" }, [t("team.playersHelp")]),
            h("div", { class: "team-add-row" }, [playerInput, addPlayerButton]),
            playerSearch.element,
            playerList,
            h("div", { class: "action-row" }, [importButton, exportButton]),
            importPanel.element
        ]),
        dangerZone
    ]);
    const footer = h("div", { slot: "footer", class: "dialog-footer" }, [closeButton, saveButton]);
    const dialog = h("ui5-dialog", { class: "match-dialog team-dialog", "header-text": t("team.editorTitle") }, [body, footer]);
    const playDialog = createPlayReassignDialog();
    const editDialog = createPlayerEditDialog((message) => ctx.showToast(message));

    /**
     * Jogador como está salvo: o nome gravado para esse id; sem ele no time salvo, o nome do rascunho.
     * É com essa referência que os lances são achados no histórico.
     * @param {Player} player
     * @returns {PlayerRef}
     */
    function savedRef(player) {
        const saved = ctx.getSettings().teams.find((team) => team.id === draft.team.id)?.players.find((item) => item.id === player.id);
        return { id: player.id, name: saved?.name ?? player.name };
    }

    /**
     * Ids já usados no time: os do rascunho e os dos jogadores que saem com lances no histórico (para um id novo não
     * herdar os lances de quem saiu).
     * @returns {Set<string>}
     */
    function takenIds() {
        return new Set([...draft.players.map((player) => player.id), ...draft.playChanges.map((change) => change.player.id)]);
    }

    /**
     * Motivo para recusar o nome, ou "" quando serve: vazio, reservado (rótulo de opção vazia) ou repetido no time
     * (sem diferenciar maiúsculas). O próprio jogador (exceptId) não conta como repetido: mudar só as maiúsculas vale.
     * @param {string} name nome já limpo
     * @param {string} exceptId id do jogador que está sendo renomeado ("" ao cadastrar)
     * @returns {string}
     */
    function nameProblem(name, exceptId) {
        if (name === "") {
            return t("team.playerNameEmpty");
        }
        if (isEmptyPersonLabel(name)) {
            return t("team.playerNameReserved");
        }
        const repeated = draft.players.some((player) => player.id !== exceptId && sameName(player.name, name));
        return repeated ? t("team.playerExists") : "";
    }

    /**
     * @param {string} id
     * @param {boolean} active
     * @returns {void}
     */
    function setActive(id, active) {
        draft.players = draft.players.map((player) => (player.id === id ? { ...player, active } : player));
    }

    /**
     * Tira o jogador do rascunho.
     * @param {string} id
     * @returns {void}
     */
    function dropPlayer(id) {
        draft.players = draft.players.filter((player) => player.id !== id);
        renderPlayers();
    }

    /**
     * Tira o jogador do rascunho. Time já salvo com lances dele: pergunta se os lances vão para outro jogador do time ou
     * são apagados. A mudança só vai para o histórico no Salvar; Fechar descarta.
     * @param {Player} player
     * @returns {Promise<void>}
     */
    async function removePlayer(player) {
        const { team } = draft;
        if (draft.playChanges.some((change) => change.action === "reassign" && change.to.id === player.id)) {
            ctx.showToast(t("team.saveFirst"));
            return;
        }
        const ref = savedRef(player);
        await relinkPlayIds(ctx.getSettings());
        const count = isSaved(team.id) ? await countPlayerPlays(team.sport, team.id, ref) : 0;
        if (count === 0) {
            dropPlayer(player.id);
            return;
        }
        const others = draft.players.filter((item) => item.id !== player.id);
        const choice = await playDialog.ask({
            title: t("reassign.playerTitle"),
            message: count === 1 ? t("reassign.textOne", player.name) : t("reassign.textMany", count, player.name),
            options: others.map((item) => ({ value: item.id, label: item.name })),
            reassignLabel: t("reassign.moveAndDelete"),
            deleteLabel: t("reassign.deleteAll")
        });
        if (choice === null) {
            return;
        }
        const change = playerChangeOf(ref, choice, others);
        if (change === null) {
            return;
        }
        draft.playChanges = [...draft.playChanges, change];
        dropPlayer(player.id);
    }

    /**
     * Edita nome e foto do jogador no rascunho (pelo id). Os lances só mudam no Salvar, e mostram o nome novo por id.
     * @param {Player} player
     * @returns {Promise<void>}
     */
    async function editPlayer(player) {
        const edited = await editDialog.ask({ name: player.name, photo: player.photo }, (candidate) => nameProblem(candidate, player.id));
        if (edited === null) {
            return;
        }
        draft.players = draft.players.map((item) => (item.id === player.id ? { ...item, ...edited } : item));
        renderPlayers();
    }

    /**
     * @param {Player} player
     * @returns {HTMLElement}
     */
    function createPlayerRow(player) {
        const avatar = personAvatar(player.name, player.photo, PLAYER_AVATAR_SIZE);
        const checkbox = h("ui5-checkbox", { text: player.name, checked: player.active, title: t("settings.players.active") });
        checkbox.addEventListener("change", () => setActive(player.id, asUiInput(checkbox).checked));
        const editLabel = t("team.player.edit", player.name);
        const edit = h("ui5-button", { design: "Transparent", icon: "edit", title: editLabel, "accessible-name": editLabel });
        edit.addEventListener("click", () => void editPlayer(player));
        const removeLabel = t("settings.players.remove", player.name);
        const remove = h("ui5-button", { design: "Transparent", icon: "decline", title: removeLabel, "accessible-name": removeLabel });
        remove.addEventListener("click", () => void removePlayer(player));
        return h("div", { class: "player-row" }, [avatar, checkbox, h("div", { class: "player-row-actions" }, [edit, remove])]);
    }

    /**
     * @returns {void}
     */
    function renderPlayers() {
        const searching = draft.players.length > SEARCH_MIN_PLAYERS;
        setVisible(playerSearch.element, searching);
        if (draft.players.length === 0) {
            playerList.replaceChildren(h("span", { class: "setting-help" }, [t("settings.players.empty")]));
            return;
        }
        const query = searching ? playerSearch.query().trim() : "";
        const shown = draft.players.filter((player) => matchesSearch(player.name, query));
        if (shown.length === 0) {
            playerList.replaceChildren(h("span", { class: "setting-help" }, [t("search.none", query)]));
            return;
        }
        playerList.replaceChildren(...shown.map((player) => createPlayerRow(player)));
    }

    /**
     * Cadastra o nome digitado como jogando hoje, com id próprio. Vazio é ignorado; reservado, repetido ou acima do
     * limite avisa.
     * @returns {void}
     */
    function addPlayer() {
        const name = cleanName(String(asUiInput(playerInput).value));
        if (name === "") {
            return;
        }
        const problem = nameProblem(name, "");
        if (problem !== "") {
            ctx.showToast(problem);
            return;
        }
        if (draft.players.length >= MAX_PLAYERS) {
            ctx.showToast(t("team.playersLimit", MAX_PLAYERS));
            return;
        }
        const id = playerIdFor(draft.team.id, name, takenIds());
        draft.players = [...draft.players, { id, name, active: true, photo: "" }];
        asUiInput(playerInput).value = "";
        renderPlayers();
    }

    /**
     * Mescla os nomes colados ou lidos do .txt ao rascunho (nomes reservados ficam de fora) e avisa o resultado.
     * @param {string} text
     * @returns {void}
     */
    function importText(text) {
        const names = parsePlayerNames(text);
        const allowed = names.filter((name) => !isEmptyPersonLabel(name));
        const reserved = names.length - allowed.length;
        const result = mergePlayers(draft.players, allowed, draft.team.id);
        draft.players = result.players;
        renderPlayers();
        importPanel.reset();
        ctx.showToast(result.added === 0
            ? t("settings.players.importNone")
            : t("settings.players.imported", result.added, result.skipped + reserved));
    }

    /**
     * Compartilha o arquivo de jogadores (Web Share com arquivo); sem suporte, baixa.
     * O compartilhamento é chamado direto no clique, sem await antes (gesto do usuário).
     * @returns {void}
     */
    function exportPlayers() {
        const file = new File([formatPlayerList(draft.players)], PLAYERS_FILE_NAME, { type: PLAYERS_FILE_TYPE });
        if (canShareFile(file)) {
            shareFile(file).catch(() => ctx.showToast(t("replays.shareError")));
            return;
        }
        downloadBlob(file, PLAYERS_FILE_NAME);
    }

    /**
     * Pede confirmação antes de apagar o time (o nome vem do campo, como o usuário está vendo).
     * @returns {void}
     */
    function askDelete() {
        const name = String(asUiInput(nameInput).value).trim();
        confirm.open({
            title: t("team.deleteTitle"),
            text: t("team.deleteText", name || t("team.defaultName")),
            confirmText: t("team.deleteConfirm"),
            negative: true,
            onConfirm: deleteTeam
        });
    }

    /**
     * @returns {void}
     */
    function deleteTeam() {
        ctx.updateSettings({ teams: ctx.getSettings().teams.filter((team) => team.id !== draft.team.id) });
        closeDialog(dialog);
        ctx.showToast(t("team.deleted"));
    }

    /**
     * Time já cadastrado (tem que aparecer nos times salvos).
     * @param {string} teamId
     * @returns {boolean}
     */
    function isSaved(teamId) {
        return ctx.getSettings().teams.some((item) => item.id === teamId);
    }

    /**
     * Grava nome e jogadores. Clique repetido enquanto grava é ignorado.
     * @returns {Promise<void>}
     */
    async function save() {
        if (saving) {
            return;
        }
        saving = true;
        try {
            await persistTeam();
        } finally {
            saving = false;
        }
    }

    /**
     * Mudanças de lances com o nome final do destino (o jogador pode ter sido renomeado depois da escolha).
     * @returns {PlayerChange[]}
     */
    function finalChanges() {
        return draft.playChanges.map((change) => {
            if (change.action === "delete") {
                return change;
            }
            const target = draft.players.find((player) => player.id === change.to.id);
            return target === undefined ? change : { ...change, to: refOf(target) };
        });
    }

    /**
     * Antes de gravar, liga os lances aos ids com as configurações de antes (relinkPlayIds) e aplica no histórico as
     * mudanças de lances pedidas ao tirar jogadores. Time já salvo é atualizado; time novo entra na lista só agora.
     * Falha ao aplicar os lances avisa e não grava o time.
     * @returns {Promise<void>}
     */
    async function persistTeam() {
        const saved = isSaved(draft.team.id);
        if (!saved && ctx.getSettings().teams.length >= MAX_TEAMS) {
            ctx.showToast(t("settings.teams.limit", MAX_TEAMS));
            return;
        }
        let plays = 0;
        try {
            await relinkPlayIds(ctx.getSettings());
            plays = await applyPlayerChanges(draft.team.sport, draft.team.id, finalChanges());
        } catch {
            ctx.showToast(t("team.saveError"));
            return;
        }
        const { teams } = ctx.getSettings();
        const changes = { name: String(asUiInput(nameInput).value).trim(), players: draft.players, photo: photoField.photo() };
        const next = saved ? patchTeam(teams, draft.team.id, changes) : [...teams, { ...draft.team, ...changes }];
        ctx.updateSettings({ teams: next });
        closeDialog(dialog);
        if (plays > 0) {
            emit(ctx.events, "plays-changed", null);
        }
        ctx.showToast(plays > 0 ? t("team.savedPlays", plays) : t("team.saved"));
    }

    /**
     * Abre o editor com um rascunho do time (cópia dos jogadores). Time novo ainda não existe nas configurações:
     * só é gravado no Salvar; Fechar não cria nada.
     * @param {Team} team
     * @returns {void}
     */
    function open(team) {
        draft = { team, players: team.players.map((player) => ({ ...player })), playChanges: [] };
        asUiInput(nameInput).value = team.name;
        photoField.show(team.name, team.photo);
        setVisible(dangerZone, isSaved(team.id));
        importPanel.reset();
        playerSearch.reset();
        renderPlayers();
        openDialog(dialog);
    }

    nameInput.addEventListener("input", () => photoField.setName(String(asUiInput(nameInput).value).trim()));
    importButton.addEventListener("click", () => importPanel.toggle());
    exportButton.addEventListener("click", exportPlayers);
    addPlayerButton.addEventListener("click", addPlayer);
    playerInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
            addPlayer();
        }
    });
    deleteButton.addEventListener("click", askDelete);
    closeButton.addEventListener("click", () => closeDialog(dialog));
    saveButton.addEventListener("click", () => void save());
    return { element: h("div", {}, [dialog, playDialog.element, editDialog.element]), open };
}
