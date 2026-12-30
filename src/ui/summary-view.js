// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Icon.js";
import "@ui5/webcomponents-icons/dist/copy.js";
import "@ui5/webcomponents-icons/dist/download.js";
import "@ui5/webcomponents-icons/dist/navigation-left-arrow.js";
import "@ui5/webcomponents-icons/dist/share.js";
import "@ui5/webcomponents-icons/dist/video.js";
import { SPORTS } from "../config/constants.js";
import { buildReplaysArchive } from "../core/export.js";
import { buildCsv, buildDaySummaryText, buildKeeperStats, buildStats, dayKey, groupPlaysByDay } from "../core/match-report.js";
import { playRolesText, sportLabel } from "../core/metric-labels.js";
import { listPlays } from "../core/play-store.js";
import { listReplays } from "../core/replay-store.js";
import { downloadBlob } from "../core/share.js";
import { metricsFor } from "../core/settings.js";
import { ARCHIVE_TOO_LARGE } from "../core/zip.js";
import { t } from "../i18n/i18n.js";
import { emit, h } from "./dom.js";

/** @typedef {import("../core/settings.js").Settings} Settings */
/** @typedef {import("../core/settings.js").Sport} Sport */
/** @typedef {import("../core/play-store.js").Play} Play */
/** @typedef {import("../core/replay-store.js").ReplaySummary} ReplaySummary */
/** @typedef {import("../core/match-report.js").StatCard} StatCard */
/** @typedef {import("../core/match-report.js").KeeperStat} KeeperStat */
/** @typedef {import("./app-context.js").AppContext} AppContext */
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

const ALL = "all";
const ALL_DAYS = "all";
const NO_TEAM = "";
const SECOND_SUFFIX = "/second";
const THIRD_SEGMENT = "/third:";
const SPORT_LIST = /** @type {Sport[]} */ ([...SPORTS]);

/**
 * @param {number} value
 * @returns {string}
 */
function pad(value) {
    return String(value).padStart(2, "0");
}

/**
 * Hash da tela do resumo com dia e filtros (mesmo formato de #/summary?day=...); "Todos" não entra na URL.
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
    return `#/summary?${params.toString()}`;
}

/**
 * Horário do lance; com withDate (modo "Todos os dias") vem junto da data, ex.: 29/12 21:47.
 * @param {number} createdAt
 * @param {boolean} withDate
 * @returns {string}
 */
