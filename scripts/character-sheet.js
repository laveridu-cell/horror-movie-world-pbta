import { labels, slots, statKeys } from "../data/sheet-config.js";
import { current, defaultPortrait } from "./archetypes.js";
import { choose } from "./character-wizard.js";
import { chooseMoves } from "./move-choice.js";
import { bindDetails, renderDetails } from "./character-details.js";
import { inactive, isValid, selection, sympathyMin } from "./archetype-mechanics.js";
import { canEdit, isCharacter, MODULE_ID, renderTemplate } from "./resources.js";
import { ensureMoves, reportGrantError } from "./moves.js";
import { groups, toggle } from "./adjustments.js";
import { bindSheetRolls } from "./rolls.js";
import { marks, tracks } from "./tracks.js";

function changeResource(actor, key, slot, value) {
  if (!canEdit(actor)) return;
  if (key === "hmwSympathy") {
    if (!Number.isSafeInteger(value) || value < sympathyMin(actor)) return;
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
    adjustments: groups(actor),
    sympathyMin: sympathyMin(actor),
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
  panel.addEventListener("click", event => {
    const button = event.target.closest("button[data-adjustment]");
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    if (button.disabled || !app.isEditable || !canEdit(actor)) return;
    toggle(actor, button.dataset.adjustment).catch(reportError);
  });
  panel.addEventListener("change", async event => {
    event.stopPropagation();
    const input = event.target;
    if (input.disabled || !app.isEditable || !canEdit(actor)) return;
    const { key, slot } = input.dataset;
    const value = input.type === "number" ? input.valueAsNumber : input.checked;
    if (key === "hmwSympathy" && (!Number.isSafeInteger(value) || value < sympathyMin(actor))) {
      input.value = actor.system.attributes.hmwSympathy.value;
      ui.notifications.warn(sympathyMin(actor) < 0 ? labels.InvalidBeauty : labels.InvalidSympathy);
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

// Меняем только разметку листа HMW. Старые поля PbtA и выбранные раньше
// ходы остаются в документе вместе с пользовательскими изменениями.
function configureMoves(wrapper, app, editable) {
  const { actor } = app;
  const tab = wrapper.querySelector('[data-tab="moves"].moves');
  if (!tab) return;
  const panel = tab.querySelector(".sheet-resources");
  if (panel) {
    for (const cell of panel.querySelectorAll(":scope > :is(.cell--hold, .cell--roll-formula, .cell--roll-mode, .cell--forward, .cell--ongoing)")) {
      cell.remove();
    }
    if (!panel.childElementCount) panel.remove();
  }
  for (const row of tab.querySelectorAll(".item[data-item-id]")) {
    const id = actor.items?.get(row.dataset.itemId)?.flags?.[MODULE_ID]?.moveId;
    if (inactive(actor, id)) row.remove();
  }

  const header = tab.querySelector(".cell--character > .cell__title > div");
  const type = current(actor);
  header?.querySelector(".hmw-choose")?.remove();
  if (!header || !type || !editable || actor.isToken) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "hmw-choose";
  button.textContent = isValid(type.id, selection(actor, type.id)) ? labels.MoveChoice.Change : labels.MoveChoice.Choose;
  button.addEventListener("click", event => {
    event.stopPropagation();
    if (app.isEditable) chooseMoves(actor).catch(reportError);
  });
  header.prepend(button);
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
  configureMoves(wrapper, app, editable);
  bindSheetRolls(wrapper, app);
  if (editable) ensureMoves(actor).catch(reportGrantError);
  const context = sheetContext(actor, editable);
  const description = wrapper.querySelector('.description[data-tab="description"] > .sheet-tab');
  const [markup, details] = await Promise.all([
    renderTemplate("character-resources.hbs", context),
    description && context.type ? renderDetails(actor, editable) : null
  ]);
  if (renders.get(app) !== renderId || !isCharacter(actor)) return;

  wrapper.classList.add("horror-movie-world-pbta", "hmw-character");
  wrapper.closest(".window-app")?.classList.add("horror-movie-world-pbta", "hmw-window");
  const photo = stats.querySelector(".cell--image .profile-img");
  if (photo && (!photo.srcset || photo.classList.contains("hmw-portrait"))) {
    const portrait = defaultPortrait(actor, context.type);
    // У старых героев сохраняем исходный src для штатного редактора и формы PbtA.
    if (portrait && portrait !== actor.img) photo.srcset = portrait;
    else photo.removeAttribute("srcset");
    photo.classList.toggle("hmw-portrait", !!portrait);
  }

  const entry = document.createElement("button");
  entry.type = "button";
  entry.className = "hmw-entry";
  entry.disabled = !editable;
  entry.textContent = context.type?.name ?? labels.CharacterWizard.Choose;
  entry.title = labels.CharacterWizard.Title;
  entry.addEventListener("click", () => {
    if (!app.isEditable) return;
    choose(actor).then(saved => {
      const id = current(actor)?.id;
      if (saved && id && !isValid(id, selection(actor, id))) return chooseMoves(actor);
    }).catch(reportError);
  });

  // Оставляем штатный селектор в DOM со всеми его обработчиками. Он работает с Item UUID.
  playbook.querySelector(".hmw-entry")?.remove();
  playbook.append(entry);
  wrapper.querySelector(".hmw-resources")?.remove();
  stats.insertAdjacentHTML("beforeend", markup);
  if (editable) bindResources(wrapper.querySelector(".hmw-resources"), app);
  description?.querySelector(":scope > .hmw-details")?.remove();
  if (details) {
    description.insertAdjacentHTML("afterbegin", details);
    if (editable) bindDetails(description.firstElementChild, app, context.type.id, reportError);
  }
}
