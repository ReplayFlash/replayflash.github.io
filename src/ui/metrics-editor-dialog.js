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
import { DEFAULT_METRICS, DEFAULT_ROLE_EMOJIS, MAX_METRICS_PER_SPORT, METRIC_LABEL_MAX, SECOND_ROLES, THIRD_ROLES } from "../config/constants.js";
import { metricLabel, personalName, secondTitle, sportLabel, thirdTitle } from "../core/metric-labels.js";
import { countMetricPlays, deleteMetricPlays, reassignMetricPlays } from "../core/play-edits.js";
import { metricsFor, newId, normalizeEmoji, sameName } from "../core/settings.js";
import { t } from "../i18n/i18n.js";
import { asUiInput, emit, h, setVisible } from "./dom.js";
import { createHelpButton } from "./help-button.js";
import { createPlayReassignDialog } from "./play-reassign-dialog.js";
import { closeDialog, createSelect, fieldBlock, openDialog, settingRow } from "./settings-controls.js";

/** @typedef {import("../core/settings.js").MetricDef} MetricDef */
/** @typedef {import("../core/settings.js").SecondRole} SecondRole */
/** @typedef {import("../core/settings.js").Settings} Settings */
/** @typedef {import("../core/settings.js").Sport} Sport */
/** @typedef {import("../core/settings.js").ThirdRole} ThirdRole */
/** @typedef {import("./app-context.js").AppContext} AppContext */
/** @typedef {import("./confirm-dialog.js").ConfirmDialog} ConfirmDialog */
/** @typedef {import("./play-reassign-dialog.js").ReassignChoice} ReassignChoice */
/** @typedef {{ sport: Sport, metric: MetricDef | null }} FormTarget */
/**
 * @typedef {{ name: string, emoji: string, askWho: boolean, second: SecondRole, secondLabel: string, secondEmoji: string, third: ThirdRole, thirdLabel: string, thirdEmoji: string }} FormValues
 */
/**
 * Campo de papel (2ª ou 3ª pessoa): rótulo, opções do papel, prefixo do título padrão do papel (ex.: "tag.second.title",
 * usado como nome padrão do campo), rótulo e placeholder do campo de nome. emojiNote: papel sem campo de figurinha (a nota
 * aparece no lugar) ou null quando todos os papéis têm campo.
 * @template {string} R
 * @typedef {{ label: string, help: string, roles: readonly R[], optionKey: string, titlePrefix: "tag.second.title" | "tag.third.title", nameLabel: string, placeholder: string, emojiNote: { role: R, text: string } | null }} RoleFieldConfig
 */
/**
 * @template {string} R
 * @typedef {{ elements: HTMLElement[], set: (role: R, name: string, emoji: string) => void, read: () => { role: R, name: string, emoji: string } }} RolePicker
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
    return list.some((item) => item.id !== ignoreId && sameName(metricLabel(item), name));
}

/**
 * Monta o tipo de lance. Se o nome continua igual ao padrão mostrado, mantém o padrão (label ""); senão grava o nome.
 * Nome de papel que é o padrão (ou vazio) grava ""; papel "none" também grava "".
 * @param {MetricDef | null} metric null para um lance novo
 * @param {FormValues} values
 * @returns {MetricDef}
 */
