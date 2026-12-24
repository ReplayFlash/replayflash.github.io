// @ts-check
import { LEARN_TIMEOUT_MS, TRIGGER_COOLDOWN_MS } from "../config/constants.js";

/** @typedef {import("./settings.js").Settings} Settings */
/** @typedef {{ start(): void, stop(): void, updateSettings(settings: Settings): void, learnNext(): Promise<string | null> }} TriggerController */

const WAV_SAMPLE_RATE = 8000;
const WAV_SECONDS = 1;
const WAV_BITS_PER_SAMPLE = 16;
const WAV_HEADER_BYTES = 44;
const MEDIA_ACTIONS = /** @type {const} */ (["play", "pause", "stop", "nexttrack", "previoustrack", "seekforward", "seekbackward"]);
/** @type {string[]} */
const KEEP_ALIVE_ACTIONS = ["pause", "stop"];
const INTERACTIVE_TAGS = ["VIDEO", "AUDIO", "BUTTON", "A", "SELECT", "TEXTAREA", "INPUT"];
const UI5_PREFIX = "UI5-";
const UI5_SHELLBAR = "UI5-SHELLBAR";
const REPLAY_BUTTON_CLASS = "replay-button";
const DEFAULT_MEDIA_TITLE = "Replay";

/**
 * @param {DataView} view
 * @param {number} offset
 * @param {string} text
 */
function writeAscii(view, offset, text) {
    for (let i = 0; i < text.length; i++) {
        view.setUint8(offset + i, text.charCodeAt(i));
    }
}

/**
 * WAV PCM mono com silêncio, usado só para manter a sessão de mídia ativa.
 * @returns {ArrayBuffer}
 */
function buildSilentWav() {
    const bytesPerSample = WAV_BITS_PER_SAMPLE / 8;
    const dataSize = WAV_SAMPLE_RATE * WAV_SECONDS * bytesPerSample;
    const buffer = new ArrayBuffer(WAV_HEADER_BYTES + dataSize);
    const view = new DataView(buffer);
    writeAscii(view, 0, "RIFF");
    view.setUint32(4, WAV_HEADER_BYTES - 8 + dataSize, true);
    writeAscii(view, 8, "WAVE");
    writeAscii(view, 12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, WAV_SAMPLE_RATE, true);
    view.setUint32(28, WAV_SAMPLE_RATE * bytesPerSample, true);
    view.setUint16(32, bytesPerSample, true);
    view.setUint16(34, WAV_BITS_PER_SAMPLE, true);
    writeAscii(view, 36, "data");
    view.setUint32(40, dataSize, true);
    return buffer;
}

/**
 * Teclas não devem disparar o replay quando o foco está num controle da tela (campo, botão, mídia, item UI5),
 * exceto o botão de replay da própria câmera e a barra superior.
 * @param {Event} event
 * @returns {boolean}
 */
function isInteractiveTarget(event) {
    const path = event.composedPath().filter((node) => node instanceof HTMLElement);
    if (path.some((node) => node.classList.contains(REPLAY_BUTTON_CLASS))) {
        return false;
    }
    return path.some((node) => {
        const tag = node.tagName;
        const blocked = INTERACTIVE_TAGS.includes(tag)
            || (tag.startsWith(UI5_PREFIX) && tag !== UI5_SHELLBAR);
        return blocked || node.isContentEditable;
    });
}

/**
 * @param {KeyboardEvent} event
 * @returns {string}
 */
function keyToken(event) {
    return `key:${event.code || event.key}`;
}

/**
 * @param {string} action
 * @returns {string}
 */
function mediaToken(action) {
    return `media:${action}`;
}

/**
 * Detecta a borda de subida de cada botão de cada controle conectado.
 * @param {(token: string) => void} onButtonPress
 * @returns {{ setActive(value: boolean): void }}
 */
function createGamepadPoller(onButtonPress) {
    /** @type {Set<string>} */
    const pressed = new Set();
    let wanted = false;
    let frameId = 0;

    const hasGamepads = () => Array.from(navigator.getGamepads()).some((pad) => pad !== null);

    /** @param {GamepadEvent} event */
    const forgetDisconnected = (event) => {
        const prefix = `${event.gamepad.index}:`;
        for (const key of pressed) {
            if (key.startsWith(prefix)) {
                pressed.delete(key);
            }
        }
        update();
    };

    /** @param {Gamepad} pad */
    const readButtons = (pad) => {
        pad.buttons.forEach((button, index) => {
            const key = `${pad.index}:${index}`;
            if (!button.pressed) {
                pressed.delete(key);
            } else if (!pressed.has(key)) {
                pressed.add(key);
                onButtonPress(`gamepad:${index}`);
            }
        });
    };

    const update = () => {
        const shouldRun = wanted && hasGamepads();
        if (shouldRun && frameId === 0) {
            frameId = requestAnimationFrame(poll);
        } else if (!shouldRun && frameId !== 0) {
            cancelAnimationFrame(frameId);
            frameId = 0;
            pressed.clear();
        }
    };

    const poll = () => {
        frameId = 0;
        for (const pad of navigator.getGamepads()) {
            if (pad) {
                readButtons(pad);
            }
        }
        update();
    };

    window.addEventListener("gamepadconnected", update);
    window.addEventListener("gamepaddisconnected", forgetDisconnected);

    return {
        setActive(value) {
            wanted = value;
            update();
        }
    };
}

