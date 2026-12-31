// @ts-check

import "@ui5/webcomponents/dist/Icon.js";
import "@ui5/webcomponents-icons/dist/video.js";
import { playMetricTitle, playRolesText } from "../core/metric-labels.js";
import { t } from "../i18n/i18n.js";
import { h } from "./dom.js";

/** @typedef {import("../core/play-store.js").Play} Play */

/**
 * @param {number} value
 * @returns {string}
 */
function pad(value) {
    return String(value).padStart(2, "0");
}

/**
 * Horário do lance; com withDate (vários dias) vem junto da data, ex.: 29/12 21:47.
 * @param {number} createdAt
 * @param {boolean} withDate
 * @returns {string}
 */
function timeOf(createdAt, withDate) {
    const date = new Date(createdAt);
    const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
    return withDate ? `${pad(date.getDate())}/${pad(date.getMonth() + 1)} ${clock}` : clock;
}

/**
 * Time do lance para os filtros e para a linha do tempo: sem time vira "".
 * @param {Play} play
 * @returns {string}
 */
export function teamNameOf(play) {
    return play.teamId ? play.teamName || t("team.defaultName") : "";
}

/**
 * Linhas de texto de um lance: tipo, quem fez (com as outras pessoas) e time/observação.
 * @param {Play} play
 * @returns {HTMLElement[]}
 */
function playLines(play) {
    const who = [play.player || t("report.noName"), playRolesText(play)].filter((part) => part.length > 0).join(" ");
    const meta = [teamNameOf(play), play.note].filter((part) => part.length > 0).join(" · ");
    const lines = [
        h("span", { class: "summary-play-title" }, [playMetricTitle(play)]),
        h("span", { class: "summary-play-who" }, [who])
    ];
    if (meta) {
        lines.push(h("span", { class: "summary-play-meta" }, [meta]));
    }
    return lines;
}

/**
 * Linha do lance com o vídeo: abre o replay quando ele ainda existe. Sem vídeo mostra "Sem vídeo" (lance sem vídeo)
 * ou "Vídeo excluído" (o replay foi apagado), sem ação. missingVideoText substitui esses textos (link público).
 * @param {Play} play
 * @param {Set<string>} available ids dos replays que ainda existem
 * @param {(id: string) => void} onOpen
 * @param {boolean} withDate mostra a data junto da hora (vários dias)
 * @param {string | null} [missingVideoText] texto no lugar de "Sem vídeo" / "Vídeo excluído"
 * @returns {HTMLElement}
 */
export function playItem(play, available, onOpen, withDate, missingVideoText = null) {
    const time = h("span", { class: "summary-play-time" }, [timeOf(play.createdAt, withDate)]);
    const body = h("span", { class: "summary-play-body" }, playLines(play));
    const replayId = play.replayId;
    const playClass = withDate ? "summary-play summary-play-dated" : "summary-play";
    if (replayId !== null && available.has(replayId)) {
        const button = h("button", { type: "button", class: playClass, "aria-label": t("summary.openReplay") }, [
            time,
            body,
            h("ui5-icon", { name: "video", class: "summary-play-icon" })
        ]);
        button.addEventListener("click", () => onOpen(replayId));
        return button;
    }
    const statusKey = replayId === null ? "summary.play.noVideo" : "summary.videoDeleted";
    const status = h("span", { class: "summary-play-status" }, [missingVideoText ?? t(statusKey)]);
    return h("div", { class: `${playClass} summary-play-gone` }, [time, body, status]);
}
