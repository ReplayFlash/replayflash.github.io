// @ts-check

/**
 * Texto pronto para comparar na busca: sem acentos e em minúsculas.
 * @param {string} value
 * @returns {string}
 */
export function normalizeForSearch(value) {
    return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/**
 * Verdadeiro quando o texto contém a busca, sem diferenciar maiúsculas nem acentos. Busca vazia (ou só espaços) aceita tudo.
 * @param {string} text
 * @param {string} query
 * @returns {boolean}
 */
export function matchesSearch(text, query) {
    const needle = normalizeForSearch(query.trim());
    return needle === "" || normalizeForSearch(text).includes(needle);
}
