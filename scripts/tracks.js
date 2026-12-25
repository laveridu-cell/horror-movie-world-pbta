import { labels, slots } from "../data/sheet-config.js";

export const health = { key: "hmwHealth", hint: labels.HealthHint, limit: type => type?.healthMax ?? 0 };
export const fear = { key: "hmwFear", hint: labels.FearHint, limit: type => type?.fearMax ?? 0 };
export const tracks = [
  health, fear,
  { key: "hmwTrump", limit: () => slots.length },
  { key: "hmwChance", limit: () => slots.length }
];

export function marks(actor, key) {
  const options = actor.system.attributes[key].options;
  return slots.map(slot => options[slot].value === true);
}

// Сохраняем позиции в пределах шкалы. Вытесненные отметки переносим в свободные ячейки.
export function resizeMarks(values, limit) {
  const next = values.map((value, index) => index < limit && value);
  let excess = values.slice(limit).filter(Boolean).length;
  for (let i = 0; i < limit && excess; i++) {
    if (!next[i]) {
      next[i] = true;
      excess--;
    }
  }
  return next;
}
