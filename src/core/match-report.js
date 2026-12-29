// @ts-check
import { getLanguage, t } from "../i18n/i18n.js";
import { secondShort, sportLabel } from "./metric-labels.js";

/** @typedef {import("./play-store.js").Play} Play */
/** @typedef {{ name: string, team: string, count: number }} RankingEntry */
/** @typedef {{ key: string, title: string, total: number, ranking: RankingEntry[] }} StatCard */
/** @typedef {{ total: number, cards: StatCard[] }} MatchStats */
/** @typedef {{ key: string, title: string, total: number, entries: Map<string, RankingEntry> }} CardBuilder */

const CSV_BOM = "\uFEFF";
const CSV_SEPARATOR = ";";
const CSV_LINE_END = "\r\n";

/**
 * @param {number} value
 * @returns {string}
 */
function pad(value) {
    return String(value).padStart(2, "0");
}

/**
 * Hora local HH:MM, ou HH:MM:SS quando pedido.
 * @param {number} createdAt
 * @param {boolean} [withSeconds]
 * @returns {string}
 */
function formatTime(createdAt, withSeconds = false) {
    const date = new Date(createdAt);
    const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
    return withSeconds ? `${clock}:${pad(date.getSeconds())}` : clock;
}

/**
 * Dia local no formato AAAA-MM-DD.
 * @param {number} createdAt
 * @returns {string}
 */
