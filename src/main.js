// @ts-check

import "@ui5/webcomponents/dist/Assets.js";
import "@ui5/webcomponents-fiori/dist/Assets.js";
import { setLanguage } from "@ui5/webcomponents-base/dist/config/Language.js";
import { setTheme } from "@ui5/webcomponents-base/dist/config/Theme.js";
import { registerSW } from "virtual:pwa-register";
import "./styles/app.css";
import "./styles/tags.css";
import "./styles/replays-day.css";
import "./styles/youtube.css";
import "./styles/summary.css";
import "./styles/bubble.css";
import "./styles/close-button.css";
import "./styles/publish.css";
import "./styles/shared.css";
import "./styles/team.css";
import { consumeAuthRedirect } from "./core/google-auth.js";
import { sharedFileIdFromHash } from "./core/publication.js";
import { loadSettings } from "./core/settings.js";
import { getLanguage, t } from "./i18n/i18n.js";
import { mountApp } from "./ui/app-shell.js";
import { mountSharedApp } from "./ui/shared-app.js";
import { installSafeAreaPopovers } from "./ui/safe-popovers.js";
import { applyTheme } from "./ui/theme.js";
import { createUpdateManager } from "./ui/update-manager.js";

const settings = loadSettings();
const language = getLanguage();
void setTheme(settings.theme);
applyTheme(settings.theme);
void setLanguage(language);
document.documentElement.lang = language === "pt" ? "pt-BR" : "en";
document.title = t("app.title");

const updates = createUpdateManager();
updates.setUpdater(registerSW({ immediate: true, onNeedRefresh: () => updates.onNeedRefresh() }));

installSafeAreaPopovers();

const root = document.getElementById("app");
if (root) {
    const sharedId = sharedFileIdFromHash(window.location.hash);
    if (sharedId !== null) {
        mountSharedApp(root, sharedId);
    } else {
        const auth = consumeAuthRedirect();
        mountApp(root, updates, auth);
    }
}
