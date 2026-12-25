import rules from "../data/rolls.json" with { type: "json" };
import { labels } from "../data/sheet-config.js";
import { canEdit, renderTemplate } from "./resources.js";
import { definition } from "./moves.js";
import { postResult } from "./chat.js";

export const load = () => structuredClone(rules);

// Травма меняет только категорию. Для следующих ходов достаточно передать ключ
// фактически использованной характеристики, а не режим выбора (ask).
export function outcome(total, actor, stat) {
  const { success, partial } = rules.rollResults;
  const base = total >= success.start ? "success" : total >= partial.start ? "partial" : "failure";
  const injured = actor.system.attributes.hmwInjuries.options[stat]?.value === true;
  const reduced = injured && base !== "failure";
  const result = reduced ? (base === "success" ? "partial" : "failure") : base;
  return { base, result, reduced };
}

function signed(value) {
  return value >= 0 ? `+${value}` : String(value);
}

async function ask(actor, item, move) {
  const text = labels.Moves;
  const stats = (move.stats ?? [move.rollType]).map(key => {
    const value = actor.system.stats[key].value;
    return { key, label: `${labels.Stats[key]} ${signed(value)}` };
  });
  const resources = [];
  for (const key of ["forward", "ongoing", "hold"]) {
    const value = actor.system.resources?.[key]?.value;
    if (value && (key !== "hold" || value > 0)) {
      resources.push({ key, value, label: `${text[key]} ${signed(value)}` });
    }
  }

  const content = document.createElement("div");
  content.innerHTML = await renderTemplate("roll-dialog.hbs", {
    text, name: item.name, fixed: move.stats ? null : stats[0].label,
    itemMod: item.system.rollMod ? signed(item.system.rollMod) : null, resources
  });
  const buttons = stats.map(({ key, label }) => ({
    action: key, label: move.stats ? label : text.Roll, default: !move.stats,
    callback: (_event, button) => {
      const fields = button.form.elements;
      const modifier = fields.namedItem("modifier").valueAsNumber;
      if (!Number.isSafeInteger(modifier)) return null;
      const selected = resources.filter(resource => fields.namedItem(resource.key).checked);
      return { stat: key, modifier, selected };
    }
  }));
  buttons.push({ action: "cancel", label: text.Cancel });
  return foundry.applications.api.DialogV2.wait({
    window: { title: text.Title }, content, buttons, modal: true, rejectClose: false
  });
}

export async function rollMove(actor, item) {
  const move = definition(item);
  if (!move?.rollType || !canEdit(actor) || item.actor !== actor) return;
  const choice = await ask(actor, item, move);
  if (!choice?.stat || !canEdit(actor) || actor.items.get(item.id) !== item) return;

  const { stat, modifier, selected } = choice;
  const value = actor.system.stats[stat].value;
  const terms = [value, item.system.rollMod ?? 0, modifier, ...selected.map(r => r.value)];
  if (!terms.every(Number.isSafeInteger)) throw new Error(labels.Moves.RollError);
  const formula = rules.rollFormula + terms
    .filter(n => n !== 0)
    .map(n => n < 0 ? ` - ${-n}` : ` + ${n}`)
    .join("");
  const roll = new foundry.dice.Roll(formula);
  await roll.evaluate();
  return postResult({
    actor, item, roll, stat, value: signed(value),
    modifiers: [
      ...(item.system.rollMod ? [`${labels.Moves.ItemModifier} ${signed(item.system.rollMod)}`] : []),
      ...(modifier ? [`${labels.Moves.Modifier} ${signed(modifier)}`] : []),
      ...selected.map(r => r.label)
    ],
    ...outcome(roll.total, actor, stat)
  });
}

const bound = new WeakSet();

// PbtA вешает обработчик непосредственно на .rollable. Перехватываем раньше
// него только проверку своего предмета. .showable и текстовые ходы идут в ItemPbta.roll.
export function bindMoveRolls(wrapper, app) {
  if (bound.has(wrapper)) return;
  bound.add(wrapper);
  wrapper.addEventListener("click", event => {
    const button = event.target.closest(".move-rollable");
    if (!button || button.dataset.show === "description") return;
    const id = button.closest(".item[data-item-id]")?.dataset.itemId;
    if (!id) return;
    const item = app.actor.items.get(id);
    if (!definition(item)?.rollType) return;

    event.preventDefault();
    event.stopPropagation();
    if (!app.isEditable) return;
    rollMove(app.actor, item).catch(error => {
      console.error(labels.Moves.RollError, error);
      ui.notifications.error(labels.Moves.RollError);
    });
  }, true);
}