export function dayKey(createdAt) {
    const date = new Date(createdAt);
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Data curta do dia no idioma do app, por exemplo 28/12/2026.
 * @param {string} day AAAA-MM-DD
 * @returns {string}
 */
export function formatDayLabel(day) {
    const [year, month, date] = day.split("-").map(Number);
    const locale = getLanguage() === "pt" ? "pt-BR" : "en-US";
    return new Date(year, month - 1, date).toLocaleDateString(locale, { day: "2-digit", month: "2-digit", year: "numeric" });
}

/**
 * Agrupa os lances por dia, do mais recente para o mais antigo; dentro do dia mantém a ordem recebida.
 * @param {Play[]} plays
 * @returns {Map<string, Play[]>}
 */
export function groupPlaysByDay(plays) {
    /** @type {Map<string, Play[]>} */
    const groups = new Map();
    for (const play of plays) {
        const day = dayKey(play.createdAt);
        groups.set(day, [...(groups.get(day) ?? []), play]);
    }
    return new Map([...groups.entries()].sort(([dayA], [dayB]) => dayB.localeCompare(dayA)));
}

/**
 * @param {Play} play
 * @returns {string}
 */
function metricCardKey(play) {
    return `${play.sport}/${play.metricId}`;
}

/**
 * @param {string} name
 * @returns {string}
 */
function displayName(name) {
    return name || t("report.noName");
}

/**
 * Soma uma pessoa (ou "sem nome") no card; o ranking é separado por time.
 * @param {Map<string, CardBuilder>} cards
 * @param {string} key
 * @param {string} title
 * @param {string} name
 * @param {string} team
 * @returns {void}
 */
function addEntry(cards, key, title, name, team) {
    const card = cards.get(key) ?? { key, title, total: 0, entries: new Map() };
    const entryKey = JSON.stringify([team, name]);
    const entry = card.entries.get(entryKey) ?? { name: displayName(name), team, count: 0 };
    entry.count += 1;
    card.entries.set(entryKey, entry);
    card.total += 1;
    cards.set(key, card);
}

/**
 * @param {CardBuilder} card
 * @returns {StatCard}
 */
function toStatCard({ key, title, total, entries }) {
    const ranking = [...entries.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    return { key, title, total, ranking };
}

/**
 * Estatísticas dos lances: um card por tipo de lance (na ordem em que aparece) e, logo depois, um card
 * da 2ª pessoa quando o tipo tem essa função. Ranking por quantidade e depois por nome.
 * @param {Play[]} plays
 * @returns {MatchStats}
 */
export function buildStats(plays) {
    /** @type {Map<string, CardBuilder>} */
    const cards = new Map();
    for (const play of plays) {
        addEntry(cards, metricCardKey(play), play.metricLabel, play.player, play.teamName);
        if (play.secondRole !== "none" && play.second !== "") {
            addEntry(cards, `${metricCardKey(play)}/second`, play.secondLabel, play.second, play.teamName);
        }
    }
    return { total: plays.length, cards: [...cards.values()].map(toStatCard) };
}

/**
 * @param {Play} play
 * @returns {string}
 */
function buildPlayLine(play) {
    const head = t("report.playLine", formatTime(play.createdAt), play.metricLabel, displayName(play.player));
    const hasSecond = play.secondRole !== "none" && play.second !== "";
    const second = hasSecond ? t("report.playSecond", secondShort(play.secondRole, play.secondLabel), play.second) : "";
    const note = play.note ? t("report.playNote", play.note) : "";
    return [head, second, note].filter((part) => part.length > 0).join(" ");
}

/**
 * @param {StatCard} card
 * @returns {string[]}
 */
function buildCardLines(card) {
    const ranking = card.ranking.map((entry, index) => {
        const name = entry.team ? t("report.withTeam", entry.name, entry.team) : entry.name;
        return t("report.rankLine", index + 1, name, entry.count);
    });
    return [t("report.sectionTotal", card.title, card.total), ...ranking];
}

/**
 * Texto do resumo de um dia para compartilhar (WhatsApp): totais por tipo, depois a lista de lances.
 * @param {string} day AAAA-MM-DD
 * @param {Play[]} plays lances do dia
 * @param {number} untaggedCount replays do dia sem lance
 * @returns {string}
 */
export function buildDaySummaryText(day, plays, untaggedCount) {
    /** @type {string[][]} */
    const blocks = [[t("report.header", formatDayLabel(day))]];
    if (plays.length === 0) {
        blocks.push([t("report.empty")]);
    } else {
        const { cards } = buildStats(plays);
        blocks.push(...cards.map(buildCardLines));
        const sorted = [...plays].sort((a, b) => a.createdAt - b.createdAt);
        blocks.push([t("report.plays"), ...sorted.map(buildPlayLine)]);
    }
    if (untaggedCount > 0) {
        blocks.push([t("report.untagged", untaggedCount)]);
    }
    return blocks.map((lines) => lines.join("\n")).join("\n\n");
}

/**
 * Aspas quando o campo tem separador, aspas ou quebra de linha; aspas internas são dobradas.
 * @param {string} value
 * @returns {string}
 */
function escapeCsvField(value) {
    return /[";\r\n]/.test(value) ? `"${value.replace(/"/g, "\"\"")}"` : value;
}

/**
 * Campo livre que a planilha leria como fórmula (começa com = + - @ tab ou CR) ganha um apóstrofo na frente.
 * @param {string} value
 * @returns {string}
 */
function guardFormula(value) {
    return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

/**
 * @param {Play} play
 * @returns {string[]}
 */
function buildCsvRow(play) {
    return [
        dayKey(play.createdAt),
        formatTime(play.createdAt, true),
        sportLabel(play.sport),
        guardFormula(play.teamName),
        guardFormula(play.metricLabel),
        guardFormula(play.player),
        guardFormula(play.secondLabel),
        guardFormula(play.second),
        guardFormula(play.note)
    ];
}

/**
 * Planilha CSV (separador ";", CRLF, BOM para o Excel abrir acentos certo), em ordem cronológica.
 * @param {Play[]} plays
 * @returns {string}
 */
export function buildCsv(plays) {
    const header = [
        t("report.csv.date"),
        t("report.csv.time"),
        t("report.csv.sport"),
        t("report.csv.team"),
        t("report.csv.action"),
        t("report.csv.player"),
        t("report.csv.role"),
        t("report.csv.second"),
        t("report.csv.note")
    ];
    const rows = [...plays].sort((a, b) => a.createdAt - b.createdAt).map(buildCsvRow);
    return CSV_BOM + [header, ...rows]
        .map((row) => row.map(escapeCsvField).join(CSV_SEPARATOR) + CSV_LINE_END)
        .join("");
}
