import { labels } from "../data/sheet-config.js";
import { current, load as archetypes } from "./archetypes.js";
import { isValid, load, loadSpecial, selection } from "./archetype-mechanics.js";
import { ensureMoves } from "./moves.js";
import { canEdit, MODULE_ID, renderTemplate } from "./resources.js";

const text = labels.MoveChoice;

export async function save(actor, id, choice) {
  if (!canEdit(actor) || actor.isToken || !isValid(id, choice)) return;
  if (current(actor)?.id !== id) return ui.notifications.warn(text.Stale);
  const { picked, borrowed = "", era = "" } = choice;
  await actor.update({ [`flags.${MODULE_ID}.choices.${id}`]: { picked, borrowed, era } });
  await ensureMoves(actor);
}

function context(actor, type) {
  const special = loadSpecial();
  const moves = special[type.id].moves;
  const previous = selection(actor, type.id);
  const saved = isValid(type.id, previous) ? previous : {};
  const source = moves.find(move => move.borrow);
  return {
    text,
    instruction: moves.some(move => move.required) ? text.PickOne : text.PickTwo,
    moves: moves.map(move => ({
      ...move, checked: move.required || saved.picked?.includes(move.id),
      stat: labels.Stats[move.rollType],
      outcomes: Object.entries(move.results ?? {}).map(([key, result]) => ({
        label: labels.Chat[key], result
      }))
    })),
    source: source?.id,
    borrowed: archetypes().filter(entry => source?.borrow.includes(entry.id)).map(entry => ({
      name: entry.name,
      moves: special[entry.id].moves.map(move => ({ ...move, selected: saved.borrowed === move.id }))
    })),
    eras: load().eras.map(era => ({ ...era, selected: saved.era === era.id }))
  };
}

function readChoice(root) {
  const picked = [...root.querySelectorAll('input[name="own"]:checked')].map(input => input.value);
  const source = root.querySelector("[data-source]");
  const borrow = source && picked.includes(source.dataset.source);
  return {
    picked,
    borrowed: borrow ? source.querySelector("select").value : "",
    era: root.querySelector('select[name="era"]').value
  };
}

function bind(dialog, id) {
  const root = dialog.element.querySelector(".hmw-move-choice");
  const apply = dialog.element.querySelector('button[data-action="apply"]');
  const source = root.querySelector("[data-source]");
  function refresh() {
    const choice = readChoice(root);
    for (const input of root.querySelectorAll('input[name="own"]')) {
      input.disabled = input.hasAttribute("data-required") || (!input.checked && choice.picked.length >= 2);
    }
    if (source) source.hidden = !choice.picked.includes(source.dataset.source);
    for (const select of root.querySelectorAll("select")) {
      select.nextElementSibling.textContent = select.selectedOptions[0]?.dataset.hint ?? "";
    }
    apply.disabled = !isValid(id, choice);
    dialog.setPosition({ height: "auto" });
  }
  root.addEventListener("toggle", () => dialog.setPosition({ height: "auto" }), true);
  root.onchange = refresh;
  refresh();
}

export async function chooseMoves(actor) {
  const type = current(actor);
  if (!type || !canEdit(actor) || actor.isToken) return;
  const content = document.createElement("div");
  content.innerHTML = await renderTemplate("move-choice.hbs", context(actor, type));
  const result = await foundry.applications.api.DialogV2.wait({
    window: { title: `${text.Title} · ${type.name}` },
    position: { width: 540 },
    modal: true, rejectClose: false, content,
    render: (_event, dialog) => bind(dialog, type.id),
    buttons: [
      {
        action: "apply", label: text.Apply, default: true,
        callback: (_event, button) => readChoice(button.form.querySelector(".hmw-move-choice"))
      },
      { action: "cancel", label: text.Cancel }
    ]
  });
  if (result?.picked) await save(actor, type.id, result);
}
