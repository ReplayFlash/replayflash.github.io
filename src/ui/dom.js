// @ts-check

/**
 * @typedef {string | number | boolean | null | undefined} AttributeValue
 */

/**
 * Cria um elemento com atributos e filhos. Texto entra sempre como nó de texto.
 * @param {string} tagName
 * @param {Record<string, AttributeValue>} [attributes]
 * @param {(Node | string)[]} [children]
 * @returns {HTMLElement}
 */
export function h(tagName, attributes = {}, children = []) {
    const element = document.createElement(tagName);
    for (const [name, value] of Object.entries(attributes)) {
        if (value === undefined || value === null || value === false) {
            continue;
        }
        element.setAttribute(name, value === true ? "" : String(value));
    }
    element.append(...children);
    return element;
}

/**
 * Mostra ou esconde um elemento sem depender do estilo nativo do componente.
 * @param {HTMLElement} element
 * @param {boolean} visible
 * @returns {void}
 */
export function setVisible(element, visible) {
    element.classList.toggle("is-hidden", !visible);
}

/**
 * Dispara um CustomEvent com detalhe num EventTarget.
 * @param {EventTarget} target
 * @param {string} name
 * @param {unknown} detail
 * @returns {void}
 */
export function emit(target, name, detail) {
    target.dispatchEvent(new CustomEvent(name, { detail }));
}

/**
 * Abre um link externo em nova aba. No PWA instalado do iPhone, window.open deixa a tela branca;
 * um <a> clicado e removido em seguida abre o navegador.
 * @param {string} url
 * @returns {void}
 */
export function openExternal(url) {
    const link = h("a", { href: url, target: "_blank", rel: "noopener noreferrer" });
    document.body.append(link);
    link.click();
    link.remove();
}

/**
 * Acesso tipado aos atributos-propriedade de componentes UI5 (valor, marcado).
 * @param {HTMLElement} element
 * @returns {HTMLElement & { value: string | number, checked: boolean }}
 */
export function asUiInput(element) {
    return /** @type {HTMLElement & { value: string | number, checked: boolean }} */ (element);
}
