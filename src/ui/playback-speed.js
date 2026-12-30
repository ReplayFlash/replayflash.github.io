// @ts-check

import { getLanguage, t } from "../i18n/i18n.js";
import { h, setVisible } from "./dom.js";

/** @typedef {{ element: HTMLElement, reset: () => void, show: (visible: boolean) => void }} PlaybackSpeed */

const SPEEDS = Object.freeze([1, 0.5, 0.25]);

/**
 * Velocidade com a vírgula ou o ponto do idioma atual: "0,5×" em português, "0.5×" em inglês.
 * @param {number} speed
 * @returns {string}
 */
function formatSpeed(speed) {
    const locale = getLanguage() === "pt" ? "pt-BR" : "en-US";
    return t("replays.speed.value", new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(speed));
}

/**
 * Botão compacto sobre o vídeo do player: alterna 1× → 0,5× → 0,25× → 1× e mostra a velocidade atual.
 * Só vale para vídeo da cópia local (não para foto nem para o YouTube, que tem o próprio controle).
 * @param {HTMLVideoElement} video
 * @returns {PlaybackSpeed}
 */
export function createPlaybackSpeed(video) {
    let index = 0;
    const label = h("span", { class: "player-speed-text" });
    const element = h("button", {
        type: "button",
        class: "player-speed",
        title: t("replays.speed.label"),
        "aria-label": t("replays.speed.label")
    }, [label]);

    /**
     * @param {number} next índice em SPEEDS
     * @returns {void}
     */
    function apply(next) {
        index = next;
        video.playbackRate = SPEEDS[index];
        label.textContent = formatSpeed(SPEEDS[index]);
    }

    /**
     * Volta a 1× (ao abrir outro vídeo).
     * @returns {void}
     */
    function reset() {
        apply(0);
    }

    element.addEventListener("click", () => apply((index + 1) % SPEEDS.length));
    reset();
    setVisible(element, false);
    return {
        element,
        reset,
        show: (visible) => setVisible(element, visible)
    };
}
