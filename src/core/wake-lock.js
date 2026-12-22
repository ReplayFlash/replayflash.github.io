// @ts-check

/**
 * Mantém a tela acesa enquanto a câmera estiver rodando; sem suporte, não faz nada.
 * @returns {{ enable(): Promise<void>, disable(): Promise<void> }}
 */
export function createWakeLock() {
    let enabled = false;
    /** @type {WakeLockSentinel | null} */
    let sentinel = null;

    const acquire = async () => {
        if (!enabled || sentinel || !navigator.wakeLock || document.visibilityState !== "visible") {
            return;
        }
        try {
            const lock = await navigator.wakeLock.request("screen");
            if (!enabled) {
                await lock.release();
                return;
            }
            sentinel = lock;
            lock.addEventListener("release", () => {
                if (sentinel === lock) {
                    sentinel = null;
                }
            });
        } catch {
            // sem wake lock a tela pode apagar, mas a captura continua
        }
    };

    const onVisibilityChange = () => {
        if (document.visibilityState === "visible") {
            acquire();
        }
    };

    return {
        async enable() {
            enabled = true;
            document.addEventListener("visibilitychange", onVisibilityChange);
            await acquire();
        },
        async disable() {
            enabled = false;
            document.removeEventListener("visibilitychange", onVisibilityChange);
            const lock = sentinel;
            sentinel = null;
            await lock?.release().catch(() => {});
        }
    };
}
