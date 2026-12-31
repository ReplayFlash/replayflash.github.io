// @ts-check

/** @typedef {import("./camera-session.js").CameraSession} CameraSession */
/** @typedef {import("./settings.js").Settings} Settings */
/** @typedef {{ label: string, value: string }} ReportRow */
/**
 * Dados do diagnóstico, sem texto de tela: a UI rotula cada parte com t().
 * @typedef {{
 *   device: string, userAgent: string, engine: string, zoomInUse: string,
 *   requested: ReportRow[], applied: ReportRow[], capabilities: ReportRow[], zoomStats: ReportRow[]
 * }} CameraReport
 */

const SETTING_NAMES = ["width", "height", "frameRate", "zoom", "focusMode", "facingMode"];
const CAPABILITY_NAMES = ["width", "height", "frameRate", "zoom", "focusMode", "exposureMode", "whiteBalanceMode", "focusDistance"];
const DEVICE_ID_SHOWN = 8;
const EMPTY = "-";

/**
 * @param {unknown} value
 * @returns {Record<string, unknown>}
 */
function asRecord(value) {
    return /** @type {Record<string, unknown>} */ (value ?? {});
}

/**
 * Lista, intervalo (min..max) ou valor cru; ausente vira "-".
 * @param {unknown} value
 * @returns {string}
 */
function describeValue(value) {
    if (value === undefined) {
        return EMPTY;
    }
    if (Array.isArray(value)) {
        return value.length > 0 ? value.join(", ") : EMPTY;
    }
    if (typeof value === "object" && value !== null) {
        const range = asRecord(value);
        return "min" in range || "max" in range ? `${String(range.min ?? EMPTY)}..${String(range.max ?? EMPTY)}` : JSON.stringify(value);
    }
    return String(value);
}

/**
 * Começo do identificador do dispositivo: basta para comparar sem expor o ID inteiro.
 * @param {unknown} deviceId
 * @returns {string}
 */
function shortId(deviceId) {
    const text = typeof deviceId === "string" ? deviceId : "";
    return text ? `${text.slice(0, DEVICE_ID_SHOWN)}…` : EMPTY;
}

/**
 * Medidas das mudanças de zoom nativo: quantas, média e máximo em ms (uma linha por campo).
 * @param {import("./zoom.js").ZoomStats} stats
 * @returns {ReportRow[]}
 */
function zoomStatsRows(stats) {
    return [
        { label: "zoomChanges", value: String(stats.applies) },
        { label: "averageMs", value: stats.averageMs.toFixed(1) },
        { label: "maxMs", value: stats.maxMs.toFixed(1) }
    ];
}

/**
 * @param {Record<string, unknown>} record
 * @param {string[]} names
 * @returns {ReportRow[]}
 */
function rowsOf(record, names) {
    return names.map((name) => ({ label: name, value: describeValue(record[name]) }));
}

/**
 * Dados para o diagnóstico: dispositivo, configurações pedidas, o que a track informa e o estado do app.
 * Só dados técnicos, sem nomes de pessoas.
 * @param {CameraSession} session
 * @param {Settings} settings
 * @param {{ userAgent?: string }} nav
 * @returns {CameraReport}
 */
export function buildCameraReport(session, settings, nav) {
    const track = session.stream.getVideoTracks()[0];
    const applied = asRecord(track?.getSettings());
    const capabilities = asRecord(track?.getCapabilities?.());
    return {
        device: track?.label || EMPTY,
        userAgent: nav.userAgent ?? EMPTY,
        engine: session.engine,
        zoomInUse: session.zoom.mode,
        requested: [
            { label: "resolution", value: settings.resolution },
            { label: "frameRate", value: String(settings.frameRate) },
            { label: "facingMode", value: settings.facingMode },
            { label: "zoomMode", value: settings.zoomMode }
        ],
        applied: [...rowsOf(applied, SETTING_NAMES), { label: "deviceId", value: shortId(applied.deviceId) }],
        capabilities: rowsOf(capabilities, CAPABILITY_NAMES),
        zoomStats: zoomStatsRows(session.zoom.getStats())
    };
}
