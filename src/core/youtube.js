// @ts-check

const PURE_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_LINK = /(?<![\w.-])(?:https?:\/\/)?(?:[a-z0-9-]+\.)*(youtu\.be|youtube(?:-nocookie)?\.com)(\/\S*)?/gi;
const SHORT_LINK_ID = /^\/([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/;
const WATCH_ID = /[?&]v=([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/;
const PATH_ID = /^\/(?:shorts|live|embed|v)\/([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/;

/**
 * Primeiro grupo capturado pelo padrão, ou null.
 * @param {RegExp} pattern
 * @param {string} text
 * @returns {string | null}
 */
function firstGroup(pattern, text) {
    return pattern.exec(text)?.[1] ?? null;
}

/**
 * ID do vídeo a partir do domínio e do caminho de um link do YouTube.
 * @param {string} host
 * @param {string} path
 * @returns {string | null}
 */
function idFromLink(host, path) {
    if (host.toLowerCase() === "youtu.be") {
        return firstGroup(SHORT_LINK_ID, path);
    }
    return firstGroup(WATCH_ID, path) ?? firstGroup(PATH_ID, path);
}

/**
 * Extrai o ID de 11 caracteres de um link do YouTube (ou de um texto com link) ou aceita o ID puro.
 * Usa o primeiro link do YouTube que tenha um ID válido. Ex.: "https://youtu.be/abcdefghijk?si=xyz" → "abcdefghijk".
 * @param {string} text
 * @returns {string | null}
 */
export function parseYoutubeId(text) {
    const trimmed = text.trim();
    if (PURE_ID.test(trimmed)) {
        return trimmed;
    }
    for (const match of trimmed.matchAll(YOUTUBE_LINK)) {
        const id = idFromLink(match[1], match[2] ?? "");
        if (id !== null) {
            return id;
        }
    }
    return null;
}

/**
 * Link curto do vídeo no YouTube.
 * @param {string} id
 * @returns {string}
 */
export function youtubeWatchUrl(id) {
    return `https://youtu.be/${id}`;
}

/**
 * Página completa do vídeo, para abrir no app ou no navegador (o link curto youtu.be fica para copiar e compartilhar).
 * @param {string} id
 * @returns {string}
 */
export function youtubePageUrl(id) {
    return `https://www.youtube.com/watch?v=${id}`;
}

/**
 * Endereço de incorporação (sem cookies de rastreio), com reprodução embutida no celular.
 * @param {string} id
 * @returns {string}
 */
export function youtubeEmbedUrl(id) {
    return `https://www.youtube-nocookie.com/embed/${id}?playsinline=1&rel=0`;
}

/** Permissões do iframe do YouTube (autoplay, DRM, picture-in-picture e tela cheia). */
export const YOUTUBE_FRAME_ALLOW = "autoplay; encrypted-media; picture-in-picture; fullscreen";

/** O YouTube exige o Referer no embed: sem ele o player falha com o erro 153. */
export const YOUTUBE_REFERRER_POLICY = "strict-origin-when-cross-origin";
