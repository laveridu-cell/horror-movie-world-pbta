import * as api from "./api.js";
import { MODULE_ID } from "./resources.js";

Hooks.once("init", () => {
  if (game.system.id !== "pbta") return;

  const module = game.modules.get(MODULE_ID);
  if (module?.active) module.api ??= api;
});
