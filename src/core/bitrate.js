// @ts-check
import { RESOLUTIONS } from "../config/constants.js";

/**
 * Bitrate para o tamanho real do quadro: usa o lado maior e escolhe a menor resolução de RESOLUTIONS cujo width cubra esse lado.
 * Se nenhuma cobrir, usa a maior.
 * @param {number} width
 * @param {number} height
 * @returns {number}
 */
export function bitrateForSize(width, height) {
    const side = Math.max(width, height);
    const entries = Object.values(RESOLUTIONS);
    const fitting = entries.find((entry) => entry.width >= side);
    const largest = entries.reduce((best, entry) => (entry.width > best.width ? entry : best));
    return (fitting ?? largest).bitrate;
}
