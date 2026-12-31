// @ts-check
import { RESOLUTIONS } from "../config/constants.js";

/** @typedef {import("./settings.js").Resolution} Resolution */

/**
 * @typedef {"insecure" | "unsupported" | "notAllowed" | "notFound" | "busy" | "unknown"} CameraErrorCode
 */

/**
 * @typedef {{ deviceId: string, label: string }} MediaDeviceOption
 */

/**
 * @typedef {{
 *   facingMode: "environment" | "user",
 *   resolution: Resolution,
 *   frameRate: number,
 *   audioEnabled?: boolean,
 *   videoDeviceId?: string,
 *   audioDeviceId?: string
 * }} CameraOptions
 */

/**
 * @typedef {{ videoDeviceId: string, audioDeviceId: string }} DeviceChoice
 */

/**
 * Erro de câmera com código estável para a UI traduzir (ex.: `camera.error.<code>`).
 */
export class CameraError extends Error {
    /**
     * @param {CameraErrorCode} code
     * @param {string} [message]
     */
    constructor(code, message = code) {
        super(message);
        this.name = "CameraError";
        /** @type {CameraErrorCode} */
        this.code = code;
    }
}

/**
 * @param {unknown} error
 * @returns {CameraErrorCode}
 */
function classifyError(error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "NotAllowedError" || name === "SecurityError") {
        return "notAllowed";
    }
    if (name === "NotFoundError" || name === "OverconstrainedError") {
        return "notFound";
    }
    if (name === "NotReadableError" || name === "AbortError") {
        return "busy";
    }
    return "unknown";
}

const AUDIO_CONSTRAINTS = Object.freeze({
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: true
});
const MICROPHONE_ERRORS = Object.freeze(["NotAllowedError", "NotFoundError", "NotReadableError", "OverconstrainedError"]);
const MISSING_DEVICE_ERRORS = Object.freeze(["NotFoundError", "OverconstrainedError"]);

/**
 * @param {unknown} error
 * @returns {CameraError}
 */
function toCameraError(error) {
    return new CameraError(classifyError(error), error instanceof Error ? error.message : undefined);
}

/**
 * @param {unknown} error
 * @returns {boolean}
 */
function isMicrophoneError(error) {
    return error instanceof Error && MICROPHONE_ERRORS.includes(error.name);
}

/**
 * Dispositivo escolhido que não existe mais (ex.: microfone USB desconectado).
 * @param {unknown} error
 * @returns {boolean}
 */
function isMissingDeviceError(error) {
    return error instanceof Error && MISSING_DEVICE_ERRORS.includes(error.name);
}

/**
 * @param {MediaDeviceInfo[]} devices
 * @param {"videoinput" | "audioinput"} kind
 * @returns {MediaDeviceOption[]}
 */
function uniqueDevicesOfKind(devices, kind) {
    const seen = new Set();
    /** @type {MediaDeviceOption[]} */
    const options = [];
    for (const device of devices) {
        if (device.kind !== kind || device.deviceId === "" || seen.has(device.deviceId)) {
            continue;
        }
        seen.add(device.deviceId);
        options.push({ deviceId: device.deviceId, label: device.label });
    }
    return options;
}

/**
 * Lista câmeras e microfones disponíveis. O `label` pode vir vazio antes da permissão de câmera/microfone.
 * @returns {Promise<{ videoInputs: MediaDeviceOption[], audioInputs: MediaDeviceOption[] }>}
 */
export async function listMediaDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) {
        return { videoInputs: [], audioInputs: [] };
    }
    const devices = await navigator.mediaDevices.enumerateDevices();
    return {
        videoInputs: uniqueDevicesOfKind(devices, "videoinput"),
        audioInputs: uniqueDevicesOfKind(devices, "audioinput")
    };
}

/**
 * @param {{ facingMode: "environment" | "user", resolution: Resolution, frameRate: number, videoDeviceId: string }} options
 * @returns {MediaTrackConstraints}
 */
function videoConstraints({ facingMode, resolution, frameRate, videoDeviceId }) {
    const { width, height } = RESOLUTIONS[resolution];
    const source = videoDeviceId ? { deviceId: { exact: videoDeviceId } } : { facingMode: { ideal: facingMode } };
    return {
        ...source,
        width: { ideal: width },
        height: { ideal: height },
        frameRate: { ideal: frameRate }
    };
}

/**
 * @param {string} audioDeviceId
 * @returns {MediaTrackConstraints}
 */
function audioConstraints(audioDeviceId) {
    return audioDeviceId ? { ...AUDIO_CONSTRAINTS, deviceId: { exact: audioDeviceId } } : { ...AUDIO_CONSTRAINTS };
}

/**
 * Pede só vídeo. Erros são repassados crus para a classificação de dispositivo ausente.
 * @param {MediaTrackConstraints} video
 * @returns {Promise<MediaStream>}
 */
function videoOnlyStream(video) {
    return navigator.mediaDevices.getUserMedia({ audio: false, video });
}

/**
 * Tenta vídeo + microfone; se o microfone falhar (sem permissão, ocupado, ausente), cai para só vídeo.
 * Um microfone escolhido que sumiu é repassado para o fallback de dispositivos antes de cair para só vídeo.
 * @param {CameraOptions & DeviceChoice} options
 * @returns {Promise<MediaStream>}
 */