function buildMetric(metric, values) {
    const keepsDefault = metric !== null && values.name === metricLabel(metric);
    return {
        id: metric?.id ?? newId("m"),
        label: metric !== null && keepsDefault ? metric.label : values.name,
        emoji: values.emoji,
        askWho: values.askWho,
        second: values.second,
        secondLabel: personalName(values.second, values.secondLabel, "tag.second.title"),
        secondEmoji: values.secondEmoji,
        third: values.third,
        thirdLabel: personalName(values.third, values.thirdLabel, "tag.third.title"),
        thirdEmoji: values.thirdEmoji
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
 * Nome padrão do campo para o papel: o título traduzido (ex.: "Assistências"); "" para "none" e "custom".
 * @template {string} R
 * @param {RoleFieldConfig<R>} config
 * @param {R} role
 * @returns {string}
 */
function defaultNameOf(config, role) {
    return role === "none" || role === "custom" ? "" : t(`${config.titlePrefix}.${role}`);
}

/**
 * Figurinha padrão de um papel ("" quando o papel não tem).
 * @param {string} role
 * @returns {string}
 */
function defaultEmojiOf(role) {
    return DEFAULT_ROLE_EMOJIS[role] ?? "";
}

/**
 * Papel de uma pessoa do lance (2ª ou 3ª): select e, com papel diferente de "none", nome e figurinha lado a lado com a
 * ajuda embaixo. O nome vem preenchido com o padrão do papel; se ainda é o padrão (ou vazio) ao trocar o papel, acompanha
 * o papel novo. A figurinha segue a mesma regra: padrão do papel anterior ou vazia troca para a do papel novo.
 * @template {string} R
 * @param {RoleFieldConfig<R>} config
 * @returns {RolePicker<R>}
 */
function createRolePicker(config) {
    /** @type {R} */
    let role = config.roles[0];
    const nameInput = h("ui5-input", { maxlength: METRIC_LABEL_MAX, placeholder: config.placeholder, "accessible-name": config.nameLabel });
    const emojiInput = h("ui5-input", { maxlength: 16, "accessible-name": t("metrics.form.emoji") });
    const emojiBlock = fieldBlock(t("metrics.form.emoji"), emojiInput);
    const helpNote = h("p", { class: "card-note metric-emoji-help" }, [t("metrics.form.roleEmojiHelp")]);
    const savedNote = h("p", { class: "card-note metric-emoji-help" }, [config.emojiNote?.text ?? ""]);
    const detail = h("div", {}, [
        h("div", { class: "metric-name-row" }, [fieldBlock(config.nameLabel, nameInput), emojiBlock]),
        helpNote,
        savedNote
    ]);

    /**
     * Papel que não tem campo de figurinha no editor (a nota aparece no lugar).
     * @param {R} current
     * @returns {boolean}
     */
    function hasNoEmojiField(current) {
        return config.emojiNote !== null && config.emojiNote.role === current;
    }

    /**
     * Figurinha gravada para o papel atual: "" com "none"; padrão do papel quando não há campo; senão o que foi digitado.
     * @returns {string}
     */
    function readEmoji() {
        if (role === "none") {
            return "";
        }
        return hasNoEmojiField(role) ? defaultEmojiOf(role) : normalizeEmoji(String(asUiInput(emojiInput).value), "");
    }

    /**
     * Mostra o bloco do papel (some com "none") e, conforme o papel, o campo de figurinha ou a nota.
     * @returns {void}
     */
    function showParts() {
        const noEmoji = hasNoEmojiField(role);
        setVisible(detail, role !== "none");
        setVisible(emojiBlock, !noEmoji);
        setVisible(helpNote, !noEmoji);
        setVisible(savedNote, noEmoji);
    }

    /**
     * @param {R} next
     * @returns {void}
     */
    function syncDefaultName(next) {
        const current = String(asUiInput(nameInput).value).trim();
        if (current === "" || current === defaultNameOf(config, role)) {
            asUiInput(nameInput).value = defaultNameOf(config, next);
        }
    }

    /**
     * @param {R} next
     * @returns {void}
     */
    function syncDefaultEmoji(next) {
        const current = String(asUiInput(emojiInput).value).trim();
        if (current === "" || current === defaultEmojiOf(role)) {
            asUiInput(emojiInput).value = defaultEmojiOf(next);
        }
    }

    const select = createSelect(config.label, config.roles.map((value) => ({ value, text: t(`${config.optionKey}.${value}`) })), (value) => {
        const next = config.roles.find((candidate) => candidate === value) ?? config.roles[0];
        syncDefaultName(next);
        syncDefaultEmoji(next);
        role = next;
        showParts();
    });
    return {
        elements: [fieldBlock(config.label, select, config.help), detail],
        set(next, name, emoji) {
            role = next;
            select.setAttribute("value", next);
            asUiInput(nameInput).value = name || defaultNameOf(config, next);
            asUiInput(emojiInput).value = emoji;
            showParts();
        },
        read: () => ({
            role,
            name: String(asUiInput(nameInput).value).trim(),
            emoji: readEmoji()
        })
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
    const emojiInput = h("ui5-input", { maxlength: 16, placeholder: "⚽", "accessible-name": t("metrics.form.emoji") });
    const askSwitch = h("ui5-switch", { "accessible-name": t("metrics.form.askWho") });
    const second = createRolePicker({
        label: t("metrics.form.second"),
        help: t("metrics.form.secondHelp"),
        roles: SECOND_ROLES,
        optionKey: "tag.secondRole",
        titlePrefix: "tag.second.title",
        nameLabel: t("metrics.form.name"),
        placeholder: t("metrics.form.customPlaceholder"),
        emojiNote: null
    });
    const third = createRolePicker({
        label: t("metrics.third"),
        help: "",
        roles: THIRD_ROLES,
        optionKey: "tag.thirdRole",
        titlePrefix: "tag.third.title",
        nameLabel: t("metrics.form.name"),
        placeholder: "",
        emojiNote: { role: "saved", text: t("metrics.form.savedEmojiNote") }
    });
    const deleteButton = h("ui5-button", { design: "Negative", icon: "delete" }, [t("metrics.form.delete")]);
    const cancelButton = h("ui5-button", { design: "Transparent" }, [t("replays.cancel")]);
    const saveButton = h("ui5-button", { design: "Emphasized" }, [t("dialog.save")]);
    const body = h("div", { class: "match-dialog-body" }, [
        h("div", { class: "metric-name-row" }, [
            fieldBlock(t("metrics.form.name"), nameInput),
            fieldBlock(t("metrics.form.emoji"), emojiInput)
        ]),
        h("p", { class: "card-note metric-emoji-help" }, [t("metrics.form.emojiHelp")]),
        settingRow(t("metrics.form.askWho"), [askSwitch], t("metrics.form.askWhoHelp")),
        ...second.elements,
        ...third.elements,
        h("div", { class: "danger-zone" }, [deleteButton])
    ]);
    const footer = h("div", { slot: "footer", class: "dialog-footer" }, [cancelButton, saveButton]);
    const dialog = h("ui5-dialog", { class: "match-dialog metric-form-dialog" }, [body, footer]);
    const reassign = createPlayReassignDialog();

    /**
     * @returns {FormValues}
     */
    function readForm() {
        const secondPick = second.read();
        const thirdPick = third.read();
        return {
            name: String(asUiInput(nameInput).value).trim(),
            emoji: normalizeEmoji(String(asUiInput(emojiInput).value), ""),
            askWho: asUiInput(askSwitch).checked,
            second: secondPick.role,
            secondLabel: secondPick.name,
            secondEmoji: secondPick.emoji,
            third: thirdPick.role,
            thirdLabel: thirdPick.name,
            thirdEmoji: thirdPick.emoji
        };
    }

    /**
     * @param {FormTarget} next
     * @returns {void}
     */
    function fill(next) {
        const { metric } = next;
        asUiInput(nameInput).value = metric === null ? "" : metricLabel(metric);
        asUiInput(emojiInput).value = metric?.emoji ?? "";
        asUiInput(askSwitch).checked = metric === null || metric.askWho;
        second.set(metric?.second ?? "none", metric?.secondLabel ?? "", metric?.secondEmoji ?? "");
        third.set(metric?.third ?? "none", metric?.thirdLabel ?? "", metric?.thirdEmoji ?? "");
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
     * Tira o tipo da lista do esporte e fecha o formulário.
     * @param {Sport} sport
     * @param {string} metricId
     * @returns {void}
     */
    function dropMetric(sport, metricId) {
        const settings = ctx.getSettings();
        const list = metricsFor(settings, sport).filter((item) => item.id !== metricId);
        ctx.updateSettings({ metrics: withMetrics(settings, sport, list) });
        closeDialog(dialog);
    }

    /**
     * Pergunta o que fazer com os lances do tipo: mudar para outro tipo do esporte ou apagar.
     * @param {number} count
     * @param {MetricDef} metric
     * @param {MetricDef[]} others
     * @returns {Promise<ReassignChoice | null>}
     */
    function askPlays(count, metric, others) {
        const name = metricLabel(metric);
        return reassign.ask({
            title: t("reassign.metricTitle"),
            message: count === 1 ? t("reassign.textOne", name) : t("reassign.textMany", count, name),
            options: others.map((item) => ({ value: item.id, label: metricLabel(item) })),
            reassignLabel: t("reassign.moveAndDelete"),
            deleteLabel: t("reassign.deleteAll")
        });
    }

    /**
     * Exclui o tipo de lance. Sem lances, segue direto. Com lances, pergunta: mudar para outro tipo, apagar os lances
     * ou cancelar (nada muda).
     * @returns {Promise<void>}
     */
    async function remove() {
        const { sport, metric } = target;
        if (metric === null) {
            return;
        }
        const others = metricsFor(ctx.getSettings(), sport).filter((item) => item.id !== metric.id);
        if (others.length === 0) {
            ctx.showToast(t("metrics.minOne"));
            return;
        }
        const count = await countMetricPlays(sport, metric.id);
        if (count === 0) {
            dropMetric(sport, metric.id);
            return;
        }
        const choice = await askPlays(count, metric, others);
        if (choice === null) {
            return;
        }
        const destination = choice.action === "reassign" ? others.find((item) => item.id === choice.to) : undefined;
        if (choice.action === "reassign" && destination === undefined) {
            ctx.showToast(t("metrics.reassignMissing"));
            return;
        }
        const moved = destination === undefined
            ? await deleteMetricPlays(sport, metric.id)
            : await reassignMetricPlays(sport, metric.id, destination);
        dropMetric(sport, metric.id);
        emit(ctx.events, "plays-changed", null);
        ctx.showToast(destination === undefined ? t("metrics.deletedErased", moved) : t("metrics.deletedMoved", moved, metricLabel(destination)));
    }

    saveButton.addEventListener("click", save);
    deleteButton.addEventListener("click", () => void remove());
    cancelButton.addEventListener("click", () => closeDialog(dialog));
    return { element: h("div", {}, [dialog, reassign.element]), open };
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
    const helpButton = createHelpButton("metrics");
    helpButton.addEventListener("click", () => closeDialog(dialog));
    const footer = h("div", { slot: "footer", class: "dialog-footer" }, [helpButton, closeButton]);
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
