// @ts-check

/** @typedef {import("../core/settings.js").Settings} Settings */

const THEME_COLORS = Object.freeze({ dark: "#0e1216", light: "#f5f6f8" });

/**
 * Marca o tema no <html> (tokens --rf-* do app.css) e atualiza a cor da barra do navegador.
 * @param {Settings["theme"]} theme
 * @returns {void}
 */
export function applyTheme(theme) {
    const mode = theme === "sap_horizon" ? "light" : "dark";
    document.documentElement.dataset.theme = mode;
    document.querySelector("meta[name=\"theme-color\"]")?.setAttribute("content", THEME_COLORS[mode]);
}
