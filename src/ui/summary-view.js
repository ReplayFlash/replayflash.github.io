// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Icon.js";
import "@ui5/webcomponents/dist/SegmentedButton.js";
import "@ui5/webcomponents/dist/SegmentedButtonItem.js";
import "@ui5/webcomponents-icons/dist/add.js";
import "@ui5/webcomponents-icons/dist/copy.js";
import "@ui5/webcomponents-icons/dist/download.js";
import "@ui5/webcomponents-icons/dist/list.js";
import "@ui5/webcomponents-icons/dist/navigation-left-arrow.js";
import "@ui5/webcomponents-icons/dist/share.js";
import "@ui5/webcomponents-icons/dist/video.js";
import "@ui5/webcomponents-icons/dist/world.js";
import { SPORTS } from "../config/constants.js";
import { buildReplaysArchive } from "../core/export.js";
import { buildCardText, buildKeepersText, buildPlayerText } from "../core/stat-copy.js";
import {
    buildCsv, buildDaySummaryText, buildKeeperStats, buildPlayerDetail, buildPlayerStats, buildStats, dayKey, formatDayLabel, groupPlaysByDay,
    isConcededCard, parseCardKey, playSearchText, playsOfCard, playsOfEntry, playsOfKeeper, playsOfKeepers, playsOfPlayer,
    sortPlayerStats, withDay
} from "../core/match-report.js";
import { emojiOfCard, sportLabel, withEmoji } from "../core/metric-labels.js";
import { deletePlay, listPlays } from "../core/play-store.js";
import { resolvePlays, resolveReplays } from "../core/play-names.js";
import { listReplays } from "../core/replay-store.js";
import { playerPhotoLookup } from "../core/player-photo.js";
import { downloadBlob } from "../core/share.js";
import { metricsFor } from "../core/settings.js";
import { ARCHIVE_TOO_LARGE } from "../core/zip.js";
import { t } from "../i18n/i18n.js";
import { createConfirmDialog } from "./confirm-dialog.js";
import { createHelpButton } from "./help-button.js";
import { emit, h } from "./dom.js";
import { createPlayListDialog } from "./summary-play-dialog.js";
import { playItem, teamNameOf } from "./summary-play-item.js";
import { createTagEditor } from "./replay-tag-editor.js";
import { scrollToSection, sectionIndex } from "./summary-index.js";
import { playerRow } from "./summary-players.js";
import { playerDetailView } from "./summary-player-detail.js";
import { personAvatar, teamBadge, teamLookup } from "./team-badge.js";
import { copyWithToast, createCopyButton } from "./copy-button.js";
import { createSearchableList } from "./search-list.js";

/** @typedef {import("../core/settings.js").Settings} Settings */
/** @typedef {import("../core/settings.js").Sport} Sport */
/** @typedef {import("../core/publication.js").LinkFilter} LinkFilter */
/** @typedef {import("../core/play-store.js").Play} Play */
/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {import("../core/match-report.js").StatCard} StatCard */
/** @typedef {import("../core/match-report.js").RankingEntry} RankingEntry */
/** @typedef {import("../core/match-report.js").KeeperStat} KeeperStat */
/** @typedef {import("../core/match-report.js").PlayerStat} PlayerStat */
/** @typedef {import("./summary-index.js").IndexEntry} IndexEntry */
/** Visão da tela: "play" por tipo de lance (cards), "player" por pessoa. @typedef {"play" | "player"} ViewMode */
/** @typedef {import("../core/match-report.js").PlayerSort} PlayerSort */
/** @typedef {import("../core/match-report.js").PlayerCount} PlayerCount */
/**
 * Como desenhar um card de tipo de lance: esporte e time visíveis, lista expandida e ações.
 * @typedef {{ showSport: boolean, showTeam: boolean, expanded: boolean, onToggle: () => void, onCopy: () => void, logoOf: (name: string) => HTMLElement, photoOf: (name: string, team: string) => string, emoji: string, handlers: CardHandlers }} CardOptions
 */
/**
 * Como desenhar o card de goleiros: time visível, lista expandida e ações.
 * @typedef {{ showTeam: boolean, expanded: boolean, onToggle: () => void, onKeeper: (name: string) => void, onAll: () => void, onCopy: () => void, logoOf: (name: string) => HTMLElement }} KeepersOptions
 */
/**
 * Totais por tipo de lance: a seção e, para o índice, cada card com o rótulo e o elemento.
 * @typedef {{ element: HTMLElement, anchors: IndexEntry[] }} Totals
 */
/** @typedef {import("./replay-tag-editor.js").PlayPreset} PlayPreset */
/** @typedef {import("./app-context.js").AppContext} AppContext */
/**
 * Contexto que o resumo usa: o link público não tem gatilhos, então só vem o que o resumo lê.
 * @typedef {Pick<AppContext, "getSettings" | "updateSettings" | "events" | "showToast">} SummaryContext
 */
/** @typedef {import("./summary-players.js").CardLabels} CardLabels */
/** @typedef {import("./summary-play-dialog.js").PlayListScope} PlayListScope */
/** @typedef {import("./summary-play-dialog.js").PlayListState} PlayListState */
/** @typedef {import("./summary-play-dialog.js").PlayListActions} PlayListActions */
/**
 * Fonte do resumo no link público: dados já publicados (somente leitura) e abertura do vídeo do YouTube.
 * @typedef {{ load(): Promise<{ plays: Play[], replays: ReplaySummary[], settings: Settings }>, openVideo(id: string): void }} SharedSummarySource
 */
/**
 * Lista deixada aberta para trás quando o usuário abre um vídeo a partir dela.
 * @typedef {{ scope: PlayListScope, state: PlayListState }} SavedList
 */
/** @typedef {{ key: string, label: string }} Option */
/**
 * Estado já resolvido para desenhar a tela: dia, filtros válidos e listas derivadas.
 * @typedef {{
 *   day: string,
 *   dayKeys: string[],
 *   sports: Sport[],
 *   sport: string,
 *   teams: Option[],
 *   team: string,
 *   dayPlays: Play[],
 *   plays: Play[],
 *   dayReplays: ReplaySummary[],
 *   zipReplays: ReplaySummary[],
 *   untagged: number
 * }} Scope
 */
/**
 * Ações de um card: abrir a lista de uma pessoa do ranking, ou a lista com todos os lances do card.
 * @typedef {{ onEntry: (entry: RankingEntry) => void, onAll: () => void }} CardHandlers
 */

