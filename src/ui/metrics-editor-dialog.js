// @ts-check

import "@ui5/webcomponents/dist/Button.js";
import "@ui5/webcomponents/dist/Dialog.js";
import "@ui5/webcomponents/dist/Input.js";
import "@ui5/webcomponents/dist/Switch.js";
import "@ui5/webcomponents-icons/dist/add.js";
import "@ui5/webcomponents-icons/dist/delete.js";
import "@ui5/webcomponents-icons/dist/edit.js";
import "@ui5/webcomponents-icons/dist/navigation-down-arrow.js";
import "@ui5/webcomponents-icons/dist/navigation-up-arrow.js";
import { DEFAULT_METRICS, MAX_METRICS_PER_SPORT, METRIC_LABEL_MAX, SECOND_ROLES, THIRD_ROLES } from "../config/constants.js";
import { metricLabel, secondTitle, sportLabel, thirdTitle } from "../core/metric-labels.js";
import { metricsFor, newId } from "../core/settings.js";
import { t } from "../i18n/i18n.js";
import { asUiInput, h, setVisible } from "./dom.js";
import { closeDialog, createSelect, fieldBlock, openDialog, settingRow } from "./settings-controls.js";

/** @typedef {import("../core/settings.js").MetricDef} MetricDef */
/** @typedef {import("../core/settings.js").SecondRole} SecondRole */
/** @typedef {import("../core/settings.js").Settings} Settings */
/** @typedef {import("../core/settings.js").Sport} Sport */
/** @typedef {import("../core/settings.js").ThirdRole} ThirdRole */
/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {import("./confirm-dialog.js").ConfirmDialog} ConfirmDialog */
/** @typedef {{ sport: Sport, metric: MetricDef | null }} FormTarget */
/**
 * @typedef {{ name: string, askWho: boolean, second: SecondRole, secondLabel: string, third: ThirdRole, thirdLabel: string }} FormValues
 */
/**
 * Campo de papel (2ª ou 3ª pessoa): rótulo, opções do papel e rótulo do campo de nome (usado só com "custom").
 * @template {string} R
 * @typedef {{ label: string, help: string, roles: readonly R[], optionKey: string, nameLabel: string, placeholder: string }} RoleFieldConfig
 */
/**
 * @template {string} R
 * @typedef {{ elements: HTMLElement[], set: (role: R, name: string) => void, read: () => { role: R, name: string } }} RolePicker
 */

/**
 * Texto curto do tipo de lance, ex.: "Pergunta quem fez · Assistências".
 * @param {MetricDef} metric
 * @returns {string}
 */
function describeMetric(metric) {
    const parts = [metric.askWho ? t("metrics.describe.askWho") : t("metrics.describe.noWho")];
    if (metric.second !== "none") {
        parts.push(secondTitle(metric.second, metric.secondLabel));
    }
    if (metric.third !== "none") {
        parts.push(thirdTitle(metric.third, metric.thirdLabel));
    }
    return parts.join(" · ");
}

/**
 * Texto da contagem de tipos de lance ("1 tipo", "5 tipos").
 * @param {number} count
 * @returns {string}
 */
export function metricsCountText(count) {
    return count === 1 ? t("settings.metrics.one") : t("settings.metrics.many", count);
}

/**
 * Configurações com a lista de um esporte trocada; os demais esportes ficam como estão.
 * @param {Settings} settings
 * @param {Sport} sport
 * @param {MetricDef[]} list
 * @returns {Record<Sport, MetricDef[]>}
 */
function withMetrics(settings, sport, list) {
    /** @type {Record<Sport, MetricDef[]>} */
    const metrics = { ...settings.metrics, [sport]: list };
    return metrics;
}

/**
 * Outro tipo do mesmo esporte já usa este nome (sem diferenciar maiúsculas).
 * @param {MetricDef[]} list
 * @param {string} name
 * @param {string | undefined} ignoreId id do tipo que está sendo editado
 * @returns {boolean}
 */
function isNameTaken(list, name, ignoreId) {
    const key = name.toLowerCase();
    return list.some((item) => item.id !== ignoreId && metricLabel(item).toLowerCase() === key);
}

