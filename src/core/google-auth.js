// @ts-check
import { DRIVE_SCOPE, GOOGLE_CLIENT_ID } from "../config/google.js";

/** @typedef {"publish" | "unpublish" | "syncUpload" | "syncDownload" | "signIn"} AuthAction */

/**
 * Conta Google conectada (só para mostrar em Configurações; não sai do aparelho).
 * @typedef {{ name: string, email: string }} SignedInUser
 */

/**
 * @typedef {{ selectAccount?: boolean }} LoginOptions
 */

/**
 * Resultado do retorno do Google. returnHash é para onde voltar (ex.: "#/settings").
 * @typedef {{ ok: true, action: AuthAction, returnHash: string } | { ok: false, error: "denied" | "invalid", action: AuthAction | null, returnHash: string }} AuthRedirectResult
 */

/**
 * Pedido de login guardado antes de sair do app; o state confere a volta do Google.
 * @typedef {{ state: string, action: AuthAction, returnHash: string, createdAt: number }} AuthRequest
 */

/**
 * @typedef {{ accessToken: string, expiresAt: number }} StoredToken
 */

const REQUEST_KEY = "replay-flash-auth-request";
const TOKEN_KEY = "replay-flash-google-token";
const ACCOUNT_KEY = "replay-flash-google-account";
const REQUEST_MAX_AGE_MS = 15 * 60 * 1000;
const EXPIRY_MARGIN_MS = 60 * 1000;
export const DEFAULT_RETURN_HASH = "#/settings";
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const AUTH_ACTIONS = /** @type {readonly AuthAction[]} */ (["publish", "unpublish", "syncUpload", "syncDownload", "signIn"]);

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * @param {string} key
 * @returns {unknown}
 */
function readSession(key) {
    try {
        const raw = sessionStorage.getItem(key);
        return raw === null ? null : JSON.parse(raw);
    } catch {
        return null;
    }
}

/**
 * Sem sessionStorage o pedido se perde e a volta do Google vira "invalid".
 * @param {string} key
 * @param {unknown} value
 * @returns {void}
 */
function writeSession(key, value) {
    try {
        sessionStorage.setItem(key, JSON.stringify(value));
    } catch {
        return;
    }
}

/**
 * @param {string} key
 * @returns {void}
 */
function removeSession(key) {
    try {
        sessionStorage.removeItem(key);
    } catch {
        return;
    }
}

/**
 * @param {unknown} value
 * @returns {value is AuthRequest}
 */
function isAuthRequest(value) {
    return isRecord(value) && typeof value.state === "string" && AUTH_ACTIONS.some((action) => action === value.action)
        && typeof value.returnHash === "string" && typeof value.createdAt === "number" && Number.isFinite(value.createdAt);
}

/**
 * Ação de sincronização com o Drive (não é publicação de link).
 * @param {AuthAction} action
 * @returns {action is "syncUpload" | "syncDownload"}
 */
export function isSyncAction(action) {
    return action === "syncUpload" || action === "syncDownload";
}

/**
 * @param {unknown} value
 * @returns {value is SignedInUser}
 */
function isSignedInUser(value) {
    return isRecord(value) && typeof value.name === "string" && typeof value.email === "string" && value.email !== "";
}

/**
 * @param {unknown} value
 * @returns {value is StoredToken}
 */
function isStoredToken(value) {
    return isRecord(value) && typeof value.accessToken === "string" && value.accessToken !== ""
        && typeof value.expiresAt === "number" && Number.isFinite(value.expiresAt);
}

/**
 * Pedido guardado é apagado ao ser lido; JSON inválido ou formato errado vira null.
 * @returns {AuthRequest | null}
 */
function takeAuthRequest() {
    const stored = readSession(REQUEST_KEY);
    removeSession(REQUEST_KEY);
    return isAuthRequest(stored) ? stored : null;
}

/**
 * Endereço de volta ao app, sem query nem hash. Ex.: "https://replayflash.github.io/".
 * @param {Pick<Location, "origin" | "pathname">} [loc]
 * @returns {string}
 */
export function redirectUri(loc = window.location) {
    return `${loc.origin}${loc.pathname}`;
}

/**
 * Guarda o pedido e leva o usuário à tela de login do Google (redirecionamento, não popup).
 * @param {AuthAction} action
 * @param {string} returnHash
 * @param {LoginOptions} [options] selectAccount: o Google mostra a escolha de conta mesmo com uma só conectada
 * @returns {void}
 */
