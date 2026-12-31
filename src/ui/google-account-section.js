// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import { DriveError, getDriveUser } from "../core/drive.js";
import { clearAccessToken, DEFAULT_RETURN_HASH, getAccessToken, getSignedInUser, setSignedInUser, signOut, startGoogleLogin } from "../core/google-auth.js";
import { t } from "../i18n/i18n.js";
import { h, setVisible } from "./dom.js";
import { settingsCard } from "./settings-controls.js";

/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {import("../core/google-auth.js").SignedInUser} SignedInUser */
/** @typedef {{ element: HTMLElement, refresh: () => void }} GoogleAccountSection */

/**
 * Texto da conta conectada: "Conectado como nome (e-mail)"; sem nome, só o e-mail; sem conta, só "Conectado".
 * @param {SignedInUser | null} user
 * @returns {string}
 */
function connectedText(user) {
    if (user === null) {
        return t("account.connectedOnly");
    }
    return user.name === "" ? t("account.connectedEmail", user.email) : t("account.connected", user.name, user.email);
}

/**
 * Card "Conta Google" nas Configurações: mostra a conta conectada e permite entrar, trocar ou sair.
 * @param {AppContext} ctx
 * @returns {GoogleAccountSection}
 */
export function createGoogleAccountSection(ctx) {
    const status = h("p", { class: "card-note" });
    const signInButton = h("ui5-button", { design: "Emphasized" }, [t("account.signIn")]);
    const switchButton = h("ui5-button", { design: "Transparent" }, [t("account.switch")]);
    const signOutButton = h("ui5-button", { design: "Transparent" }, [t("account.signOut")]);
    /** Token cuja busca da conta já falhou: não repete a busca enquanto ele for o mesmo. */
    let failedToken = "";

    /**
     * Sem conexão: texto "Não conectado." e o botão de entrar.
     * @returns {void}
     */
    function showDisconnected() {
        status.textContent = t("account.disconnected");
        setVisible(signInButton, true);
        setVisible(switchButton, false);
        setVisible(signOutButton, false);
    }

    /**
     * Com conexão: nome e e-mail, e os botões de trocar e sair.
     * @param {SignedInUser | null} user
     * @returns {void}
     */
    function showConnected(user) {
        status.textContent = connectedText(user);
        setVisible(signInButton, false);
        setVisible(switchButton, true);
        setVisible(signOutButton, true);
    }

    /**
     * Busca a conta no Drive. Só grava se o token ainda for o mesmo (sem gravar depois de "Sair").
     * Token recusado é apagado; outro erro guarda o token para não repetir a busca.
     * @param {string} token
     * @returns {Promise<SignedInUser | null>}
     */
    async function loadAccount(token) {
        try {
            const user = await getDriveUser(token);
            if (getAccessToken() === token) {
                setSignedInUser(user);
            }
            return user;
        } catch (error) {
            if (error instanceof DriveError && error.code === "unauthorized") {
                clearAccessToken();
            } else {
                failedToken = token;
            }
            return null;
        }
    }

    /**
     * Mostra o estado atual; sem conta guardada, busca no Drive antes de mostrar o e-mail.
     * @returns {Promise<void>}
     */
    async function render() {
        const token = getAccessToken();
        if (token === null) {
            showDisconnected();
            return;
        }
        const stored = getSignedInUser();
        if (stored !== null || token === failedToken) {
            showConnected(stored);
            return;
        }
        const user = await loadAccount(token);
        if (getAccessToken() !== token) {
            void render();
            return;
        }
        showConnected(user);
    }

    /**
     * Entrar ou trocar de conta: leva ao Google com a escolha de conta. Sem rede, avisa.
     * @returns {void}
     */
    function startLogin() {
        if (!navigator.onLine) {
            ctx.showToast(t("publish.offline"));
            return;
        }
        ctx.showToast(t("publish.signingIn"));
        startGoogleLogin("signIn", DEFAULT_RETURN_HASH, { selectAccount: true });
    }

    /**
     * Revoga e apaga a conta neste aparelho; o card volta para "Não conectado.".
     * @returns {Promise<void>}
     */
    async function signOutNow() {
        await signOut();
        ctx.showToast(t("account.signedOut"));
        void render();
    }

    signInButton.addEventListener("click", startLogin);
    switchButton.addEventListener("click", startLogin);
    signOutButton.addEventListener("click", () => void signOutNow());
    ctx.events.addEventListener("google-account-changed", () => void render());
    ctx.events.addEventListener("publish-changed", () => void render());

    const element = settingsCard(t("account.title"), [
        h("p", { class: "card-note" }, [t("account.help")]),
        status,
        h("div", { class: "button-row" }, [signInButton, switchButton, signOutButton])
    ]);
    void render();
    return { element, refresh: () => void render() };
}
