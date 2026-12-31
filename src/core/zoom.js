// @ts-check
import { DIGITAL_ZOOM_MAX, NATIVE_ZOOM_CAP, ZOOM_STEP } from "../config/constants.js";
import { zoomAdjustments } from "./camera.js";

/** @typedef {import("./settings.js").ZoomPreference} ZoomPreference */
/** @typedef {"native" | "digital"} ZoomMode */
/** @typedef {{ mode: ZoomMode, min: number, max: number, step: number }} ZoomRange */
/** @typedef {{ applies: number, averageMs: number, maxMs: number }} ZoomStats */
/**
 * Controlador usado pela tela. `mode` e `range` mudam quando o nativo cai para o digital (onModeChange avisa).
 * `getStats` mede as mudanças de zoom nativo (ms por applyConstraints); no digital tudo é zero.
 * `dispose` cancela a leitura ociosa pendente e torna o controlador inativo (chamar ao liberar a câmera).
 * @typedef {{ range: ZoomRange, mode: ZoomMode, getValue(): number, setZoom(value: number): Promise<number>, getDigitalFactor(): number, getStats(): ZoomStats, dispose(): void }} ZoomController
 */
/** @typedef {Omit<ZoomController, "mode">} ZoomCore */
/** @typedef {{ min?: number, max?: number, step?: number }} NativeZoomCapability */

const ZOOM_DECIMALS = 4;
const DEFAULT_MIN_ZOOM = 1;
/** Zoom neutro (1×): o que a câmera aplica ao abrir e o ponto de partida do digital. */
const NEUTRAL_ZOOM = 1;
/** A sonda pede o neutro mais este valor, para ver se a câmera responde de fato (ler o mesmo 1× não prova nada). */
const PROBE_ABOVE_NEUTRAL = 0.5;
/** Tempo para a câmera assentar o zoom antes de ler getSettings() na sonda. */
const READ_SETTLE_MS = 150;
/** Limite de espera do reset do zoom nativo antes de passar o controle ao digital. */
const RESET_TIMEOUT_MS = 200;
/** No máximo ~20 mudanças de zoom por segundo; o último valor pedido sempre é aplicado. */
const ZOOM_MIN_INTERVAL_MS = 50;
/** Espera sem pedidos novos antes de conferir o zoom que a câmera realmente aplicou. */
const VERIFY_IDLE_MS = 300;
/** Leituras ociosas seguidas fora da tolerância para passar ao digital. */
const MISMATCHES_TO_FALLBACK = 2;
/** Tolerância da leitura ociosa, como fração do alvo (vale o maior entre ela e meio step). */
const VERIFY_TOLERANCE_RATIO = 0.05;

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
 * Confere se o zoom lido bate com o alvo: dentro de max(meio step, 5% do alvo), ou sempre se o alvo é o mínimo.
 * @param {number} target
 * @param {number} reported
 * @param {ZoomRange} range
 * @returns {boolean}
 */
function isAppliedZoom(target, reported, range) {
    if (target <= range.min) {
        return true;
    }
    return Math.abs(reported - target) <= Math.max(range.step / 2, target * VERIFY_TOLERANCE_RATIO);
}

/**
 * Constraints para o zoom: as atuais (resolução, fps, dispositivo) sem o advanced antigo, mais o conjunto do zoom.
 * applyConstraints substitui tudo, por isso as atuais são repetidas (senão a resolução se perderia). Foco e exposição
 * contínuos (quando o aparelho os lista) vão em todo envio, em conjunto próprio. O balanço de branco não é reenviado:
 * no iPhone ele é o único ajuste listado e reenviá-lo a cada passo engasgava a câmera.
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
 * Zoom que a câmera já aplica ao abrir, lido de getSettings() e normalizado à faixa; sem `zoom`, vale 1×.
 * @param {MediaStreamTrack} track
 * @param {ZoomRange} range
 * @returns {number}
 */
function initialZoomOf(track, range) {
    return normalize(readZoomSetting(track) ?? NEUTRAL_ZOOM, range);
}

/**
 * Leva o zoom nativo a `zoom` com espera limitada (nunca rejeita). Sem isso, o nativo e o digital ampliariam juntos.
 * @param {MediaStreamTrack} track
 * @param {number} zoom
 * @param {MediaTrackConstraintSet} adjustments
 * @returns {Promise<void>}
 */
