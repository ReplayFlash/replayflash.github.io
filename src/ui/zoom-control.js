// @ts-check

import { getLanguage, t } from "../i18n/i18n.js";
import { h, setVisible } from "./dom.js";

/** @typedef {import("../core/zoom.js").ZoomRange} ZoomRange */
/**
 * @typedef {{
 *   element: HTMLElement,
 *   update: (range: ZoomRange, value: number) => void,
 *   show: (visible: boolean) => void
 * }} ZoomControl
 */

const SLIDER_IDLE_MS = 3000;

/**
 * Formata o zoom com a vírgula ou o ponto do idioma atual, por exemplo "2,0×" em português.
 * @param {number} value
 * @returns {string}
 */
function formatZoom(value) {
    const locale = getLanguage() === "pt" ? "pt-BR" : "en-US";
    const text = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value);
    return t("camera.zoomValue", text);
}

/**
 * Posição do valor dentro do intervalo, em porcentagem, para pintar a parte preenchida da barra.
 * @param {ZoomRange} range
 * @param {number} value
 * @returns {number}
 */
function fillPercent(range, value) {
    const span = range.max - range.min;
    return span > 0 ? ((value - range.min) / span) * 100 : 0;
}

/**
 * Pílula de zoom acima do REPLAY e barra deslizante que abre ao tocar nela.
 * A barra fecha sozinha depois de 3 s sem uso.
 * @param {(value: number) => void} onRequest recebe o valor escolhido na barra
 * @returns {ZoomControl}
 */
export function createZoomControl(onRequest) {
    const slider = /** @type {HTMLInputElement} */ (h("input", {
        type: "range",
        class: "zoom-slider",
        "aria-label": t("camera.zoom")
    }));
    const pillText = h("span", { class: "zoom-pill-text" });
    const pill = /** @type {HTMLButtonElement} */ (h("button", {
        type: "button",
        class: "zoom-pill",
        title: t("camera.zoom"),
        "aria-expanded": "false"
    }, [pillText]));
    const element = h("div", { class: "zoom-control" }, [slider, pill]);
    setVisible(slider, false);
    setVisible(element, false);

    let open = false;
    let dragging = false;
    let closeTimer = 0;

    /**
     * @param {boolean} next
     * @returns {void}
     */
    function setOpen(next) {
        open = next;
        setVisible(slider, next);
        pill.setAttribute("aria-expanded", next ? "true" : "false");
        window.clearTimeout(closeTimer);
        if (next) {
            closeTimer = window.setTimeout(() => setOpen(false), SLIDER_IDLE_MS);
        }
    }

    /**
     * Fim do arrasto (soltar ou cancelar em qualquer lugar da tela); remove o outro ouvinte para não sobrar.
     * @returns {void}
     */
    function endDrag() {
        dragging = false;
        keepOpen();
        window.removeEventListener("pointerup", endDrag);
        window.removeEventListener("pointercancel", endDrag);
    }

    /**
     * Qualquer uso da barra adia o fechamento automático.
     * @returns {void}
     */
    function keepOpen() {
        if (open) {
            setOpen(true);
        }
    }

    /**
     * @param {ZoomRange} range
     * @param {number} value
     * @returns {void}
     */
    function update(range, value) {
        slider.min = String(range.min);
        slider.max = String(range.max);
        slider.step = String(range.step);
        if (!dragging) {
            slider.value = String(value);
        }
        const label = formatZoom(value);
        pillText.textContent = label;
        slider.setAttribute("aria-valuetext", label);
        slider.style.setProperty("--fill", String(fillPercent(range, Number(slider.value))));
    }

    /**
     * @param {boolean} visible
     * @returns {void}
     */
    function show(visible) {
        setVisible(element, visible);
        if (!visible) {
            setOpen(false);
        }
    }

    pill.addEventListener("click", () => setOpen(!open));
    slider.addEventListener("pointerdown", () => {
        dragging = true;
        keepOpen();
        window.addEventListener("pointerup", endDrag, { once: true });
        window.addEventListener("pointercancel", endDrag, { once: true });
    });
    slider.addEventListener("input", () => {
        keepOpen();
        onRequest(Number(slider.value));
    });

    return { element, update, show };
}
