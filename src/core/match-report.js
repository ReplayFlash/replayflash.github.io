// @ts-check
import { getLanguage, t } from "../i18n/i18n.js";
import { playRolesText, sportLabel } from "./metric-labels.js";

/** @typedef {import("./play-store.js").Play} Play */
/** @typedef {{ name: string, team: string, count: number }} RankingEntry */
/** @typedef {{ key: string, title: string, total: number, ranking: RankingEntry[] }} StatCard */
/** @typedef {{ total: number, cards: StatCard[] }} MatchStats */
/** @typedef {{ key: string, title: string, total: number, entries: Map<string, RankingEntry> }} CardBuilder */
/**
 * Goleiro no ranking: gols sofridos (3ª pessoa de lances "conceded") e defesas (lances "save" dele).
 * faced = sofridos + defesas; savePct = defesas ÷ enfrentados, em porcentagem arredondada (0 sem chutes).
 * @typedef {{ name: string, team: string, conceded: number, saves: number, faced: number, savePct: number }} KeeperStat
 */
/** @typedef {{ name: string, team: string, conceded: number, saves: number }} KeeperCount */

const ALL_DAYS_KEY = "all";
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
 * Card da 3ª pessoa segue a métrica, como o da 2ª. "conceded" não leva o rótulo (que muda entre pt e en), só "custom".
 * @param {Play} play
 * @returns {string}
 */
function thirdCardKey(play) {
    const role = play.thirdRole === "custom" ? `custom:${play.thirdLabel}` : play.thirdRole;
    return `${metricCardKey(play)}/third:${role}`;
}

/**
 * @param {Play} play
 * @returns {boolean}
 */
function hasSecondPerson(play) {
    return play.secondRole !== "none" && play.second !== "";
}

/**
 * @param {Play} play
 * @returns {boolean}
 */
function hasThirdPerson(play) {
    return play.thirdRole !== "none" && play.third !== "";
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
 * Estatísticas dos lances: um card por tipo de lance (na ordem em que aparece), e logo depois um card da 2ª
 * pessoa e um card da 3ª pessoa quando o lance tem essa função. Ranking por quantidade e depois por nome.
 * @param {Play[]} plays
 * @returns {MatchStats}
 */
export function buildStats(plays) {
    /** @type {Map<string, CardBuilder>} */
    const cards = new Map();
    for (const play of plays) {
        addEntry(cards, metricCardKey(play), play.metricLabel, play.player, play.teamName);
        if (hasSecondPerson(play)) {
            addEntry(cards, `${metricCardKey(play)}/second`, play.secondLabel, play.second, play.teamName);
        }
        if (hasThirdPerson(play)) {
            addEntry(cards, thirdCardKey(play), play.thirdLabel, play.third, play.thirdTeamName);
        }
    }
    return { total: plays.length, cards: [...cards.values()].map(toStatCard) };
}

/**
 * Ranking de goleiros: gols sofridos (3ª pessoa "conceded") e defesas (lances "save" com o goleiro). Agrupa pelo nome
 * sem diferenciar maiúsculas. Mais vazado primeiro; empate: mais enfrentados e depois nome. Sem dados: [].
 * @param {Play[]} plays
 * @returns {KeeperStat[]}
 */
export function buildKeeperStats(plays) {
    /** @type {Map<string, KeeperCount>} */
    const keepers = new Map();
    for (const play of plays) {
        if (play.thirdRole === "conceded" && play.third !== "") {
            keeperCount(keepers, play.third, play.thirdTeamName).conceded += 1;
        }
        if (play.metricId === "save" && play.player !== "") {
            keeperCount(keepers, play.player, play.teamName).saves += 1;
        }
    }
    return [...keepers.values()]
        .map(toKeeperStat)
        .sort((a, b) => b.conceded - a.conceded || b.faced - a.faced || a.name.localeCompare(b.name));
}

/**
 * Contagem do goleiro pelo nome sem diferenciar maiúsculas (grafia da primeira ocorrência). O time é o primeiro
 * não vazio encontrado, então o mesmo nome com e sem time continua numa única linha.
 * @param {Map<string, KeeperCount>} keepers
 * @param {string} name
 * @param {string} team
 * @returns {KeeperCount}
 */
function keeperCount(keepers, name, team) {
    const key = name.toLowerCase();
    const count = keepers.get(key) ?? { name, team: "", conceded: 0, saves: 0 };
    if (count.team === "" && team !== "") {
        count.team = team;
    }
    keepers.set(key, count);
    return count;
}

/**
 * @param {KeeperCount} count
 * @returns {KeeperStat}
 */
function toKeeperStat({ name, team, conceded, saves }) {
    const faced = conceded + saves;
    return { name, team, conceded, saves, faced, savePct: faced ? Math.round((saves * 100) / faced) : 0 };
}

/**
 * Horário da linha do lance; com withDate vem a data curta antes da hora, ex.: 29/12 21:47.
 * @param {number} createdAt
 * @param {boolean} withDate
 * @returns {string}
 */
function playTimeText(createdAt, withDate) {
    const time = formatTime(createdAt);
    if (!withDate) {
        return time;
    }
    const date = new Date(createdAt);
    return `${pad(date.getDate())}/${pad(date.getMonth() + 1)} ${time}`;
}

/**
 * @param {Play} play
 * @param {boolean} withDate
 * @returns {string}
 */
function buildPlayLine(play, withDate) {
    const head = t("report.playLine", playTimeText(play.createdAt, withDate), play.metricLabel, displayName(play.player));
    const roles = playRolesText(play);
    const note = play.note ? t("report.playNote", play.note) : "";
    return [head, roles, note].filter((part) => part.length > 0).join(" ");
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
 * @param {KeeperStat} keeper
 * @returns {string}
 */
function buildKeeperLine(keeper) {
    const name = keeper.team ? t("report.withTeam", keeper.name, keeper.team) : keeper.name;
    return t("report.keepers.line", name, keeper.conceded, keeper.saves, keeper.savePct);
}

/**
 * Texto do resumo de um dia para compartilhar (WhatsApp): totais por tipo, goleiros, depois a lista de lances.
 * @param {string} day AAAA-MM-DD
 * @param {Play[]} plays lances do dia
 * @param {number} untaggedCount replays do dia sem lance
 * @returns {string}
 */
export function buildDaySummaryText(day, plays, untaggedCount) {
    const allDays = day === ALL_DAYS_KEY;
    const title = allDays ? t("summary.allDays") : formatDayLabel(day);
    /** @type {string[][]} */
    const blocks = [[t("report.header", title)]];
    if (plays.length === 0) {
        blocks.push([t("report.empty")]);
    } else {
        const { cards } = buildStats(plays);
        blocks.push(...cards.map(buildCardLines));
        const keepers = buildKeeperStats(plays);
        if (keepers.length > 0) {
            blocks.push([t("report.keepers.title"), ...keepers.map(buildKeeperLine)]);
        }
        const sorted = [...plays].sort((a, b) => a.createdAt - b.createdAt);
        blocks.push([t("report.plays"), ...sorted.map((play) => buildPlayLine(play, allDays))]);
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
        guardFormula(play.thirdLabel),
        guardFormula(play.third),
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
        t("report.csv.thirdRole"),
        t("report.csv.third"),
        t("report.csv.note")
    ];
    const rows = [...plays].sort((a, b) => a.createdAt - b.createdAt).map(buildCsvRow);
    return CSV_BOM + [header, ...rows]
        .map((row) => row.map(escapeCsvField).join(CSV_SEPARATOR) + CSV_LINE_END)
        .join("");
}
