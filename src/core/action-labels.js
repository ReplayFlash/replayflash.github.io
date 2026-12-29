// @ts-check
import { SPORT_ACTIONS } from "../config/constants.js";
import { t } from "../i18n/i18n.js";

const ACTION_KEYS = new Set(Object.values(SPORT_ACTIONS).flat());

/**
 * Rótulo traduzido do tipo de lance; ação desconhecida aparece como está.
 * @param {string} action
 * @returns {string}
 */
export function actionLabel(action) {
    return ACTION_KEYS.has(action) ? t(`tag.action.${action}`) : action;
}