const ALL = "all";
const ALL_DAYS = "all";
const LIST_PARAM = "list";
const MODE_PLAY = /** @type {ViewMode} */ ("play");
const MODE_PLAYER = /** @type {ViewMode} */ ("player");
const SORT_NAME = /** @type {PlayerSort} */ ("name");
const SORT_PLAYS = /** @type {PlayerSort} */ ("plays");
const PREVIEW_ROWS = 5;
const KEEPERS_KEY = "keepers";
const SPORT_LIST = /** @type {Sport[]} */ ([...SPORTS]);
/** @type {PlayPreset} */
const EMPTY_PRESET = { sport: null, metricId: "", player: "", second: "", third: "" };

/**
 * Caminho atual da hash, sem a parte dos parâmetros (ex.: "#/summary" ou "#/shared/<id>").
 * @returns {string}
 */
function currentHashPath() {
    const [path = ""] = window.location.hash.split("?");
    return path || "#/summary";
}

/**
 * Hash do resumo com dia e filtros, no caminho atual (ex.: "#/summary?day=..."); "Todos" não entra na URL.
 * @param {{ day: string, sport: string, team: string }} state
 * @returns {string}
 */
function summaryHashOf(state) {
    const params = new URLSearchParams({ day: state.day });
    if (state.sport !== ALL) {
        params.set("sport", state.sport);
    }
    if (state.team !== ALL) {
        params.set("team", state.team);
    }
    return `${currentHashPath()}?${params.toString()}`;
}

/**
 * @returns {string} dia de ontem, AAAA-MM-DD
 */
function yesterdayKey() {
    const now = new Date();
    return dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime());
}

/**
 * Rótulo do chip de dia: Hoje, Ontem ou dd/mm.
 * @param {string} day AAAA-MM-DD
 * @returns {string}
 */
function dayChipLabel(day) {
    if (day === dayKey(Date.now())) {
        return t("replays.day.today");
    }
    if (day === yesterdayKey()) {
        return t("replays.day.yesterday");
    }
    const [, month, date] = day.split("-");
    return `${date}/${month}`;
}

/**
 * Chave do filtro de time: o id do time, ou "" para lances sem time.
 * @param {Play} play
 * @returns {string}
 */
function teamKeyOf(play) {
    return play.teamId;
}

/**
 * @param {Play} play
 * @param {string} sport
 * @param {string} team
 * @returns {boolean}
 */
function matchesFilters(play, sport, team) {
    return (sport === ALL || play.sport === sport) && (team === ALL || teamKeyOf(play) === team);
}

/**
 * @param {Play[]} plays
 * @returns {Sport[]} esportes presentes, na ordem do app
 */
function sportsIn(plays) {
    return SPORT_LIST.filter((sport) => plays.some((play) => play.sport === sport));
}

/**
 * Times presentes nos lances (sem repetir), na ordem em que aparecem.
 * @param {Play[]} plays
 * @returns {Option[]}
 */
function teamOptionsOf(plays) {
    /** @type {Map<string, Option>} */
    const options = new Map();
    for (const play of plays) {
        const key = teamKeyOf(play);
        if (!options.has(key)) {
            const label = play.teamId ? teamNameOf(play) : t("summary.noTeam");
            options.set(key, { key, label });
        }
    }
    return [...options.values()];
}

/**
 * Posição de cada tipo de lance nas configurações, por esporte: "esporte/id" → ordem.
 * @param {Settings} settings
 * @returns {Map<string, number>}
 */
function metricOrder(settings) {
    /** @type {Map<string, number>} */
    const order = new Map();
    for (const sport of SPORT_LIST) {
        for (const metric of metricsFor(settings, sport)) {
            order.set(`${sport}/${metric.id}`, order.size);
        }
    }
    return order;
}

/**
 * Card do tipo de lance vem antes do card da 2ª pessoa; tipos removidos das configurações vão para o fim.
 * @param {StatCard} card
 * @param {Map<string, number>} order
 * @returns {number}
 */
function cardRank(card, order) {
    const { sport, metricId } = parseCardKey(card.key);
    return (order.get(`${sport}/${metricId}`) ?? order.size) + cardOffset(card);
}

/**
 * Logo depois do card do tipo de lance: 2ª pessoa primeiro, depois 3ª pessoa.
 * @param {StatCard} card
 * @returns {number}
 */
function cardOffset(card) {
    const { role } = parseCardKey(card.key);
    if (role === "second") {
        return 0.5;
    }
    return role === "third" ? 0.75 : 0;
}

/**
 * Esporte de um card, lido da chave "esporte/id[/second|third:...]".
 * @param {StatCard} card
 * @returns {Sport}
 */
function sportOfCard(card) {
    return parseCardKey(card.key).sport;
}

/**
 * Card da 3ª pessoa (goleiro, por exemplo): chave "esporte/id/third:papel".
 * @param {StatCard} card
 * @returns {boolean}
 */
function isThirdCard(card) {
    return parseCardKey(card.key).role === "third";
}

/**
 * Nome vindo do ranking vira valor inicial do lance; "(sem nome)" não entra.
 * @param {string} name
 * @returns {string}
 */
function presetName(name) {
    return name === t("report.noName") ? "" : name;
}

/**
 * Valores iniciais de "+ Adicionar" para um card: a pessoa (se houver) entra no papel que o card representa.
 * @param {string} key chave do card (StatCard.key)
 * @param {string} name nome da pessoa, "" para o card inteiro
 * @returns {PlayPreset}
 */
function presetFor(key, name) {
    const { sport, metricId, role } = parseCardKey(key);
    const preset = { sport, metricId, player: "", second: "", third: "" };
    if (role === "second") {
        return { ...preset, second: name };
    }
    if (role === "third") {
        return { ...preset, third: name };
    }
    return { ...preset, player: name };
}

/**
 * Data do lance novo: o dia escolhido com a hora atual; em "todos os dias", agora.
 * @param {string} day AAAA-MM-DD ou "all"
 * @returns {number}
 */
function createdAtFor(day) {
    const now = Date.now();
    return day === ALL_DAYS ? now : withDay(now, day);
}

/**
 * Chip de seleção; o selecionado fica com aria-pressed.
 * @param {Option} option
 * @param {boolean} selected
 * @param {(key: string) => void} onPick
 * @returns {HTMLElement}
 */
function chip(option, selected, onPick) {
    const button = h("button", { type: "button", class: "summary-chip", "aria-pressed": selected ? "true" : "false" }, [option.label]);
    button.addEventListener("click", () => onPick(option.key));
    return button;
}

/**
 * Linha rolável de chips com rótulo.
 * @param {string} label
 * @param {Option[]} options
 * @param {string} current
 * @param {(key: string) => void} onPick
 * @returns {HTMLElement}
 */
function chipRow(label, options, current, onPick) {
    const chips = options.map((option) => chip(option, option.key === current, onPick));
    return h("div", { class: "summary-filter" }, [
        h("span", { class: "summary-label" }, [label]),
        h("div", { class: "summary-chips", role: "group", "aria-label": label }, chips)
    ]);
}

