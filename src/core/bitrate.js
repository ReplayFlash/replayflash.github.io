// @ts-check
import { HIGH_FRAME_RATE, RESOLUTIONS } from "../config/constants.js";

const HIGH_FRAME_RATE_FACTOR = 2;
const MID_FRAME_RATE_FACTOR = 1.5;
const MID_FRAME_RATE = 60;

/**
 * Mais quadros por segundo pedem mais bits: 60 fps usa 1,5x e 120 fps usa 2x do bitrate base; 30 fps usa o base.
 * @param {number} frameRate
 * @returns {number}
 */
function frameRateFactor(frameRate) {
    if (frameRate >= HIGH_FRAME_RATE) {
        return HIGH_FRAME_RATE_FACTOR;
    }
    return frameRate >= MID_FRAME_RATE ? MID_FRAME_RATE_FACTOR : 1;
}

/**
 * Bitrate para o tamanho real do quadro: usa o lado maior e escolhe a menor resolução de RESOLUTIONS cujo width cubra esse lado.
 * Se nenhuma cobrir, usa a maior. O fps aumenta o bitrate (ver frameRateFactor).
 * @param {number} width
 * @param {number} height
 * @param {number} [frameRate] fps usado no encoder; ausente vale 30
 * @returns {number}
 */
export function bitrateForSize(width, height, frameRate = 30) {
    const side = Math.max(width, height);
    const entries = Object.values(RESOLUTIONS);
    const fitting = entries.find((entry) => entry.width >= side);
    const largest = entries.reduce((best, entry) => (entry.width > best.width ? entry : best));
    return Math.round((fitting ?? largest).bitrate * frameRateFactor(frameRate));
}

/**
 * FPS que o encoder deve usar: o pedido, limitado pelo que a câmera realmente entrega (sem informação, vale o pedido).
 * @param {number} requested
 * @param {number | undefined} actual `getSettings().frameRate` da track
 * @returns {number}
 */
export function effectiveFrameRate(requested, actual) {
    return actual && actual > 0 ? Math.min(requested, actual) : requested;
}
