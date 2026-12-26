import rules from "../data/archetype-mechanics.json" with { type: "json" };
import { labels } from "../data/sheet-config.js";
import { ownedMoves } from "./archetype-mechanics.js";
import { canEdit, inOrder, MODULE_ID } from "./resources.js";

const text = labels.Adjustments;
const path = `flags.${MODULE_ID}.adjustments`;
const marks = actor => actor.flags?.[MODULE_ID]?.adjustments ?? {};
const scope = (id, source) => rules.restrictions[source]?.[id];

export function groups(actor) {
  const special = ownedMoves(actor);
  return [true, false].map(once => ({
    title: once ? text.Next : text.While,
    buttons: rules.modifiers.filter(rule => rule.once === once).map(({ id, value }) => {
      const current = marks(actor)[id];
      const limit = scope(id, current?.source);
      const hints = special.filter(move => Object.values(rules.effects).some(e => e[move.id]?.bonus === id));
      return {
        id, active: !!current, label: value > 0 ? text.Bonus : text.Penalty,
        hint: limit?.only ? text.OnlyAttack : limit?.except ? text.ExceptPersuade
          : [text[id], ...hints.map(move => `${move.name} · ${move.description}`)].join("\n")
      };
    })
  }));
}

export function adjustmentPatch(id, source = "") {
  return { [`${path}.${id}`]: { token: foundry.utils.randomID(), source } };
}

export function toggle(actor, id) {
  return inOrder(actor, () => {
    if (!canEdit(actor) || !rules.modifiers.some(rule => rule.id === id)) return;
    return actor.update(marks(actor)[id] ? { [`${path}.${id}`]: null } : adjustmentPatch(id));
  });
}

export function active(actor, moveId) {
  const used = [];
  for (const { id, value, once } of rules.modifiers) {
    const mark = marks(actor)[id];
    if (!mark?.token) continue;
    const limit = scope(id, mark.source);
    if ((limit?.only && moveId !== limit.only) || (limit?.except && moveId === limit.except)) continue;
    used.push({ id, value, once, token: mark.token, label: `${text[id]} ${value > 0 ? "+1" : "−1"}` });
  }
  return used;
}

// Не снимаем новую отметку, поставленную, пока отправлялась карточка.
export async function consume(actor, used) {
  const changes = {};
  for (const { id, once, token } of used) {
    if (once && marks(actor)[id]?.token === token) changes[`${path}.${id}`] = null;
  }
  if (Object.keys(changes).length) {
    if (!canEdit(actor)) throw new Error(labels.Moves.SaveError);
    await actor.update(changes);
  }
}
