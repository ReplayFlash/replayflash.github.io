// @ts-check

import "@ui5/webcomponents/dist/CheckBox.js";
import "@ui5/webcomponents/dist/Input.js";
import { filterPlays, loadLinks, sameFilter, TITLE_MAX, videosFor } from "../core/publication.js";
import { t } from "../i18n/i18n.js";
import { asUiInput, h, setVisible } from "./dom.js";
import { actionButton, hintNote } from "./publish-controls.js";
import { linkTitle, removedTeamIds, sportOptions } from "./publish-format.js";
import { createSelect, fieldBlock } from "./settings-controls.js";

/** @typedef {import("../core/publication.js").LinkFilter} LinkFilter */
/** @typedef {import("../core/publication.js").PublishedLink} PublishedLink */
/** @typedef {import("../core/settings.js").Sport} Sport */
/** @typedef {import("../core/settings.js").Team} Team */
/** @typedef {import("./publish-format.js").PublishContents} PublishContents */

/**
 * @typedef {{
 *   link: PublishedLink,
 *   teams: Team[],
 *   contents: PublishContents,
 *   onBack: () => void,
 *   onSave: (link: PublishedLink) => void,
 *   onPublish: (link: PublishedLink) => void
 * }} EditorOptions
 */

/**
 * Editor de link: nome, esporte, times, contagem e ações. Não grava nada sozinho; entrega o rascunho ao diálogo.
 * @param {EditorOptions} options
 * @returns {{ element: HTMLElement, setContents: (contents: PublishContents) => void }}
 */
