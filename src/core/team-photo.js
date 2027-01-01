// @ts-check

/** Lado do quadrado da foto do time, em pixels. */
const PHOTO_SIZE = 256;
/** Lado da foto no link público (foto do aparelho), em pixels: deixa o link leve. */
const PUBLISH_PHOTO_SIZE = 128;
/** Tamanho máximo do texto da foto do time (data URL), em caracteres: acima disso a foto é descartada. */
const PHOTO_MAX_CHARS = 60 * 1024;
/** Lados tentados para a foto do jogador no aparelho, em pixels: vale o primeiro que couber no limite. */
const PLAYER_PHOTO_SIZES = Object.freeze([128, 96, 64]);
/** Lado da foto do jogador no link público, em pixels. */
const PLAYER_PUBLISH_PHOTO_SIZE = 64;
/** Tamanho máximo do texto da foto do jogador (data URL), em caracteres (texto ASCII: um caractere é um byte). */
const PLAYER_PHOTO_MAX_CHARS = 8 * 1024;
/** Tamanho máximo de um link de imagem, em caracteres. */
const URL_MAX_CHARS = 2048;
const QUALITIES = Object.freeze([0.8, 0.6, 0.4]);
const DATA_URL_PATTERN = /^data:image\/(jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

/**
 * Link de imagem válido: https, com endereço de verdade e no máximo URL_MAX_CHARS caracteres.
 * @param {string} url
 * @returns {boolean}
 */
export function isValidPhotoUrl(url) {
    if (typeof url !== "string" || url.length > URL_MAX_CHARS || !url.startsWith("https://")) {
        return false;
    }
    try {
        return new URL(url).protocol === "https:";
    } catch {
        return false;
    }
}

/**
 * Foto gravada nas configurações: link https válido, ou data URL JPEG/WebP até maxChars caracteres. Qualquer outro
 * valor (ou acima do limite) vira "" (sem foto).
 * @param {unknown} value
 * @param {number} maxChars limite do texto da data URL, em caracteres (o texto é ASCII, então também é em bytes)
 * @returns {string}
 */
export function normalizePhoto(value, maxChars) {
    if (typeof value !== "string") {
        return "";
    }
    const photo = value.trim();
    if (photo.startsWith("data:image/")) {
        return photo.length <= maxChars && DATA_URL_PATTERN.test(photo) ? photo : "";
    }
    return isValidPhotoUrl(photo) ? photo : "";
}

/**
 * Foto do time gravada nas configurações (até PHOTO_MAX_CHARS na data URL).
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeTeamPhoto(value) {
    return normalizePhoto(value, PHOTO_MAX_CHARS);
}

/**
 * Foto do jogador gravada nas configurações (até PLAYER_PHOTO_MAX_CHARS na data URL).
 * @param {unknown} value
 * @returns {string}
 */
export function normalizePlayerPhoto(value) {
    return normalizePhoto(value, PLAYER_PHOTO_MAX_CHARS);
}

/**
 * Canvas quadrado com o centro da imagem (corte central) reduzido para o lado pedido.
 * @param {ImageBitmap} bitmap
 * @param {number} size
 * @returns {HTMLCanvasElement}
 */
function drawCenterSquare(bitmap, size) {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d");
    if (!context) {
        throw new Error("canvas-unavailable");
    }
    const side = Math.min(bitmap.width, bitmap.height);
    context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
    return canvas;
}

/**
 * Corta a imagem no centro em quadrado e devolve a data URL do primeiro lado (de sizes) que cabe no limite. A orientação
 * EXIF é respeitada pelo createImageBitmap. Nenhum lado couber: lança "photo-too-large".
 * @param {Blob} file
 * @param {readonly number[]} sizes lados tentados, em ordem de preferência
 * @param {number} maxChars
 * @returns {Promise<string>}
 */
async function resizePhoto(file, sizes, maxChars) {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    try {
        for (const size of sizes) {
            const dataUrl = encodeWithinLimit(drawCenterSquare(bitmap, size), maxChars);
            if (dataUrl !== null) {
                return dataUrl;
            }
        }
        throw new Error("photo-too-large");
    } finally {
        bitmap.close();
    }
}

/**
 * Foto do time escolhida no aparelho: corte central, 256 px, data URL (WebP ou JPEG) dentro do limite do time.
 * @param {Blob} file
 * @returns {Promise<string>}
 */
export function resizeTeamPhoto(file) {
    return resizePhoto(file, [PHOTO_SIZE], PHOTO_MAX_CHARS);
}

/**
 * Foto do jogador escolhida no aparelho: corte central, data URL dentro do limite do jogador. Começa em 128 px e, se
 * não couber, reduz o lado (96 e 64 px) e a qualidade (ver encodeWithinLimit).
 * @param {Blob} file
 * @returns {Promise<string>}
 */
export function resizePlayerPhoto(file) {
    return resizePhoto(file, PLAYER_PHOTO_SIZES, PLAYER_PHOTO_MAX_CHARS);
}

/**
 * Reduz uma foto do aparelho (data URL) para o lado pedido. Link https e vazio voltam como estão. Se a redução
 * falhar, a foto vai vazia (nunca quebra a publicação).
 * @param {string} photo
 * @param {number} size
 * @param {number} maxChars
 * @returns {Promise<string>}
 */
async function shrinkPhoto(photo, size, maxChars) {
    if (!photo.startsWith("data:image/")) {
        return photo;
    }
    try {
        const bitmap = await createImageBitmap(await (await fetch(photo)).blob());
        try {
            return encodeWithinLimit(drawCenterSquare(bitmap, size), maxChars) ?? "";
        } finally {
            bitmap.close();
        }
    } catch {
        return "";
    }
}

/**
 * Foto do time para o link público: a foto do aparelho (data URL) vai reduzida para 128 px (uns 15 KB); link https
 * e vazio voltam como estão. Se a redução falhar, o time vai sem foto no link (nunca quebra a publicação).
 * @param {string} photo
 * @returns {Promise<string>}
 */
export function shrinkPhotoForPublish(photo) {
    return shrinkPhoto(photo, PUBLISH_PHOTO_SIZE, PHOTO_MAX_CHARS);
}

/**
 * Foto do jogador para o link público: a foto do aparelho vai reduzida para 64 px. Link e vazio voltam como estão;
 * se a redução falhar, o jogador vai sem foto no link.
 * @param {string} photo
 * @returns {Promise<string>}
 */
export function shrinkPlayerPhotoForPublish(photo) {
    return shrinkPhoto(photo, PLAYER_PUBLISH_PHOTO_SIZE, PLAYER_PHOTO_MAX_CHARS);
}

/**
 * Codifica o canvas em WebP (se o navegador suportar) ou JPEG, na maior qualidade de QUALITIES que cabe no limite.
 * @param {HTMLCanvasElement} canvas
 * @param {number} maxChars
 * @returns {string | null} null quando nem a menor qualidade cabe
 */
function encodeWithinLimit(canvas, maxChars) {
    for (const quality of QUALITIES) {
        const webp = canvas.toDataURL("image/webp", quality);
        const dataUrl = webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/jpeg", quality);
        if (dataUrl.length <= maxChars) {
            return dataUrl;
        }
    }
    return null;
}
