// @ts-check

/** Lado do quadrado da foto do time, em pixels. */
const PHOTO_SIZE = 256;
/** Lado da foto no link público (foto do aparelho), em pixels: deixa o link leve. */
const PUBLISH_PHOTO_SIZE = 128;
/** Tamanho máximo do texto da foto (data URL), em caracteres: acima disso a foto é descartada. */
const PHOTO_MAX_CHARS = 60 * 1024;
/** Tamanho máximo de um link de imagem, em caracteres. */
const URL_MAX_CHARS = 2048;
const QUALITIES = Object.freeze([0.8, 0.6]);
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
 * Foto do time gravada nas configurações: link https válido, ou data URL JPEG/WebP até PHOTO_MAX_CHARS. Qualquer outro
 * valor (ou acima do limite) vira "" (sem foto).
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeTeamPhoto(value) {
    if (typeof value !== "string") {
        return "";
    }
    const photo = value.trim();
    if (photo.startsWith("data:image/")) {
        return photo.length <= PHOTO_MAX_CHARS && DATA_URL_PATTERN.test(photo) ? photo : "";
    }
    return isValidPhotoUrl(photo) ? photo : "";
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
 * Corta a imagem no centro em quadrado, reduz para 256 px e devolve data URL (WebP se o navegador gera WebP, senão
 * JPEG). A orientação EXIF é respeitada pelo createImageBitmap. Se ainda passar do limite, baixa a qualidade.
 * @param {Blob} file
 * @returns {Promise<string>}
 */
export async function resizeTeamPhoto(file) {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    try {
        return encodeWithinLimit(drawCenterSquare(bitmap, PHOTO_SIZE));
    } finally {
        bitmap.close();
    }
}

/**
 * Foto do time para o link público: a foto do aparelho (data URL) vai reduzida para 128 px (uns 15 KB); link https
 * e vazio voltam como estão. Se a redução falhar, o time vai sem foto no link (nunca quebra a publicação).
 * @param {string} photo
 * @returns {Promise<string>}
 */
export async function shrinkPhotoForPublish(photo) {
    if (!photo.startsWith("data:image/")) {
        return photo;
    }
    try {
        const bitmap = await createImageBitmap(await (await fetch(photo)).blob());
        try {
            return encodeWithinLimit(drawCenterSquare(bitmap, PUBLISH_PHOTO_SIZE));
        } finally {
            bitmap.close();
        }
    } catch {
        return "";
    }
}

/**
 * Codifica o canvas em WebP (se o navegador suportar) ou JPEG, na maior qualidade que cabe no limite.
 * @param {HTMLCanvasElement} canvas
 * @returns {string}
 */
function encodeWithinLimit(canvas) {
    for (const quality of QUALITIES) {
        const webp = canvas.toDataURL("image/webp", quality);
        const dataUrl = webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/jpeg", quality);
        if (dataUrl.length <= PHOTO_MAX_CHARS) {
            return dataUrl;
        }
    }
    throw new Error("photo-too-large");
}
