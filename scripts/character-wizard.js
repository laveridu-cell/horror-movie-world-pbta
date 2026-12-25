import { labels, statKeys } from "../data/sheet-config.js";
import { applySelection, current, load } from "./archetypes.js";
import { canEdit, renderTemplate } from "./resources.js";

export function render(actor) {
  const previous = actor && current(actor);
  const choices = load().map(type => ({
    ...type,
    selected: previous?.id === type.id,
    reduction: previous && (type.healthMax < previous.healthMax || type.fearMax < previous.fearMax),
    sets: type.statSets.map(values => statKeys.map((key, i) => ({
      label: labels.Stats[key],
      value: values[i] > 0 ? `+${values[i]}` : values[i]
    })))
  }));
  return renderTemplate("character-wizard.hbs", { choices, previous, labels });
}

function bindChoices(dialog) {
  const root = dialog.element.querySelector(".hmw-wizard");
  const select = root.querySelector("select");
  const apply = dialog.element.querySelector('button[data-action="apply"]');
  function refresh() {
    for (const group of root.querySelectorAll("[data-archetype]")) {
      group.hidden = group.dataset.archetype !== select.value;
      for (const radio of group.querySelectorAll("input")) {
        radio.disabled = group.hidden;
        radio.checked = false;
      }
    }
    apply.disabled = true;
    dialog.setPosition({ height: "auto" });
  }
  root.onchange = event => {
    if (event.target === select) refresh();
    else apply.disabled = !root.querySelector("input:checked:not(:disabled)");
  };
  refresh();
}

export async function choose(actor) {
  if (!canEdit(actor)) return;
  const text = labels.CharacterWizard;
  const content = document.createElement("div");
  content.innerHTML = await render(actor);
  const result = await foundry.applications.api.DialogV2.wait({
    window: { title: text.Title },
    position: { width: 580 },
    modal: true,
    rejectClose: false,
    content,
    render: (_event, dialog) => bindChoices(dialog),
    buttons: [
      {
        action: "apply", label: text.Apply, default: true,
        callback: (_event, button) => {
          const selected = button.form.querySelector(".hmw-wizard input:checked:not(:disabled)");
          if (!selected) return null;
          return { id: selected.closest("[data-archetype]").dataset.archetype, index: Number(selected.value) };
        }
      },
      { action: "cancel", label: text.Cancel }
    ]
  });
  if (result?.id) return applySelection(actor, result.id, result.index);
}
