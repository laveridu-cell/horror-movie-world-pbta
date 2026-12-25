import special from "../data/moves/special.json" with { type: "json" };
import mechanics from "../data/archetype-mechanics.json" with { type: "json" };
import { labels } from "../data/sheet-config.js";
import { current, load as archetypes } from "./archetypes.js";
import { MODULE_ID } from "./resources.js";

export const load = () => structuredClone(mechanics);
export const loadSpecial = () => structuredClone(special);

function fate(id, title, name, description) {
  return { id, name: `${title} · ${name}`, description, rollType: "", moveType: "fate" };
}

const catalog = new Map();
for (const { id, name } of archetypes()) {
  const { moves, fear, death } = special[id];
  for (const move of moves) catalog.set(move.id, { moveType: "character", rollType: "", ...move });
  catalog.set("fear" + id, fate("fear" + id, labels.FearMove, name, fear));
  catalog.set("death" + id, fate("death" + id, labels.DeathMove, name, death));
}
for (const { id, name, fear } of mechanics.eras) {
  catalog.set("era" + id, fate("era" + id, labels.EraFear, name, fear));
}

export function selection(actor, id) {
  return actor.flags?.[MODULE_ID]?.choices?.[id];
}

export function isValid(id, choice) {
  const moves = special[id]?.moves;
  if (!moves || !Array.isArray(choice?.picked) || choice.picked.length !== 2) return false;
  const picked = moves.filter(move => choice.picked.includes(move.id));
  if (picked.length !== 2 || moves.some(move => move.required && !picked.includes(move))) return false;
  if (choice.era && !mechanics.eras.some(era => era.id === choice.era)) return false;
  const sources = picked.find(move => move.borrow)?.borrow;
  return sources ? sources.some(key => special[key].moves.some(move => move.id === choice.borrowed))
    : !choice.borrowed;
}

// Ходы, закреплённые за архетипом, доступны и до первого открытия выбора.
export function activeMoves(actor) {
  const id = current(actor)?.id;
  if (!id) return [];
  const choice = selection(actor, id);
  const keys = ["fear" + id, "death" + id];
  if (isValid(id, choice)) {
    keys.push(...choice.picked);
    if (choice.borrowed) keys.push(choice.borrowed);
    if (choice.era) keys.push("era" + choice.era);
  } else {
    keys.push(...special[id].moves.filter(move => move.required).map(move => move.id));
  }
  return keys.map(key => catalog.get(key));
}

export function inactive(actor, id) {
  return catalog.has(id) && !activeMoves(actor).some(move => move.id === id);
}

export function ownedMoves(actor) {
  const present = new Set(actor.items?.contents?.map(item => item.flags?.[MODULE_ID]?.moveId));
  return activeMoves(actor).filter(move => present.has(move.id));
}

export function sympathyMin(actor) {
  return ownedMoves(actor).some(move => move.id === "beauty") ? -1 : 0;
}

export function effectsFor(actor, moveId) {
  const effects = mechanics.effects[moveId];
  if (!effects) return [];
  return ownedMoves(actor).filter(move => effects[move.id])
    .map(move => ({ move, ...effects[move.id] }));
}

export function modifiers(effects) {
  return [
    ...mechanics.modifiers.map(({ id, value }) => ({
      key: id, value, label: `${labels.Moves[id]} +${value}`,
      hint: effects.filter(effect => effect.bonus === id).map(({ move }) => `${move.name} · ${move.description}`).join("\n")
    })),
    ...effects.filter(effect => effect.condition).map(effect => ({
      key: effect.move.id, value: 0, label: effect.condition, hint: effect.move.description
    }))
  ];
}
