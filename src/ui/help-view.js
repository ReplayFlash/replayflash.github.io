// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Input.js";
import "@ui5/webcomponents/dist/Panel.js";
import "../styles/help.css";
import { t } from "../i18n/i18n.js";
import { asUiInput, h, setVisible } from "./dom.js";

/**
 * @typedef {{ element: HTMLElement, onShow: (params: URLSearchParams) => void, onHide: () => void }} HelpView
 * @typedef {{ kind: "paragraph", text: string }} ParagraphBlock
 * @typedef {{ kind: "ordered" | "unordered", start: number, items: string[] }} ListBlock
 * @typedef {ParagraphBlock | ListBlock} HelpBlock
 * @typedef {{ id: string, panel: HTMLElement, searchText: string }} HelpTopic
 */

/** Ordem dos assuntos na página. O id aparece em #/help?topic=<id>. */
const TOPIC_IDS = Object.freeze([
    "start", "record", "triggers", "tag", "teams", "metrics", "stats",
    "share", "youtube", "sync", "account", "camera", "storage", "troubleshooting"
]);
const ORDERED_LINE = /^(\d+)\.\s+(.*)$/;
const UNORDERED_LINE = /^-\s+(.*)$/;

/**
 * Texto pronto para comparar na busca: sem acentos e em minúsculas.
 * @param {string} value
 * @returns {string}
 */
function normalizeForSearch(value) {
    return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/**
 * Acrescenta um item a uma lista aberta do mesmo tipo, ou começa uma lista nova.
 * @param {HelpBlock[]} blocks
 * @param {ListBlock | null} open lista aberta na linha anterior (null depois de parágrafo ou linha em branco)
 * @param {"ordered" | "unordered"} kind
 * @param {number} start número do primeiro item (só vale para lista numerada)
 * @param {string} text
 * @returns {ListBlock}
 */
function addListItem(blocks, open, kind, start, text) {
    if (open !== null && open.kind === kind) {
        open.items.push(text);
        return open;
    }
    /** @type {ListBlock} */
    const list = { kind, start, items: [text] };
    blocks.push(list);
    return list;
}

/**
 * Separa o corpo de um assunto em blocos. Linha "1. passo" vira item numerado, "- item" vira marcador,
 * o resto é parágrafo; linha em branco encerra a lista. O texto nunca vira HTML.
 * @param {string} body
 * @returns {HelpBlock[]}
 */
function parseHelpBody(body) {
    /** @type {HelpBlock[]} */
    const blocks = [];
    /** @type {ListBlock | null} */
    let open = null;
    for (const rawLine of body.split("\n")) {
        const line = rawLine.trim();
        const ordered = ORDERED_LINE.exec(line);
        const unordered = UNORDERED_LINE.exec(line);
        if (line === "") {
            open = null;
        } else if (ordered) {
            open = addListItem(blocks, open, "ordered", Number(ordered[1]), ordered[2]);
        } else if (unordered) {
            open = addListItem(blocks, open, "unordered", 1, unordered[1]);
        } else {
            blocks.push({ kind: "paragraph", text: line });
            open = null;
        }
    }
    return blocks;
}

/**
 * @param {HelpBlock} block
 * @returns {HTMLElement}
 */
function renderBlock(block) {
    if (block.kind === "paragraph") {
        return h("p", {}, [block.text]);
    }
    const items = block.items.map((item) => h("li", {}, [item]));
    if (block.kind === "ordered") {
        return h("ol", { start: block.start }, items);
    }
    return h("ul", {}, items);
}

/**
 * Assunto: painel recolhível com título e corpo.
 * @param {string} id
 * @returns {HelpTopic}
 */
function createTopic(id) {
    const title = t(`help.topic.${id}.title`);
    const body = t(`help.topic.${id}.body`);
    const panel = h("ui5-panel", { "header-text": title, collapsed: true, class: "help-topic" }, [
        h("div", { class: "help-body" }, parseHelpBody(body).map(renderBlock))
    ]);
    return { id, panel, searchText: normalizeForSearch(`${title}\n${body}`) };
}

/**
 * Mostra só os assuntos cujo título ou texto contém a busca.
 * @param {HelpTopic[]} topics
 * @param {HTMLElement} emptyNote
 * @param {string} query
 * @returns {void}
 */
function filterTopics(topics, emptyNote, query) {
    const needle = normalizeForSearch(query.trim());
    let visible = 0;
    for (const topic of topics) {
        const show = needle === "" || topic.searchText.includes(needle);
        setVisible(topic.panel, show);
        visible += show ? 1 : 0;
    }
    setVisible(emptyNote, visible === 0);
}

/**
 * Abre o assunto pedido no link (#/help?topic=<id>) e rola até ele. Id desconhecido não faz nada.
 * @param {HelpTopic[]} topics
 * @param {string} topicId
 * @returns {void}
 */
function openTopic(topics, topicId) {
    const target = topics.find((topic) => topic.id === topicId);
    if (target === undefined) {
        return;
    }
    target.panel.removeAttribute("collapsed");
    requestAnimationFrame(() => target.panel.scrollIntoView({ block: "start" }));
}

/**
 * Página de Ajuda: busca no topo e um painel por assunto. Só mostra texto, sem HTML vindo de tradução.
 * @param {() => void} goBack volta à tela anterior (ou a Configurações)
 * @returns {HelpView}
 */
export function createHelpView(goBack) {
    const topics = TOPIC_IDS.map(createTopic);
    const backButton = h("ui5-button", { design: "Transparent", class: "help-back" }, [t("help.back")]);
    backButton.addEventListener("click", goBack);
    const title = h("h2", { class: "view-title help-title" }, [t("help.title")]);
    const search = h("ui5-input", {
        class: "help-search",
        placeholder: t("help.searchPlaceholder"),
        "accessible-name": t("help.search")
    });
    const emptyNote = h("p", { class: "card-note help-empty" }, [t("help.empty")]);
    search.addEventListener("input", () => filterTopics(topics, emptyNote, String(asUiInput(search).value)));
    const element = h("section", { class: "view help-view" }, [
        h("div", { class: "help-header" }, [backButton, title]),
        search,
        emptyNote,
        h("div", { class: "help-list" }, topics.map((topic) => topic.panel))
    ]);
    setVisible(emptyNote, false);

    return {
        element,
        onShow(params) {
            const topicId = params.get("topic");
            if (topicId === null) {
                return;
            }
            asUiInput(search).value = "";
            filterTopics(topics, emptyNote, "");
            openTopic(topics, topicId);
        },
        onHide() {}
    };
}
