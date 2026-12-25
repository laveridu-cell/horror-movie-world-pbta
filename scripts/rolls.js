import rules from "../data/rolls.json" with { type: "json" };
import { labels, statKeys } from "../data/sheet-config.js";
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

async function ask(actor, item, keys, prompt) {
  const text = labels.Moves;
  const resources = [];
  for (const key of ["forward", "ongoing"]) {
    const value = actor.system.resources?.[key]?.value;
    if (!value) continue;
    const label = value < 0 ? text[key + "Penalty"] : text[key];
    resources.push({ key, value, label: `${label} ${signed(value)}` });
  }
  const fixed = keys.length === 1;
  if (fixed && !prompt && !resources.length) {
    return { stat: keys[0], modifier: 0, selected: [] };
  }
  const stats = keys.map(key => {
    const value = actor.system.stats[key].value;
    return { key, label: `${labels.Stats[key]} ${signed(value)}` };
  });

  const content = document.createElement("div");
  content.innerHTML = await renderTemplate("roll-dialog.hbs", {
    text, name: item?.name, fixed: fixed ? stats[0].label : null,
    itemMod: item?.system.rollMod ? signed(item.system.rollMod) : null, resources
  });
  const buttons = stats.map(({ key, label }) => ({
    action: key, label: fixed ? text.Roll : label, default: fixed,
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
    window: { title: text.Title }, position: { width: 400 },
    content, buttons, modal: true, rejectClose: false
  });
}

function moveTarget(actor, item) {
  const move = definition(item);
  if (!move?.rollType || item.actor !== actor) return;
  return { keys: move.stats ?? [move.rollType], item };
}

export async function rollMove(actor, item, { prompt = true } = {}) {
  const target = moveTarget(actor, item);
  if (target) return check(actor, target, prompt);
}

// HMW, с. 24 и 27. Любая проверка характеристики использует 2d6.
// Сохранённые в PbtA формула, режим броска и Hold не участвуют.
async function check(actor, { keys, item }, prompt) {
  if (!canEdit(actor)) return;
  const choice = await ask(actor, item, keys, prompt);
  if (!keys.includes(choice?.stat) || !canEdit(actor)) return;
  if (item && actor.items.get(item.id) !== item) return;

  const { stat, modifier, selected } = choice;
  const value = actor.system.stats[stat].value;
  const itemMod = item?.system.rollMod ?? 0;
  const terms = [value, itemMod, modifier, ...selected.map(r => r.value)];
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
      ...(itemMod ? [`${labels.Moves.ItemModifier} ${signed(itemMod)}`] : []),
      ...(modifier ? [`${labels.Moves.Modifier} ${signed(modifier)}`] : []),
      ...selected.map(r => r.label)
    ],
    ...outcome(roll.total, actor, stat)
  });
}

const bound = new WeakSet();
const selectors = ".move-rollable, .stat-rollable.rollable";

function rollTarget(actor, button) {
  if (button.dataset.show === "description") return;
  if (button.classList.contains("stat-rollable")) {
    const stat = button.closest(".stat[data-stat]")?.dataset.stat;
    if (statKeys.includes(stat)) return { keys: [stat] };
    return;
  }
  const id = button.closest(".item[data-item-id]")?.dataset.itemId;
  if (!id) return;
  return moveTarget(actor, actor.items.get(id));
}

// Используем штатные кнопки. Описания, текстовые и пользовательские ходы
// по-прежнему обрабатывает PbtA.
export function bindSheetRolls(wrapper, app) {
  for (const button of wrapper.querySelectorAll(selectors)) {
    if (app.isEditable && !button.title && rollTarget(app.actor, button)) button.title = labels.Moves.RollHint;
  }
  if (bound.has(wrapper)) return;
  bound.add(wrapper);
  wrapper.addEventListener("click", event => {
    const button = event.target.closest(selectors);
    const target = button && rollTarget(app.actor, button);
    if (!target) return;

    event.preventDefault();
    event.stopPropagation();
    if (!app.isEditable) return;
    check(app.actor, target, event.shiftKey).catch(error => {
      console.error(labels.Moves.RollError, error);
      ui.notifications.error(labels.Moves.RollError);
    });
  }, true);
}
