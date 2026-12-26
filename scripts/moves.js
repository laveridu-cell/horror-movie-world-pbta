import { activeMoves } from "./archetype-mechanics.js";
import common from "../data/moves/common.json" with { type: "json" };
import { labels, sheetConfig } from "../data/sheet-config.js";
import { canEdit, isCharacter, MODULE_ID } from "./resources.js";

export const loadCommon = () => structuredClone(common);
export { loadSpecial } from "./archetype-mechanics.js";

function paragraphs(text) {
  return text.split("\n").map(line => `<p>${line}</p>`).join("");
}

// HTML составляется только из проверенных данных модуля. PbtA сама раскрывает все исходы.
function makeMove(move) {
  const moveResults = {};
  for (const [key, text] of Object.entries(move.results ?? {})) {
    let value = paragraphs(text);
    if (move.list?.outcomes.includes(key)) {
      value += `<ul>${move.list.entries.map(entry => `<li>${entry}</li>`).join("")}</ul>`;
      if (move.list.note) value += paragraphs(move.list.note);
    }
    moveResults[key] = {
      key: `system.moveResults.${key}.value`,
      label: sheetConfig.rollResults[key].label,
      value
    };
  }
  // У основных ходов сохраняем прежний префикс. Особым нужно до 14 знаков
  // из 16 доступных в ID документа Foundry.
  const prefix = move.moveType ? "hm" : "hmw";
  return {
    _id: (prefix + move.id).padEnd(16, "0"),
    name: move.name,
    type: "move",
    img: CONFIG.Item.documentClass.getDefaultArtwork({ type: "move" }).img,
    flags: { [MODULE_ID]: { moveId: move.id } },
    system: {
      actorType: "character", moveType: move.moveType ?? "basic", rollType: move.rollType,
      description: paragraphs(move.description) + (move.questions
        ? `<ul>${move.questions.map(question => `<li>${question}</li>`).join("")}</ul>` : ""),
      moveResults
    }
  };
}

export function definition(item) {
  if (item?.type !== "move" || item.system.actorType !== "character") return;
  const source = item.system.moveType === "basic" ? common : item.actor ? activeMoves(item.actor) : [];
  return source.find(move => move.id === item.flags?.[MODULE_ID]?.moveId
    && (move.moveType ?? "basic") === item.system.moveType && move.rollType === item.system.rollType);
}

function missingMoves(items, moves) {
  const present = new Set(items.map(item => item.flags?.[MODULE_ID]?.moveId));
  return moves.filter(move => !present.has(move.id)).map(makeMove);
}

function eligible(actor) {
  const sheet = actor.flags?.core?.sheetClass;
  return isCharacter(actor) && !actor.pack && !actor.isToken && (!sheet || sheet === "pbta.PbtaActorSheet");
}

function ungranted(actor) {
  const flags = actor.flags?.[MODULE_ID];
  return [
    ...common.filter(move => !flags?.commonMovesGranted || (move.id === "assist" && !flags.helpGranted)),
    ...activeMoves(actor).filter(move => !flags?.specialGranted?.[move.id])
  ];
}

const granted = `flags.${MODULE_ID}.commonMovesGranted`;
const helpGranted = `flags.${MODULE_ID}.helpGranted`;

// preCreateActor вызывается только у создателя после ActorPbta._preCreate.
// Список предметов и отметка о выдаче сохраняются одной операцией вместе с актёром.
export function prepareMoves(actor, data, options, userId) {
  if (userId !== game.user.id || options.pack || options.temporary || !eligible(actor) || actor.flags?.[MODULE_ID]?.commonMovesGranted) return;
  if (!actor.isOwner && !game.user.can("ACTOR_CREATE")) return;
  const items = actor.toObject().items;
  actor.updateSource({ items: [...items, ...missingMoves(items, common)], [granted]: true, [helpGranted]: true });
}

const pending = new WeakMap();
const requested = new WeakMap();

function writer(actor) {
  return game.users.getDesignatedUser(user => user.active && actor.testUserPermission(user, "OWNER"));
}

async function grant(actor) {
  // Выбор может измениться, пока сервер создаёт документы. Сверяемся ещё раз
  // после записи отметок. Удалённые вручную ходы повторно не выдаём.
  while (canEdit(actor) && eligible(actor) && writer(actor)?.id === game.user.id) {
    const plan = ungranted(actor);
    if (!plan.length) return;
    const moves = missingMoves(actor.items.contents, plan);
    if (moves.length) await actor.createEmbeddedDocuments("Item", moves, { keepId: true });
    if (missingMoves(actor.items.contents, plan).length) throw new Error(labels.Moves.GrantError);
    const changes = {};
    for (const move of plan) {
      if (move.moveType) changes[`flags.${MODULE_ID}.specialGranted.${move.id}`] = true;
      else if (move.id === "assist") changes[helpGranted] = true;
      else changes[granted] = true;
    }
    await actor.update(changes, { render: false });
    if (ungranted(actor).some(move => plan.includes(move))) throw new Error(labels.Moves.GrantError);
  }
}

// Для старого листа достаточно одного открытия владельцем. Если назначен другой
// клиент, передаём ему запрос через проверяемое сервером обновление документа.
export async function ensureMoves(actor) {
  if (!canEdit(actor) || !eligible(actor) || !actor.id) return;
  if (pending.has(actor)) return pending.get(actor);
  const plan = ungranted(actor);
  if (!plan.length) {
    requested.delete(actor);
    return;
  }
  const designated = writer(actor);
  if (!designated) return;

  if (designated.id !== game.user.id) {
    const key = [designated.id, ...plan.map(move => move.id)].join("/");
    if (requested.get(actor) === key) return;
    requested.set(actor, key);
    try {
      await actor.update({ [`flags.${MODULE_ID}.movesRequest`]: foundry.utils.randomID() }, { render: false });
    } catch (error) {
      requested.delete(actor);
      throw error;
    }
    return;
  }

  const operation = Promise.resolve().then(() => grant(actor));
  pending.set(actor, operation);
  try {
    await operation;
  } finally {
    pending.delete(actor);
  }
}

export function onMovesRequest(actor, changes, options, userId) {
  const request = changes.flags?.[MODULE_ID]?.movesRequest ?? changes[`flags.${MODULE_ID}.movesRequest`];
  if (!request || !eligible(actor) || !canEdit(actor)) return;
  const sender = game.users.get(userId);
  if (!sender || !actor.testUserPermission(sender, "OWNER") || writer(actor)?.id !== game.user.id) return;
  return ensureMoves(actor).catch(reportGrantError);
}

export function reportGrantError(error) {
  console.error(labels.Moves.GrantError, error);
  ui.notifications.error(labels.Moves.GrantError);
}
