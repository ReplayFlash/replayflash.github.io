// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Icon.js";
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
import {
    buildCsv, buildDaySummaryText, buildKeeperStats, buildStats, dayKey, groupPlaysByDay, withDay,
    playsOfCard, playsOfEntry, playsOfKeeper, playsOfKeepers
} from "../core/match-report.js";
import { sportLabel } from "../core/metric-labels.js";
import { deletePlay, listPlays } from "../core/play-store.js";
import { listReplays } from "../core/replay-store.js";
import { downloadBlob } from "../core/share.js";
import { metricsFor } from "../core/settings.js";
import { ARCHIVE_TOO_LARGE } from "../core/zip.js";
import { t } from "../i18n/i18n.js";
import { createConfirmDialog } from "./confirm-dialog.js";
import { emit, h } from "./dom.js";
import { createPlayListDialog } from "./summary-play-dialog.js";
import { playItem, teamNameOf } from "./summary-play-item.js";
import { createTagEditor } from "./replay-tag-editor.js";

/** @typedef {import("../core/settings.js").Settings} Settings */
/** @typedef {import("../core/settings.js").Sport} Sport */
/** @typedef {import("../core/publication.js").LinkFilter} LinkFilter */
/** @typedef {import("../core/play-store.js").Play} Play */
/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {import("../core/match-report.js").StatCard} StatCard */
/** @typedef {import("../core/match-report.js").RankingEntry} RankingEntry */
/** @typedef {import("../core/match-report.js").KeeperStat} KeeperStat */
/** @typedef {import("./replay-tag-editor.js").PlayPreset} PlayPreset */
/** @typedef {import("./app-context.js").AppContext} AppContext */
/**
 * Contexto que o resumo usa: o link público não tem gatilhos, então só vem o que o resumo lê.
 * @typedef {Pick<AppContext, "getSettings" | "updateSettings" | "events" | "showToast">} SummaryContext
 */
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
const SECOND_SUFFIX = "/second";
const THIRD_SEGMENT = "/third:";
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
    const metricKey = card.key.split("/").slice(0, 2).join("/");
    return (order.get(metricKey) ?? order.size) + cardOffset(card);
}

/**
 * Logo depois do card do tipo de lance: 2ª pessoa primeiro, depois 3ª pessoa.
 * @param {StatCard} card
 * @returns {number}
 */
function cardOffset(card) {
    if (card.key.endsWith(SECOND_SUFFIX)) {
        return 0.5;
    }
    return isThirdCard(card) ? 0.75 : 0;
}

/**
 * Esporte de um card, lido da chave "esporte/id[/second|third:...]".
 * @param {StatCard} card
 * @returns {Sport}
 */
function sportOfCard(card) {
    return /** @type {Sport} */ (card.key.split("/")[0]);
}

/**
 * Card da 3ª pessoa (goleiro, por exemplo): chave "esporte/id/third:papel".
 * @param {StatCard} card
 * @returns {boolean}
 */
