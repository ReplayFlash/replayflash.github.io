// @ts-check
import { SECOND_ROLES, SPORTS, STORE_PLAYS, STORE_REPLAYS, THIRD_ROLES } from "../config/constants.js";
import { translationsOf } from "../i18n/i18n.js";
import { openTransaction } from "./db.js";
import { awaitRequest, awaitTransaction } from "./idb.js";
import { readPortableThumbnail } from "./portable-blob.js";
import { ID_PATTERN } from "./settings.js";

/** @typedef {import("./settings.js").SecondRole} SecondRole */
/** @typedef {import("./settings.js").ThirdRole} ThirdRole */
/** @typedef {import("./settings.js").Sport} Sport */
/**
 * Resultado do lance de goleiro: "" sem resultado, "saved" defesa do goleiro, "off" para fora. Só vale com a 3ª pessoa
 * "saved"; nos demais papéis fica "".
 * @typedef {"" | "saved" | "off"} PlayOutcome
 */

const SPORT_KEYS = /** @type {readonly Sport[]} */ (SPORTS);

/**
 * Chaves cujos textos (em todos os idiomas) são rótulos de opção vazia: "Sem jogador", "Ninguém", "(sem nome)".
 * Versões antigas gravaram esses rótulos por engano como nome de pessoa.
 */
const EMPTY_PERSON_KEYS = ["tag.bar.noPlayer", "tag.bar.nobody", "tag.thirdRole.none", "report.noName"];

/** @type {string[]} */
const EMPTY_PERSON_LABELS = EMPTY_PERSON_KEYS.flatMap((key) => translationsOf(key));

/**
 * Nome é rótulo de opção vazia (sem diferenciar maiúsculas nem espaços nas pontas, em qualquer idioma). Usado para não
 * cadastrar "Sem jogador" como jogador.
 * @param {string} name
 * @returns {boolean}
 */
export function isEmptyPersonLabel(name) {
    const lowered = name.trim().toLocaleLowerCase();
    return EMPTY_PERSON_LABELS.some((label) => label.trim().toLocaleLowerCase() === lowered);
}

/**
 * Nome de pessoa aparado; um rótulo de opção vazia gravado por engano vira "".
 * @param {string | undefined} name
 * @returns {string}
 */
function personName(name) {
    const trimmed = (name ?? "").trim();
    return isEmptyPersonLabel(trimmed) ? "" : trimmed;
}

/**
 * Lance anotado: quem fez, o que fez, a 2ª pessoa e a 3ª pessoa (ex.: goleiro que sofreu o gol). Os ids (metricId, teamId,
 * playerId, secondId, thirdId, thirdTeamId) apontam para a configuração e são a referência; nomes e rótulos gravados são
 * reserva (fallback). Para exibir, os textos vêm das configurações pelo id (ver play-names.js). replayId é null quando o
 * vídeo foi apagado (o lance continua no histórico). thirdTeamId/thirdTeamName dizem de qual time é a 3ª pessoa (ex.: o
 * goleiro adversário). outcome é o resultado do lance de goleiro (ver PlayOutcome). Id "" = sem vínculo com a configuração.
 * @typedef {{
 *  id: string, replayId: string | null, createdAt: number, sport: Sport,
 *  metricId: string, metricLabel: string,
 *  teamId: string, teamName: string,
 *  player: string, playerId: string,
 *  secondRole: SecondRole, secondLabel: string,
 *  second: string, secondId: string,
 *  thirdRole: ThirdRole, thirdLabel: string,
 *  third: string, thirdId: string,
 *  thirdTeamId: string, thirdTeamName: string,
 *  outcome: PlayOutcome,
 *  note: string
 * }} Play
 */

/**
 * Entrada de um lance; id e createdAt são definidos ao gravar (createdAt vale o do lance existente ou agora).
 * @typedef {Omit<Play, "id" | "createdAt"> & { createdAt?: number }} PlayInput
 */

/**
 * Resultado do lance de goleiro. Só vale com a 3ª pessoa "saved". Sem resultado gravado (lance antigo ou backup sem o
 * campo), vira "saved" quando já há goleiro e "" quando não há.
 * @param {Partial<Play>} play
 * @param {ThirdRole} thirdRole papel já validado
 * @returns {PlayOutcome}
 */
