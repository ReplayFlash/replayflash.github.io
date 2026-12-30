// @ts-check
import { DIGITAL_ZOOM_MAX, NATIVE_ZOOM_CAP, ZOOM_STEP } from "../config/constants.js";
import { continuousAdjustments } from "./camera.js";

/** @typedef {import("./settings.js").ZoomPreference} ZoomPreference */
/** @typedef {"native" | "digital"} ZoomMode */
/** @typedef {{ mode: ZoomMode, min: number, max: number, step: number }} ZoomRange */
/**
 * Controlador usado pela tela. `mode` e `range` mudam quando o nativo cai para o digital (onModeChange avisa).
 * @typedef {{ range: ZoomRange, mode: ZoomMode, getValue(): number, setZoom(value: number): Promise<number>, getDigitalFactor(): number }} ZoomController
 */
/** @typedef {Omit<ZoomController, "mode">} ZoomCore */
/** @typedef {{ min?: number, max?: number, step?: number }} NativeZoomCapability */

const ZOOM_DECIMALS = 4;
const DEFAULT_MIN_ZOOM = 1;
const MISMATCHES_TO_FALLBACK = 3;
/** Tempo para a câmera assentar o zoom antes de ler getSettings(). */
const READ_SETTLE_MS = 150;
/** Limite de espera do reset do zoom nativo antes de passar o controle ao digital. */
const RESET_TIMEOUT_MS = 200;
const TOLERANCE_RATIO = 0.05;

/** @returns {void} */
function noop() {}

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Espera o promise por no máximo `ms`; nunca rejeita.
 * @param {Promise<unknown>} promise
 * @param {number} ms
 * @returns {Promise<void>}
 */
function settleWithin(promise, ms) {
    return Promise.race([promise.then(noop, noop), delay(ms)]);
}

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
 * Tolerância para dar um alvo como atingido: meio passo, ou 5% do alvo quando ele é maior.
 * @param {number} target
 * @param {ZoomRange} range
 * @returns {number}
 */
function toleranceOf(target, range) {
    return Math.max(range.step / 2, target * TOLERANCE_RATIO);
}

/**
 * O zoom vai num conjunto advanced próprio e os ajustes contínuos (foco, exposição, balanço) em outro. Um conjunto
 * advanced é aplicado inteiro ou ignorado; juntos, um item sem suporte (ex.: zoom em 1080p) derrubava o zoom.
 * As constraints atuais (resolução, fps, dispositivo) são reenviadas sem o advanced antigo.
 * @param {MediaStreamTrack} track
 * @param {number} zoom
 * @param {MediaTrackConstraintSet} adjustments
 * @returns {MediaTrackConstraints}
 */
function zoomConstraints(track, zoom, adjustments) {
    const constraints = { ...track.getConstraints() };
    delete constraints.advanced;
    /** @type {MediaTrackConstraintSet[]} */
    const sets = [/** @type {MediaTrackConstraintSet} */ (/** @type {unknown} */ ({ zoom }))];
    if (Object.keys(adjustments).length > 0) {
        sets.push(adjustments);
    }
    return { ...constraints, advanced: sets };
}

/**
 * Zera o zoom nativo com espera limitada (nunca rejeita). Sem isso, o nativo e o digital ampliariam juntos.
 * @param {MediaStreamTrack} track
 * @param {ZoomRange} range
 * @param {MediaTrackConstraintSet} adjustments
 * @returns {Promise<void>}
 */
function resetNativeZoom(track, range, adjustments) {
    return settleWithin(track.applyConstraints(zoomConstraints(track, range.min, adjustments)), RESET_TIMEOUT_MS);
}

/**
 * Digital: só guarda o valor; quem aplica o recorte é o buffer/foto/prévia via getDigitalFactor().
 * @returns {ZoomCore}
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
 * Sonda na criação: aplica min + step e confere se a câmera mudou o zoom. Sem `zoom` em getSettings() não há
 * como confirmar, então o resultado é "não" e o digital vale desde o início. Sempre volta ao mínimo.
 * @param {MediaStreamTrack} track
 * @param {ZoomRange} range
 * @param {MediaTrackConstraintSet} adjustments
 * @returns {Promise<boolean>} true quando o zoom nativo respondeu
 */
async function probeNativeZoom(track, range, adjustments) {
    const probe = normalize(range.min + range.step, range);
    try {
        await track.applyConstraints(zoomConstraints(track, probe, adjustments));
    } catch {
        return false;
    }
    await delay(READ_SETTLE_MS);
    const reported = readZoomSetting(track);
    await resetNativeZoom(track, range, adjustments);
    return reported !== undefined && reported > range.min + range.step / 2;
}

