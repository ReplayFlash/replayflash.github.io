// @ts-check

/**
 * Cria o AudioContext e pede `resume()` sem esperar. Deve ser chamada de forma síncrona dentro do clique do usuário:
 * o iOS só libera o áudio com gesto. Sem suporte, devolve null.
 * @returns {AudioContext | null}
 */
export function primeAudioContext() {
    if (typeof AudioContext === "undefined") {
        return null;
    }
    try {
        const context = new AudioContext();
        context.resume().catch(() => undefined);
        return context;
    } catch {
        return null;
    }
}

/**
 * Fecha o AudioContext; erros (já fechado, nulo) são ignorados.
 * @param {AudioContext | null} context
 * @returns {void}
 */
export function releaseAudioContext(context) {
    context?.close().catch(() => undefined);
}
