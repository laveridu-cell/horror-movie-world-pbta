import rules from "../data/relationships.json" with { type: "json" };
import { labels } from "../data/sheet-config.js";
import { current } from "./archetypes.js";
import { canEdit, inOrder, MODULE_ID } from "./resources.js";

export const load = () => structuredClone(rules);
export const reward = rules.reward;
const text = labels.Details;
const path = `flags.${MODULE_ID}.relationships`;
const nameKey = name => name.trim().replace(/\s+/g, " ").toLocaleLowerCase("ru");
const validKey = key => /^[am][A-Za-z0-9]+$/.test(key);

function entries(actor, type) {
  return actor.flags?.[MODULE_ID]?.relationships?.[type] ?? {};
}

export function targets(actor) {
  return (game.actors?.contents ?? []).filter(other => other.type === "character" && other.visible
    && other.id !== actor.id && !other.pack && !other.isToken);
}

// Если герой стал видим после ручного ввода, не создаём вторую связь
// и не теряем отметку об отыгрыше старой.
function findKey(rows, target, name) {
  const keys = Object.keys(rows);
  const linked = target && keys.find(key => rows[key].actorId === target.id);
  return linked || keys.find(key => !rows[key].actorId && nameKey(rows[key].name) === nameKey(name));
}

export function list(actor) {
  const type = current(actor)?.id;
  if (!type) return [];
  const visible = new Map(targets(actor).map(other => [other.id, other.name]));
  return Object.entries(entries(actor, type))
    .filter(([key, row]) => validKey(key) && row && !row.hidden)
    .map(([key, row]) => ({
      key, name: row.actorId ? visible.get(row.actorId) ?? text.Unavailable : row.name,
      prompt: row.prompt, custom: row.prompt === "custom" ? row.custom : "",
      description: row.prompt === "custom" ? row.custom : rules.prompts[type][row.prompt],
      notes: row.notes, played: !!row.played
    }));
}

export function choices(actor, type, key) {
  const rows = entries(actor, type);
  const previous = list(actor).find(row => row.key === key);
  if (key && !previous) return;
  const people = targets(actor)
    .filter(other => {
      const row = rows[findKey(rows, other, other.name)];
      return !row || row.hidden;
    })
    .map(other => ({ id: other.id, name: other.name }))
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
  const prompts = Object.entries(rules.prompts[type]).map(([id, description]) => ({
    id, description, selected: previous?.prompt === id
  }));
  return { previous, people, prompts, text, custom: previous?.prompt === "custom" };
}

// Ключ связи опирается на ID героя. Имена, введённые вручную, не попадают в путь флага.
export async function save(actor, type, { key, actorId, name = "", prompt, custom = "", notes = "", alreadyPlayed = false }) {
  if (!canEdit(actor) || !type || type !== current(actor)?.id) return;
  if (prompt === "custom") {
    if (typeof custom !== "string" || !custom.trim()) return;
  } else if (!Object.hasOwn(rules.prompts[type], prompt)) return;
  if (typeof notes !== "string" || typeof name !== "string" || typeof alreadyPlayed !== "boolean") return;
  const rows = entries(actor, type);
  const editing = !!key;
  if (editing) {
    if (!validKey(key) || !rows[key] || rows[key].hidden) return;
  } else {
    name = name.trim();
    const people = targets(actor);
    let target = people.find(other => other.id === actorId);
    if (actorId && !target) return;
    if (!target) {
      if (!name || nameKey(name) === nameKey(actor.name ?? "")) return;
      const matches = people.filter(other => nameKey(other.name) === nameKey(name));
      if (matches.length > 1) return;
      target = matches[0];
    }
    key = findKey(rows, target, target?.name ?? name)
      ?? (target ? "a" + target.id : "m" + foundry.utils.randomID());
    actorId = target?.id;
    if (actorId) name = "";
  }
  if (!validKey(key) || (!editing && rows[key] && !rows[key].hidden)) return;
  const base = `${path}.${type}.${key}`;
  const changes = {
    [`${base}.prompt`]: prompt, [`${base}.notes`]: notes.trim(), [`${base}.hidden`]: false
  };
  changes[`${base}.custom`] = prompt === "custom" ? custom.trim() : "";
  if (!editing) {
    changes[`${base}.actorId`] = actorId || "";
    changes[`${base}.name`] = name;
  }
  if (alreadyPlayed) changes[`${base}.played`] = true;
  await actor.update(changes);
  return true;
}

export async function hide(actor, type, key) {
  if (!canEdit(actor) || !type || current(actor)?.id !== type || !validKey(key) || !entries(actor, type)[key]) return;
  // Помним факт отыгрыша, даже если игрок уберёт связь и добавит её снова.
  await actor.update({ [`${path}.${type}.${key}.hidden`]: true });
  return true;
}

// Два быстрых нажатия на одном листе обрабатываются последовательно.
// Запись отметки и награды выполняется только на текущем персонаже одним обновлением.
export async function play(actor, type, key) {
  if (!validKey(key)) return;
  return inOrder(actor, async () => {
    if (!canEdit(actor) || !type || current(actor)?.id !== type) return;
    const row = entries(actor, type)[key];
    if (!row || row.hidden || row.played) return;
    const value = actor.system.attributes.hmwSympathy.value;
    if (!Number.isSafeInteger(value) || !Number.isSafeInteger(value + rules.reward)) return;
    await actor.update({
      [`${path}.${type}.${key}.played`]: true,
      "system.attributes.hmwSympathy.value": value + rules.reward
    });
    return true;
  });
}