/**
 * Monta o tipo de lance. Se o nome continua igual ao padrão mostrado, mantém o padrão (label ""); senão grava o nome.
 * @param {MetricDef | null} metric null para um lance novo
 * @param {FormValues} values
 * @returns {MetricDef}
 */
function buildMetric(metric, values) {
    const keepsDefault = metric !== null && values.name === metricLabel(metric);
    return {
        id: metric?.id ?? newId("m"),
        label: metric !== null && keepsDefault ? metric.label : values.name,
        askWho: values.askWho,
        second: values.second,
        secondLabel: values.second === "custom" ? values.secondLabel : "",
        third: values.third,
        thirdLabel: values.third === "custom" ? values.thirdLabel : ""
    };
}

/**
 * Botão só com ícone (nome acessível e dica).
 * @param {string} icon
 * @param {string} name
 * @param {boolean} disabled
 * @param {() => void} onClick
 * @returns {HTMLElement}
 */
function iconButton(icon, name, disabled, onClick) {
    const button = h("ui5-button", { design: "Transparent", icon, title: name, "accessible-name": name, disabled });
    button.addEventListener("click", onClick);
    return button;
}

/**
 * Papel de uma pessoa do lance (2ª ou 3ª): select e, só com "custom", o campo do nome.
 * @template {string} R
 * @param {RoleFieldConfig<R>} config
 * @returns {RolePicker<R>}
 */
function createRolePicker(config) {
    /** @type {R} */
    let role = config.roles[0];
    const nameInput = h("ui5-input", { maxlength: METRIC_LABEL_MAX, placeholder: config.placeholder, "accessible-name": config.nameLabel });
    const nameBlock = fieldBlock(config.nameLabel, nameInput);
    const select = createSelect(config.label, config.roles.map((value) => ({ value, text: t(`${config.optionKey}.${value}`) })), (value) => {
        role = config.roles.find((candidate) => candidate === value) ?? config.roles[0];
        setVisible(nameBlock, role === "custom");
    });
    return {
        elements: [fieldBlock(config.label, select, config.help), nameBlock],
        set(next, name) {
            role = next;
            select.setAttribute("value", next);
            asUiInput(nameInput).value = name;
            setVisible(nameBlock, next === "custom");
        },
        read: () => ({ role, name: String(asUiInput(nameInput).value).trim() })
    };
}

/**
 * Formulário de um tipo de lance: nome, perguntar quem fez, 2ª e 3ª pessoa e excluir.
 * @param {AppContext} ctx
 * @returns {{ element: HTMLElement, open: (target: FormTarget) => void }}
 */