/**
 * Zoom nativo: o último valor pedido é o único aplicado; chamadas em sequência (pinça) não enfileiram.
 * Cada aplicação é conferida após uma espera; só leituras aceitas mudam `applied`. Se a câmera recusar ou ignorar o zoom
 * MISMATCHES_TO_FALLBACK vezes seguidas, zera o nativo e entrega o pedido a `onFallback`.
 * @param {MediaStreamTrack} track
 * @param {ZoomRange} range
 * @param {MediaTrackConstraintSet} adjustments
 * @param {(value: number) => Promise<number>} onFallback
 * @returns {ZoomCore}
 */
function createNativeController(track, range, adjustments, onFallback) {
    let applied = range.min;
    let requested = range.min;
    let mismatches = 0;
    /** @type {Promise<number> | null} */
    let inFlight = null;

    /**
     * @param {boolean} matches
     * @returns {boolean} false quando já são zooms ignorados demais seguidos
     */
    function acceptsZoom(matches) {
        mismatches = matches ? 0 : mismatches + 1;
        return mismatches < MISMATCHES_TO_FALLBACK;
    }

    /**
     * Envia o alvo à câmera sem conferir. false quando a câmera recusou o conjunto.
     * @param {number} target
     * @returns {Promise<boolean>}
     */
    async function sendTarget(target) {
        try {
            await track.applyConstraints(zoomConstraints(track, target, adjustments));
            return true;
        } catch {
            return false;
        }
    }

    /**
     * Lê o zoom depois da espera e compara com o alvo final.
     * @param {number} target
     * @returns {{ matches: boolean, value: number }}
     */
    function readSettled(target) {
        const reported = readZoomSetting(track);
        if (reported === undefined) {
            return { matches: true, value: target };
        }
        const matches = target <= range.min || Math.abs(reported - target) <= toleranceOf(target, range);
        return { matches, value: normalize(reported, range) };
    }

    /**
     * Passos intermediários só enviam o alvo (applied mostra o último enviado). Quando o laço termina, espera e confere
     * uma vez: a leitura aceita corrige applied; uma divergência conta. Pedido novo durante a espera reabre o laço.
     * @returns {Promise<number>}
     */
    async function drain() {
        let accepted = applied;
        for (;;) {
            const target = requested;
            if (!(await sendTarget(target))) {
                await resetNativeZoom(track, range, adjustments);
                return onFallback(requested);
            }
            applied = target;
            if (target !== requested) {
                continue;
            }
            await delay(READ_SETTLE_MS);
            if (target !== requested) {
                continue;
            }
            const reading = readSettled(target);
            if (!acceptsZoom(reading.matches)) {
                await resetNativeZoom(track, range, adjustments);
                return onFallback(requested);
            }
            if (reading.matches) {
                accepted = reading.value;
            }
            applied = accepted;
            return applied;
        }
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
 * Controlador de zoom da câmera. Usa o zoom nativo quando o aparelho expõe o intervalo e uma sonda confirma que ele
 * responde; caso contrário (ou se a câmera recusar/ignorar o zoom depois), usa o digital (recorte) e chama onModeChange.
 * Com "digital" o nativo nem é tentado. Assíncrono por causa da sonda.
 * @param {MediaStream} stream
 * @param {ZoomPreference} [preference] "auto" (padrão) ou "digital"
 * @param {() => void} [onModeChange] chamado quando o modo muda (a tela deve reler mode, range e valor)
 * @returns {Promise<ZoomController>}
 */
export async function createZoomController(stream, preference = "auto", onModeChange = noop) {
    const track = stream.getVideoTracks()[0];
    const nativeRange = track && preference === "auto" ? nativeRangeOf(readZoomCapability(track)) : null;
    const adjustments = continuousAdjustments(track);
    const digital = createDigitalController();
    /** @type {ZoomCore} */
    let current = digital;
    if (track && nativeRange && await probeNativeZoom(track, nativeRange, adjustments)) {
        current = createNativeController(track, nativeRange, adjustments, (value) => {
            current = digital;
            const result = digital.setZoom(value);
            onModeChange();
            return result;
        });
    }
    return {
        get range() {
            return current.range;
        },
        get mode() {
            return current.range.mode;
        },
        getValue: () => current.getValue(),
        getDigitalFactor: () => current.getDigitalFactor(),
        setZoom: (value) => current.setZoom(value)
    };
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
    context.imageSmoothingQuality = "high";
    context.drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh);
}