/**
 * Bloco com título de seção.
 * @param {string} title
 * @param {HTMLElement} content
 * @returns {HTMLElement}
 */
function section(title, content) {
    return h("section", { class: "summary-section" }, [h("h2", { class: "summary-section-title" }, [title]), content]);
}

/**
 * Botão de ação com ícone; o clique chama onClick direto (gesto do usuário, útil para navigator.share).
 * @param {string} icon
 * @param {string} label
 * @param {() => void} onClick
 * @returns {HTMLElement}
 */
function actionButton(icon, label, onClick) {
    const button = h("ui5-button", { design: "Transparent", icon }, [label]);
    button.addEventListener("click", onClick);
    return button;
}

/**
 * Botão "Ver todos os lances" no fim de um card.
 * @param {() => void} onClick
 * @returns {HTMLElement}
 */
function viewAllButton(onClick) {
    const button = h("ui5-button", { design: "Transparent", icon: "list", class: "summary-card-all" }, [t("summary.viewAll")]);
    button.addEventListener("click", onClick);
    return button;
}

const RANK_AVATAR_SIZE = 24;

/**
 * Uma linha do ranking, que abre os lances dessa pessoa: posição, avatar, nome, time pequeno, contagem e barra
 * proporcional.
 * @param {RankingEntry} entry
 * @param {number} index
 * @param {number} total
 * @param {boolean} showTeam
 * @param {Pick<CardLabels, "logoOf" | "photoOf">} labels escudo de 20px do time e foto da pessoa
 * @param {(entry: RankingEntry) => void} onPick
 * @returns {HTMLElement}
 */
function rankRow(entry, index, total, showTeam, labels, onPick) {
    const name = showTeam && entry.team ? [entry.name, h("span", { class: "summary-rank-team" }, [labels.logoOf(entry.team), entry.team])] : [entry.name];
    const avatar = personAvatar(entry.name, labels.photoOf(entry.name, entry.team), RANK_AVATAR_SIZE);
    const fill = h("span", { class: "summary-rank-fill" });
    fill.style.width = `${Math.round((entry.count / total) * 100)}%`;
    const button = h("button", { type: "button", class: "summary-rank" }, [
        h("span", { class: "summary-rank-pos" }, [String(index + 1)]),
        h("span", { class: "summary-rank-name" }, [avatar, h("span", { class: "summary-rank-text" }, name)]),
        h("span", { class: "summary-rank-count" }, [String(entry.count)]),
        h("span", { class: "summary-rank-bar" }, [fill])
    ]);
    button.addEventListener("click", () => onPick(entry));
    return h("li", { class: "summary-rank-item" }, [button]);
}

/**
 * Só as primeiras linhas do card, a menos que ele esteja expandido.
 * @template T
 * @param {T[]} rows
 * @param {boolean} expanded
 * @returns {T[]}
 */
function visibleRows(rows, expanded) {
    return expanded ? rows : rows.slice(0, PREVIEW_ROWS);
}

/**
 * Botão "Ver mais (N)" (N = linhas escondidas) ou "Ver menos"; null quando o card cabe nas primeiras linhas.
 * @param {number} total linhas do card
 * @param {boolean} expanded
 * @param {() => void} onToggle
 * @returns {HTMLElement | null}
 */
function moreButton(total, expanded, onToggle) {
    if (total <= PREVIEW_ROWS) {
        return null;
    }
    const label = expanded ? t("summary.showLess") : t("summary.showMore", total - PREVIEW_ROWS);
    const button = h("ui5-button", { design: "Transparent", class: "summary-card-more" }, [label]);
    button.addEventListener("click", onToggle);
    return button;
}

/**
 * Só há um time nos lances visíveis (depois dos filtros): então o nome do time some das linhas.
 * @param {Play[]} plays
 * @returns {boolean}
 */
function hasOneTeam(plays) {
    return new Set(plays.map(teamKeyOf)).size <= 1;
}

/**
 * Cards na ordem de exibição (tipo de lance, 2ª pessoa, 3ª pessoa).
 * @param {StatCard[]} cards
 * @param {Map<string, number>} order
 * @returns {StatCard[]}
 */
function sortedCards(cards, order) {
    return [...cards].sort((a, b) => cardRank(a, order) - cardRank(b, order));
}

/**
 * Card de um tipo de lance (ou de uma 2ª/3ª pessoa): título · total, ranking (5 primeiras linhas, "Ver mais") e
 * "Ver todos os lances".
 * @param {StatCard} card
 * @param {CardOptions} options
 * @returns {HTMLElement}
 */
function statCard(card, options) {
    const { showSport, showTeam, expanded, onToggle, handlers } = options;
    /** @type {HTMLElement[]} */
    const head = [];
    if (showSport) {
        head.push(h("span", { class: "summary-card-sport" }, [sportLabel(sportOfCard(card))]));
    }
    head.push(h("h3", { class: "summary-card-title" }, [t("summary.cardTitle", withEmoji(options.emoji, card.title), card.total)]));
    const rows = visibleRows(card.ranking, expanded).map((entry, index) => rankRow(entry, index, card.total, showTeam, options, handlers.onEntry));
    const nodes = [h("div", { class: "summary-card-head-row" }, [...head, createCopyButton(t("copy.buttonLabel", card.title), options.onCopy)]), h("ol", { class: "summary-ranking" }, rows)];
    const more = moreButton(card.ranking.length, expanded, onToggle);
    if (more) {
        nodes.push(more);
    }
    nodes.push(viewAllButton(handlers.onAll));
    return h("article", { class: "summary-card" }, nodes);
}

/**
 * Uma linha de goleiro: posição, nome (toque abre os lances dele), time pequeno e os três números.
 * @param {KeeperStat} keeper
 * @param {number} index
 * @param {boolean} showTeam
 * @param {(name: string) => HTMLElement} logoOf escudo de 20px do time
 * @param {(name: string) => void} onKeeper
 * @returns {HTMLElement}
 */
function keeperRow(keeper, index, showTeam, logoOf, onKeeper) {
    const nameParts = [h("span", { class: "summary-keeper-name" }, [keeper.name])];
    if (showTeam && keeper.team) {
        nameParts.push(h("span", { class: "summary-keeper-team" }, [logoOf(keeper.team), keeper.team]));
    }
    const body = h("button", { type: "button", class: "summary-keeper-body" }, nameParts);
    body.addEventListener("click", () => onKeeper(keeper.name));
    const pct = keeper.savePct === null ? "—" : `${keeper.savePct}%`;
    return h("li", { class: "summary-keeper" }, [
        h("span", { class: "summary-rank-pos" }, [String(index + 1)]),
        body,
        h("span", { class: "summary-keeper-stat" }, [String(keeper.conceded)]),
        h("span", { class: "summary-keeper-stat" }, [String(keeper.saves)]),
        h("span", { class: "summary-keeper-stat" }, [pct])
    ]);
}

