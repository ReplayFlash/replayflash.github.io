// @ts-check
import { DEFAULT_METRICS } from "../config/constants.js";
import { t, translationsOf } from "../i18n/i18n.js";

/** @typedef {import("./settings.js").MetricDef} MetricDef */
/** @typedef {import("./settings.js").SecondRole} SecondRole */
/** @typedef {import("./settings.js").ThirdRole} ThirdRole */
/** @typedef {import("./settings.js").Sport} Sport */
/** @typedef {import("./settings.js").Team} Team */
/** @typedef {import("./play-store.js").Play} Play */

const DEFAULT_METRIC_IDS = new Set(Object.values(DEFAULT_METRICS).flat().map((metric) => metric.id));

/**
 * Texto é o padrão quando está vazio ou é igual (sem diferenciar maiúsculas nem espaços nas pontas) a alguma
 * tradução da chave, em qualquer idioma.
 * @param {string} text
 * @param {string} key
 * @returns {boolean}
 */
function isDefaultText(text, key) {
    const lowered = text.trim().toLocaleLowerCase();
    return lowered === "" || translationsOf(key).some((translation) => translation.trim().toLocaleLowerCase() === lowered);
}

/**
 * Nome personalizado de um papel. Texto padrão (vazio ou tradução do título do papel) vira "", para continuar
 * traduzível; papel "custom" vira "" quando o texto é o padrão "Outra pessoa" (em qualquer idioma) e senão devolve o
 * texto como foi escrito; papel "none" vira "".
 * @param {SecondRole | ThirdRole} role
 * @param {string} text
 * @param {"tag.second.title" | "tag.third.title"} titlePrefix
 * @returns {string}
 */
export function personalName(role, text, titlePrefix) {
    if (role === "none") {
        return "";
    }
    if (role === "custom") {
        return isDefaultText(text, titlePrefix === "tag.second.title" ? "tag.second.custom" : "tag.third.custom") ? "" : text;
    }
    return isDefaultText(text, `${titlePrefix}.${role}`) ? "" : text;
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
 * Nome do tipo de um lance para exibir: se o texto gravado é o padrão (em qualquer idioma), vale o padrão no idioma
 * atual; senão, o texto como foi escrito.
 * @param {Play} play
 * @returns {string}
 */
export function playMetricTitle(play) {
    if (!DEFAULT_METRIC_IDS.has(play.metricId)) {
        return play.metricLabel || t("tag.action.other");
    }
    const key = `tag.action.${play.metricId}`;
    return isDefaultText(play.metricLabel, key) ? t(key) : play.metricLabel;
}

/**
 * Pergunta da 2ª pessoa do tipo de lance, ex.: "Quem deu a assistência?". Vazia quando não há 2ª pessoa.
 * Nome personalizado (também em papel padrão) vira a pergunta "<nome>?".
 * @param {MetricDef} def
 * @returns {string}
 */
export function secondQuestion(def) {
    if (def.second === "none") {
        return "";
    }
    const name = personalName(def.second, def.secondLabel, "tag.second.title");
    if (name === "" && def.second !== "custom") {
        return t(`tag.second.question.${def.second}`);
    }
    return t("tag.second.customQuestion", name || t("tag.second.custom"));
}

/**
 * Título do papel secundário em rankings e no texto do resumo, ex.: "Assistências". Usa o nome personalizado quando
 * existe; sem ele, o padrão traduzido. Papel "none" vira "".
 * @param {SecondRole} role
 * @param {string} secondLabel
 * @returns {string}
 */
export function secondTitle(role, secondLabel) {
    if (role === "none") {
        return "";
    }
    return personalName(role, secondLabel, "tag.second.title") || t(role === "custom" ? "tag.second.custom" : `tag.second.title.${role}`);
}

/**
 * Título do papel secundário de um lance (ver secondTitle).
 * @param {Play} play
 * @returns {string}
 */
export function playSecondTitle(play) {
    return secondTitle(play.secondRole, play.secondLabel);
}

/**
 * Forma curta do papel secundário na linha do lance, ex.: "assist.". Usa o nome personalizado quando existe.
 * @param {SecondRole} role
 * @param {string} secondLabel
 * @returns {string}
 */
function secondShort(role, secondLabel) {
    if (role === "none") {
        return "";
    }
    return personalName(role, secondLabel, "tag.second.title") || t(role === "custom" ? "tag.second.custom" : `tag.second.short.${role}`);
}

/**
 * Pergunta da 3ª pessoa do tipo de lance, ex.: "Qual goleiro sofreu o gol?". Vazia quando não há 3ª pessoa.
 * Nome personalizado (também em papel padrão) vira a pergunta "<nome>?".
 * @param {MetricDef} def
 * @returns {string}
 */
export function thirdQuestion(def) {
    if (def.third === "none") {
        return "";
    }
    const name = personalName(def.third, def.thirdLabel, "tag.third.title");
    if (name === "" && def.third !== "custom") {
        return t(`tag.third.question.${def.third}`);
    }
    return t("tag.third.customQuestion", name || t("tag.third.custom"));
}

/**
 * Título da 3ª pessoa em rankings e no texto do resumo, ex.: "Gols sofridos". Usa o nome personalizado quando
 * existe; sem ele, o padrão traduzido. Papel "none" vira "".
 * @param {ThirdRole} role
 * @param {string} thirdLabel
 * @returns {string}
 */
export function thirdTitle(role, thirdLabel) {
    if (role === "none") {
        return "";
    }
    return personalName(role, thirdLabel, "tag.third.title") || t(role === "custom" ? "tag.third.custom" : `tag.third.title.${role}`);
}

/**
 * Título da 3ª pessoa de um lance (ver thirdTitle).
 * @param {Play} play
 * @returns {string}
 */
export function playThirdTitle(play) {
    return thirdTitle(play.thirdRole, play.thirdLabel);
}

/**
 * Forma curta da 3ª pessoa na linha do lance, ex.: "goleiro". Usa o nome personalizado quando existe.
 * @param {ThirdRole} role
 * @param {string} thirdLabel
 * @returns {string}
 */
function thirdShort(role, thirdLabel) {
    if (role === "none") {
        return "";
    }
    return personalName(role, thirdLabel, "tag.third.title") || t(role === "custom" ? "tag.third.custom" : `tag.third.short.${role}`);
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