function timeOf(createdAt, withDate) {
    const date = new Date(createdAt);
    const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
    return withDate ? `${pad(date.getDate())}/${pad(date.getMonth() + 1)} ${clock}` : clock;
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
 * Time do lance para os filtros e para a linha do tempo: sem time vira "" (ou "Sem time" no filtro).
 * @param {Play} play
 * @returns {string}
 */
function teamNameOf(play) {
    return play.teamId ? play.teamName || t("team.defaultName") : "";
}

/**
 * Chave do filtro de time: o id do time, ou NO_TEAM ("") para lances sem time.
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
 * Uma linha do ranking: posição, nome, time pequeno, contagem e barra proporcional ao total do card.
 * @param {StatCard["ranking"][number]} entry
 * @param {number} index
 * @param {number} total
 * @returns {HTMLElement}
 */
function rankRow(entry, index, total) {
    const name = entry.team ? [entry.name, h("span", { class: "summary-rank-team" }, [entry.team])] : [entry.name];
    const fill = h("span", { class: "summary-rank-fill" });
    fill.style.width = `${Math.round((entry.count / total) * 100)}%`;
    return h("li", { class: "summary-rank" }, [
        h("span", { class: "summary-rank-pos" }, [String(index + 1)]),
        h("span", { class: "summary-rank-name" }, name),
        h("span", { class: "summary-rank-count" }, [String(entry.count)]),
        h("span", { class: "summary-rank-bar" }, [fill])
    ]);
}

/**
 * Card de um tipo de lance (ou de uma 2ª pessoa): título · total e ranking.
 * @param {StatCard} card
 * @param {boolean} showSport mostra o esporte em cima do título (quando o resumo mistura esportes)
 * @returns {HTMLElement}
 */
function statCard(card, showSport) {
    /** @type {HTMLElement[]} */
    const head = [];
    if (showSport) {
        head.push(h("span", { class: "summary-card-sport" }, [sportLabel(sportOfCard(card))]));
    }
    head.push(h("h3", { class: "summary-card-title" }, [t("summary.cardTitle", card.title, card.total)]));
    const rows = card.ranking.map((entry, index) => rankRow(entry, index, card.total));
    return h("article", { class: "summary-card" }, [...head, h("ol", { class: "summary-ranking" }, rows)]);
}

/**
 * Uma linha de goleiro: posição, nome, time pequeno embaixo e os três números (sofridos, defesas, % defesa).
 * @param {KeeperStat} keeper
 * @param {number} index
 * @returns {HTMLElement}
 */
function keeperRow(keeper, index) {
    const nameParts = [h("span", { class: "summary-keeper-name" }, [keeper.name])];
    if (keeper.team) {
        nameParts.push(h("span", { class: "summary-keeper-team" }, [keeper.team]));
    }
    return h("li", { class: "summary-keeper" }, [
        h("span", { class: "summary-rank-pos" }, [String(index + 1)]),
        h("span", { class: "summary-keeper-body" }, nameParts),
        h("span", { class: "summary-keeper-stat" }, [String(keeper.conceded)]),
        h("span", { class: "summary-keeper-stat" }, [String(keeper.saves)]),
        h("span", { class: "summary-keeper-stat" }, [`${keeper.savePct}%`])
    ]);
}

/**
 * Card "Goleiros" (largura total): dica, cabeçalho com os rótulos curtos e uma linha por goleiro, mais vazado primeiro.
 * @param {KeeperStat[]} keepers já ordenados
 * @returns {HTMLElement}
 */
function keepersCard(keepers) {
    const labels = [t("report.keepers.conceded"), t("report.keepers.saves"), t("report.keepers.pct")];
    const head = h("div", { class: "summary-keeper summary-keeper-head" }, [
        h("span", {}),
        h("span", {}),
        ...labels.map((label) => h("span", { class: "summary-keeper-stat" }, [label]))
    ]);
    return h("article", { class: "summary-card summary-card-wide" }, [
        h("h3", { class: "summary-card-title" }, [t("report.keepers.title")]),
        h("p", { class: "summary-hint" }, [t("report.keepers.hint")]),
        head,
        h("ol", { class: "summary-keepers" }, keepers.map(keeperRow))
    ]);
}

/**
 * Linhas de texto de um lance: tipo, quem fez (com a 2ª pessoa) e time/observação.
 * @param {Play} play
 * @returns {HTMLElement[]}
 */
function playLines(play) {
    const who = [play.player || t("report.noName"), playRolesText(play)].filter((part) => part.length > 0).join(" ");
    const meta = [teamNameOf(play), play.note].filter((part) => part.length > 0).join(" · ");
    const lines = [
        h("span", { class: "summary-play-title" }, [play.metricLabel]),
        h("span", { class: "summary-play-who" }, [who])
    ];
    if (meta) {
        lines.push(h("span", { class: "summary-play-meta" }, [meta]));
    }
    return lines;
}

/**
 * Abre o replay de um lance quando o vídeo ainda existe; senão mostra "vídeo excluído" sem ação.
 * @param {Play} play
 * @param {Set<string>} available ids dos replays que ainda existem
 * @param {(id: string) => void} onOpen
 * @param {boolean} withDate mostra a data junto da hora (modo "Todos os dias")
 * @returns {HTMLElement}
 */
function playItem(play, available, onOpen, withDate) {
    const time = h("span", { class: "summary-play-time" }, [timeOf(play.createdAt, withDate)]);
    const body = h("span", { class: "summary-play-body" }, playLines(play));
    const replayId = play.replayId;
    const playClass = withDate ? "summary-play summary-play-dated" : "summary-play";
    if (replayId !== null && available.has(replayId)) {
        const button = h("button", { type: "button", class: playClass, "aria-label": t("summary.openReplay") }, [
            time,
            body,
            h("ui5-icon", { name: "video", class: "summary-play-icon" })
        ]);
        button.addEventListener("click", () => onOpen(replayId));
        return button;
    }
    const status = h("span", { class: "summary-play-status" }, [t("summary.videoDeleted")]);
    return h("div", { class: `${playClass} summary-play-gone` }, [time, body, status]);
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
 * Tela do resumo: escolha de dia e filtros, totais por tipo de lance, linha do tempo do dia e ações de
 * copiar, compartilhar, baixar planilha e ZIP.
 * @param {AppContext} ctx
 * @returns {{ element: HTMLElement, onShow: (params: URLSearchParams) => void, onHide: () => void }}
 */
export function createSummaryView(ctx) {
    let visible = false;
    let refreshId = 0;
    /** @type {Play[]} */
    let plays = [];
    /** @type {ReplaySummary[]} */
    let replays = [];
    let selection = { day: "", sport: ALL, team: ALL };
    const body = h("div", { class: "summary-body" });
    const backButton = h("ui5-button", { design: "Transparent", icon: "navigation-left-arrow" }, [t("summary.back")]);
    backButton.addEventListener("click", () => {
        window.location.hash = "#/replays";
    });
    const topbar = h("header", { class: "summary-topbar" }, [backButton, h("h1", { class: "view-title" }, [t("summary.title")])]);
    const element = h("section", { class: "view summary-view" }, [topbar, body]);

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
            .map((card) => statCard(card, showSport && !isThirdCard(card)));
        const keepers = buildKeeperStats(scope.plays);
        if (keepers.length > 0) {
            cards.push(keepersCard(keepers));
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
        const openReplay = (/** @type {string} */ id) => emit(ctx.events, "replay-open-request", { id, returnHash: window.location.hash });
        const withDate = scope.day === ALL_DAYS;
        const items = sorted.map((play) => h("li", { class: "summary-play-item" }, [playItem(play, available, openReplay, withDate)]));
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
        if (scope.zipReplays.length > 0) {
            buttons.push(actionButton("download", t("summary.act.zip"), () => void downloadZip(scope)));
        }
        return section(t("summary.share"), h("div", { class: "summary-actions" }, buttons));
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
     * Monta a tela inteira a partir do estado atual.
     * @returns {void}
     */
    function render() {
        if (plays.length === 0) {
            body.replaceChildren(h("p", { class: "summary-empty" }, [t("summary.empty")]));
            return;
        }
        const scope = buildScope();
        const actions = actionsSection(scope);
        const nodes = [h("div", { class: "summary-filters" }, filterRows(scope)), ...dayContent(scope)];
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
        history.replaceState(null, "", summaryHashOf(selection));
        render();
    }

    /**
     * Carrega lances e replays e redesenha; respostas antigas são descartadas.
     * @returns {Promise<void>}
     */
    async function refresh() {
        const id = ++refreshId;
        try {
            const [nextPlays, nextReplays] = await Promise.all([listPlays(), listReplays()]);
            if (id === refreshId) {
                plays = nextPlays;
                replays = nextReplays;
                render();
            }
        } catch {
            ctx.showToast(t("replays.loadError"));
        }
    }

    /**
     * @param {URLSearchParams} params day, sport e team da hash (ex.: #/summary?day=2026-12-29)
     * @returns {void}
     */
    function onShow(params) {
        visible = true;
        selection = { day: params.get("day") ?? "", sport: params.get("sport") ?? ALL, team: params.get("team") ?? ALL };
        render();
        void refresh();
    }

    /**
     * @returns {void}
     */
    function onHide() {
        visible = false;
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
    ctx.events.addEventListener("replay-saved", onDataChanged);
    ctx.events.addEventListener("replay-updated", onDataChanged);
    ctx.events.addEventListener("settings-changed", onDataChanged);

    return { element, onShow, onHide };
}
