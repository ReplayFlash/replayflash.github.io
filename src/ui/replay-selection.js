// @ts-check

import { t } from "../i18n/i18n.js";

/**
 * Mantém na seleção só os ids que ainda estão visíveis.
 * @param {Set<string>} selectedIds
 * @param {string[]} visibleIds
 * @returns {Set<string>}
 */
export function pruneSelection(selectedIds, visibleIds) {
    return new Set(visibleIds.filter((id) => selectedIds.has(id)));
}

/**
 * Verdadeiro quando há itens visíveis e todos estão marcados.
 * @param {Set<string>} selectedIds
 * @param {string[]} visibleIds
 * @returns {boolean}
 */
export function areAllSelected(selectedIds, visibleIds) {
    return visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));
}

/**
 * Título do modo seleção: "Nenhum selecionado", "1 selecionado" ou "N selecionados".
 * @param {number} count
 * @returns {string}
 */
export function selectionTitle(count) {
    if (count === 0) {
        return t("replays.selection.none");
    }
    return count === 1 ? t("replays.selection.one") : t("replays.selection.many", count);
}

/**
 * Nova seleção com o id alternado (marcado vira desmarcado e vice-versa).
 * @param {Set<string>} selectedIds
 * @param {string} id
 * @returns {Set<string>}
 */
export function toggleSelectedId(selectedIds, id) {
    const next = new Set(selectedIds);
    if (next.has(id)) {
        next.delete(id);
    } else {
        next.add(id);
    }
    return next;
}
