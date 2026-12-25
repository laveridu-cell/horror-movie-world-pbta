import resources from "../data/unique-resources.json" with { type: "json" };
import { current } from "./archetypes.js";
import { ownedMoves } from "./archetype-mechanics.js";
import { canEdit, MODULE_ID } from "./resources.js";

const path = `flags.${MODULE_ID}.uniqueResources`;
export const load = () => structuredClone(resources);

function available(actor, id) {
  const resource = resources[id];
  const type = current(actor);
  return type && resource?.archetype === type.id
    && (!resource.move || ownedMoves(actor).some(move => move.id === resource.move));
}

export function limits(id, death = "") {
  const rule = resources[id];
  if (!rule || (death && !rule.death?.includes(death))) return;
  return { good: rule.count + Number(death === "add"), bad: rule.count - Number(death === "remove") };
}

export function list(actor) {
  return Object.keys(resources).filter(id => available(actor, id)).map(id => {
    const rule = resources[id];
    const saved = actor.flags?.[MODULE_ID]?.uniqueResources?.[id];
    const traits = side => Object.entries(rule[side]).map(([key, name]) => ({
      key, name, selected: saved?.[side]?.includes(key) ?? false
    }));
    return {
      id, name: rule.name, description: rule.description,
      good: traits("good"), bad: traits("bad"), notes: saved?.notes ?? "",
      configured: !!saved?.good, once: rule.once, used: saved?.used === true,
      adjustments: rule.death?.map(key => ({ key, selected: saved?.death === key }))
    };
  });
}

// До и после хода смерти игрок сам выбирает, какие именно качества меняются.
export async function save(actor, id, { good, bad, notes = "", death = "" }) {
  if (!canEdit(actor) || !available(actor, id) || typeof notes !== "string") return;
  const counts = limits(id, death);
  const valid = (side, values) => Array.isArray(values) && values.length === counts[side]
    && new Set(values).size === values.length && values.every(value => Object.hasOwn(resources[id][side], value));
  if (!counts || !valid("good", good) || !valid("bad", bad)) return;
  const base = `${path}.${id}`;
  await actor.update({
    [`${base}.good`]: good, [`${base}.bad`]: bad,
    [`${base}.notes`]: notes.trim(), [`${base}.death`]: death
  });
  return true;
}

export async function markUsed(actor, id, used) {
  if (!canEdit(actor) || !available(actor, id) || !resources[id].once || typeof used !== "boolean") return;
  await actor.update({ [`${path}.${id}.used`]: used });
  return true;
}