export function createLinkEditor(options) {
    const { link, teams } = options;
    const root = h("div", { class: "publish-editor" });
    let contents = options.contents;
    let typedName = link.title;
    /** @type {Sport | "all"} */
    let sport = link.filter.sport;
    /** @type {string[]} */
    let teamIds = [...link.filter.teamIds];
    let nameInput = h("div");
    let sportSelect = h("div");
    let teamList = h("div");
    let keptNote = h("p");
    let countsText = h("p");
    let noPlaysNote = h("p");
    let noVideosNote = h("p");
    let duplicateNote = h("p");

    /**
     * Campo do nome; o que for digitado fica em typedName (sobrevive ao redesenho do esporte).
     * @returns {HTMLElement}
     */
    function createNameInput() {
        const input = h("ui5-input", {
            placeholder: t("publish.namePlaceholder"),
            maxlength: TITLE_MAX,
            "accessible-name": t("publish.nameLabel")
        });
        asUiInput(input).value = typedName;
        input.addEventListener("input", () => {
            typedName = String(asUiInput(input).value);
        });
        return input;
    }

    /**
     * Ids dos times que sumiram das Configurações: continuam no filtro (só valem com o mesmo esporte).
     * @returns {string[]}
     */
    function keptIds() {
        return sport === link.filter.sport ? removedTeamIds(link.filter.teamIds, teams) : [];
    }

    /**
     * Checkbox de um time do esporte escolhido.
     * @param {Team} team
     * @returns {HTMLElement}
     */
    function teamCheckbox(team) {
        const box = h("ui5-checkbox", {
            text: team.name || t("team.defaultName"),
            checked: teamIds.includes(team.id),
            "data-team-id": team.id
        });
        box.addEventListener("change", updateInfo);
        return box;
    }

    /**
     * Lista de times do esporte, ou aviso de que não há nenhum.
     * @param {Sport} current
     * @returns {HTMLElement}
     */
    function createTeamList(current) {
        const sportTeams = teams.filter((team) => team.sport === current);
        if (sportTeams.length === 0) {
            return hintNote(t("publish.noTeams"));
        }
        return h("div", { class: "publish-teams" }, sportTeams.map((team) => teamCheckbox(team)));
    }

    /**
     * Ids dos times marcados na lista.
     * @returns {string[]}
     */
    function checkedTeamIds() {
        const boxes = /** @type {HTMLElement[]} */ ([...teamList.querySelectorAll("ui5-checkbox")]);
        return boxes
            .filter((box) => asUiInput(box).checked)
            .map((box) => box.dataset.teamId ?? "")
            .filter((id) => id !== "");
    }

    /**
     * Filtro escolhido agora (esporte, times marcados e times removidos mantidos).
     * @returns {LinkFilter}
     */
    function currentFilter() {
        if (sport === "all") {
            return { sport: "all", teamIds: [] };
        }
        return { sport, teamIds: [...checkedTeamIds(), ...keptIds()] };
    }

    /**
     * Rascunho com o que está no editor agora (nome, filtro); o id e o fileId são os do link.
     * @returns {PublishedLink}
     */
    function draft() {
        return { ...link, title: typedName.trim(), filter: currentFilter() };
    }

    /**
     * Atualiza contagens e avisos conforme o filtro atual.
     * @returns {void}
     */
    function updateInfo() {
        const filter = currentFilter();
        const included = filterPlays(contents.plays, filter);
        const videos = videosFor(contents.replays, included, filter).length;
        countsText.textContent = t("publish.counts", included.length, videos);
        setVisible(noPlaysNote, included.length === 0);
        setVisible(noVideosNote, videos === 0);
        setVisible(keptNote, keptIds().length > 0);
        const other = loadLinks().find((item) => item.id !== link.id && sameFilter(item.filter, filter));
        setVisible(duplicateNote, other !== undefined);
        duplicateNote.textContent = other === undefined ? "" : t("publish.duplicate", linkTitle(other));
    }

    /**
     * Esporte trocado no select: zera os times marcados e redesenha.
     * @param {Sport | "all"} next
     * @returns {void}
     */
    function changeSport(next) {
        sport = next;
        teamIds = [];
        render();
    }

    /**
     * Botões de ação: publicar sempre; salvar sem publicar só para rascunho.
     * @returns {HTMLElement[]}
     */
    function actionRow() {
        const publish = actionButton("upload", t("publish.publish"), () => options.onPublish(draft()));
        if (link.fileId !== null) {
            return [publish];
        }
        return [publish, actionButton("save", t("publish.saveDraft"), () => options.onSave(draft()), "Transparent")];
    }

    /**
     * Partes do editor, na ordem da tela.
     * @returns {HTMLElement[]}
     */
    function children() {
        const teamFields = sport === "all"
            ? []
            : [fieldBlock(t("publish.teamsLabel"), teamList, t("publish.teamsNote"))];
        return [
            h("div", { class: "publish-back" }, [actionButton("navigation-left-arrow", t("publish.back"), options.onBack, "Transparent")]),
            fieldBlock(t("publish.nameLabel"), nameInput),
            fieldBlock(t("publish.sportLabel"), sportSelect),
            ...teamFields,
            keptNote,
            countsText,
            noPlaysNote,
            noVideosNote,
            duplicateNote,
            h("div", { class: "publish-actions" }, actionRow())
        ];
    }

    /**
     * Desenha o editor inteiro com o estado atual.
     * @returns {void}
     */
    function render() {
        nameInput = createNameInput();
        sportSelect = createSelect(t("publish.sportLabel"), sportOptions(), (value) => changeSport(/** @type {Sport | "all"} */ (value)));
        sportSelect.setAttribute("value", sport);
        teamList = sport === "all" ? h("div") : createTeamList(sport);
        keptNote = hintNote(t("publish.teamsKept"));
        countsText = h("p", { class: "publish-text" });
        noPlaysNote = hintNote(t("publish.noPlaysFilter"));
        noVideosNote = hintNote(t("publish.noVideosHint"));
        duplicateNote = hintNote("");
        root.replaceChildren(...children());
        updateInfo();
    }

    /**
     * Atualiza os lances e vídeos usados nas contagens (quando os dados chegam).
     * @param {PublishContents} next
     * @returns {void}
     */
    function setContents(next) {
        contents = next;
        updateInfo();
    }

    render();
    return { element: root, setContents };
}
