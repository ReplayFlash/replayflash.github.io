// @ts-check

/**
 * @typedef {(reloadPage: boolean) => Promise<void>} ApplyUpdate
 * @typedef {{
 *   onNeedRefresh(): void,
 *   setUpdater(apply: ApplyUpdate): void,
 *   setCameraBusy(busy: boolean): void
 * }} UpdateManager
 */

/**
 * Guarda a atualização do service worker e só a aplica com a câmera parada,
 * para a página não recarregar no meio de um replay.
 * @returns {UpdateManager}
 */
export function createUpdateManager() {
    let pending = false;
    let cameraBusy = false;
    /** @type {ApplyUpdate | null} */
    let apply = null;

    /**
     * @returns {void}
     */
    function applyWhenIdle() {
        if (pending && !cameraBusy && apply) {
            pending = false;
            void apply(true);
        }
    }

    return {
        onNeedRefresh() {
            pending = true;
            applyWhenIdle();
        },
        setUpdater(updater) {
            apply = updater;
            applyWhenIdle();
        },
        setCameraBusy(busy) {
            cameraBusy = busy;
            applyWhenIdle();
        }
    };
}
