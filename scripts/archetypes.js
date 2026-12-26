import archetypes from "../data/archetypes.json" with { type: "json" };
import { statKeys, slots } from "../data/sheet-config.js";
import { canEdit, MODULE_ID } from "./resources.js";
import { health, fear, marks, resizeMarks } from "./tracks.js";

export function load() {
  return structuredClone(archetypes);
}

export function current(actor) {
  return structuredClone(archetypes.find(type => type.id === actor.flags?.[MODULE_ID]?.archetypeId));
}

function portrait(type) {
  return `modules/${MODULE_ID}/assets/portraits/${type.id}.png`;
}

// Подставляем только вместо заглушки Foundry или штатного портрета прежнего архетипа.
export function defaultPortrait(actor, previous, type = previous) {
  if (!type) return;
  const placeholder = globalThis.foundry?.CONST?.DEFAULT_TOKEN ?? "icons/svg/mystery-man.svg";
  if (!actor.img || actor.img === placeholder || (previous && actor.img === portrait(previous))) {
    return portrait(type);
  }
}

// Единственная запись при подтверждении. Мастер сможет использовать тот же метод.
export function applySelection(actor, id, index) {
  if (!canEdit(actor)) return;
  const type = archetypes.find(entry => entry.id === id);
  if (!type || !Number.isInteger(index) || !type.statSets[index]) return;

  const previous = current(actor);
  const changes = {
    [`flags.${MODULE_ID}.archetypeId`]: id,
    "system.playbook.name": type.name,
    "system.playbook.slug": id
  };
  const img = defaultPortrait(actor, previous, type);
  if (img && img !== actor.img) changes.img = img;
  statKeys.forEach((key, i) => {
    changes[`system.stats.${key}.value`] = type.statSets[index][i];
  });
  for (const track of [health, fear]) {
    const before = marks(actor, track.key);
    const after = resizeMarks(before, previous ? track.limit(type) : 0);
    slots.forEach((slot, i) => {
      if (before[i] !== after[i]) {
        changes[`system.attributes.${track.key}.options.${slot}.value`] = after[i];
      }
    });
  }
  return actor.update(changes);
}