function outcomeOf(play, thirdRole) {
    if (thirdRole !== "saved") {
        return "";
    }
    if (play.outcome === "saved" || play.outcome === "off" || play.outcome === "") {
        return play.outcome;
    }
    return personName(play.third) === "" ? "" : "saved";
}

/**
 * A 3ª pessoa entra nos cards e no ranking: papel com nome, ou defesa do goleiro (papel "saved" com resultado "saved"),
 * mesmo sem goleiro nomeado (aparece como "(sem nome)").
 * @param {Play} play
 * @returns {boolean}
 */
export function countsThird(play) {
    if (play.thirdRole === "saved") {
        return play.outcome === "saved";
    }
    return play.thirdRole !== "none" && play.third !== "";
}

/**
 * Id de jogador, time ou tipo gravado no lance: o texto se tem a forma de id, senão "" (sem vínculo).
 * @param {unknown} value
 * @returns {string}
 */
function refId(value) {
    return typeof value === "string" && ID_PATTERN.test(value) ? value : "";
}

/**
 * Apara os textos e completa campos ausentes (lances antigos, sem 2ª ou 3ª pessoa): papel inválido ou ausente
 * vira "none"; sem 2ª ou 3ª pessoa, os nomes desse papel ficam vazios. Papel "saved" sem resultado "saved" também
 * não guarda o goleiro. Nome vazio zera o id desse papel (ids ausentes ou inválidos viram "").
 * @param {Partial<Play>} play
 * @returns {Play}
 */
export function normalizePlay(play) {
    const secondRole = SECOND_ROLES.find((role) => role === play.secondRole) ?? "none";
    const thirdRole = THIRD_ROLES.find((role) => role === play.thirdRole) ?? "none";
    const hasSecond = secondRole !== "none";
    const hasThird = thirdRole !== "none";
    const outcome = outcomeOf(play, thirdRole);
    const hasThirdPerson = hasThird && (thirdRole !== "saved" || outcome === "saved");
    const player = personName(play.player);
    const second = hasSecond ? personName(play.second) : "";
    const third = hasThirdPerson ? personName(play.third) : "";
    return {
        id: play.id ?? "",
        replayId: play.replayId ?? null,
        createdAt: play.createdAt ?? 0,
        sport: SPORT_KEYS.find((sport) => sport === play.sport) ?? "generic",
        metricId: play.metricId ?? "",
        metricLabel: (play.metricLabel ?? "").trim(),
        teamId: play.teamId ?? "",
        teamName: (play.teamName ?? "").trim(),
        player,
        playerId: player === "" ? "" : refId(play.playerId),
        secondRole,
        secondLabel: hasSecond ? (play.secondLabel ?? "").trim() : "",
        second,
        secondId: second === "" ? "" : refId(play.secondId),
        thirdRole,
        thirdLabel: hasThird ? (play.thirdLabel ?? "").trim() : "",
        third,
        thirdId: third === "" ? "" : refId(play.thirdId),
        thirdTeamId: hasThirdPerson ? (play.thirdTeamId ?? "") : "",
        thirdTeamName: hasThirdPerson ? (play.thirdTeamName ?? "").trim() : "",
        outcome,
        note: (play.note ?? "").trim()
    };
}

/**
 * Lance completo a partir da entrada: mantém id e data do lance existente.
 * @param {PlayInput} input
 * @param {string | null} replayId
 * @param {Play | undefined} existing
 * @returns {Play}
 */
export function buildPlay(input, replayId, existing) {
    return normalizePlay({
        ...input,
        id: existing?.id ?? crypto.randomUUID(),
        replayId,
        createdAt: input.createdAt ?? existing?.createdAt ?? Date.now()
    });
}

/**
 * @param {IDBTransaction} transaction
 * @param {string} id
 * @returns {Promise<Play | undefined>}
 */
export async function getStoredPlay(transaction, id) {
    const stored = /** @type {Partial<Play> | undefined} */ (await awaitRequest(transaction.objectStore(STORE_PLAYS).get(id)));
    return stored === undefined ? undefined : normalizePlay(stored);
}

/**
 * Lances dos replays apagados ficam no histórico, sem vídeo (replayId null).
 * @param {IDBTransaction} transaction
 * @param {string[]} replayIds
 * @returns {Promise<void>}
 */
