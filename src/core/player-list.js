// @ts-check
import { MAX_PLAYERS, PLAYER_NAME_MAX } from "../config/constants.js";

/** @typedef {import("./settings.js").Player} Player */

const LINE_BREAK = /\r?\n/;
const LIST_MARKER = /^\s*(?:\d+\s*[.)-]\s*|[-•·▪●◦–]\s*|\*\s+)/u;
const WHATSAPP_EDGE_FORMAT = /^[*_~`]+|[*_~`]+$/g;

/**
 * Nome sem espaços nas pontas e com no máximo PLAYER_NAME_MAX caracteres (sem cortar emoji ao meio).
 * @param {string} raw
 * @returns {string}
 */
export function cleanName(raw) {
    return Array.from(raw.trim()).slice(0, PLAYER_NAME_MAX).join("").trim();
}

/**
 * Tira a formatação do WhatsApp nas pontas do nome: pares ou soltos de *, _, ~ e crase ("*Diego*" vira "Diego").
 * @param {string} text
 * @returns {string}
 */
function stripWhatsAppFormat(text) {
    return text.trim().replace(WHATSAPP_EDGE_FORMAT, "").trim();
}

/**
 * Remove nomes repetidos sem diferenciar maiúsculas; vale a primeira ocorrência.
 * @param {string[]} names
 * @returns {string[]}
 */
function uniqueNames(names) {
    /** @type {Set<string>} */
    const seen = new Set();
    /** @type {string[]} */
    const unique = [];
    for (const name of names) {
        const key = name.toLowerCase();
        if (!seen.has(key)) {
            seen.add(key);
            unique.push(name);
        }
    }
    return unique;
}

/**
 * Lê nomes de texto livre (ex.: lista copiada do WhatsApp). Só quebra de linha separa nomes, para que
 * "Silva, João" continue um nome só. Marcadores de lista ("1.", "1)", "-", "•", "*") e formatação do
 * WhatsApp nas pontas são removidos.
 * @param {string} text
 * @returns {string[]}
 */
export function parsePlayerNames(text) {
    const names = text
        .split(LINE_BREAK)
        .map((line) => cleanName(stripWhatsAppFormat(line.replace(LIST_MARKER, ""))))
        .filter((name) => name.length > 0);
    return uniqueNames(names);
}

/**
 * Gera um id novo: prefixo, hífen e 8 caracteres hexadecimais (ex.: "t-1a2b3c4d").
 * @param {string} prefix
 * @returns {string}
 */
export function newId(prefix) {
    return `${prefix}-${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`;
}

/**
 * Hash cyrb53 (56 bits). FÓRMULA CONGELADA: ela gera os ids dos jogadores gravados; NUNCA mudar, senão os lances
 * perdem o vínculo com os jogadores.
 * @param {string} text
 * @returns {number}
 */
function cyrb53(text) {
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
    h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
    h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/**
 * Chave do jogador: time, separador \u0000 e nome limpo e normalizado. Não mudar: é a base da fórmula dos ids.
 * @param {string} teamId
 * @param {string} name
 * @returns {string}
 */
function playerKey(teamId, name) {
    return `${teamId}\u0000${cleanName(name).normalize("NFC").toLowerCase()}`;
}

/**
 * Id do jogador a partir da chave já pronta (sem passar pelo cleanName). Não mudar: gera os ids gravados.
 * @param {string} key
 * @returns {string}
 */
function playerIdFromKey(key) {
    return `p-${cyrb53(key).toString(36)}`;
}

/**
 * Id estável do jogador a partir do time e do nome (limpo, sem diferenciar maiúsculas). É o id que um jogador
 * recebe ao ser cadastrado ou ao receber id pela primeira vez. NUNCA mudar a fórmula: ela precisa dar sempre o mesmo id.
 * @param {string} teamId
 * @param {string} name
 * @returns {string}
 */
export function stablePlayerId(teamId, name) {
    return playerIdFromKey(playerKey(teamId, name));
}

/**
 * Id do jogador, determinístico: o estável pelo time e nome; se ele já está em `taken` (ids do time), tenta a
 * mesma chave com o sufixo "\u0001" e n = 2, 3, … até achar um id livre. Mesma entrada, mesmo id, em qualquer leitura.
 * @param {string} teamId
 * @param {string} name
 * @param {ReadonlySet<string>} taken ids já usados no time
 * @returns {string}
 */
export function playerIdFor(teamId, name, taken) {
    const key = playerKey(teamId, name);
    let id = playerIdFromKey(key);
    for (let n = 2; taken.has(id); n += 1) {
        id = playerIdFromKey(`${key}\u0001${n}`);
    }
    return id;
}

/**
 * Adiciona como ativos, no fim, os nomes que ainda não existem (sem diferenciar maiúsculas), até MAX_PLAYERS.
 * Os jogadores atuais mantêm o estado e o id. Os novos ganham id com playerIdFor. skipped conta repetidos e nomes que
 * não couberam.
 * @param {Player[]} current
 * @param {string[]} names
 * @param {string} teamId time dos jogadores
 * @returns {{ players: Player[], added: number, skipped: number }}
 */
export function mergePlayers(current, names, teamId) {
    /** @type {Set<string>} */
    const known = new Set(current.map((player) => player.name.toLowerCase()));
    /** @type {Set<string>} */
    const taken = new Set(current.map((player) => player.id));
    /** @type {Player[]} */
    const players = [...current];
    let added = 0;
    let skipped = 0;
    for (const raw of names) {
        const name = cleanName(raw);
        if (name.length === 0) {
            continue;
        }
        if (known.has(name.toLowerCase()) || players.length >= MAX_PLAYERS) {
            skipped += 1;
            continue;
        }
        known.add(name.toLowerCase());
        const id = playerIdFor(teamId, name, taken);
        taken.add(id);
        players.push({ id, name, active: true, photo: "" });
        added += 1;
    }
    return { players, added, skipped };
}

/**
 * Exporta um nome por linha, com todos os jogadores (ativos e inativos) e quebra de linha no fim.
 * Ao reimportar, os nomes que ainda não existem entram como ativos.
 * @param {Player[]} players
 * @returns {string}
 */
export function formatPlayerList(players) {
    return players.map((player) => `${player.name}\n`).join("");
}
