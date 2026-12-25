import common from "../data/moves/common.json" with { type: "json" };
import { labels, sheetConfig } from "../data/sheet-config.js";
import { canEdit, dataSource, isCharacter, MODULE_ID } from "./resources.js";

export const loadCommon = () => structuredClone(common);
export const loadSpecial = dataSource("moves/special.json");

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
  return {
    // ID локален для актёра. Даже при смене ответственного клиента ключ остаётся тем же.
    _id: `hmw${move.id.padEnd(13, "0")}`,
    name: move.name,
    type: "move",
    img: CONFIG.Item.documentClass.getDefaultArtwork({ type: "move" }).img,
    flags: { [MODULE_ID]: { moveId: move.id } },
    system: {
      actorType: "character", moveType: "basic", rollType: move.rollType,
      description: paragraphs(move.description), moveResults
    }
  };
}

export function definition(item) {
  if (item?.type !== "move" || item.system.moveType !== "basic" || item.system.actorType !== "character") return;
  return common.find(move => move.id === item.flags?.[MODULE_ID]?.moveId && move.rollType === item.system.rollType);
}

function missingMoves(items) {
  const present = new Set(items.map(item => item.flags?.[MODULE_ID]?.moveId));
  return common.filter(move => !present.has(move.id)).map(makeMove);
}

function needsMoves(actor) {
  const sheet = actor.flags?.core?.sheetClass;
  return isCharacter(actor) && !actor.pack && !actor.isToken
    && (!sheet || sheet === "pbta.PbtaActorSheet")
    && !actor.flags?.[MODULE_ID]?.commonMovesGranted;
}

const granted = `flags.${MODULE_ID}.commonMovesGranted`;

// preCreateActor вызывается только у создателя после ActorPbta._preCreate.
// Список предметов и отметка о выдаче сохраняются одной операцией вместе с актёром.
export function prepareMoves(actor, data, options, userId) {
  if (userId !== game.user.id || options.pack || options.temporary || !needsMoves(actor)) return;
  if (!actor.isOwner && !game.user.can("ACTOR_CREATE")) return;
  const items = actor.toObject().items;
  actor.updateSource({ items: [...items, ...missingMoves(items)], [granted]: true });
}

const pending = new WeakMap();
const requested = new WeakMap();

function writer(actor) {
  return game.users.getDesignatedUser(user => user.active && actor.testUserPermission(user, "OWNER"));
}

async function grant(actor) {
  const moves = missingMoves(actor.items.contents);
  if (moves.length) await actor.createEmbeddedDocuments("Item", moves, { keepId: true });
  if (missingMoves(actor.items.contents).length) throw new Error(labels.Moves.GrantError);
  await actor.update({ [granted]: true }, { render: false });
}

// Для старого листа достаточно одного открытия владельцем. Если назначен другой
// клиент, передаём ему запрос через проверяемое сервером обновление документа.
export async function ensureMoves(actor) {
  if (!canEdit(actor) || !needsMoves(actor) || !actor.id) return;
  const designated = writer(actor);
  if (!designated) return;
  if (pending.has(actor)) return pending.get(actor);

  if (designated.id !== game.user.id) {
    if (requested.get(actor) === designated.id) return;
    requested.set(actor, designated.id);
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
  if (!request || !needsMoves(actor) || !canEdit(actor)) return;
  const sender = game.users.get(userId);
  if (!sender || !actor.testUserPermission(sender, "OWNER") || writer(actor)?.id !== game.user.id) return;
  return ensureMoves(actor).catch(reportGrantError);
}

export function reportGrantError(error) {
  console.error(labels.Moves.GrantError, error);
  ui.notifications.error(labels.Moves.GrantError);
}