async function openStream(options) {
    const video = videoConstraints(options);
    if (!options.audioEnabled) {
        return videoOnlyStream(video);
    }
    try {
        return await navigator.mediaDevices.getUserMedia({ audio: audioConstraints(options.audioDeviceId), video });
    } catch (error) {
        if (!isMicrophoneError(error) || (options.audioDeviceId && isMissingDeviceError(error))) {
            throw error;
        }
        return videoOnlyStream(video);
    }
}

/**
 * Combinações de dispositivos a tentar, da escolha do usuário até o automático.
 * @param {DeviceChoice} choice
 * @returns {DeviceChoice[]}
 */
function deviceCandidates({ videoDeviceId, audioDeviceId }) {
    /** @type {DeviceChoice[]} */
    const candidates = [{ videoDeviceId, audioDeviceId }];
    if (videoDeviceId) {
        candidates.push({ videoDeviceId: "", audioDeviceId });
    }
    if (audioDeviceId) {
        candidates.push({ videoDeviceId, audioDeviceId: "" });
    }
    if (videoDeviceId && audioDeviceId) {
        candidates.push({ videoDeviceId: "", audioDeviceId: "" });
    }
    return candidates;
}

const CONTINUOUS_ADJUSTMENTS = Object.freeze(["focusMode", "exposureMode", "whiteBalanceMode"]);
/** Só foco e exposição: no iPhone o balanço de branco reconfigurava a câmera a cada passo de zoom. */
const ZOOM_ADJUSTMENTS = Object.freeze(["focusMode", "exposureMode"]);

/**
 * Só os modos "continuous" dos ajustes pedidos que o aparelho lista; vazio se não houver nenhum.
 * Falha ao ler as capacidades vira vazio (ajuste opcional).
 * @param {MediaStreamTrack | undefined} track
 * @param {readonly string[]} [names] ajustes a considerar (padrão: foco, exposição e balanço de branco)
 * @returns {MediaTrackConstraintSet}
 */
function continuousAdjustments(track, names = CONTINUOUS_ADJUSTMENTS) {
    /** @type {Record<string, string>} */
    const adjustments = {};
    try {
        const capabilities = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (track?.getCapabilities?.() ?? {}));
        for (const name of names) {
            const modes = capabilities[name];
            if (Array.isArray(modes) && modes.includes("continuous")) {
                adjustments[name] = "continuous";
            }
        }
    } catch {
        return {};
    }
    return /** @type {MediaTrackConstraintSet} */ (/** @type {unknown} */ (adjustments));
}

/**
 * Foco e exposição contínuos que o aparelho lista; enviados junto de cada passo de zoom (sem balanço de branco).
 * @param {MediaStreamTrack | undefined} track
 * @returns {MediaTrackConstraintSet}
 */
export function zoomAdjustments(track) {
    return continuousAdjustments(track, ZOOM_ADJUSTMENTS);
}

/**
 * Pede foco contínuo (sem ele o lance em movimento sai turvo). Repete as constraints atuais, porque applyConstraints
 * substitui o conjunto inteiro (sem isso, a resolução pedida se perderia). Falha é ignorada: vale o ajuste padrão.
 * @param {MediaStream} stream
 * @returns {Promise<void>}
 */
async function preferContinuousAdjustments(stream) {
    try {
        const track = stream.getVideoTracks()[0];
        const adjustments = continuousAdjustments(track);
        if (!track || Object.keys(adjustments).length === 0) {
            return;
        }
        const current = track.getConstraints();
        await track.applyConstraints({ ...current, advanced: [...(current.advanced ?? []), adjustments] });
    } catch {
        return;
    }
}

/**
 * Abre a câmera; com `audioEnabled` tenta também o microfone e, se ele for negado ou indisponível, usa só o vídeo.
 * Se um dispositivo escolhido não existir mais, tenta de novo sem ele antes de falhar.
 * @param {CameraOptions} options
 * @returns {Promise<MediaStream>}
 */
export async function openCamera(options) {
    if (!window.isSecureContext) {
        throw new CameraError("insecure");
    }
    if (!navigator.mediaDevices?.getUserMedia) {
        throw new CameraError("unsupported");
    }
    const choice = { videoDeviceId: options.videoDeviceId ?? "", audioDeviceId: options.audioDeviceId ?? "" };
    /** @type {unknown} */
    let lastError = null;
    for (const candidate of deviceCandidates(choice)) {
        try {
            const stream = await openStream({ ...options, ...candidate });
            await preferContinuousAdjustments(stream);
            return stream;
        } catch (error) {
            if (!isMissingDeviceError(error)) {
                throw toCameraError(error);
            }
            lastError = error;
        }
    }
    throw toCameraError(lastError);
}

/**
 * Tamanho real entregue pela câmera; pode ser menor que o pedido porque as constraints são `ideal`.
 * @param {MediaStream} stream
 * @returns {{ width: number, height: number }}
 */
export function getVideoSize(stream) {
    const settings = stream.getVideoTracks()[0]?.getSettings();
    return { width: settings?.width ?? 0, height: settings?.height ?? 0 };
}

/**
 * @param {MediaStream} stream
 * @returns {{ videoDeviceId: string, audioDeviceId: string }}
 */
export function getActiveDeviceIds(stream) {
    return {
        videoDeviceId: stream.getVideoTracks()[0]?.getSettings().deviceId ?? "",
        audioDeviceId: stream.getAudioTracks()[0]?.getSettings().deviceId ?? ""
    };
}

/**
 * @param {MediaStream | null} stream
 * @returns {void}
 */
export function closeCamera(stream) {
    stream?.getTracks().forEach((track) => track.stop());
}
