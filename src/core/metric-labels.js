// @ts-check
import { DEFAULT_METRICS } from "../config/constants.js";
import { t } from "../i18n/i18n.js";

/** @typedef {import("./settings.js").MetricDef} MetricDef */
/** @typedef {import("./settings.js").SecondRole} SecondRole */
/** @typedef {import("./settings.js").ThirdRole} ThirdRole */
/** @typedef {import("./settings.js").Sport} Sport */
/** @typedef {import("./settings.js").Team} Team */

const DEFAULT_METRIC_IDS = new Set(Object.values(DEFAULT_METRICS).flat().map((metric) => metric.id));

/**
 * Nome da 2ª pessoa de um papel "custom" sem nome definido.
 * @param {string} secondLabel
 * @returns {string}
 */
function customRoleName(secondLabel) {
    return secondLabel || t("tag.second.custom");
}

/**
 * Nome da 3ª pessoa de um papel "custom" sem nome definido.
 * @param {string} thirdLabel
 * @returns {string}
 */
function customThirdName(thirdLabel) {
    return thirdLabel || t("tag.third.custom");
}

/**
 * Nome do tipo de lance: o definido pelo usuário ou, sem nome, o padrão traduzido pelo id.
 * Id desconhecido sem nome vira "Outro".
 * @param {MetricDef} def
 * @returns {string}
 */
export function metricLabel(def) {
    if (def.label) {
        return def.label;
    }
    return DEFAULT_METRIC_IDS.has(def.id) ? t(`tag.action.${def.id}`) : t("tag.action.other");
}

/**
 * Pergunta da 2ª pessoa do tipo de lance, ex.: "Quem deu a assistência?". Vazia quando não há 2ª pessoa.
 * @param {MetricDef} def
 * @returns {string}
 */
export function secondQuestion(def) {
    if (def.second === "none") {
        return "";
    }
    if (def.second === "custom") {
        return t("tag.second.customQuestion", customRoleName(def.secondLabel));
    }
    return t(`tag.second.question.${def.second}`);
}

/**
 * Título do papel secundário em rankings e no texto do resumo, ex.: "Assistências".
 * @param {SecondRole} role
 * @param {string} secondLabel usado só quando role é "custom"
 * @returns {string}
 */
export function secondTitle(role, secondLabel) {
    if (role === "none") {
        return "";
    }
    if (role === "custom") {
        return customRoleName(secondLabel);
    }
    return t(`tag.second.title.${role}`);
}

/**
 * Forma curta do papel secundário na linha do lance, ex.: "assist.".
 * @param {SecondRole} role
 * @param {string} secondLabel usado só quando role é "custom"
 * @returns {string}
 */
export function secondShort(role, secondLabel) {
    if (role === "none") {
        return "";
    }
    if (role === "custom") {
        return customRoleName(secondLabel);
    }
    return t(`tag.second.short.${role}`);
}

/**
 * Pergunta da 3ª pessoa do tipo de lance, ex.: "Qual goleiro sofreu o gol?". Vazia quando não há 3ª pessoa.
 * @param {MetricDef} def
 * @returns {string}
 */
export function thirdQuestion(def) {
    if (def.third === "none") {
        return "";
    }
    if (def.third === "custom") {
        return t("tag.second.customQuestion", customThirdName(def.thirdLabel));
    }
    return t(`tag.third.question.${def.third}`);
}

/**
 * Título da 3ª pessoa em rankings e no texto do resumo, ex.: "Gols sofridos".
 * @param {ThirdRole} role
 * @param {string} thirdLabel usado só quando role é "custom"
 * @returns {string}
 */
export function thirdTitle(role, thirdLabel) {
    if (role === "none") {
        return "";
    }
    if (role === "custom") {
        return customThirdName(thirdLabel);
    }
    return t(`tag.third.title.${role}`);
}

/**
 * Forma curta da 3ª pessoa na linha do lance, ex.: "goleiro".
 * @param {ThirdRole} role
 * @param {string} thirdLabel usado só quando role é "custom"
 * @returns {string}
 */
export function thirdShort(role, thirdLabel) {
    if (role === "none") {
        return "";
    }
    if (role === "custom") {
        return customThirdName(thirdLabel);
    }
    return t(`tag.third.short.${role}`);
}

/**
 * Papéis do lance (2ª e 3ª pessoa) num único parêntese, ex.: "(assist. Pedro · goleiro Lucas)". Vazio sem papéis.
 * @param {{ secondRole: SecondRole, secondLabel: string, second: string, thirdRole: ThirdRole, thirdLabel: string, third: string }} play
 * @returns {string}
 */
export function playRolesText(play) {
    /** @type {string[]} */
    const parts = [];
    if (play.secondRole !== "none" && play.second !== "") {
        parts.push(`${secondShort(play.secondRole, play.secondLabel)} ${play.second}`);
    }
    if (play.thirdRole !== "none" && play.third !== "") {
        parts.push(`${thirdShort(play.thirdRole, play.thirdLabel)} ${play.third}`);
    }
    return parts.length > 0 ? t("report.playRoles", parts.join(" · ")) : "";
}

/**
 * Nome do time; sem nome, o padrão "Meu time".
 * @param {Team} team
 * @returns {string}
 */
export function teamLabel(team) {
    return team.name || t("team.defaultName");
}

/**
 * @param {Sport} sport
 * @returns {string}
 */
export function sportLabel(sport) {
    return t(`settings.sport.${sport}`);
}
