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
 * Adiciona como ativos, no fim, os nomes que ainda não existem (sem diferenciar maiúsculas), até MAX_PLAYERS.
 * Os jogadores atuais mantêm o estado. skipped conta repetidos e nomes que não couberam.
 * @param {Player[]} current
 * @param {string[]} names
 * @returns {{ players: Player[], added: number, skipped: number }}
 */
export function mergePlayers(current, names) {
    /** @type {Set<string>} */
    const known = new Set(current.map((player) => player.name.toLowerCase()));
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
        players.push({ name, active: true });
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
