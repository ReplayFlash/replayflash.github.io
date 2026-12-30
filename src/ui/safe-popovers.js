// @ts-check

/**
 * Listas de ui5-select e ui5-combobox em celular (horizontal com Dynamic Island): o popover vira um diálogo
 * em tela cheia. O UI5 zera o padding dessas partes no shadow root do próprio campo (ex.: SelectPopover.css),
 * então a regra de área segura é injetada no shadow root do campo, com seletor mais específico.
 * Só vale com o ui5-responsive-popover em modo celular (atributo on-phone).
 */

const FIELD_TAGS = ["ui5-select", "ui5-combobox"];

const SAFE_CSS = `
ui5-responsive-popover[on-phone]::part(header),
ui5-responsive-popover[on-phone]::part(content) {
    padding-left: var(--rf-safe-inset-left, env(safe-area-inset-left, 0px));
    padding-right: var(--rf-safe-inset-right, env(safe-area-inset-right, 0px));
}

ui5-responsive-popover[on-phone]::part(content) {
    padding-bottom: var(--rf-safe-inset-bottom, env(safe-area-inset-bottom, 0px));
}

ui5-responsive-popover[on-phone]::part(footer) {
    padding-left: calc(1rem + var(--rf-safe-inset-left, env(safe-area-inset-left, 0px)));
    padding-right: calc(1rem + var(--rf-safe-inset-right, env(safe-area-inset-right, 0px)));
}
`;

/** @type {CSSStyleSheet | null} */
let sharedSheet = null;

/**
 * Folha construível compartilhada (adoptedStyleSheets); null quando o navegador não a suporta.
 * @returns {CSSStyleSheet | null}
 */
function getSharedSheet() {
    if (sharedSheet === null && typeof CSSStyleSheet === "function" && "replaceSync" in CSSStyleSheet.prototype) {
        sharedSheet = new CSSStyleSheet();
        sharedSheet.replaceSync(SAFE_CSS);
    }
    return sharedSheet;
}

/**
 * Garante a regra no shadow root do campo. O UI5 pode regravar adoptedStyleSheets ao renderizar,
 * então a folha é checada e readicionada em cada abertura.
 * Sem adoptedStyleSheets (navegador antigo), usa um elemento style dentro do shadow root.
 * @param {ShadowRoot} root
 * @returns {void}
 */
function applySafeStyles(root) {
    const sheet = getSharedSheet();
    if (sheet !== null && "adoptedStyleSheets" in root) {
        if (!root.adoptedStyleSheets.includes(sheet)) {
            root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
        }
        return;
    }
    if (!root.querySelector("style[data-rf-safe-area]")) {
        const style = document.createElement("style");
        style.setAttribute("data-rf-safe-area", "");
        style.textContent = SAFE_CSS;
        root.appendChild(style);
    }
}

/**
 * Quando um select ou combobox abre, reaplica a regra no shadow root dele (agora e após o próximo quadro).
 * @param {Event} event
 * @returns {void}
 */
function onFieldOpen(event) {
    const target = event.target;
    if (!(target instanceof HTMLElement) || !FIELD_TAGS.includes(target.localName) || !target.shadowRoot) {
        return;
    }
    const root = target.shadowRoot;
    applySafeStyles(root);
    requestAnimationFrame(() => applySafeStyles(root));
}

/**
 * Registra o ouvinte de abertura em captura no document. Chamar uma vez na inicialização do app.
 * @returns {void}
 */
export function installSafeAreaPopovers() {
    document.addEventListener("open", onFieldOpen, true);
}