function isThirdCard(card) {
    return card.key.includes(THIRD_SEGMENT);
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
 * @param {StatCard} card
 * @param {string} name nome da pessoa, "" para o card inteiro
 * @returns {PlayPreset}
 */
function presetFor(card, name) {
    const [sport, metricId] = card.key.split("/");
    const preset = { sport: /** @type {Sport} */ (sport), metricId, player: "", second: "", third: "" };
    if (card.key.endsWith(SECOND_SUFFIX)) {
        return { ...preset, second: name };
    }
    if (isThirdCard(card)) {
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

/**
 * Uma linha do ranking, que abre os lances dessa pessoa: posição, nome, time pequeno, contagem e barra proporcional.
 * @param {RankingEntry} entry
 * @param {number} index
 * @param {number} total
 * @param {(entry: RankingEntry) => void} onPick
 * @returns {HTMLElement}
 */
function rankRow(entry, index, total, onPick) {
    const name = entry.team ? [entry.name, h("span", { class: "summary-rank-team" }, [entry.team])] : [entry.name];
    const fill = h("span", { class: "summary-rank-fill" });
    fill.style.width = `${Math.round((entry.count / total) * 100)}%`;
    const button = h("button", { type: "button", class: "summary-rank" }, [
        h("span", { class: "summary-rank-pos" }, [String(index + 1)]),
        h("span", { class: "summary-rank-name" }, name),
        h("span", { class: "summary-rank-count" }, [String(entry.count)]),
        h("span", { class: "summary-rank-bar" }, [fill])
    ]);
    button.addEventListener("click", () => onPick(entry));
    return h("li", { class: "summary-rank-item" }, [button]);
}

/**
 * Card de um tipo de lance (ou de uma 2ª/3ª pessoa): título · total, ranking e "Ver todos os lances".
 * @param {StatCard} card
 * @param {boolean} showSport mostra o esporte em cima do título (quando o resumo mistura esportes)
 * @param {CardHandlers} handlers
 * @returns {HTMLElement}
 */
function statCard(card, showSport, handlers) {
    /** @type {HTMLElement[]} */
    const head = [];
    if (showSport) {
        head.push(h("span", { class: "summary-card-sport" }, [sportLabel(sportOfCard(card))]));
    }
    head.push(h("h3", { class: "summary-card-title" }, [t("summary.cardTitle", card.title, card.total)]));
    const rows = card.ranking.map((entry, index) => rankRow(entry, index, card.total, handlers.onEntry));
    return h("article", { class: "summary-card" }, [...head, h("ol", { class: "summary-ranking" }, rows), viewAllButton(handlers.onAll)]);
}

/**
 * Uma linha de goleiro: posição, nome (toque abre os lances dele), time pequeno e os três números.
 * @param {KeeperStat} keeper
 * @param {number} index
 * @param {(name: string) => void} onKeeper
 * @returns {HTMLElement}
 */
function keeperRow(keeper, index, onKeeper) {
    const nameParts = [h("span", { class: "summary-keeper-name" }, [keeper.name])];
    if (keeper.team) {
        nameParts.push(h("span", { class: "summary-keeper-team" }, [keeper.team]));
    }
    const body = h("button", { type: "button", class: "summary-keeper-body" }, nameParts);
    body.addEventListener("click", () => onKeeper(keeper.name));
    return h("li", { class: "summary-keeper" }, [
        h("span", { class: "summary-rank-pos" }, [String(index + 1)]),
        body,
        h("span", { class: "summary-keeper-stat" }, [String(keeper.conceded)]),
        h("span", { class: "summary-keeper-stat" }, [String(keeper.saves)]),
        h("span", { class: "summary-keeper-stat" }, [`${keeper.savePct}%`])
    ]);
}

/**
 * Card "Goleiros" (largura total): dica, cabeçalho com os rótulos curtos e uma linha por goleiro, mais vazado primeiro.
 * @param {KeeperStat[]} keepers já ordenados
 * @param {{ onKeeper: (name: string) => void, onAll: () => void }} handlers
 * @returns {HTMLElement}
 */
function keepersCard(keepers, handlers) {
    const labels = [t("report.keepers.conceded"), t("report.keepers.saves"), t("report.keepers.pct")];
    const head = h("div", { class: "summary-keeper summary-keeper-head" }, [
        h("span", {}),
        h("span", {}),
        ...labels.map((label) => h("span", { class: "summary-keeper-stat" }, [label]))
    ]);
    const rows = keepers.map((keeper, index) => keeperRow(keeper, index, handlers.onKeeper));
    return h("article", { class: "summary-card summary-card-wide" }, [
        h("h3", { class: "summary-card-title" }, [t("report.keepers.title")]),
        h("p", { class: "summary-hint" }, [t("report.keepers.hint")]),
        head,
        h("ol", { class: "summary-keepers" }, rows),
        viewAllButton(handlers.onAll)
    ]);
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
        return h("header", { class: "summary-topbar" }, [backButton, h("h1", { class: "view-title" }, [t("summary.title")])]);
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
     * @param {StatCard} card
     * @returns {CardHandlers}
     */
    function cardHandlers(card) {
        return {
            onEntry: (entry) => openPlayList(
                t("summary.playerPlaysTitle", entry.name, card.title),
                (all) => playsOfEntry(all, card.key, entry),
                presetFor(card, presetName(entry.name))
            ),
            onAll: () => openPlayList(t("summary.allPlaysTitle", card.title), (all) => playsOfCard(all, card.key), presetFor(card, ""))
        };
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
        return rows;
    }

    /**
     * @param {Scope} scope
     * @param {Settings} settings
     * @returns {HTMLElement}
     */
    function totalsSection(scope, settings) {
        const order = metricOrder(settings);
        const showSport = scope.sport === ALL && scope.sports.length > 1;
        const cards = [...buildStats(scope.plays).cards]
            .sort((a, b) => cardRank(a, order) - cardRank(b, order))
            .map((card) => statCard(card, showSport && !isThirdCard(card), cardHandlers(card)));
        const keepers = buildKeeperStats(scope.plays);
        if (keepers.length > 0) {
            cards.push(keepersCard(keepers, { onKeeper: openKeeper, onAll: openAllKeepers }));
        }
        return section(t("summary.totals"), h("div", { class: "summary-cards" }, cards));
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
        const items = sorted.map((play) => h("li", { class: "summary-play-item" }, [playItem(play, available, openReplay, withDate, missingText)]));
        return section(t("summary.timeline"), h("ol", { class: "summary-plays" }, items));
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
        const nodes = [totalsSection(scope, settings), timelineSection(scope)];
        if (scope.untagged > 0) {
            nodes.push(h("p", { class: "summary-note" }, [t("report.untagged", scope.untagged)]));
        }
        return nodes;
    }

    /**
     * Resumo sem lances: no resumo normal, convite para adicionar; no link público, só o aviso.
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
     * Lances e replays: do aparelho, ou do link público (que guarda também as configurações carregadas).
     * @returns {Promise<{ plays: Play[], replays: ReplaySummary[] }>}
     */
    async function loadData() {
        if (shared === null) {
            const [nextPlays, nextReplays] = await Promise.all([listPlays(), listReplays()]);
            return { plays: nextPlays, replays: nextReplays };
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