async function resetNativeZoom(track, zoom, adjustments) {
    try {
        await settleWithin(track.applyConstraints(zoomConstraints(track, zoom, adjustments)), RESET_TIMEOUT_MS);
    } catch {
        return;
    }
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
        getStats: () => ({ applies: 0, averageMs: 0, maxMs: 0 }),
        dispose: noop,
        setZoom(next) {
            value = normalize(next, range);
            return Promise.resolve(value);
        }
    };
}

/**
 * Sonda na criação: pede o neutro mais PROBE_ABOVE_NEUTRAL e só aceita se a câmera devolve esse valor (isAppliedZoom).
 * Um aparelho que ignora o zoom devolve o neutro e reprova. Sempre volta ao zoom inicial. Sem como confirmar, o digital
 * vale desde o início.
 * @param {MediaStreamTrack} track
 * @param {ZoomRange} range
 * @param {MediaTrackConstraintSet} adjustments
 * @param {number} initial zoom inicial da câmera (initialZoomOf)
 * @returns {Promise<boolean>} true quando o zoom nativo respondeu
 */
async function probeNativeZoom(track, range, adjustments, initial) {
    const probe = normalize(Math.max(range.min, NEUTRAL_ZOOM) + PROBE_ABOVE_NEUTRAL, range);
    if (probe === initial) {
        return false;
    }
    try {
        await track.applyConstraints(zoomConstraints(track, probe, adjustments));
    } catch {
        return false;
    }
    await delay(READ_SETTLE_MS);
    const reported = readZoomSetting(track);
    await resetNativeZoom(track, initial, adjustments);
    return reported !== undefined && isAppliedZoom(probe, reported, range);
}

/**
 * Zoom nativo: o último valor pedido é o único aplicado; chamadas em sequência (pinça) não enfileiram.
 * Cada envio é medido (getStats). Se a câmera recusar o conjunto, faz o fallback (fallBack) e entrega o pedido a `onFallback`.
 * Entre dois envios espera o que faltar para ZOOM_MIN_INTERVAL_MS.
 * Depois de um envio completo agenda uma leitura ociosa (scheduleVerify) que confere o zoom aplicado.
 * @param {MediaStreamTrack} track
 * @param {ZoomRange} range
 * @param {MediaTrackConstraintSet} adjustments
 * @param {number} initial zoom inicial da câmera; começa aqui e volta a ele no reset
 * @param {(value: number) => Promise<number>} onFallback
 * @returns {ZoomCore}
 */
