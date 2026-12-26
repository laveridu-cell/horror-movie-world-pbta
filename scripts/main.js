import { renderResult } from "./chat.js";
import { prepareSpend } from "./chat-actions.js";
import * as api from "./api.js";
import { isActive, MODULE_ID } from "./resources.js";
import { configurePbta, prepareConfig } from "./sheet-config.js";
import { prepareMoves, onMovesRequest } from "./moves.js";
import { renderCharacterSheet } from "./character-sheet.js";
import { renderThreatSheet } from "./threats.js";

Hooks.once("init", () => {
  if (isActive()) game.modules.get(MODULE_ID).api ??= api;
});

Hooks.once("setup", prepareConfig);
Hooks.once("pbtaSheetConfig", configurePbta);
Hooks.on("preCreateActor", prepareMoves);
Hooks.on("updateActor", onMovesRequest);
Hooks.on("renderPbtaActorSheet", renderCharacterSheet);
Hooks.on("renderPbtaActorNpcSheet", renderThreatSheet);
Hooks.on("preCreateChatMessage", prepareSpend);
Hooks.on("renderChatMessageHTML", renderResult);