function createMetricForm(ctx) {
    /** @type {FormTarget} */
    let target = { sport: "generic", metric: null };
    const nameInput = h("ui5-input", { maxlength: METRIC_LABEL_MAX, placeholder: t("metrics.form.namePlaceholder"), "accessible-name": t("metrics.form.name") });
    const askSwitch = h("ui5-switch", { "accessible-name": t("metrics.form.askWho") });
    const second = createRolePicker({
        label: t("metrics.form.second"),
        help: t("metrics.form.secondHelp"),
        roles: SECOND_ROLES,
        optionKey: "tag.secondRole",
        nameLabel: t("metrics.form.customName"),
        placeholder: t("metrics.form.customPlaceholder")
    });
    const third = createRolePicker({ label: t("metrics.third"), help: "", roles: THIRD_ROLES, optionKey: "tag.thirdRole", nameLabel: t("metrics.thirdLabel"), placeholder: "" });
    const deleteButton = h("ui5-button", { design: "Negative", icon: "delete" }, [t("metrics.form.delete")]);
    const cancelButton = h("ui5-button", { design: "Transparent" }, [t("replays.cancel")]);
    const saveButton = h("ui5-button", { design: "Emphasized" }, [t("dialog.save")]);
    const body = h("div", { class: "match-dialog-body" }, [
        fieldBlock(t("metrics.form.name"), nameInput),
        settingRow(t("metrics.form.askWho"), [askSwitch], t("metrics.form.askWhoHelp")),
        ...second.elements,
        ...third.elements,
        h("div", { class: "danger-zone" }, [deleteButton])
    ]);
    const footer = h("div", { slot: "footer", class: "dialog-footer" }, [cancelButton, saveButton]);
    const dialog = h("ui5-dialog", { class: "match-dialog metric-form-dialog" }, [body, footer]);

    /**
     * @returns {FormValues}
     */
    function readForm() {
        const secondPick = second.read();
        const thirdPick = third.read();
        return {
            name: String(asUiInput(nameInput).value).trim(),
            askWho: asUiInput(askSwitch).checked,
            second: secondPick.role,
            secondLabel: secondPick.name,
            third: thirdPick.role,
            thirdLabel: thirdPick.name
        };
    }

    /**
     * @param {FormTarget} next
     * @returns {void}
     */
    function fill(next) {
        const { metric } = next;
        asUiInput(nameInput).value = metric === null ? "" : metricLabel(metric);
        asUiInput(askSwitch).checked = metric === null || metric.askWho;
        second.set(metric?.second ?? "none", metric?.secondLabel ?? "");
        third.set(metric?.third ?? "none", metric?.thirdLabel ?? "");
        setVisible(deleteButton, metric !== null);
        deleteButton.toggleAttribute("disabled", metricsFor(ctx.getSettings(), next.sport).length <= 1);
    }

    /**
     * @param {FormTarget} next
     * @returns {void}
     */
    function open(next) {
        target = next;
        fill(next);
        dialog.setAttribute("header-text", next.metric === null ? t("metrics.form.newTitle") : t("metrics.form.title"));
        openDialog(dialog);
    }

    /**
     * Grava o tipo de lance (novo ou editado). Nome vazio, repetido ou limite atingido avisa e não grava.
     * @returns {void}
     */
    function save() {
        const { sport, metric } = target;
        const settings = ctx.getSettings();
        const list = metricsFor(settings, sport);
        const values = readForm();
        if (values.name === "") {
            ctx.showToast(t("metrics.form.nameRequired"));
            return;
        }
        if (isNameTaken(list, values.name, metric?.id)) {
            ctx.showToast(t("metrics.form.nameTaken"));
            return;
        }
        if (metric === null && list.length >= MAX_METRICS_PER_SPORT) {
            ctx.showToast(t("metrics.limit", MAX_METRICS_PER_SPORT));
            return;
        }
        const updated = buildMetric(metric, values);
        const next = metric === null ? [...list, updated] : list.map((item) => (item.id === metric.id ? updated : item));
        ctx.updateSettings({ metrics: withMetrics(settings, sport, next) });
        closeDialog(dialog);
    }

    /**
     * Exclui o tipo de lance. Os lances já anotados continuam no histórico.
     * @returns {void}
     */
    function remove() {
        const { sport, metric } = target;
        const settings = ctx.getSettings();
        if (metric === null) {
            return;
        }
        const list = metricsFor(settings, sport).filter((item) => item.id !== metric.id);
        if (list.length === 0) {
            ctx.showToast(t("metrics.minOne"));
            return;
        }
        ctx.updateSettings({ metrics: withMetrics(settings, sport, list) });
        closeDialog(dialog);
    }

    saveButton.addEventListener("click", save);
    deleteButton.addEventListener("click", remove);
    cancelButton.addEventListener("click", () => closeDialog(dialog));
    return { element: dialog, open };
}

/**
 * Diálogo "Lances de <esporte>": lista com ↑ e ↓, editar, + Novo lance e Restaurar padrão.
 * @param {AppContext} ctx
 * @param {ConfirmDialog} confirm
 * @returns {{ element: HTMLElement, open: (sport: Sport) => void }}
 */
