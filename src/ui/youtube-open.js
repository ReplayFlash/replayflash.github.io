// @ts-check

import { youtubeAppLink, youtubePageUrl } from "../core/youtube.js";
import { openExternal } from "./dom.js";

/** Tempo para o app do YouTube assumir a tela (iPhone/iPad). Se a página continua visível depois disso, o app não abriu. */
const APP_WAIT_MS = 2500;

/**
 * Abre o esquema do app e, se a página continuar visível no prazo, segue para a página do YouTube na própria aba.
 * O fallback não usa openExternal: fora do gesto do usuário, o navegador bloqueia a aba nova.
 * Sai do prazo ao esconder a página, ao sair do foco ou no pagehide, e solta os listeners nesse momento.
 * @param {string} appUrl
 * @param {string} webUrl
 * @returns {void}
 */
function openAppThenWeb(appUrl, webUrl) {
    let timer = 0;
    /** @returns {void} */
    const stop = () => {
        window.clearTimeout(timer);
        document.removeEventListener("visibilitychange", onVisibility);
        window.removeEventListener("blur", stop);
        window.removeEventListener("pagehide", stop);
    };
    /** @returns {void} */
    function onVisibility() {
        if (document.visibilityState === "hidden") {
            stop();
        }
    }
    timer = window.setTimeout(() => {
        stop();
        if (document.visibilityState === "visible") {
            window.location.assign(webUrl);
        }
    }, APP_WAIT_MS);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", stop);
    window.addEventListener("pagehide", stop);
    window.location.assign(appUrl);
}

/**
 * Abre o vídeo no YouTube. Computador: página direto (openExternal). iPhone/iPad: app com prazo e fallback na página.
 * Android: URL intent, que já tem o navegador como fallback nativo.
 * @param {string} id
 * @returns {void}
 */
export function openYoutubeVideo(id) {
    const link = youtubeAppLink(navigator, id);
    if (link === null) {
        openExternal(youtubePageUrl(id));
        return;
    }
    if (link.fallback === "native") {
        window.location.assign(link.url);
        return;
    }
    openAppThenWeb(link.url, youtubePageUrl(id));
}
