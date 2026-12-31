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
import "@ui5/webcomponents-icons/dist/upload.js";
import { MAX_PLAYERS, MAX_TEAMS, PLAYER_NAME_MAX, TEAM_NAME_MAX } from "../config/constants.js";
import { applyPlayerChanges, countPlayerPlays } from "../core/play-edits.js";
import { cleanName, formatPlayerList, mergePlayers, parsePlayerNames } from "../core/player-list.js";
import { sameName } from "../core/settings.js";
import { canShareFile, downloadBlob, shareFile } from "../core/share.js";
import { t } from "../i18n/i18n.js";
import { matchesSearch } from "../core/text-search.js";
import { asUiInput, emit, h, setVisible } from "./dom.js";
import { createSearchField } from "./search-list.js";
import { createTeamPhotoField } from "./team-photo-field.js";
import { createPlayReassignDialog } from "./play-reassign-dialog.js";
import { closeDialog, fieldBlock, openDialog } from "./settings-controls.js";

/** @typedef {import("../core/play-edits.js").PlayerChange} PlayerChange */
/** @typedef {import("../core/settings.js").Player} Player */
/** @typedef {import("../core/settings.js").Team} Team */
/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {import("./confirm-dialog.js").ConfirmDialog} ConfirmDialog */
/** @typedef {import("./play-reassign-dialog.js").ReassignChoice} ReassignChoice */
/** @typedef {{ team: Team, players: Player[], playChanges: PlayerChange[] }} Draft */

const SEARCH_MIN_PLAYERS = 8;
const PLAYERS_FILE_NAME = "jogadores.txt";
const PLAYERS_FILE_TYPE = "text/plain;charset=utf-8";

/**
 * Mudança de lances de um jogador tirado do time, no formato que o core aplica.
 * @param {string} name
 * @param {ReassignChoice} choice
 * @returns {PlayerChange}
 */
function playerChangeOf(name, choice) {
    return choice.action === "reassign" ? { name, action: "reassign", to: choice.to } : { name, action: "delete" };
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
 * Editor do time: nome, jogadores (adicionar, jogando hoje, remover), importar/exportar e excluir.
 * Trabalha num rascunho: Salvar grava tudo de uma vez; Fechar descarta.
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

    /**
     * @param {string} name
     * @returns {boolean}
     */
    function hasPlayer(name) {
        return draft.players.some((player) => sameName(player.name, name));
    }

    /**
     * @param {string} name
     * @param {boolean} active
     * @returns {void}
     */
    function setActive(name, active) {
        draft.players = draft.players.map((player) => (player.name === name ? { ...player, active } : player));
    }

    /**
     * Tira o jogador do rascunho.
     * @param {string} name
     * @returns {void}
     */
    function dropPlayer(name) {
        draft.players = draft.players.filter((player) => player.name !== name);
        renderPlayers();
    }

    /**
     * Tira o jogador do rascunho. Time já salvo com lances dele: pergunta se os lances vão para outro jogador do time ou
     * são apagados. A mudança só vai para o histórico no Salvar; Fechar descarta.
     * @param {string} name
     * @returns {Promise<void>}
     */
    async function removePlayer(name) {
        const { team } = draft;
        if (draft.playChanges.some((change) => change.action === "reassign" && sameName(change.to, name))) {
            ctx.showToast(t("team.saveFirst"));
            return;
        }
        const count = isSaved(team.id) ? await countPlayerPlays(team.sport, team.id, name) : 0;
        if (count === 0) {
            dropPlayer(name);
            return;
        }
        const others = draft.players.filter((player) => !sameName(player.name, name));
        const choice = await playDialog.ask({
            title: t("reassign.playerTitle"),
            message: count === 1 ? t("reassign.textOne", name) : t("reassign.textMany", count, name),
            options: others.map((player) => ({ value: player.name, label: player.name })),
            reassignLabel: t("reassign.moveAndDelete"),
            deleteLabel: t("reassign.deleteAll")
        });
        if (choice === null) {
            return;
        }
        draft.playChanges = [...draft.playChanges, playerChangeOf(name, choice)];
        dropPlayer(name);
    }

    /**
     * @param {Player} player
     * @returns {HTMLElement}
     */
    function createPlayerRow(player) {
        const checkbox = h("ui5-checkbox", { text: player.name, checked: player.active, title: t("settings.players.active") });
        checkbox.addEventListener("change", () => setActive(player.name, asUiInput(checkbox).checked));
        const removeLabel = t("settings.players.remove", player.name);
        const remove = h("ui5-button", { design: "Transparent", icon: "decline", title: removeLabel, "accessible-name": removeLabel });
        remove.addEventListener("click", () => void removePlayer(player.name));
        return h("div", { class: "player-row" }, [checkbox, remove]);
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
     * Cadastra o nome digitado como jogando hoje. Vazio é ignorado; repetido ou acima do limite avisa.
     * @returns {void}
     */
    function addPlayer() {
        const name = cleanName(String(asUiInput(playerInput).value));
        if (name === "") {
            return;
        }
        if (hasPlayer(name)) {
            ctx.showToast(t("team.playerExists"));
            return;
        }
        if (draft.players.length >= MAX_PLAYERS) {
            ctx.showToast(t("team.playersLimit", MAX_PLAYERS));
            return;
        }
        draft.players = [...draft.players, { name, active: true }];
        asUiInput(playerInput).value = "";
        renderPlayers();
    }

    /**
     * Mescla os nomes colados ou lidos do .txt ao rascunho e avisa o resultado.
     * @param {string} text
     * @returns {void}
     */
    function importText(text) {
        const result = mergePlayers(draft.players, parsePlayerNames(text));
        draft.players = result.players;
        renderPlayers();
        importPanel.reset();
        ctx.showToast(result.added === 0
            ? t("settings.players.importNone")
            : t("settings.players.imported", result.added, result.skipped));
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
     * Antes de gravar, aplica no histórico as mudanças de lances pedidas ao tirar jogadores. Time já salvo é atualizado;
     * time novo entra na lista só agora. Falha ao aplicar os lances avisa e não grava o time.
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
            plays = await applyPlayerChanges(draft.team.sport, draft.team.id, draft.playChanges);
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
    return { element: h("div", {}, [dialog, playDialog.element]), open };
}