/**
 * Sessão de mídia com WAV silencioso: o fone/controle envia play/pause/próxima como ação de mídia.
 * @param {(action: string) => void} onAction
 * @param {string} title
 * @returns {{ setActive(value: boolean): void }}
 */
function createMediaSession(onAction, title) {
    let active = false;
    /** @type {HTMLAudioElement | null} */
    let audio = null;
    /** @type {string | null} */
    let objectUrl = null;

    const playSilence = () => {
        audio?.play().catch(() => {});
    };

    /**
     * @param {typeof MEDIA_ACTIONS[number]} action
     * @param {(() => void) | null} handler
     */
    const setHandler = (action, handler) => {
        try {
            navigator.mediaSession.setActionHandler(action, handler);
        } catch {
            // ação não suportada neste navegador: os demais continuam funcionando
        }
    };

    const start = () => {
        objectUrl = URL.createObjectURL(new Blob([buildSilentWav()], { type: "audio/wav" }));
        audio = new Audio(objectUrl);
        audio.loop = true;
        playSilence();
        navigator.mediaSession.metadata = new MediaMetadata({ title });
        navigator.mediaSession.playbackState = "playing";
        for (const action of MEDIA_ACTIONS) {
            setHandler(action, () => {
                onAction(action);
                if (KEEP_ALIVE_ACTIONS.includes(action)) {
                    playSilence();
                }
            });
        }
    };

    const stop = () => {
        for (const action of MEDIA_ACTIONS) {
            setHandler(action, null);
        }
        audio?.pause();
        audio = null;
        if (objectUrl) {
            URL.revokeObjectURL(objectUrl);
            objectUrl = null;
        }
        navigator.mediaSession.playbackState = "none";
    };

    return {
        setActive(value) {
            const wanted = value && "mediaSession" in navigator;
            if (wanted === active) {
                return;
            }
            active = wanted;
            if (wanted) {
                start();
            } else {
                stop();
            }
        }
    };
}

/**
 * Reúne as fontes de disparo (teclado, gamepad, Media Session) e aplica as configurações.
 * @param {{ settings: Settings, onTrigger: (source: string) => void, mediaTitle?: string }} options
 * @returns {TriggerController}
 */
export function createTriggerController({ settings, onTrigger, mediaTitle = DEFAULT_MEDIA_TITLE }) {
    let current = settings;
    let running = false;
    let keyboardAttached = false;
    let lastTriggerAt = -Infinity;
    /** @type {{ resolve: (token: string | null) => void, timer: ReturnType<typeof setTimeout> } | null} */
    let pendingLearn = null;

    /**
     * @param {string} source
     */
    const fire = (source) => {
        const now = performance.now();
        if (pendingLearn || now - lastTriggerAt < TRIGGER_COOLDOWN_MS) {
            return;
        }
        lastTriggerAt = now;
        onTrigger(source);
    };

    /**
     * @param {string | null} token
     */
    const resolveLearn = (token) => {
        if (!pendingLearn) {
            return;
        }
        const { resolve, timer } = pendingLearn;
        clearTimeout(timer);
        pendingLearn = null;
        sync();
        resolve(token);
    };

    /**
     * @param {string} token
     */
    const isMapped = (token) => current.triggerTokens.includes(token);

    /**
     * @param {KeyboardEvent} event
     */
    const onKeyDown = (event) => {
        if (event.repeat) {
            return;
        }
        const token = keyToken(event);
        if (pendingLearn) {
            event.preventDefault();
            resolveLearn(token);
        } else if (!isInteractiveTarget(event) && isMapped(token)) {
            event.preventDefault();
            fire("keyboard");
        }
    };

    /**
     * @param {string} token
     */
    const onGamepadPress = (token) => {
        if (pendingLearn) {
            resolveLearn(token);
        } else if (isMapped(token) || isMapped("gamepad:any")) {
            fire("gamepad");
        }
    };

    /**
     * @param {string} action
     */
    const onMediaAction = (action) => {
        const token = mediaToken(action);
        if (pendingLearn) {
            resolveLearn(token);
        } else if (current.mediaSessionEnabled || isMapped(token)) {
            fire("media");
        }
    };

    const gamepad = createGamepadPoller(onGamepadPress);
    const media = createMediaSession(onMediaAction, mediaTitle);

    /**
     * @param {boolean} active
     */
    const setKeyboardListener = (active) => {
        if (active === keyboardAttached) {
            return;
        }
        keyboardAttached = active;
        if (active) {
            window.addEventListener("keydown", onKeyDown, { capture: true });
        } else {
            window.removeEventListener("keydown", onKeyDown, { capture: true });
        }
    };

    /**
     * @returns {boolean}
     */
    const hasMediaTokens = () => current.triggerTokens.some((token) => token.startsWith("media:"));

    function sync() {
        const learning = pendingLearn !== null;
        setKeyboardListener(learning || (running && current.keyboardEnabled));
        gamepad.setActive(learning || (running && current.gamepadEnabled));
        media.setActive(learning || (running && (current.mediaSessionEnabled || hasMediaTokens())));
    }

    return {
        start() {
            running = true;
            sync();
        },
        stop() {
            running = false;
            sync();
        },
        updateSettings(next) {
            current = next;
            sync();
        },
        learnNext() {
            resolveLearn(null);
            return new Promise((resolve) => {
                pendingLearn = { resolve, timer: setTimeout(() => resolveLearn(null), LEARN_TIMEOUT_MS) };
                sync();
            });
        }
    };
}