export function createMetricsEditorDialog(ctx, confirm) {
    /** @type {Sport} */
    let sport = "generic";
    const form = createMetricForm(ctx);
    const list = h("div", { class: "metric-list" });
    const limitNote = h("p", { class: "card-note" }, [t("metrics.limit", MAX_METRICS_PER_SPORT)]);
    const newButton = h("ui5-button", { icon: "add" }, [t("metrics.new")]);
    const restoreButton = h("ui5-button", { design: "Transparent" }, [t("metrics.restore")]);
    const closeButton = h("ui5-button", { design: "Transparent" }, [t("replays.close")]);
    const body = h("div", { class: "match-dialog-body" }, [
        h("p", { class: "card-note" }, [t("metrics.help")]),
        list,
        limitNote,
        h("div", { class: "action-row" }, [newButton, restoreButton])
    ]);
    const footer = h("div", { slot: "footer", class: "dialog-footer" }, [closeButton]);
    const dialog = h("ui5-dialog", { class: "match-dialog metrics-dialog" }, [body, footer]);
    const host = h("div", { class: "dialog-host" }, [dialog, form.element]);

    /**
     * Ordem mudou: troca o tipo de posição e grava a lista do esporte.
     * @param {number} index
     * @param {number} delta -1 sobe, 1 desce
     * @returns {void}
     */
    function moveMetric(index, delta) {
        const settings = ctx.getSettings();
        const next = [...metricsFor(settings, sport)];
        const destination = index + delta;
        if (destination < 0 || destination >= next.length) {
            return;
        }
        const [moved] = next.splice(index, 1);
        next.splice(destination, 0, moved);
        ctx.updateSettings({ metrics: withMetrics(settings, sport, next) });
    }

    /**
     * @param {MetricDef} metric
     * @param {number} index
     * @param {number} total
     * @returns {HTMLElement}
     */
    function createMetricRow(metric, index, total) {
        const label = metricLabel(metric);
        const actions = [
            iconButton("navigation-up-arrow", t("metrics.moveUp", label), index === 0, () => moveMetric(index, -1)),
            iconButton("navigation-down-arrow", t("metrics.moveDown", label), index === total - 1, () => moveMetric(index, 1)),
            iconButton("edit", t("metrics.edit", label), false, () => form.open({ sport, metric }))
        ];
        return h("div", { class: "metric-row" }, [
            h("div", { class: "metric-text" }, [
                h("span", { class: "setting-label" }, [label]),
                h("span", { class: "setting-help" }, [describeMetric(metric)])
            ]),
            h("div", { class: "metric-actions" }, actions)
        ]);
    }

    /**
     * @returns {void}
     */
    function render() {
        const metrics = metricsFor(ctx.getSettings(), sport);
        list.replaceChildren(...metrics.map((metric, index) => createMetricRow(metric, index, metrics.length)));
        const full = metrics.length >= MAX_METRICS_PER_SPORT;
        newButton.toggleAttribute("disabled", full);
        setVisible(limitNote, full);
    }

    /**
     * @returns {void}
     */
    function askRestore() {
        confirm.open({
            title: t("metrics.restoreTitle"),
            text: t("metrics.restoreText", sportLabel(sport)),
            confirmText: t("metrics.restoreConfirm"),
            negative: true,
            onConfirm: restoreDefaults
        });
    }

    /**
     * Volta a lista do esporte aos padrões; os lances já anotados não mudam.
     * @returns {void}
     */
    function restoreDefaults() {
        const settings = ctx.getSettings();
        const defaults = DEFAULT_METRICS[sport].map((metric) => ({ ...metric }));
        ctx.updateSettings({ metrics: withMetrics(settings, sport, defaults) });
        ctx.showToast(t("metrics.restored"));
    }

    /**
     * @param {Sport} nextSport
     * @returns {void}
     */
    function open(nextSport) {
        sport = nextSport;
        dialog.setAttribute("header-text", t("metrics.title", sportLabel(nextSport)));
        render();
        openDialog(dialog);
    }

    newButton.addEventListener("click", () => form.open({ sport, metric: null }));
    restoreButton.addEventListener("click", askRestore);
    closeButton.addEventListener("click", () => closeDialog(dialog));
    ctx.events.addEventListener("settings-changed", () => {
        if (dialog.hasAttribute("open")) {
            render();
        }
    });
    return { element: host, open };
}
