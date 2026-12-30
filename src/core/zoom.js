// @ts-check
import { DIGITAL_ZOOM_MAX, NATIVE_ZOOM_CAP, ZOOM_STEP } from "../config/constants.js";
import { continuousAdjustments } from "./camera.js";

/** @typedef {{ mode: "native" | "digital", min: number, max: number, step: number }} ZoomRange */
/** @typedef {{ range: ZoomRange, getValue(): number, setZoom(value: number): Promise<number>, getDigitalFactor(): number }} ZoomController */
/** @typedef {{ min?: number, max?: number, step?: number }} NativeZoomCapability */

const ZOOM_DECIMALS = 4;
const DEFAULT_MIN_ZOOM = 1;

/**
 * Capacidade de zoom nativo da track; os tipos do DOM não trazem `zoom`, então o formato é local.
 * @param {MediaStreamTrack} track
 * @returns {NativeZoomCapability | undefined}
 */
function readZoomCapability(track) {
    const capabilities = /** @type {{ zoom?: NativeZoomCapability } | undefined} */ (/** @type {unknown} */ (track.getCapabilities?.()));
    return capabilities?.zoom;
}

/**
 * @param {MediaStreamTrack} track
 * @returns {number | undefined}
 */
function readZoomSetting(track) {
    const settings = /** @type {{ zoom?: number } | undefined} */ (/** @type {unknown} */ (track.getSettings()));
    return settings?.zoom;
}

/**
 * Faixa nativa só quando o aparelho expõe um intervalo útil; o máximo é limitado por NATIVE_ZOOM_CAP.
 * @param {NativeZoomCapability | undefined} capability
 * @returns {ZoomRange | null}
 */
function nativeRangeOf(capability) {
    if (!capability) {
        return null;
    }
    const min = capability.min ?? DEFAULT_MIN_ZOOM;
    const max = capability.max ?? min;
    if (max <= min) {
        return null;
    }
    return { mode: "native", min, max: Math.min(max, NATIVE_ZOOM_CAP), step: capability.step || ZOOM_STEP };
}

/**
 * Limita ao intervalo, arredonda ao step e volta a limitar (o arredondamento pode passar do máximo).
 * @param {number} value
 * @param {ZoomRange} range
 * @returns {number}
 */
function normalize(value, range) {
    const safe = Number.isFinite(value) ? value : range.min;
    const clamped = Math.min(range.max, Math.max(range.min, safe));
    const steps = Math.round((clamped - range.min) / range.step);
    const rounded = Math.min(range.max, Math.max(range.min, range.min + steps * range.step));
    return Number(rounded.toFixed(ZOOM_DECIMALS));
}

/**
 * Zoom junto com o foco/exposição contínuos. applyConstraints substitui o conjunto inteiro, então as constraints atuais
 * do track (resolução, fps, dispositivo) são reenviadas; o `advanced` antigo é trocado pelo novo.
 * @param {MediaStreamTrack} track
 * @param {number} zoom
 * @param {MediaTrackConstraintSet} adjustments
 * @returns {MediaTrackConstraints}
 */
function zoomConstraints(track, zoom, adjustments) {
    return { ...track.getConstraints(), advanced: [/** @type {MediaTrackConstraintSet} */ (/** @type {unknown} */ ({ ...adjustments, zoom }))] };
}

/**
 * Zoom nativo: o último valor pedido é o único aplicado; chamadas em sequência (pinça) não enfileiram.
 * @param {MediaStreamTrack} track
 * @param {ZoomRange} range
 * @returns {ZoomController}
 */
function createNativeController(track, range) {
    const adjustments = continuousAdjustments(track);
    let applied = normalize(readZoomSetting(track) ?? range.min, range);
    let requested = applied;
    /** @type {Promise<number> | null} */
    let inFlight = null;

    /**
     * @returns {Promise<number>}
     */
    async function drain() {
        let target;
        do {
            target = requested;
            await track.applyConstraints(zoomConstraints(track, target, adjustments));
            applied = normalize(readZoomSetting(track) ?? target, range);
        } while (target !== requested);
        return applied;
    }

    return {
        range,
        getValue: () => applied,
        getDigitalFactor: () => 1,
        setZoom(value) {
            requested = normalize(value, range);
            if (inFlight) {
                return inFlight;
            }
            if (requested === applied) {
                return Promise.resolve(applied);
            }
            inFlight = drain().finally(() => {
                inFlight = null;
            });
            return inFlight;
        }
    };
}

/**
 * Zoom digital: só guarda o valor; quem aplica o recorte é o buffer/foto via getDigitalFactor().
 * @returns {ZoomController}
 */
function createDigitalController() {
    /** @type {ZoomRange} */
    const range = { mode: "digital", min: DEFAULT_MIN_ZOOM, max: DIGITAL_ZOOM_MAX, step: ZOOM_STEP };
    let value = range.min;
    return {
        range,
        getValue: () => value,
        getDigitalFactor: () => value,
        setZoom(next) {
            value = normalize(next, range);
            return Promise.resolve(value);
        }
    };
}

/**
 * Usa o zoom nativo da câmera quando existe; senão, o zoom digital (recorte central e ampliação).
 * @param {MediaStream} stream
 * @returns {ZoomController}
 */
export function createZoomController(stream) {
    const track = stream.getVideoTracks()[0];
    if (track) {
        const range = nativeRangeOf(readZoomCapability(track));
        if (range) {
            return createNativeController(track, range);
        }
    }
    return createDigitalController();
}

/**
 * Recorte centralizado que, ampliado de volta ao tamanho cheio, produz o zoom digital. Com fator <= 1 devolve o quadro inteiro.
 * @param {number} sourceWidth
 * @param {number} sourceHeight
 * @param {number} factor
 * @returns {{ sx: number, sy: number, sw: number, sh: number }}
 */
export function cropRect(sourceWidth, sourceHeight, factor) {
    if (!(factor > 1)) {
        return { sx: 0, sy: 0, sw: sourceWidth, sh: sourceHeight };
    }
    const sw = Math.max(1, Math.round(sourceWidth / factor));
    const sh = Math.max(1, Math.round(sourceHeight / factor));
    return { sx: Math.round((sourceWidth - sw) / 2), sy: Math.round((sourceHeight - sh) / 2), sw, sh };
}

/**
 * Desenha o recorte (cropRect) no retângulo width x height sem distorcer: o recorte é encaixado com
 * letterbox centralizado e fundo preto quando a proporção do destino é diferente.
 * @param {CanvasRenderingContext2D} context
 * @param {HTMLVideoElement} source
 * @param {number} width
 * @param {number} height
 * @param {number} factor
 * @returns {void}
 */
export function drawCropped(context, source, width, height, factor) {
    const { sx, sy, sw, sh } = cropRect(source.videoWidth, source.videoHeight, factor);
    const scale = Math.min(width / sw, height / sh);
    const dw = sw * scale;
    const dh = sh * scale;
    const dx = (width - dw) / 2;
    const dy = (height - dh) / 2;
    if (dx > 0 || dy > 0) {
        context.fillStyle = "#000";
        context.fillRect(0, 0, width, height);
    }
    context.drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh);
}
