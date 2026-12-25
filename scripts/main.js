import * as api from "./api.js";
import { isActive, MODULE_ID } from "./resources.js";
import { configurePbta, prepareConfig } from "./sheet-config.js";
import { renderCharacterSheet } from "./character-sheet.js";

Hooks.once("init", () => {
  if (isActive()) game.modules.get(MODULE_ID).api ??= api;
});

Hooks.once("setup", prepareConfig);
Hooks.once("pbtaSheetConfig", configurePbta);
Hooks.on("renderPbtaActorSheet", renderCharacterSheet);