export function startGoogleLogin(action, returnHash, options = {}) {
    const state = crypto.randomUUID();
    writeSession(REQUEST_KEY, { state, action, returnHash, createdAt: Date.now() });
    const params = new URLSearchParams({
        client_id: GOOGLE_CLIENT_ID,
        redirect_uri: redirectUri(),
        response_type: "token",
        scope: DRIVE_SCOPE,
        include_granted_scopes: "true",
        state
    });
    if (options.selectAccount === true) {
        params.set("prompt", "select_account");
    }
    window.location.assign(`${AUTH_URL}?${params.toString()}`);
}

/**
 * Resultado para a volta do Google: pedido inválido, negado ou token salvo.
 * @param {URLSearchParams} params
 * @param {AuthRequest | null} request
 * @param {string} returnHash
 * @returns {AuthRedirectResult}
 */
function outcomeOf(params, request, returnHash) {
    const action = request?.action ?? null;
    if (request === null || request.state !== params.get("state") || Date.now() - request.createdAt > REQUEST_MAX_AGE_MS) {
        return { ok: false, error: "invalid", action, returnHash };
    }
    if (params.has("error")) {
        return { ok: false, error: "denied", action, returnHash };
    }
    const accessToken = params.get("access_token") ?? "";
    const expiresIn = Number(params.get("expires_in"));
    if (accessToken === "" || !Number.isFinite(expiresIn) || expiresIn <= 0) {
        return { ok: false, error: "invalid", action, returnHash };
    }
    removeSession(ACCOUNT_KEY);
    writeSession(TOKEN_KEY, { accessToken, expiresAt: Date.now() + expiresIn * 1000 });
    return { ok: true, action: request.action, returnHash };
}

/**
 * Lê a volta do Google no hash da URL. Sem token nem erro no hash, não faz nada e devolve null.
 * Em qualquer outro caso limpa a URL (o token não pode ficar nela) antes de devolver.
 * @returns {AuthRedirectResult | null}
 */
export function consumeAuthRedirect() {
    const params = new URLSearchParams(window.location.hash.slice(1));
    const isReturn = params.has("access_token") || params.has("error");
    if (!isReturn) {
        return null;
    }
    const request = takeAuthRequest();
    const returnHash = request?.returnHash ?? DEFAULT_RETURN_HASH;
    const result = outcomeOf(params, request, returnHash);
    window.history.replaceState(null, "", returnHash);
    return result;
}

/**
 * Token salvo se ainda vale por mais de um minuto; vencido ou inválido é apagado.
 * @returns {string | null}
 */
export function getAccessToken() {
    const stored = readSession(TOKEN_KEY);
    if (isStoredToken(stored) && stored.expiresAt - EXPIRY_MARGIN_MS > Date.now()) {
        return stored.accessToken;
    }
    clearAccessToken();
    return null;
}

/**
 * Apaga o token e a conta guardada com ele (mesmo ciclo de vida).
 * @returns {void}
 */
export function clearAccessToken() {
    removeSession(TOKEN_KEY);
    removeSession(ACCOUNT_KEY);
}

/**
 * Conta guardada junto do token; sem conta ou formato inválido devolve null.
 * @returns {SignedInUser | null}
 */
export function getSignedInUser() {
    const stored = readSession(ACCOUNT_KEY);
    return isSignedInUser(stored) ? stored : null;
}

/**
 * Guarda a conta do token atual (vale até o token ser apagado).
 * @param {SignedInUser} user
 * @returns {void}
 */
export function setSignedInUser(user) {
    writeSession(ACCOUNT_KEY, { name: user.name, email: user.email });
}

/**
 * Revoga o token no Google (erros são ignorados) e sempre apaga o token e a conta locais.
 * @returns {Promise<void>}
 */
export async function signOut() {
    const stored = readSession(TOKEN_KEY);
    if (isStoredToken(stored)) {
        await revokeToken(stored.accessToken);
    }
    clearAccessToken();
}

/**
 * @param {string} token
 * @returns {Promise<void>}
 */
async function revokeToken(token) {
    try {
        await fetch(REVOKE_URL, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ token })
        });
    } catch {
        return;
    }
}
