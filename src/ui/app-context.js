// @ts-check

/** @typedef {import("../core/settings.js").Settings} Settings */
/** @typedef {import("../core/triggers.js").TriggerController} TriggerController */

/**
 * Estado e serviços compartilhados entre as telas.
 * Eventos em `events` (CustomEvent): "settings-changed" (Settings), "replay-saved" (ReplaySummary), "replay-updated" (ReplaySummary: anotação salva ou removida), "replay-open-request" ({ id }: pede para a aba Replays abrir o player desse replay), "trigger" (string), "camera-state" ({ running }: câmera rodando ou iniciando).
 * @typedef {{
 *   getSettings(): Settings,
 *   updateSettings(patch: Partial<Settings>): Settings,
 *   triggers: TriggerController,
 *   events: EventTarget,
 *   showToast(text: string): void
 * }} AppContext
 */

export {};
