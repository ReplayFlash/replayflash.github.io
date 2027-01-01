// @ts-check

import { t } from "../i18n/i18n.js";
import { h } from "./dom.js";

/** @typedef {{ name: string, photo: string }} BadgeTeam */

/**
 * Paleta de 8 cores com bom contraste para texto branco; a cor do time sai do nome.
 */
const PALETTE = Object.freeze([
    "#1d4f91", "#9b2226", "#2d6a4f", "#6a3d9a", "#8a5a00", "#0f6b75", "#8c2f67", "#3a4a5c"
]);

/**
 * Nome que o escudo usa: o nome do time ou, sem nome, o padrão "Meu time" (mesmo texto das outras telas).
 * @param {string} name
 * @returns {string}
 */
function labelOf(name) {
    return name || t("team.defaultName");
}

/**
 * Iniciais do nome (primeira letra das duas primeiras palavras); "?" quando não há letras.
 * @param {string} name
 * @returns {string}
 */
export function initialsOf(name) {
    const words = name.match(/\p{L}+/gu) ?? [];
    const letters = words.slice(0, 2).map((word) => word.charAt(0)).join("").toUpperCase();
    return letters === "" ? "?" : letters;
}

/**
 * Cor estável do nome: hash simples do texto escolhe uma das 8 cores da paleta.
 * @param {string} name
 * @returns {string} cor em hexadecimal
 */
export function teamColorOf(name) {
    let hash = 5381;
    for (const char of name) {
        hash = ((hash * 33) ^ (char.codePointAt(0) ?? 0)) >>> 0;
    }
    return PALETTE[hash % PALETTE.length] ?? "#1d4f91";
}

/**
 * Escudo do time: círculo com a foto (object-fit cover) ou, sem foto e se a foto falhar ao carregar, as iniciais sobre
 * uma cor derivada do nome. Time sem nome usa o nome padrão "Meu time".
 * @param {BadgeTeam} team
 * @param {number | null} size lado do círculo, em pixels; null deixa o tamanho para a variável --badge-size do CSS
 * @returns {HTMLElement}
 */
export function teamBadge(team, size) {
    return avatarOf(labelOf(team.name), team.photo, size);
}

/**
 * Avatar de pessoa (jogador): mesmo círculo do escudo, com a foto ou, sem foto (ou se ela falhar ao carregar), as
 * iniciais sobre a cor derivada do nome.
 * @param {string} name
 * @param {string} photo link https ou data URL; "" sem foto
 * @param {number} size lado do círculo, em pixels
 * @returns {HTMLElement}
 */
export function personAvatar(name, photo, size) {
    return avatarOf(name, photo, size);
}

/**
 * Círculo com a foto ou as iniciais do nome, na cor do nome.
 * @param {string} label nome que define as iniciais e a cor
 * @param {string} photo "" sem foto
 * @param {number | null} size lado em pixels; null deixa o tamanho para a variável --badge-size do CSS
 * @returns {HTMLElement}
 */
function avatarOf(label, photo, size) {
    const badge = h("span", { class: "team-badge", "aria-hidden": "true" }, [initialsNode(label)]);
    if (size !== null) {
        badge.style.setProperty("--badge-size", `${size}px`);
    }
    badge.style.setProperty("--badge-color", teamColorOf(label));
    if (photo !== "") {
        const image = h("img", { class: "team-badge-photo", src: photo, alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
        image.addEventListener("error", () => image.replaceWith(initialsNode(label)));
        badge.replaceChildren(image);
    }
    return badge;
}

/**
 * @param {string} label
 * @returns {HTMLElement}
 */
function initialsNode(label) {
    return h("span", { class: "team-badge-initials" }, [initialsOf(label)]);
}

/**
 * Busca de time pelo nome: time cadastrado vem com a foto (a chave é o nome que o escudo mostra); quem não está
 * cadastrado (só o nome no lance) vira um time sem foto, com escudo de iniciais.
 * @param {BadgeTeam[]} teams
 * @returns {(name: string) => BadgeTeam}
 */
export function teamLookup(teams) {
    const byName = new Map(teams.map((team) => [labelOf(team.name), team]));
    return (name) => byName.get(labelOf(name)) ?? { name, photo: "" };
}