/**
 * Card "Goleiros" (largura total): dica, nota do %, cabeçalho com os rótulos curtos e uma linha por goleiro (5 primeiros,
 * "Ver mais"). Quem sofreu mais gols vem primeiro.
 * @param {KeeperStat[]} keepers já ordenados
 * @param {KeepersOptions} options
 * @returns {HTMLElement}
 */
function keepersCard(keepers, options) {
    const { showTeam, expanded, onToggle, onKeeper, onAll, onCopy, logoOf } = options;
    const labels = [t("report.keepers.conceded"), t("report.keepers.saves"), t("report.keepers.pct")];
    const head = h("div", { class: "summary-keeper summary-keeper-head" }, [
        h("span", {}),
        h("span", {}),
        ...labels.map((label) => h("span", { class: "summary-keeper-stat" }, [label]))
    ]);
    const rows = visibleRows(keepers, expanded).map((keeper, index) => keeperRow(keeper, index, showTeam, logoOf, onKeeper));
    const nodes = [
        h("div", { class: "summary-card-head-row" }, [
            h("h3", { class: "summary-card-title" }, [t("report.keepers.title")]),
            createCopyButton(t("copy.buttonLabel", t("report.keepers.title")), onCopy)
        ]),
        h("p", { class: "summary-hint" }, [t("report.keepers.hint")]),
        h("p", { class: "summary-hint" }, [t("report.keepers.note")]),
        head,
        h("ol", { class: "summary-keepers" }, rows)
    ];
    const more = moreButton(keepers.length, expanded, onToggle);
    if (more) {
        nodes.push(more);
    }
    nodes.push(viewAllButton(onAll));
    return h("article", { class: "summary-card summary-card-wide" }, nodes);
}

/**
 * Período do texto copiado: o dia formatado ou "Todos os dias".
 * @param {Scope} scope
 * @returns {string}
 */
function periodLabel(scope) {
    return scope.day === ALL_DAYS ? t("summary.allDays") : formatDayLabel(scope.day);
}

/**
 * Texto do resumo do escopo, igual ao que é copiado e compartilhado.
 * @param {Scope} scope
 * @returns {string}
 */
function summaryText(scope) {
    return buildDaySummaryText(scope.day, scope.plays, scope.untagged);
}

/**
 * Tela do resumo: escolha de dia e filtros, "+ Adicionar lance", totais por tipo de lance (cards clicáveis), linha do
 * tempo do dia e ações de copiar, compartilhar, baixar planilha e ZIP. Lista do jogador e editor ficam em overlays.
 * Com shared (link público), é só leitura: sem topbar, editor, adicionar, ZIP ou publicar; vídeos abrem por shared.openVideo.
 * @param {SummaryContext} ctx
 * @param {SharedSummarySource | null} [shared]
 * @returns {{ element: HTMLElement, onShow: (params: URLSearchParams) => void, onHide: () => void }}
 */
