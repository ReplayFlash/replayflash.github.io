// @ts-check
import { getLanguage, t } from "../i18n/i18n.js";
import { personalName, playMetricTitle, playSecondTitle, playThirdTitle, sportLabel } from "./metric-labels.js";
import { countsThird } from "./play-store.js";
import { sameName } from "./settings.js";

/** @typedef {import("./play-store.js").Play} Play */
/** @typedef {import("./settings.js").Sport} Sport */
/** @typedef {{ name: string, team: string, count: number }} RankingEntry */
/** @typedef {{ key: string, title: string, total: number, ranking: RankingEntry[] }} StatCard */
/** @typedef {{ total: number, cards: StatCard[] }} MatchStats */
/** Pessoa dentro de um card: nome (grafia da primeira ocorrência), quantidade e contagem de cada time. @typedef {{ name: string, count: number, teams: Map<string, number> }} PersonCount */
/** @typedef {{ key: string, title: string, total: number, entries: Map<string, PersonCount> }} CardBuilder */
/** Crédito de uma pessoa num card: chave e título do card e quantas vezes ela aparece nele. @typedef {{ key: string, title: string, count: number }} PlayerCount */
/** Pessoa na visão "Por jogador": total de créditos e os créditos não zerados, na ordem dos cards. @typedef {{ name: string, team: string, total: number, counts: PlayerCount[] }} PlayerStat */
/** @typedef {{ name: string, teams: Map<string, number>, counts: Map<string, PlayerCount> }} PlayerBuilder */
/** Ordem da visão "Por jogador": por nome ou por total de lances. @typedef {"name" | "plays"} PlayerSort */
/** Estatísticas de uma pessoa para a tela do jogador; keeper é o bloco de goleiro (ou null) e plays os lances dela. @typedef {{ name: string, team: string, total: number, counts: PlayerCount[], keeper: KeeperStat | null, plays: Play[] }} PlayerDetail */
/**
 * Goleiro no ranking: gols sofridos (3ª pessoa de lances "conceded") e defesas (lances "save" dele, ou 3ª pessoa
 * "saved" com resultado de defesa).
 * faced = sofridos + defesas; savePct = defesas ÷ enfrentados, em porcentagem arredondada; null sem defesas anotadas.
 * @typedef {{ name: string, team: string, conceded: number, saves: number, faced: number, savePct: number | null }} KeeperStat
 */
/** @typedef {{ name: string, team: string, conceded: number, saves: number }} KeeperCount */
/**
 * O que um lance credita a um goleiro: sofreu gol ("conceded") ou fez defesa ("saves"). Nome e time são os do goleiro.
 * @typedef {{ name: string, team: string, kind: "conceded" | "saves" }} KeeperCredit
 */
/**
 * Uma contagem que um lance faz num card: a chave do card, o título dele, a pessoa e o time dela.
 * @typedef {{ key: string, title: string, name: string, team: string }} Contribution
 */

const ALL_DAYS_KEY = "all";
const CSV_BOM = "\uFEFF";
const CSV_SEPARATOR = ";";
const CSV_LINE_END = "\r\n";
const MEDALS = ["🥇", "🥈", "🥉"];
const CONCEDED_SEGMENT = "/third:conceded";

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
 * Troca só o dia de um instante: hora, minuto, segundo e milissegundo continuam os mesmos (fuso local). Dia vazio,
 * inválido ou posterior a hoje devolve o instante original.
 * @param {number} createdAt
 * @param {string} day AAAA-MM-DD
 * @returns {number}
 */
export function withDay(createdAt, day) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
    if (match === null || day > dayKey(Date.now())) {
        return createdAt;
    }
    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    const date = Number(match[3]);
    const time = new Date(createdAt);
    const next = new Date(year, month, date, time.getHours(), time.getMinutes(), time.getSeconds(), time.getMilliseconds());
    const valid = next.getFullYear() === year && next.getMonth() === month && next.getDate() === date;
    return valid ? next.getTime() : createdAt;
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
 * Partes de uma chave de card ("esporte/id", "esporte/id/second" ou "esporte/id/third:papel"). O papel da 3ª pessoa
 * pode ter "/" no nome; só o início do último trecho define a função.
 * @param {string} key chave do card (StatCard.key)
 * @returns {{ sport: Sport, metricId: string, role: "metric" | "second" | "third" }}
 */