function createNativeController(track, range, adjustments, initial, onFallback) {
    let applied = initial;
    let requested = initial;
    let count = 0;
    let totalMs = 0;
    let maxMs = 0;
    let running = false;
    /** @type {Promise<number> | null} */
    let inFlight = null;
    let verifyTimer = 0;
    let mismatches = 0;
    let active = true;

    /**
     * @param {number} ms
     * @returns {void}
     */
    function record(ms) {
        count += 1;
        totalMs += ms;
        maxMs = Math.max(maxMs, ms);
    }

    /**
     * Cancela a leitura ociosa pendente, se houver.
     * @returns {void}
     */
    function cancelVerify() {
        window.clearTimeout(verifyTimer);
        verifyTimer = 0;
    }

    /**
     * Desliga o nativo: nenhuma leitura ociosa nem novo envio roda depois disso.
     * @returns {void}
     */
    function retire() {
        active = false;
        cancelVerify();
    }

    /**
     * Fallback comum (recusa do applyConstraints ou leitura ociosa). Desliga o nativo, entrega o pedido ao digital
     * (onFallback troca o controlador atual de forma síncrona) e só depois zera o nativo no zoom inicial.
     * @param {number} value
     * @returns {Promise<number>}
     */
    async function fallBack(value) {
        retire();
        const result = onFallback(value);
        await resetNativeZoom(track, initial, adjustments);
        return result;
    }

    /**
     * Agenda UMA leitura ociosa. É ociosa de propósito: ler getSettings() durante o gesto engasgaria a câmera.
     * Um pedido novo cancela a leitura (ver setZoom). Quem agenda não espera o resultado.
     * @returns {void}
     */
    function scheduleVerify() {
        cancelVerify();
        verifyTimer = window.setTimeout(() => void verifyIdle().catch(noop), VERIFY_IDLE_MS);
    }

    /**
     * Uma leitura ociosa. Sem `zoom` em getSettings() não conclui nada. Divergência isolada agenda outra leitura;
     * MISMATCHES_TO_FALLBACK seguidas fazem o fallback. Sai sem ler se a track já fechou ou o nativo foi desligado.
     * @returns {Promise<void>}
     */
    async function verifyIdle() {
        verifyTimer = 0;
        if (!active || track.readyState !== "live") {
            return;
        }
        const reported = readZoomSetting(track);
        if (reported === undefined) {
            return;
        }
        if (isAppliedZoom(applied, reported, range)) {
            mismatches = 0;
            return;
        }
        mismatches += 1;
        if (mismatches >= MISMATCHES_TO_FALLBACK) {
            await fallBack(requested);
            return;
        }
        scheduleVerify();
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
     * Envia o pedido mais recente até não haver outro; respeita o intervalo mínimo entre envios.
     * `running` cai de forma síncrona no mesmo passo em que o laço decide parar, então nenhum pedido se perde.
     * Antes de cada envio sai se o nativo já foi desligado. Se algo lançar aqui, o laço é encerrado sem travar as próximas chamadas.
     * @returns {Promise<number>}
     */
    async function drain() {
        try {
            for (;;) {
                if (!active) {
                    running = false;
                    return applied;
                }
                const target = requested;
                const startedAt = performance.now();
                const ok = await sendTarget(target);
                record(performance.now() - startedAt);
                if (!ok) {
                    running = false;
                    return fallBack(requested);
                }
                applied = target;
                if (target === requested) {
                    running = false;
                    scheduleVerify();
                    return applied;
                }
                const wait = ZOOM_MIN_INTERVAL_MS - (performance.now() - startedAt);
                if (wait > 0) {
                    await delay(wait);
                }
            }
        } catch {
            running = false;
            return applied;
        }
    }

    return {
        range,
        getValue: () => applied,
        getDigitalFactor: () => 1,
        getStats: () => ({ applies: count, averageMs: count > 0 ? totalMs / count : 0, maxMs }),
        dispose: retire,
        setZoom(value) {
            requested = normalize(value, range);
            if (running && inFlight) {
                return inFlight;
            }
            if (requested === applied) {
                return Promise.resolve(applied);
            }
            cancelVerify();
            running = true;
            inFlight = drain();
            return inFlight;
        }
    };
}

/**
 * Controlador de zoom da câmera. Usa o zoom nativo quando o aparelho expõe o intervalo e uma sonda confirma que ele
 * responde; caso contrário (ou se a câmera recusar o zoom depois), usa o digital (recorte) e chama onModeChange.
 * Com "digital" o nativo nem é tentado. Assíncrono por causa da sonda.
 * @param {MediaStream} stream
 * @param {ZoomPreference} [preference] "auto" (padrão) ou "digital"
 * @param {() => void} [onModeChange] chamado quando o modo muda (a tela deve reler mode, range e valor)
 * @returns {Promise<ZoomController>}
 */
export async function createZoomController(stream, preference = "auto", onModeChange = noop) {
    const track = stream.getVideoTracks()[0];
    const nativeRange = track && preference === "auto" ? nativeRangeOf(readZoomCapability(track)) : null;
    const adjustments = zoomAdjustments(track);
    const digital = createDigitalController();
    /** @type {ZoomCore} */
    let current = digital;
    /** @type {ZoomCore | null} */
    let native = null;
    if (track && nativeRange) {
        const initial = initialZoomOf(track, nativeRange);
        if (await probeNativeZoom(track, nativeRange, adjustments, initial)) {
            native = createNativeController(track, nativeRange, adjustments, initial, (value) => {
                current = digital;
                const result = digital.setZoom(value);
                onModeChange();
                return result;
            });
            current = native;
        }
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
        // Depois de um fallback as estatísticas do nativo ficam congeladas de propósito: mostram como o nativo se comportou.
        getStats: () => (native ?? current).getStats(),
        setZoom: (value) => current.setZoom(value),
        dispose: () => current.dispose()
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