export function createSummaryView(ctx, shared = null) {
    let visible = false;
    let refreshId = 0;
    /** @type {Play[]} */
    let plays = [];
    /** @type {ReplaySummary[]} */
    let replays = [];
    /** @type {Scope | null} */
    let lastScope = null;
    let selection = { day: "", sport: ALL, team: ALL };
    /** Escopo da lista aberta agora. @type {PlayListScope | null} */
    let openList = null;
    /** Lista guardada ao abrir um vídeo. @type {SavedList | null} */
    let savedList = null;
    /** Lista a reabrir assim que os dados carregarem. @type {SavedList | null} */
    let pendingList = null;
    /** Visão escolhida; fica na memória enquanto o app está aberto. @type {ViewMode} */
    let viewMode = MODE_PLAY;
    /** Ordem da visão "Por jogador"; fica na memória enquanto o app está aberto. @type {PlayerSort} */
    let playerSort = SORT_NAME;
    /** Pessoa aberta na tela do jogador; null mostra a lista. @type {string | null} */
    let detailName = null;
    const playersSearch = createSearchableList({ placeholder: t("search.players"), className: "summary-players", tag: "ol" });
    const timelineSearch = createSearchableList({ placeholder: t("search.plays"), className: "summary-plays", tag: "ol" });
    /** Cards com a lista expandida ("Ver mais"), pela chave do card. @type {Set<string>} */
    const expandedCards = new Set();
    const body = h("div", { class: "summary-body" });
    // Sem shared, o chamador é o app e ctx traz o AppContext completo (com gatilhos, que o editor não usa).
    const editor = shared === null ? createTagEditor(/** @type {AppContext} */ (ctx)) : null;
    const playList = createPlayListDialog(listActions());
    const confirm = createConfirmDialog();
    const editorNodes = editor ? [editor.element] : [];
    const overlays = h("div", { class: "summary-overlays" }, [...editorNodes, playList.element, confirm.element]);
    const topbarNodes = shared === null ? [topbarOf()] : [];
    const element = h("section", { class: "view summary-view" }, [...topbarNodes, body, overlays]);

    /**
     * Barra do topo do resumo normal: voltar para Replays e o título.
     * @returns {HTMLElement}
     */
    function topbarOf() {
        const backButton = h("ui5-button", { design: "Transparent", icon: "navigation-left-arrow" }, [t("summary.back")]);
        backButton.addEventListener("click", () => {
            window.location.hash = "#/replays";
        });
        const title = h("h1", { class: "view-title" }, [t("summary.title")]);
        return h("header", { class: "summary-topbar" }, [backButton, title, createHelpButton("stats")]);
    }

    /**
     * Ações da lista: no link público só abre o vídeo; no resumo normal também edita, exclui e adiciona.
     * @returns {PlayListActions}
     */
    function listActions() {
        if (shared !== null) {
            return { onOpenReplay: (id) => shared.openVideo(id), missingVideoText: t("shared.noVideo") };
        }
        return {
            onEdit: (play) => editor?.openPlay(play),
            onDelete: askDelete,
            onOpenReplay: openFromList,
            onAdd: (preset, day) => editor?.openNew(createdAtFor(day), preset)
        };
    }

    /**
     * Abre o replay na aba Replays (mesmo pedido de sempre: volta para esta tela ao fechar o player).
     * No link público, abre o vídeo do YouTube num diálogo por cima.
     * @param {string} id
     * @returns {void}
     */
    function openReplay(id) {
        if (shared !== null) {
            shared.openVideo(id);
            return;
        }
        emit(ctx.events, "replay-open-request", { id, returnHash: window.location.hash });
    }

    /**
     * Abre o vídeo a partir da lista: guarda escopo e estado da lista para reabri-la ao voltar do player.
     * @param {string} id
     * @returns {void}
     */
    function openFromList(id) {
        if (openList !== null) {
            savedList = { scope: openList, state: playList.state() };
        }
        emit(ctx.events, "replay-open-request", { id, returnHash: listReturnHash() });
    }

    /**
     * Hash desta tela com list=1 (ex.: "#/summary?day=...&list=1"), para o resumo reabrir a lista ao voltar.
     * @returns {string}
     */
    function listReturnHash() {
        const [path = "", query = ""] = window.location.hash.split("?");
        const params = new URLSearchParams(query);
        params.set(LIST_PARAM, "1");
        return `${path}?${params.toString()}`;
    }

    /**
     * Tira list=1 da hash sem disparar hashchange, para que um refresh não reabra a lista.
     * @returns {void}
     */
    function stripListParam() {
        const [path = "", query = ""] = window.location.hash.split("?");
        const params = new URLSearchParams(query);
        params.delete(LIST_PARAM);
        const search = params.toString();
        history.replaceState(null, "", search ? `${path}?${search}` : path);
    }

    /**
     * Copia o texto; sem clipboard disponível (contexto sem HTTPS, por exemplo) só avisa.
     * @param {Scope} scope
     * @returns {Promise<void>}
     */
    async function copyText(scope) {
        try {
            await navigator.clipboard.writeText(summaryText(scope));
            ctx.showToast(t("report.copied"));
        } catch {
            ctx.showToast(t("summary.copyError"));
        }
    }

    /**
     * @param {Scope} scope
     * @returns {void}
     */
    function shareText(scope) {
        navigator.share({ text: summaryText(scope) }).catch((error) => {
            if (!(error instanceof DOMException && error.name === "AbortError")) {
                ctx.showToast(t("replays.shareError"));
            }
        });
    }

    /**
     * @param {Scope} scope
     * @returns {void}
     */
    function downloadCsv(scope) {
        const blob = new Blob([buildCsv(scope.plays)], { type: "text/csv;charset=utf-8" });
        downloadBlob(blob, `lances-${scope.day}.csv`);
    }

    /**
     * ZIP dos replays do dia (que ainda existem) que batem com os filtros.
     * @param {Scope} scope
     * @returns {Promise<void>}
     */
    async function downloadZip(scope) {
        ctx.showToast(t("replays.preparingArchive"));
        try {
            const archive = await buildReplaysArchive(scope.zipReplays);
            downloadBlob(archive, `replays-${scope.day}.zip`);
        } catch (error) {
            const tooLarge = error instanceof Error && error.message === ARCHIVE_TOO_LARGE;
            ctx.showToast(tooLarge ? t("replays.archiveTooLarge") : t("replays.downloadAllError"));
        }
    }

    /**
     * Resolve dia e filtros: o que não existe nos dados cai para o padrão (dia mais recente, "Todos").
     * @returns {Scope}
     */
    function buildScope() {
        const byDay = groupPlaysByDay(plays);
        const dayKeys = [...byDay.keys()];
        const day = selection.day === ALL_DAYS ? ALL_DAYS : selection.day || dayKeys[0] || dayKey(Date.now());
        const allDays = day === ALL_DAYS;
        if (!allDays && !dayKeys.includes(day)) {
            dayKeys.unshift(day);
        }
        const dayPlays = allDays ? plays : (byDay.get(day) ?? []);
        const sports = sportsIn(dayPlays);
        const sport = sports.some((candidate) => candidate === selection.sport) ? selection.sport : ALL;
        const teams = teamOptionsOf(dayPlays.filter((play) => sport === ALL || play.sport === sport));
        const team = teams.some((option) => option.key === selection.team) ? selection.team : ALL;
        const dayReplays = allDays ? replays : replays.filter((replay) => dayKey(replay.createdAt) === day);
        const unfiltered = sport === ALL && team === ALL;
        return {
            day,
            dayKeys,
            sports,
            sport,
            teams,
            team,
            dayPlays,
            plays: dayPlays.filter((play) => matchesFilters(play, sport, team)),
            dayReplays,
            zipReplays: allDays ? [] : dayReplays.filter((replay) => (replay.play ? matchesFilters(replay.play, sport, team) : unfiltered)),
            untagged: unfiltered ? dayReplays.filter((replay) => replay.play === null).length : 0
        };
    }

    /**
     * Abre a lista de lances com os filtros de esporte e time do resumo atual.
     * @param {string} title
     * @param {(plays: Play[]) => Play[]} select
     * @param {PlayPreset} preset
     * @returns {void}
     */
    function openPlayList(title, select, preset) {
        const sport = lastScope?.sport ?? ALL;
        const team = lastScope?.team ?? ALL;
        const day = lastScope?.day ?? ALL_DAYS;
        const scoped = (/** @type {Play[]} */ all) => select(all.filter((play) => matchesFilters(play, sport, team)));
        openList = { title, day, select: scoped, preset };
        playList.open(openList);
    }

    /**
     * Abre ou recolhe a lista de um card ("Ver mais" / "Ver menos") e redesenha.
     * @param {string} key chave do card, ou KEEPERS_KEY
     * @returns {void}
     */
    function toggleExpanded(key) {
        if (expandedCards.has(key)) {
            expandedCards.delete(key);
        } else {
            expandedCards.add(key);
        }
        render();
    }

    /**
     * Troca a visão ("Por lance" / "Por jogador") pelo seletor e redesenha.
     * @param {Event} event
     * @returns {void}
     */
    function onViewChange(event) {
        const selected = /** @type {CustomEvent<{ selectedItems: HTMLElement[] }>} */ (event).detail.selectedItems[0];
        viewMode = selected?.dataset.mode === MODE_PLAYER ? MODE_PLAYER : MODE_PLAY;
        detailName = null;
        render();
    }

    /**
     * Abre as estatísticas de uma pessoa (tela do jogador) e leva a tela ao início dos filtros.
     * @param {string} name
     * @returns {void}
     */
    function openDetail(name) {
        detailName = name;
        render();
        scrollToSection(body);
    }

    /**
     * Volta da tela do jogador para a lista de pessoas.
     * @returns {void}
     */
    function closeDetail() {
        detailName = null;
        render();
        scrollToSection(body);
    }

    /**
     * Chaves dos cards do escopo na ordem de exibição (tipo de lance, 2ª pessoa, 3ª pessoa).
     * @param {Scope} scope
     * @returns {string[]}
     */
    function cardKeysOf(scope) {
        return sortedCards(buildStats(scope.plays).cards, metricOrder(ctx.getSettings())).map((card) => card.key);
    }

    /**
     * Ordem da visão "Por jogador" (nome ou mais lances), escolhida no seletor.
     * @param {Event} event
     * @returns {void}
     */
    function onSortChange(event) {
        const selected = /** @type {CustomEvent<{ selectedItems: HTMLElement[] }>} */ (event).detail.selectedItems[0];
        playerSort = selected?.dataset.sort === "plays" ? SORT_PLAYS : SORT_NAME;
        render();
    }

    /**
     * Seletor pequeno "Ordenar: Nome | Mais lances" acima da lista de pessoas.
     * @returns {HTMLElement}
     */
    function sortSwitch() {
        const byName = h("ui5-segmented-button-item", { "data-sort": SORT_NAME, selected: playerSort === SORT_NAME }, [t("summary.sort.name")]);
        const byPlays = h("ui5-segmented-button-item", { "data-sort": SORT_PLAYS, selected: playerSort === SORT_PLAYS }, [t("summary.sort.plays")]);
        const switcher = h("ui5-segmented-button", { class: "summary-sort-switch", "accessible-name": t("summary.sort.label") }, [byName, byPlays]);
        switcher.addEventListener("selection-change", onSortChange);
        return h("div", { class: "summary-sort" }, [h("span", { class: "summary-label" }, [t("summary.sort.label")]), switcher]);
    }

    /**
     * @param {StatCard} card
     * @returns {CardHandlers}
     */
    function cardHandlers(card) {
        return {
            onEntry: (entry) => openPlayList(
                t("summary.playerPlaysTitle", entry.name, card.title),
                (all) => playsOfEntry(all, card.key, entry),
                presetFor(card.key, presetName(entry.name))
            ),
            onAll: () => openPlayList(t("summary.allPlaysTitle", card.title), (all) => playsOfCard(all, card.key), presetFor(card.key, ""))
        };
    }

    /**
     * Lista de lances de uma pessoa (visão "Por jogador"): todos os créditos dela, como "Ver todos os lances".
     * @param {string} name
     * @returns {void}
     */
    function openPlayer(name) {
        openPlayList(name, (all) => playsOfPlayer(all, name), EMPTY_PRESET);
    }

    /**
     * @param {string} name goleiro
     * @returns {void}
     */
    function openKeeper(name) {
        openPlayList(t("summary.playerPlaysTitle", name, t("report.keepers.title")), (all) => playsOfKeeper(all, name), EMPTY_PRESET);
    }

    /**
     * @returns {void}
     */
    function openAllKeepers() {
        openPlayList(t("summary.allPlaysTitle", t("report.keepers.title")), playsOfKeepers, EMPTY_PRESET);
    }

    /**
     * Pede confirmação e apaga só o lance (o vídeo continua na aba Replays, sem anotação).
     * @param {Play} play
     * @returns {void}
     */
    function askDelete(play) {
        confirm.open({
            title: t("summary.play.deleteTitle"),
            text: t("summary.play.deleteText"),
            confirmText: t("summary.play.deleteConfirm"),
            negative: true,
            onConfirm: () => void removePlay(play)
        });
    }

    /**
     * Apaga o lance; se ele tinha vídeo, avisa a aba Replays para o card refletir (replay-updated).
     * @param {Play} play
     * @returns {Promise<void>}
     */
    async function removePlay(play) {
        try {
            await deletePlay(play.id);
            emit(ctx.events, "plays-changed", null);
            ctx.showToast(t("summary.play.deleted"));
        } catch {
            ctx.showToast(t("summary.play.deleteError"));
        }
    }

    /**
     * Botão "+ Adicionar lance": lance sem vídeo no dia escolhido (ou agora, em todos os dias).
     * @param {string} day
     * @param {string} sport "all" quando o filtro de esporte está em todos
     * @returns {HTMLElement}
     */
    function addRow(day, sport) {
        const button = h("ui5-button", { design: "Emphasized", icon: "add", class: "summary-add" }, [t("summary.addPlay")]);
        const preset = { ...EMPTY_PRESET, sport: sport === ALL ? null : /** @type {Sport} */ (sport) };
        button.addEventListener("click", () => editor?.openNew(createdAtFor(day), preset));
        return h("div", { class: "summary-add-row" }, [button]);
    }

    /**
     * @param {Scope} scope
     * @returns {HTMLElement[]}
     */
    function filterRows(scope) {
        /** @type {HTMLElement[]} */
        const rows = [];
        const dayOptions = [{ key: ALL_DAYS, label: t("summary.allDays") }, ...scope.dayKeys.map((key) => ({ key, label: dayChipLabel(key) }))];
        rows.push(chipRow(t("summary.day"), dayOptions, scope.day, (day) => pick({ day })));
        if (scope.sports.length > 1) {
            const options = [{ key: ALL, label: t("summary.all") }, ...scope.sports.map((sport) => ({ key: sport, label: sportLabel(sport) }))];
            rows.push(chipRow(t("summary.sport"), options, scope.sport, (sport) => pick({ sport })));
        }
        if (scope.teams.length > 1) {
            const options = [{ key: ALL, label: t("summary.all") }, ...scope.teams];
            rows.push(chipRow(t("summary.team"), options, scope.team, (team) => pick({ team })));
        }
        rows.push(viewSwitch());
        return rows;
    }

    /**
     * Seletor "Por lance | Por jogador", logo abaixo dos filtros.
     * @returns {HTMLElement}
     */
    function viewSwitch() {
        const byPlay = h("ui5-segmented-button-item", { "data-mode": MODE_PLAY, selected: viewMode === MODE_PLAY }, [t("summary.mode.byPlay")]);
        const byPlayer = h("ui5-segmented-button-item", { "data-mode": MODE_PLAYER, selected: viewMode === MODE_PLAYER }, [t("summary.mode.byPlayer")]);
        const switcher = h("ui5-segmented-button", { class: "summary-view-switch", "accessible-name": t("summary.mode.label") }, [byPlay, byPlayer]);
        switcher.addEventListener("selection-change", onViewChange);
        return switcher;
    }

    /**
     * Escudo de 20px do time pelo nome; time sem cadastro (só o nome no lance) mostra as iniciais.
     * @param {string} name
     * @returns {HTMLElement}
     */
    function logoOf(name) {
        return teamBadge(teamLookup(ctx.getSettings().teams)(name), 20);
    }

    /**
     * Foto da pessoa pelo nome e pelo time (ver playerPhotoLookup); "" sem foto.
     * @param {string} name
     * @param {string} team
     * @returns {string}
     */
    function photoOf(name, team) {
        return playerPhotoLookup(ctx.getSettings().teams)(name, team);
    }

    /**
     * Figurinha do card ou do tipo de lance, pela chave (vazio quando não tem).
     * @param {string} key
     * @returns {string}
     */
    function emojiOf(key) {
        return emojiOfCard(key, ctx.getSettings());
    }

    /** @type {CardLabels} */
    const labels = { logoOf, emojiOf, photoOf };

    /**
     * Com um time só, o nome e o escudo dele aparecem uma vez no topo das Estatísticas (as linhas não repetem).
     * @param {Scope} scope
     * @returns {HTMLElement[]}
     */
    function singleTeamHeader(scope) {
        const names = new Set(scope.plays.map((play) => (play.teamId ? teamNameOf(play) : play.teamName)));
        const [name = ""] = names;
        if (!hasOneTeam(scope.plays) || names.size !== 1 || name === "") {
            return [];
        }
        return [h("div", { class: "summary-team-header" }, [logoOf(name), h("span", { class: "summary-team-header-name" }, [name])])];
    }

    /**
     * Cards de tipo de lance (e o de goleiros) com o índice. Com goleiros, o card "Gols sofridos" some: a tabela já mostra.
     * @param {Scope} scope
     * @param {Settings} settings
     * @returns {Totals}
     */
    function totalsSection(scope, settings) {
        const order = metricOrder(settings);
        const showSport = scope.sport === ALL && scope.sports.length > 1;
        const showTeam = !hasOneTeam(scope.plays);
        const keepers = buildKeeperStats(scope.plays);
        const cards = sortedCards(buildStats(scope.plays).cards, order).filter((card) => keepers.length === 0 || !isConcededCard(card));
        const built = cards.map((card) => ({
            label: t("summary.cardTitle", withEmoji(emojiOf(card.key), card.title), card.total),
            element: statCard(card, {
                showSport: showSport && !isThirdCard(card),
                showTeam,
                expanded: expandedCards.has(card.key),
                logoOf,
                photoOf,
                emoji: emojiOf(card.key),
                onToggle: () => toggleExpanded(card.key),
                onCopy: () => void copyWithToast(ctx, buildCardText(card, periodLabel(scope), showTeam, ctx.getSettings())),
                handlers: cardHandlers(card)
            })
        }));
        if (keepers.length > 0) {
            built.push({
                label: t("report.keepers.title"),
                element: keepersCard(keepers, {
                    showTeam,
                    expanded: expandedCards.has(KEEPERS_KEY),
                    logoOf,
                    onToggle: () => toggleExpanded(KEEPERS_KEY),
                    onKeeper: openKeeper,
                    onAll: openAllKeepers,
                    onCopy: () => void copyWithToast(ctx, buildKeepersText(keepers, periodLabel(scope), showTeam))
                })
            });
        }
        return {
            element: section(t("summary.totals"), h("div", { class: "summary-cards" }, built.map((item) => item.element))),
            anchors: built.map((item) => ({ label: item.label, target: item.element }))
        };
    }

    /**
     * Visão "Por jogador": uma linha por pessoa (com os filtros de dia e time), em ordem de nome ou de lances, com busca.
     * Tocar numa pessoa abre as estatísticas dela.
     * @param {Scope} scope
     * @returns {HTMLElement}
     */
    function playersSection(scope) {
        const cardKeys = cardKeysOf(scope);
        const showTeam = !hasOneTeam(scope.plays);
        const stats = sortPlayerStats(buildPlayerStats(scope.plays, cardKeys), playerSort);
        playersSearch.setItems(stats.map((stat) => ({ text: stat.name, node: playerRow(stat, showTeam, labels, openDetail) })), "");
        return section(t("summary.playersTitle"), h("div", { class: "summary-player-tools" }, [sortSwitch(), playersSearch.element]));
    }

    /**
     * Tela do jogador: estatísticas só dele, com "Voltar". Sem lances dele nos filtros, avisa.
     * @param {Scope} scope
     * @param {string} name
     * @returns {HTMLElement[]}
     */
    function detailNodes(scope, name) {
        const back = h("ui5-button", { design: "Transparent", icon: "navigation-left-arrow", class: "summary-detail-back" }, [t("summary.playerBack")]);
        back.addEventListener("click", closeDetail);
        const detail = buildPlayerDetail(scope.plays, name, cardKeysOf(scope));
        if (detail === null) {
            return [back, h("p", { class: "summary-empty" }, [t("summary.playerNone")])];
        }
        const view = playerDetailView(detail, !hasOneTeam(scope.plays), {
            onStat: (stat) => openPlayerStat(detail.name, stat),
            onAll: () => openPlayer(detail.name),
            onCopy: () => void copyWithToast(ctx, buildPlayerText(detail, periodLabel(scope), !hasOneTeam(scope.plays), ctx.getSettings()))
        }, labels);
        return [back, view];
    }

    /**
     * Conteúdo da visão "Por jogador": a lista, ou a tela de uma pessoa quando uma foi aberta.
     * @param {Scope} scope
     * @returns {HTMLElement[]}
     */
    function playerNodes(scope) {
        return detailName === null ? [playersSection(scope)] : detailNodes(scope, detailName);
    }

    /**
     * Lista de lances de uma estatística só dessa pessoa (como "Ver todos os lances", filtrado), com os filtros atuais.
     * @param {string} name
     * @param {PlayerCount} stat
     * @returns {void}
     */
    function openPlayerStat(name, stat) {
        openPlayList(
            t("summary.playerPlaysTitle", name, stat.title),
            (all) => playsOfEntry(all, stat.key, { name, team: "", count: 0 }),
            presetFor(stat.key, name)
        );
    }

    /**
     * @param {Scope} scope
     * @returns {HTMLElement}
     */
    function timelineSection(scope) {
        const available = new Set(replays.map((replay) => replay.id));
        const sorted = [...scope.plays].sort((a, b) => a.createdAt - b.createdAt);
        const withDate = scope.day === ALL_DAYS;
        const missingText = shared === null ? null : t("shared.noVideo");
        const items = sorted.map((play) => ({
            text: playSearchText(play),
            node: h("li", { class: "summary-play-item" }, [playItem(play, available, openReplay, withDate, missingText)])
        }));
        timelineSearch.setItems(items, t("summary.play.empty"));
        const title = withDate ? t("summary.plays") : t("summary.timeline");
        return section(title, timelineSearch.element);
    }

    /**
     * Visão "Por lance": índice de seções, totais por tipo (com goleiros) e linha do tempo.
     * @param {Scope} scope
     * @param {Settings} settings
     * @returns {HTMLElement[]}
     */
    function byPlayNodes(scope, settings) {
        const totals = totalsSection(scope, settings);
        const timeline = timelineSection(scope);
        const index = sectionIndex([...totals.anchors, { label: t("summary.plays"), target: timeline }]);
        return [index, totals.element, timeline];
    }

    /**
     * Copiar e compartilhar o texto do resumo (do dia ou de todos os dias).
     * @param {Scope} scope
     * @returns {HTMLElement[]}
     */
    function textButtons(scope) {
        const buttons = [actionButton("copy", t("summary.act.copy"), () => void copyText(scope))];
        if (typeof navigator.share === "function") {
            buttons.push(actionButton("share", t("summary.act.share"), () => shareText(scope)));
        }
        return buttons;
    }

    /**
     * Botões de ação do resumo: texto, planilha e ZIP (só no resumo normal); publicar o link (só no resumo normal).
     * @param {Scope} scope
     * @returns {HTMLElement | null}
     */
    function actionsSection(scope) {
        if (scope.plays.length === 0 && scope.dayReplays.length === 0) {
            return null;
        }
        const buttons = textButtons(scope);
        if (scope.plays.length > 0) {
            buttons.push(actionButton("download", t("summary.act.csv"), () => downloadCsv(scope)));
        }
        if (shared === null) {
            buttons.push(...normalActionButtons(scope));
        }
        return section(t("summary.share"), h("div", { class: "summary-actions" }, buttons));
    }

    /**
     * Ações que só existem no resumo do dono: ZIP dos vídeos no aparelho e publicar o link.
     * @param {Scope} scope
     * @returns {HTMLElement[]}
     */
    function normalActionButtons(scope) {
        const buttons = [];
        if (scope.zipReplays.some((replay) => replay.hasLocalVideo)) {
            buttons.push(actionButton("download", t("summary.act.zip"), () => void downloadZip(scope)));
        }
        if (scope.team !== "") {
            buttons.push(actionButton("world", t("summary.act.publish"), () => emit(ctx.events, "publish-request", publishFilterOf(scope))));
        }
        return buttons;
    }

    /**
     * Filtro do link para o esporte e o time escolhidos no resumo ("tudo" sem esporte; time "Sem time" não tem id).
     * @param {Scope} scope
     * @returns {LinkFilter}
     */
    function publishFilterOf(scope) {
        if (scope.sport === ALL) {
            return { sport: "all", teamIds: [] };
        }
        const teamIds = scope.team === ALL ? [] : [scope.team];
        return { sport: /** @type {Sport} */ (scope.sport), teamIds };
    }

    /**
     * Conteúdo do dia escolhido (sem a lista de dias e filtros).
     * @param {Scope} scope
     * @returns {HTMLElement[]}
     */
    function dayContent(scope) {
        const settings = ctx.getSettings();
        if (scope.dayPlays.length === 0) {
            return [h("p", { class: "summary-empty" }, [t("report.empty")])];
        }
        if (scope.plays.length === 0) {
            return [h("p", { class: "summary-empty" }, [t("summary.filteredEmpty")])];
        }
        const body = viewMode === MODE_PLAYER ? playerNodes(scope) : byPlayNodes(scope, settings);
        const nodes = [...singleTeamHeader(scope), ...body];
        if (scope.untagged > 0) {
            nodes.push(h("p", { class: "summary-note" }, [t("report.untagged", scope.untagged)]));
        }
        return nodes;
    }

    /**
     * Estatísticas sem lances: no resumo normal, convite para adicionar; no link público, só o aviso.
     * @returns {HTMLElement[]}
     */
    function emptyNodes() {
        if (shared !== null) {
            return [h("p", { class: "summary-empty" }, [t("shared.empty")])];
        }
        return [addRow(ALL_DAYS, ALL), h("p", { class: "summary-empty" }, [t("summary.empty")])];
    }

    /**
     * Monta a tela inteira a partir do estado atual.
     * @returns {void}
     */
    function render() {
        if (plays.length === 0) {
            lastScope = null;
            body.replaceChildren(...emptyNodes());
            return;
        }
        const scope = buildScope();
        lastScope = scope;
        const actions = actionsSection(scope);
        const nodes = [
            h("div", { class: "summary-filters" }, filterRows(scope)),
            ...(shared === null ? [addRow(scope.day, scope.sport)] : []),
            ...dayContent(scope)
        ];
        if (actions) {
            nodes.push(actions);
        }
        body.replaceChildren(...nodes);
    }

    /**
     * @param {Partial<typeof selection>} patch
     * @returns {void}
     */
    function pick(patch) {
        selection = { ...selection, ...patch };
        render();
        history.replaceState(null, "", summaryHashOf({ ...selection, day: lastScope?.day ?? ALL_DAYS }));
    }

    /**
     * Lances e replays: do aparelho (com os textos atuais da configuração), ou do link público (que guarda também as
     * configurações carregadas).
     * @returns {Promise<{ plays: Play[], replays: ReplaySummary[] }>}
     */
    async function loadData() {
        if (shared === null) {
            const [nextPlays, nextReplays] = await Promise.all([listPlays(), listReplays()]);
            const settings = ctx.getSettings();
            return { plays: resolvePlays(nextPlays, settings), replays: resolveReplays(nextReplays, settings) };
        }
        const loaded = await shared.load();
        return { plays: loaded.plays, replays: loaded.replays };
    }

    /**
     * Carrega lances e replays e redesenha (inclusive a lista do jogador, se estiver aberta); respostas antigas
     * são descartadas.
     * @returns {Promise<void>}
     */
    async function refresh() {
        const id = ++refreshId;
        try {
            const data = await loadData();
            if (id === refreshId) {
                plays = data.plays;
                replays = data.replays;
                render();
                playList.setData(plays, replays);
                restorePendingList();
            }
        } catch {
            ctx.showToast(shared === null ? t("replays.loadError") : t("shared.error"));
        }
    }

    /**
     * Reabre a lista guardada ao abrir o vídeo, com os lances atuais; consome a lista guardada.
     * @returns {void}
     */
    function restorePendingList() {
        if (pendingList === null) {
            return;
        }
        const { scope, state } = pendingList;
        pendingList = null;
        openList = scope;
        playList.open(scope, state);
    }

    /**
     * @param {URLSearchParams} params day, sport e team da hash (ex.: #/summary?day=2026-12-29); list=1 volta da lista de um vídeo
     * @returns {void}
     */
    function onShow(params) {
        visible = true;
        selection = { day: params.get("day") ?? "", sport: params.get("sport") ?? ALL, team: params.get("team") ?? ALL };
        if (params.get(LIST_PARAM) === "1") {
            pendingList = savedList;
            savedList = null;
            stripListParam();
        }
        render();
        void refresh();
    }

    /**
     * @returns {void}
     */
    function onHide() {
        visible = false;
        pendingList = null;
        detailName = null;
        openList = null;
        playList.close();
        editor?.close();
    }

    /**
     * Dados mudaram (replay salvo ou anotado, configurações): redesenha só se a tela está aberta.
     * @returns {void}
     */
    function onDataChanged() {
        if (visible) {
            void refresh();
        }
    }
    if (shared === null) {
        ctx.events.addEventListener("replay-saved", onDataChanged);
        ctx.events.addEventListener("replay-updated", onDataChanged);
        ctx.events.addEventListener("plays-changed", onDataChanged);
        ctx.events.addEventListener("settings-changed", onDataChanged);
    }

    return { element, onShow, onHide };
}
