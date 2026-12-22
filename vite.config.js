// @ts-check

import { defineConfig } from "vite";
import basicSsl from "@vitejs/plugin-basic-ssl";
import { VitePWA } from "vite-plugin-pwa";

const KEPT_THEMES = "sap_horizon|sap_horizon_dark";
const KEPT_LOCALES = "pt|pt_BR|pt_PT|en|en_US";

/**
 * Nomeia os chunks pela origem (tema, CLDR, i18n do UI5) para o service worker
 * conseguir filtrar o precache por nome.
 * @param {{ facadeModuleId?: string | null, name: string }} chunk
 * @returns {string}
 */
function chunkFileName(chunk) {
    const id = (chunk.facadeModuleId ?? "").replace(/\\/g, "/");
    const theme = /\/themes\/([^/]+)\//.exec(id);
    if (theme) {
        return `assets/theme-${theme[1]}-[hash].js`;
    }
    const cldr = /\/cldr\/([^/]+)\.json$/.exec(id);
    if (cldr) {
        return `assets/cldr-${cldr[1]}-[hash].js`;
    }
    const bundle = /\/messagebundle_([^/]+)\.json$/.exec(id);
    if (bundle) {
        return `assets/i18n-${bundle[1]}-[hash].js`;
    }
    return "assets/[name]-[hash].js";
}

export default defineConfig(({ mode }) => ({
    base: "./",
    build: {
        rolldownOptions: {
            output: { chunkFileNames: chunkFileName }
        }
    },
    plugins: [
        ...(mode === "http" ? [] : [basicSsl()]),
        VitePWA({
            registerType: "prompt",
            pwaAssets: { config: true },
            manifest: {
                name: "Replay Flash",
                short_name: "Replay Flash",
                description: "Buffer de replay para quadras de vôlei, direto no navegador.",
                lang: "pt-BR",
                display: "fullscreen",
                orientation: "any",
                background_color: "#12171c",
                theme_color: "#12171c",
                start_url: "./",
                scope: "./"
            },
            workbox: {
                globPatterns: ["**/*.{js,css,html,svg,png,ico,woff2,json}"],
                globIgnores: [
                    `assets/theme-!(${KEPT_THEMES})-*.js`,
                    `assets/cldr-!(${KEPT_LOCALES})-*.js`,
                    `assets/i18n-!(${KEPT_LOCALES})-*.js`
                ],
                maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
                runtimeCaching: [
                    {
                        urlPattern: ({ url }) => url.pathname.includes("/assets/"),
                        handler: "CacheFirst",
                        options: {
                            cacheName: "ui5-assets",
                            cacheableResponse: { statuses: [0, 200] }
                        }
                    }
                ]
            }
        })
    ]
}));
