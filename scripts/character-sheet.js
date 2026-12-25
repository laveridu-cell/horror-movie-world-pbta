import { labels, slots, statKeys } from "../data/sheet-config.js";
import { current } from "./archetypes.js";
import { choose } from "./character-wizard.js";
import { canEdit, isCharacter, renderTemplate } from "./resources.js";
import { ensureMoves, reportGrantError } from "./moves.js";
import { bindSheetRolls } from "./rolls.js";
import { marks, tracks } from "./tracks.js";

function changeResource(actor, key, slot, value) {
  if (!canEdit(actor)) return;
  if (key === "hmwSympathy") {
    if (!Number.isSafeInteger(value) || value < 0) return;
    return actor.update({ "system.attributes.hmwSympathy.value": value });
  }

  if (typeof value !== "boolean") return;
  if (key === "hmwInjuries") {
    if (!statKeys.includes(slot)) return;
  } else {
    const track = tracks.find(track => track.key === key);
    if (!track || !slots.includes(slot) || slot > track.limit(current(actor))) return;
  }
  return actor.update({ [`system.attributes.${key}.options.${slot}.value`]: value });
}

function sheetContext(actor, editable) {
  const type = current(actor);
  const attrs = actor.system.attributes;
  return {
    labels, editable, type,
    sympathy: attrs.hmwSympathy.value,
    tracks: tracks.map(track => {
      const limit = track.limit(type);
      const values = marks(actor, track.key);
      return {
        key: track.key, hint: track.hint, label: attrs[track.key].label,
        slots: slots.map((slot, index) => ({
          slot, locked: slot > limit, checked: slot <= limit && values[index]
        }))
      };
    }),
    injuries: statKeys.map(key => ({
      key, stat: labels.Stats[key], label: labels.Injury[key],
      checked: attrs.hmwInjuries.options[key].value
    }))
  };
}

function reportError(error) {
  console.error(labels.SaveError, error);
  ui.notifications.error(labels.SaveError);
}

function bindResources(panel, app) {
  const { actor } = app;
  panel.addEventListener("change", async event => {
    event.stopPropagation();
    const input = event.target;
    if (input.disabled || !app.isEditable || !canEdit(actor)) return;
    const { key, slot } = input.dataset;
    const value = input.type === "number" ? input.valueAsNumber : input.checked;
    if (key === "hmwSympathy" && (!Number.isSafeInteger(value) || value < 0)) {
      input.value = actor.system.attributes.hmwSympathy.value;
      ui.notifications.warn(labels.InvalidSympathy);
      return;
    }
    try {
      await changeResource(actor, key, key === "hmwInjuries" ? slot : Number(slot), value);
    } catch (error) {
      app.render(false);
      reportError(error);
    }
  });
  panel.querySelector('input[type="number"]').addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    event.currentTarget.blur();
  });
}

// Настройки hide* в PbtA меняют весь мир. Здесь меняется только разметка
// текущего листа. Кнопки и поля поправок сохраняют обработчики системы.
function configureRollControls(wrapper) {
  const panel = wrapper.querySelector('[data-tab="moves"] .sheet-resources');
  if (!panel) return;
  for (const cell of panel.querySelectorAll(":scope > :is(.cell--hold, .cell--roll-formula, .cell--roll-mode)")) {
    cell.remove();
  }
  if (!panel.childElementCount) return panel.remove();
  for (const key of ["forward", "ongoing"]) {
    const title = panel.querySelector(`.cell--${key} > .cell__title`);
    if (!title) continue;
    title.textContent = labels.Moves[key];
    title.title = labels.Moves[key + "Hint"];
  }
}

const renders = new WeakMap();

// В PbtA 1.2.2 штатный лист — AppV1. Хук получает jQuery-объект с формой.
export async function renderCharacterSheet(app, html) {
  const { actor } = app;
  const nativeSheet = game.pbta?.applications?.actor?.PbtaActorSheet;
  if (!isCharacter(actor) || (nativeSheet && app.constructor !== nativeSheet)) return;
  const element = html.querySelector ? html : html[0];
  const wrapper = element?.querySelector(".sheet-wrapper");
  const playbook = wrapper?.querySelector(".sheet-playbook");
  const stats = wrapper?.querySelector(".sheet-attributes");
  if (!playbook || !stats) return;

  const renderId = Symbol();
  renders.set(app, renderId);
  const editable = canEdit(actor) && app.isEditable;
  configureRollControls(wrapper);
  bindSheetRolls(wrapper, app);
  if (editable) ensureMoves(actor).catch(reportGrantError);
  const context = sheetContext(actor, editable);
  const markup = await renderTemplate("character-resources.hbs", context);
  if (renders.get(app) !== renderId || !isCharacter(actor)) return;

  wrapper.classList.add("horror-movie-world-pbta", "hmw-character");
  wrapper.closest(".window-app")?.classList.add("horror-movie-world-pbta", "hmw-window");
  const entry = document.createElement("button");
  entry.type = "button";
  entry.className = "hmw-entry";
  entry.disabled = !editable;
  entry.textContent = context.type?.name ?? labels.CharacterWizard.Choose;
  entry.title = labels.CharacterWizard.Title;
  entry.addEventListener("click", () => {
    if (app.isEditable) choose(actor).catch(reportError);
  });

  // Оставляем штатный селектор в DOM со всеми его обработчиками. Он работает с Item UUID.
  playbook.querySelector(".hmw-entry")?.remove();
  playbook.append(entry);
  wrapper.querySelector(".hmw-resources")?.remove();
  stats.insertAdjacentHTML("afterend", markup);
  if (editable) bindResources(wrapper.querySelector(".hmw-resources"), app);
}
