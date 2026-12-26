import rules from "../data/rolls.json" with { type: "json" };
import { labels, statKeys } from "../data/sheet-config.js";
import { canEdit, inOrder, renderTemplate } from "./resources.js";
import { active, consume } from "./adjustments.js";
import { targets } from "./relationships.js";
import { effectsFor, conditions } from "./archetype-mechanics.js";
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

async function ask(actor, item, keys, effects, help) {
  const text = labels.Moves;
  const options = conditions(effects);
  const people = help ? targets(actor).map(({ id, name }) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name, "ru")) : [];
  if (help && !people.length) {
    ui.notifications.warn(text.NoTarget);
    return;
  }
  const fixed = keys.length === 1;
  const stats = keys.map(key => {
    const value = actor.system.stats[key].value;
    return { key, label: `${labels.Stats[key]} ${signed(value)}` };
  });

  const content = document.createElement("div");
  content.innerHTML = await renderTemplate("roll-dialog.hbs", {
    text, name: item?.name, targets: people, conditions: options,
    selectTarget: people.length > 1 ? labels.Details.Select : null,
    fixed: fixed ? stats[0].label : null,
    itemMod: item?.system.rollMod ? signed(item.system.rollMod) : null
  });
  const buttons = stats.map(({ key, label }) => ({
    action: key, label: fixed ? text.Roll : label, default: fixed,
    callback: (_event, button) => {
      const fields = button.form.elements;
      const modifier = fields.namedItem("modifier").valueAsNumber;
      if (!Number.isSafeInteger(modifier)) return null;
      const selected = options.filter(option => fields.namedItem(option.key).checked);
      return { stat: key, modifier, selected, targetId: fields.namedItem("target")?.value };
    }
  }));
  buttons.push({ action: "cancel", label: text.Cancel });
  return foundry.applications.api.DialogV2.wait({
    window: { title: text.Title }, position: { width: 400 },
    content, buttons, modal: true, rejectClose: false,
    render: (_event, dialog) => {
      if (people.length < 2) return;
      const select = dialog.element.querySelector('select[name="target"]');
      const roll = dialog.element.querySelector(`button[data-action="${keys[0]}"]`);
      roll.disabled = true;
      select.onchange = () => { roll.disabled = !select.value; };
    }
  });
}

function moveTarget(actor, item) {
  const move = definition(item);
  if (!move?.rollType || item.actor !== actor) return;
  const effects = effectsFor(actor, move.uses ?? move.id);
  const keys = move.stats ?? [move.rollType, ...effects.filter(e => e.alternative).map(e => e.alternative)];
  return { keys, item, effects, move };
}

export async function rollMove(actor, item) {
  const target = moveTarget(actor, item);
  if (target) return check(actor, target);
}

// HMW, с. 24 и 27. Любая проверка характеристики использует 2d6.
// Сохранённые в PbtA формула, режим броска и Hold не участвуют.
async function check(actor, request) {
  if (!canEdit(actor)) return;
  const { keys, item, move, effects = [] } = request;
  const choice = await ask(actor, item, keys, effects, move?.id === "assist");
  if (!keys.includes(choice?.stat)) return;
  return inOrder(actor, () => execute(actor, request, choice));
}

async function execute(actor, { item, move, effects = [] }, choice) {
  if (!canEdit(actor)) return;
  if (item && (actor.items.get(item.id) !== item || definition(item) !== move)) return;
  if (item) {
    const current = effectsFor(actor, move.uses ?? move.id);
    if (effects.length !== current.length || effects.some((effect, i) => effect.move !== current[i].move)) return;
  }

  let target;
  if (move?.id === "assist") {
    target = targets(actor).find(other => other.id === choice.targetId);
    if (!target) {
      ui.notifications.warn(labels.Moves.InvalidTarget);
      return;
    }
  }
  const { stat, modifier, selected } = choice;
  const used = active(actor, move?.id);
  const value = actor.system.stats[stat].value;
  const itemMod = item?.system.rollMod ?? 0;
  const terms = [value, itemMod, modifier, ...used.map(r => r.value)];
  if (!terms.every(Number.isSafeInteger)) throw new Error(labels.Moves.RollError);
  const formula = rules.rollFormula + terms
    .filter(n => n !== 0)
    .map(n => n < 0 ? ` - ${-n}` : ` + ${n}`)
    .join("");
  const roll = new foundry.dice.Roll(formula);
  await roll.evaluate();
  const applied = effects.filter(effect => !effect.condition || selected.some(r => r.key === effect.move.id));
  const result = outcome(roll.total, actor, stat);
  const upgrade = applied.find(effect => effect.upgrade && result.result === "partial");
  if (upgrade) result.result = "success";
  const message = await postResult({
    actor, target, item, move, roll, stat, value: signed(value), applied, upgrade,
    modifiers: [
      ...(itemMod ? [`${labels.Moves.ItemModifier} ${signed(itemMod)}`] : []),
      ...(modifier ? [`${labels.Moves.Modifier} ${signed(modifier)}`] : []),
      ...used.map(r => r.label)
    ],
    ...result
  });
  if (message) {
    try {
      await consume(actor, used);
    } catch (error) {
      console.error(labels.Moves.SaveError, error);
      ui.notifications.error(labels.Moves.SaveError);
    }
  }
  return message;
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
    check(app.actor, target).catch(error => {
      console.error(labels.Moves.RollError, error);
      ui.notifications.error(labels.Moves.RollError);
    });
  }, true);
}