export async function detachPlays(transaction, replayIds) {
    const store = transaction.objectStore(STORE_PLAYS);
    for (const replayId of replayIds) {
        const plays = /** @type {Play[]} */ (await awaitRequest(store.index("replayId").getAll(replayId)));
        for (const play of plays) {
            store.put({ ...play, replayId: null });
        }
    }
}

/**
 * Todos os lances, do mais antigo para o mais recente. Lances antigos ganham os campos novos (ver normalizePlay).
 * @returns {Promise<Play[]>}
 */
export async function listPlays() {
    const transaction = await openTransaction([STORE_PLAYS], "readonly");
    const stored = /** @type {Partial<Play>[]} */ (await awaitRequest(transaction.objectStore(STORE_PLAYS).index("createdAt").getAll()));
    await awaitTransaction(transaction);
    return stored.map(normalizePlay);
}

/**
 * Grava lances pelo id (importação): cria os novos e substitui os existentes.
 * @param {Play[]} plays
 * @returns {Promise<{ added: number, updated: number }>}
 */
export async function upsertPlays(plays) {
    const transaction = await openTransaction([STORE_PLAYS], "readwrite");
    const store = transaction.objectStore(STORE_PLAYS);
    let added = 0;
    let updated = 0;
    for (const play of plays) {
        const existing = await getStoredPlay(transaction, play.id);
        if (existing) {
            updated += 1;
        } else {
            added += 1;
        }
        store.put(normalizePlay(play));
    }
    await awaitTransaction(transaction);
    return { added, updated };
}

/**
 * Cria um lance sem vídeo (sem id) ou atualiza o lance com esse id, mantendo a data dele. O lance sempre sai com
 * replayId null, mesmo que a entrada traga outro valor: lance com vídeo é gravado via setReplayPlay, que mantém o vínculo.
 * @param {PlayInput} input
 * @param {string} [id] lance existente a atualizar
 * @returns {Promise<Play>}
 */
export async function savePlay(input, id) {
    const transaction = await openTransaction([STORE_PLAYS], "readwrite");
    const existing = id === undefined ? undefined : await getStoredPlay(transaction, id);
    const play = buildPlay(input, null, existing);
    transaction.objectStore(STORE_PLAYS).put(play);
    await awaitTransaction(transaction);
    return play;
}

/**
 * Tira o vínculo do lance com o vídeo do replay (o replay continua, sem anotação). Não faz nada sem vídeo.
 * A miniatura chega como cópia lida antes da transação (ver portable-blob.js): regravar o Blob do banco quebra no WebKit.
 * @param {IDBTransaction} transaction precisa incluir STORE_REPLAYS
 * @param {Play} play lance que está sendo apagado
 * @param {Blob | null} thumbnail cópia da miniatura do replay do lance
 * @returns {Promise<void>}
 */
export async function clearReplayLink(transaction, play, thumbnail) {
    if (play.replayId === null) {
        return;
    }
    const replays = transaction.objectStore(STORE_REPLAYS);
    const record = /** @type {{ playId?: string | null } | undefined} */ (await awaitRequest(replays.get(play.replayId)));
    if (record && record.playId === play.id) {
        replays.put({ ...record, playId: null, thumbnail });
    }
}

/**
 * Lê o lance numa transação readonly própria (sem abrir a readwrite ainda).
 * @param {string} id
 * @returns {Promise<Play | undefined>}
 */
async function readStoredPlay(id) {
    const transaction = await openTransaction([STORE_PLAYS], "readonly");
    const play = await getStoredPlay(transaction, id);
    await awaitTransaction(transaction);
    return play;
}

/**
 * Apaga um lance do histórico e tira o vínculo do vídeo (o replay continua, sem lance).
 * A miniatura do replay é copiada antes da transação readwrite (ver portable-blob.js).
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function deletePlay(id) {
    const play = await readStoredPlay(id);
    const thumbnail = play?.replayId ? await readPortableThumbnail(play.replayId) : null;
    const transaction = await openTransaction([STORE_PLAYS, STORE_REPLAYS], "readwrite");
    transaction.objectStore(STORE_PLAYS).delete(id);
    if (play) {
        await clearReplayLink(transaction, play, thumbnail);
    }
    await awaitTransaction(transaction);
}
