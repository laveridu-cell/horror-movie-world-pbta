import { sheetConfig, labels } from "../data/sheet-config.js";
import { isActive } from "./resources.js";

export function load() {
  return structuredClone(sheetConfig);
}

// PbtA 1.2.2 читает TOML в i18nInit, затем применяет шаблоны при ready.
// На клиенте игрока pbtaSheetConfig не вызывается, поэтому нужен и setup.
export function prepareConfig() {
  if (!isActive()) return;
  const config = load();
  const previous = game.pbta.sheetConfig?.actorTypes;
  config.actorTypes = {
    ...previous,
    character: config.actorTypes.character,
    npc: { ...(previous?.npc ?? config.actorTypes.npc), label: labels.Npc }
  };
  game.pbta.sheetConfig = config;
}

export function configurePbta() {
  if (!isActive()) return;
  prepareConfig();
  if (!game.user.isGM) return;

  // Система сама сохраняет overridden рядом с исходным TOML и обслуживает откат.
  game.settings.set("pbta", "sheetConfigOverride", true).catch(error => {
    console.error(labels.ConfigError, error);
    ui.notifications.error(labels.ConfigError);
  });
}
