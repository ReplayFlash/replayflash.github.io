// @ts-check

/**
 * Cópia em memória de um Blob lido do IndexedDB. No WebKit (iPhone/Safari), regravar no banco um Blob que veio do próprio
 * banco falha ("Error preparing Blob/File data to be stored in object store") ou deixa o Blob ilegível até reabrir o app.
 * Por isso o registro que volta ao banco leva esta cópia, lida antes da transação readwrite.
 * Só a leitura do conteúdo (arrayBuffer) que falha vira null (miniatura ilegível); os demais erros propagam.
 * @param {Blob | null} blob
 * @returns {Promise<Blob | null>}
 */
export async function portableBlob(blob) {
    if (blob === null) {
        return null;
    }
    let buffer;
    try {
        buffer = await blob.arrayBuffer();
    } catch {
        return null;
    }
    return new Blob([buffer], { type: blob.type });
}