export function parseCardKey(key) {
    const [sport = "", metricId = "", suffix = ""] = key.split("/");
    /** @type {"metric" | "second" | "third"} */
    let role = "metric";
    if (suffix === "second") {
        role = "second";
    } else if (suffix.startsWith("third:")) {
        role = "third";
    }
    return { sport: /** @type {Sport} */ (sport), metricId, role };
}

/**
 * Card da 3ª pessoa segue a métrica, como o da 2ª. "conceded" não leva o rótulo (que muda entre pt e en), só "custom".
 * @param {Play} play
 * @returns {string}
 */
function thirdCardKey(play) {
    const role = play.thirdRole === "custom" ? `custom:${personalName(play.thirdRole, play.thirdLabel, "tag.third.title")}` : play.thirdRole;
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
 * @param {string} name
 * @returns {string}
 */
function displayName(name) {
    return name || t("report.noName");
}

/**
 * Título do card de defesa ("save") dos dados: o nome do tipo nos lances "save"; sem nenhum, o padrão traduzido.
 * @param {Play[]} plays
 * @returns {string}
 */
function saveCardTitleOf(plays) {
    const save = plays.find((play) => play.metricId === "save");
    return save ? playMetricTitle(save) : t("tag.action.save");
}

/**
 * A 3ª pessoa do lance conta nos cards? Num lance "save" com quem fez (player), a defesa já é esse lance, então a 3ª
 * pessoa não conta de novo. Sem quem fez, a 3ª pessoa (goleiro "saved") é quem conta.
 * @param {Play} play
 * @returns {boolean}
 */
function thirdCountsInCards(play) {
    return countsThird(play) && !(play.metricId === "save" && play.thirdRole === "saved" && play.player !== "");
}

/**
 * Lance "save" sem quem fez, com a 3ª pessoa goleiro "saved" que conta: a defesa é creditada só à 3ª pessoa, então a
 * contagem do próprio lance ("(sem nome)") não entra, para não contar a mesma defesa duas vezes.
 * @param {Play} play
 * @returns {boolean}
 */
function savedByThird(play) {
    return play.metricId === "save" && play.player === "" && play.thirdRole === "saved" && thirdCountsInCards(play);
}

/**
 * Contagem da 3ª pessoa de um lance. Defesa do goleiro ("saved") sempre entra no card de defesa do esporte
 * (`${sport}/save`), creditada ao goleiro; os demais papéis seguem o card da 3ª pessoa.
 * @param {Play} play
 * @param {string} saveTitle título do card de defesa (ver saveCardTitleOf)
 * @returns {Contribution}
 */
function thirdContributionOf(play, saveTitle) {
    if (play.thirdRole === "saved") {
        return { key: `${play.sport}/save`, title: saveTitle, name: play.third, team: play.thirdTeamName };
    }
    return { key: thirdCardKey(play), title: playThirdTitle(play), name: play.third, team: play.thirdTeamName };
}

/**
 * Todas as contagens de um lance: o próprio tipo de lance, a 2ª pessoa (se houver) e a 3ª pessoa (se houver e conta).
 * @param {Play} play
 * @param {string} saveTitle título do card de defesa (ver saveCardTitleOf)
 * @returns {Contribution[]}
 */
function contributionsOf(play, saveTitle) {
    /** @type {Contribution[]} */
    const items = savedByThird(play) ? [] : [{ key: metricCardKey(play), title: playMetricTitle(play), name: play.player, team: play.teamName }];
    if (hasSecondPerson(play)) {
        items.push({ key: `${metricCardKey(play)}/second`, title: playSecondTitle(play), name: play.second, team: play.teamName });
    }
    if (thirdCountsInCards(play)) {
        items.push(thirdContributionOf(play, saveTitle));
    }
    return items;
}

/**
 * Soma uma pessoa no card. A pessoa é agrupada só pelo nome (sem diferenciar maiúsculas e espaços nas pontas);
 * o time vem depois, pelo mais frequente.
 * @param {Map<string, CardBuilder>} cards
 * @param {Contribution} item
 * @returns {void}
 */
function addEntry(cards, { key, title, name, team }) {
    const card = cards.get(key) ?? { key, title, total: 0, entries: new Map() };
    const personKey = name.trim().toLocaleLowerCase();
    const person = card.entries.get(personKey) ?? { name: displayName(name), count: 0, teams: new Map() };
    person.count += 1;
    if (team !== "") {
        person.teams.set(team, (person.teams.get(team) ?? 0) + 1);
    }
    card.entries.set(personKey, person);
    card.total += 1;
    cards.set(key, card);
}

/**
 * Time mais frequente da pessoa (no empate, o que apareceu primeiro); "" quando nunca teve time.
 * @param {Map<string, number>} teams
 * @returns {string}
 */
function mostFrequentTeam(teams) {
    let best = "";
    let bestCount = 0;
    for (const [team, count] of teams) {
        if (count > bestCount) {
            best = team;
            bestCount = count;
        }
    }
    return best;
}

/**
 * @param {CardBuilder} card
 * @returns {StatCard}
 */
function toStatCard({ key, title, total, entries }) {
    const ranking = [...entries.values()]
        .map((person) => ({ name: person.name, team: mostFrequentTeam(person.teams), count: person.count }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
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
    const saveTitle = saveCardTitleOf(plays);
    for (const play of plays) {
        for (const item of contributionsOf(play, saveTitle)) {
            addEntry(cards, item);
        }
    }
    return { total: plays.length, cards: [...cards.values()].map(toStatCard) };
}

/**
 * Soma um crédito da pessoa (agrupada pelo nome sem diferenciar maiúsculas e espaços nas pontas), como addEntry.
 * @param {Map<string, PlayerBuilder>} people
 * @param {Contribution} item
 * @returns {void}
 */
function addCredit(people, { key, title, name, team }) {
    const personKey = name.trim().toLocaleLowerCase();
    const person = people.get(personKey) ?? { name: displayName(name), teams: new Map(), counts: new Map() };
    const credit = person.counts.get(key) ?? { key, title, count: 0 };
    credit.count += 1;
    person.counts.set(key, credit);
    if (team !== "") {
        person.teams.set(team, (person.teams.get(team) ?? 0) + 1);
    }
    people.set(personKey, person);
}

/**
 * Posição de um card na lista de chaves; chave desconhecida vai para o fim.
 * @param {string[]} cardKeys
 * @param {string} key
 * @returns {number}
 */
function cardPosition(cardKeys, key) {
    const index = cardKeys.indexOf(key);
    return index === -1 ? cardKeys.length : index;
}

/**
 * @param {PlayerBuilder} person
 * @param {string[]} cardKeys
 * @returns {PlayerStat}
 */
function toPlayerStat({ name, teams, counts }, cardKeys) {
    const list = [...counts.values()].sort((a, b) => cardPosition(cardKeys, a.key) - cardPosition(cardKeys, b.key));
    return { name, team: mostFrequentTeam(teams), total: list.reduce((sum, credit) => sum + credit.count, 0), counts: list };
}

/**
 * Visão "Por jogador": uma linha por pessoa, com os mesmos créditos dos cards (quem fez, 2ª e 3ª pessoa). Cada pessoa
 * traz só os créditos diferentes de zero, na ordem de cardKeys. A lista sai na ordem em que as pessoas aparecem; para
 * ordenar, use sortPlayerStats.
 * @param {Play[]} plays lances já filtrados
 * @param {string[]} cardKeys chaves dos cards (StatCard.key) na ordem de exibição
 * @returns {PlayerStat[]}
 */
export function buildPlayerStats(plays, cardKeys) {
    /** @type {Map<string, PlayerBuilder>} */
    const people = new Map();
    const saveTitle = saveCardTitleOf(plays);
    for (const play of plays) {
        for (const item of contributionsOf(play, saveTitle)) {
            addCredit(people, item);
        }
    }
    return [...people.values()].map((person) => toPlayerStat(person, cardKeys));
}

/**
 * Ordena a visão "Por jogador": por nome (A–Z, sem diferenciar maiúsculas nem acentos) ou por total de lances (mais
 * primeiro, depois nome). "(sem nome)" fica sempre por último.
 * @param {PlayerStat[]} stats
 * @param {PlayerSort} by
 * @returns {PlayerStat[]}
 */
export function sortPlayerStats(stats, by) {
    const noName = t("report.noName");
    const collator = new Intl.Collator(getLanguage() === "pt" ? "pt-BR" : "en-US", { sensitivity: "base" });
    return [...stats].sort((a, b) => {
        const unnamed = Number(a.name === noName) - Number(b.name === noName);
        if (unnamed !== 0) {
            return unnamed;
        }
        if (by === "plays" && a.total !== b.total) {
            return b.total - a.total;
        }
        return collator.compare(a.name, b.name);
    });
}

/**
 * Estatísticas de uma pessoa (tela do jogador): os mesmos créditos da visão "Por jogador" e, quando ela aparece na
 * tabela de goleiros, o bloco de goleiro. Null quando a pessoa não tem lance nesses lances.
 * @param {Play[]} plays lances já filtrados por dia e time
 * @param {string} name nome da pessoa
 * @param {string[]} [cardKeys] chaves dos cards na ordem de exibição (cards fora da lista vão para o fim)
 * @returns {PlayerDetail | null}
 */
export function buildPlayerDetail(plays, name, cardKeys = []) {
    const stat = buildPlayerStats(plays, cardKeys).find((item) => sameName(item.name, name));
    if (!stat) {
        return null;
    }
    const keeper = buildKeeperStats(plays).find((item) => sameName(item.name, name)) ?? null;
    return { name: stat.name, team: stat.team, total: stat.total, counts: stat.counts, keeper, plays: playsOfPlayer(plays, stat.name) };
}

/**
 * Texto do lance para a busca: tipo, nomes das pessoas (com o título do papel), times e observação.
 * @param {Play} play
 * @returns {string}
 */
export function playSearchText(play) {
    return [
        playMetricTitle(play), play.player, playSecondTitle(play), play.second,
        playThirdTitle(play), play.third, play.teamName, play.thirdTeamName, play.note
    ].join(" ");
}

/**
 * Lances que contam num card (todos os do tipo, da 2ª ou da 3ª pessoa), na ordem recebida.
 * @param {Play[]} plays
 * @param {string} cardKey chave do card (StatCard.key)
 * @returns {Play[]}
 */
export function playsOfCard(plays, cardKey) {
    const saveTitle = saveCardTitleOf(plays);
    return plays.filter((play) => contributionsOf(play, saveTitle).some((item) => item.key === cardKey));
}

/**
 * Lances de uma pessoa dentro de um card (ex.: os gols do João): mesmo nome, sem diferenciar maiúsculas.
 * @param {Play[]} plays
 * @param {string} cardKey chave do card (StatCard.key)
 * @param {RankingEntry} entry linha do ranking
 * @returns {Play[]}
 */
export function playsOfEntry(plays, cardKey, entry) {
    const saveTitle = saveCardTitleOf(plays);
    return plays.filter((play) => contributionsOf(play, saveTitle).some((item) => (
        item.key === cardKey && sameName(displayName(item.name), entry.name)
    )));
}

/**
 * Lances de uma pessoa em qualquer card (2ª ou 3ª pessoa inclusive): mesmo nome, sem diferenciar maiúsculas.
 * @param {Play[]} plays
 * @param {string} name nome da pessoa, como aparece em buildPlayerStats
 * @returns {Play[]}
 */
export function playsOfPlayer(plays, name) {
    const saveTitle = saveCardTitleOf(plays);
    return plays.filter((play) => contributionsOf(play, saveTitle).some((item) => sameName(displayName(item.name), name)));
}

/**
 * O que o lance credita a goleiros, com nome: gol sofrido (3ª pessoa "conceded") e uma defesa. A defesa é o próprio
 * lance do tipo "save" com quem fez, ou a 3ª pessoa "saved" com resultado "saved" (nos outros casos, e num "save" sem quem
 * fez). Num "save" com quem fez, a 3ª pessoa não credita de novo, então cada defesa conta uma vez. Sem nome, não credita.
 * @param {Play} play
 * @returns {KeeperCredit[]}
 */
function keeperCredits(play) {
    /** @type {KeeperCredit[]} */
    const credits = [];
    if (play.thirdRole === "conceded" && play.third !== "") {
        credits.push({ name: play.third, team: play.thirdTeamName, kind: "conceded" });
    }
    if (play.metricId === "save" && play.player !== "") {
        credits.push({ name: play.player, team: play.teamName, kind: "saves" });
    } else if (play.thirdRole === "saved" && countsThird(play) && play.third !== "") {
        credits.push({ name: play.third, team: play.thirdTeamName, kind: "saves" });
    }
    return credits;
}

/**
 * Lances de goleiro: gols sofridos, defesas de goleiro (resultado "saved") e defesas de lances "save" com jogador.
 * @param {Play[]} plays
 * @returns {Play[]}
 */
export function playsOfKeepers(plays) {
    return plays.filter((play) => keeperCredits(play).length > 0);
}

/**
 * Lances de um goleiro: os que ele sofreu gol e as defesas dele (nome sem diferenciar maiúsculas).
 * @param {Play[]} plays
 * @param {string} name
 * @returns {Play[]}
 */
export function playsOfKeeper(plays, name) {
    return playsOfKeepers(plays).filter((play) => keeperCredits(play).some((credit) => sameName(credit.name, name)));
}

/**
 * Ranking de goleiros: gols sofridos, defesas de goleiro e defesas de lances "save". Agrupa pelo nome sem diferenciar
 * maiúsculas. Mais vazado primeiro; empate: mais enfrentados e depois nome. Sem dados: [].
 * @param {Play[]} plays
 * @returns {KeeperStat[]}
 */
export function buildKeeperStats(plays) {
    /** @type {Map<string, KeeperCount>} */
    const keepers = new Map();
    for (const play of plays) {
        for (const credit of keeperCredits(play)) {
            const count = keeperCount(keepers, credit.name, credit.team);
            if (credit.kind === "conceded") {
                count.conceded += 1;
            } else {
                count.saves += 1;
            }
        }
    }
    return [...keepers.values()]
        .map(toKeeperStat)
        .sort((a, b) => b.conceded - a.conceded || b.faced - a.faced || a.name.localeCompare(b.name));
}

/**
 * Contagem do goleiro pelo nome sem diferenciar maiúsculas (grafia da primeira ocorrência). O time é o primeiro
 * não vazio encontrado, então o mesmo nome com e sem time continua numa única linha. A chave do mapa é a grafia da
 * primeira ocorrência.
 * @param {Map<string, KeeperCount>} keepers
 * @param {string} name
 * @param {string} team
 * @returns {KeeperCount}
 */
function keeperCount(keepers, name, team) {
    const existing = [...keepers.values()].find((item) => sameName(item.name, name));
    const count = existing ?? { name, team: "", conceded: 0, saves: 0 };
    if (count.team === "" && team !== "") {
        count.team = team;
    }
    keepers.set(count.name, count);
    return count;
}

/**
 * @param {KeeperCount} count
 * @returns {KeeperStat}
 */
function toKeeperStat({ name, team, conceded, saves }) {
    const faced = conceded + saves;
    return { name, team, conceded, saves, faced, savePct: saves > 0 ? Math.round((saves * 100) / faced) : null };
}

/**
 * Posição de competição (1, 1, 3, 4...) de uma lista já ordenada por quantidade: empate divide a posição.
 * @param {number[]} counts
 * @returns {number[]}
 */
function competitionPositions(counts) {
    /** @type {number[]} */
    const positions = [];
    counts.forEach((count, index) => {
        positions.push(index > 0 && count === counts[index - 1] ? positions[index - 1] : index + 1);
    });
    return positions;
}

/**
 * Medalha de ouro, prata ou bronze para as posições 1 a 3 (com espaço depois); para as demais, vazio.
 * @param {number} position
 * @returns {string}
 */
function medalFor(position) {
    return position <= MEDALS.length ? `${MEDALS[position - 1]} ` : "";
}

/**
 * Card de "sofreu" (goleiro que sofreu o gol): ser o mais vazado não é prêmio, então não leva medalha.
 * @param {StatCard} card
 * @returns {boolean}
 */
export function isConcededCard(card) {
    return card.key.includes(CONCEDED_SEGMENT);
}

/**
 * Linhas de um card do texto: total no título e depois uma linha por pessoa, com medalha nas três primeiras posições
 * (exceto nos cards de "sofreu").
 * @param {StatCard} card
 * @returns {string[]}
 */
function buildCardLines(card) {
    const positions = competitionPositions(card.ranking.map((entry) => entry.count));
    const medals = !isConcededCard(card);
    const ranking = card.ranking.map((entry, index) => {
        const name = entry.team ? t("report.withTeam", entry.name, entry.team) : entry.name;
        const medal = medals ? medalFor(positions[index]) : "";
        return medal + t("report.rankLine", positions[index], name, entry.count);
    });
    return [t("report.sectionTotal", card.title, card.total), ...ranking];
}

/**
 * @param {KeeperStat} keeper
 * @returns {string}
 */
function buildKeeperLine(keeper) {
    const name = keeper.team ? t("report.withTeam", keeper.name, keeper.team) : keeper.name;
    if (keeper.savePct === null) {
        return t("report.keepers.lineNoPct", name, keeper.conceded, keeper.saves);
    }
    return t("report.keepers.line", name, keeper.conceded, keeper.saves, keeper.savePct);
}

/**
 * Texto do resumo de um dia para compartilhar (WhatsApp): totais por tipo com medalhas, goleiros e quantos replays
 * ficaram sem anotação. A lista de lances não entra (polui a mensagem).
 * @param {string} day AAAA-MM-DD ou "all" (todos os dias)
 * @param {Play[]} plays lances do período
 * @param {number} untaggedCount replays do dia sem lance
 * @returns {string}
 */
export function buildDaySummaryText(day, plays, untaggedCount) {
    const title = day === ALL_DAYS_KEY ? t("summary.allDays") : formatDayLabel(day);
    /** @type {string[][]} */
    const blocks = [[t("report.header", title)]];
    if (plays.length === 0) {
        blocks.push([t("report.empty")]);
    } else {
        const keepers = buildKeeperStats(plays);
        const { cards } = buildStats(plays);
        const shown = cards.filter((card) => keepers.length === 0 || !isConcededCard(card));
        blocks.push(...shown.map(buildCardLines));
        if (keepers.length > 0) {
            blocks.push([t("report.keepers.title"), ...keepers.map(buildKeeperLine)]);
        }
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
 * Resultado do lance de goleiro no CSV: "Defesa do goleiro", "Para fora" ou vazio (sem resultado).
 * @param {Play} play
 * @returns {string}
 */
function outcomeLabel(play) {
    if (play.outcome === "saved") {
        return t("tag.outcome.saved");
    }
    return play.outcome === "off" ? t("tag.outcome.off") : "";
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
        guardFormula(playMetricTitle(play)),
        guardFormula(play.player),
        guardFormula(playSecondTitle(play)),
        guardFormula(play.second),
        guardFormula(playThirdTitle(play)),
        guardFormula(play.third),
        guardFormula(outcomeLabel(play)),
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
        t("report.csv.outcome"),
        t("report.csv.note")
    ];
    const rows = [...plays].sort((a, b) => a.createdAt - b.createdAt).map(buildCsvRow);
    return CSV_BOM + [header, ...rows]
        .map((row) => row.map(escapeCsvField).join(CSV_SEPARATOR) + CSV_LINE_END)
        .join("");
}
