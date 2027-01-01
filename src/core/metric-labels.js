// @ts-check
import { DEFAULT_METRICS, DEFAULT_ROLE_EMOJIS } from "../config/constants.js";
import { t, translationsOf } from "../i18n/i18n.js";

/** @typedef {import("./settings.js").Settings} Settings */

/** @typedef {import("./settings.js").MetricDef} MetricDef */
/** @typedef {import("./settings.js").SecondRole} SecondRole */
/** @typedef {import("./settings.js").ThirdRole} ThirdRole */
/** @typedef {import("./settings.js").Sport} Sport */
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
 * Título da 3ª pessoa de um lance (ver thirdTitle). Defesa do goleiro sem resultado "saved" não tem 3ª pessoa: vazio.
 * @param {Play} play
 * @returns {string}
 */
export function playThirdTitle(play) {
    if (play.thirdRole === "saved" && play.outcome !== "saved") {
        return "";
    }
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
 * Texto do goleiro num lance de defesa: "defesa de Isaías", "defesa do goleiro" (sem nome) ou "para fora". Sem
 * resultado, vazio.
 * @param {Pick<Play, "outcome" | "third">} play
 * @returns {string}
 */
function saveOutcomeText(play) {
    if (play.outcome === "off") {
        return t("report.outcome.off");
    }
    if (play.outcome !== "saved") {
        return "";
    }
    return play.third === "" ? t("report.outcome.savedNoName") : t("report.outcome.saved", play.third);
}

/**
 * Texto da 3ª pessoa no lance: "goleiro Lucas", ou o resultado de defesa. Vazio quando não há.
 * @param {Pick<Play, "thirdRole" | "thirdLabel" | "third" | "outcome">} play
 * @returns {string}
 */
function thirdRoleText(play) {
    if (play.thirdRole === "saved") {
        return saveOutcomeText(play);
    }
    if (play.thirdRole !== "none" && play.third !== "") {
        return `${thirdShort(play.thirdRole, play.thirdLabel)} ${play.third}`;
    }
    return "";
}

/**
 * Papéis do lance (2ª e 3ª pessoa) num único parêntese, ex.: "(assist. Pedro · goleiro Lucas)". Vazio sem papéis.
 * @param {Pick<Play, "secondRole" | "secondLabel" | "second" | "thirdRole" | "thirdLabel" | "third" | "outcome">} play
 * @returns {string}
 */
export function playRolesText(play) {
    /** @type {string[]} */
    const parts = [];
    if (play.secondRole !== "none" && play.second !== "") {
        parts.push(`${secondShort(play.secondRole, play.secondLabel)} ${play.second}`);
    }
    const third = thirdRoleText(play);
    if (third !== "") {
        parts.push(third);
    }
    return parts.length > 0 ? t("report.playRoles", parts.join(" · ")) : "";
}

/**
 * Nome do time; sem nome, o padrão "Meu time".
 * @param {{ name: string }} team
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

/**
 * Tipo de lance do esporte pelo id; undefined quando não existe nas configurações.
 * @param {Settings} settings
 * @param {string} sport
 * @param {string} metricId
 * @returns {MetricDef | undefined}
 */
function defOf(settings, sport, metricId) {
    const list = /** @type {Record<string, MetricDef[] | undefined>} */ (settings.metrics)[sport] ?? [];
    return list.find((def) => def.id === metricId);
}

/**
 * Papel da 3ª pessoa na chave do card: "conceded", "saved" ou "custom" (o nome do papel personalizado vem depois de "custom:").
 * @param {string} suffix sufixo "third:papel" da chave
 * @returns {string}
 */
function thirdRoleOfSuffix(suffix) {
    const role = suffix.slice("third:".length);
    return role.startsWith("custom:") ? "custom" : role;
}

/**
 * Figurinha da 3ª pessoa do card: a configurada no tipo quando o papel do tipo é o papel do card; senão (tipo apagado ou
 * papel trocado depois do lance) a figurinha padrão do papel da chave.
 * @param {MetricDef | undefined} def
 * @param {string} suffix sufixo "third:papel" da chave
 * @returns {string}
 */
function thirdEmojiOfCard(def, suffix) {
    const role = thirdRoleOfSuffix(suffix);
    if (def !== undefined && def.third === role) {
        return def.thirdEmoji;
    }
    return DEFAULT_ROLE_EMOJIS[role] ?? "";
}

/**
 * Figurinha de um card pela chave ("esporte/id", "esporte/id/second" ou "esporte/id/third:papel"). A 2ª pessoa usa a
 * figurinha configurada no tipo de lance (sem tipo, fica sem figurinha); a 3ª pessoa segue thirdEmojiOfCard; o próprio
 * tipo usa a sua. A defesa do goleiro ("saved") entra no card "esporte/save" (ver match-report).
 * @param {string} key chave do card
 * @param {Settings} settings
 * @returns {string} "" quando não há figurinha
 */
export function emojiOfCard(key, settings) {
    const [sport = "", metricId = "", suffix = ""] = key.split("/");
    const def = defOf(settings, sport, metricId);
    if (suffix === "second") {
        return def?.secondEmoji ?? "";
    }
    if (suffix.startsWith("third:")) {
        return thirdEmojiOfCard(def, suffix);
    }
    return def?.emoji ?? "";
}

/**
 * Texto com a figurinha na frente (ex.: "⚽ Gol"); sem figurinha, o texto como está.
 * @param {string} emoji
 * @param {string} text
 * @returns {string}
 */
export function withEmoji(emoji, text) {
    return emoji === "" ? text : `${emoji} ${text}`;
}
