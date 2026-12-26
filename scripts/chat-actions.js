import rules from "../data/archetype-mechanics.json" with { type: "json" };
import { labels } from "../data/sheet-config.js";
import { canEdit, inOrder, MODULE_ID } from "./resources.js";
import { adjustmentPatch } from "./adjustments.js";

const text = labels.Chat;

// Фиксируем исход в момент броска. Смена архетипа не меняет награду старой карточки.
export function offersFor(move, result, applied, target) {
  const offers = {};
  if (result === "failure" && move?.failureSympathy !== false) {
    offers.sympathy = applied.find(effect => effect.failureSympathy)?.failureSympathy ?? 1;
  }
  const id = move?.uses ?? move?.id;
  const award = rules.awards[id]?.[result];
  if (award && !applied.some(effect => effect.skipPenalty)) offers[award] = id;
  for (const effect of applied) {
    const bonus = effect.award?.[result];
    if (bonus) offers[bonus] = effect.move.id;
  }
  if (target && result !== "failure") offers.help = target.id;
  return offers;
}

function recipient(message, key) {
  if (!message.isContentVisible || !/^[a-zA-Z0-9]+$/.test(message.id ?? "")) return;
  const data = message.flags?.[MODULE_ID];
  if (!data?.offers || !Object.hasOwn(data.offers, key)) return;
  if (key === "sympathy" && data.result !== "failure") return;
  if (key === "help") {
    if (data.moveId !== "assist" || !["success", "partial"].includes(data.result)) return;
    const target = game.actors.get(data.offers.help);
    if (target?.id !== message.speaker.actor && canEdit(target)) return target;
    return;
  }
  if (!message.isAuthor || !data.actorUuid) return;
  const actor = foundry.documents.ChatMessage.getSpeakerActor(message.speaker);
  if (canEdit(actor) && actor.uuid === data.actorUuid) return actor;
}

function action(key, value) {
  if (key === "sympathy") {
    if ([1, 2].includes(value)) return { label: `${text.Sympathy} +${value}`, sympathy: value };
    return;
  }
  const id = key === "help" ? "forward" : key;
  const rule = rules.modifiers.find(rule => rule.id === id);
  if (!rule || typeof value !== "string") return;
  const label = rule.value > 0 ? `${text.Bonus} +1` : `${text.Penalty} −1`;
  return { id, source: key === "help" ? "assist" : value, label: rule.once ? label : `${label} · ${text.While}` };
}

function claimed(actor, message, key) {
  return actor.flags?.[MODULE_ID]?.received?.[message.id]?.[key] === true;
}

async function claim(actor, message, key, offer, original) {
  if (recipient(message, key) !== actor || claimed(actor, message, key)) return;
  if (message.flags[MODULE_ID].offers[key] !== original) return;
  const changes = { [`flags.${MODULE_ID}.received.${message.id}.${key}`]: true };
  if (offer.sympathy) {
    const value = actor.system.attributes.hmwSympathy.value;
    if (!Number.isSafeInteger(value) || !Number.isSafeInteger(value + offer.sympathy)) throw new Error(text.Error);
    changes["system.attributes.hmwSympathy.value"] = value + offer.sympathy;
  } else {
    if (actor.flags?.[MODULE_ID]?.adjustments?.[offer.id]) {
      ui.notifications.warn(text.Busy);
      return;
    }
    Object.assign(changes, adjustmentPatch(offer.id, offer.source));
  }
  // Награда и отметка о получении записываются одним обновлением владельца.
  await actor.update(changes);
}

export function renderActions(message, html) {
  const offers = message.flags?.[MODULE_ID]?.offers;
  const card = html.querySelector(".horror-movie-world-pbta.hmw-result");
  if (!card || !offers) return;
  card.querySelectorAll(".hmw-claim").forEach(button => button.remove());
  for (const [key, value] of Object.entries(offers)) {
    const offer = action(key, value);
    const actor = offer && recipient(message, key);
    if (!actor) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "hmw-claim";
    button.dataset.claim = key;
    const update = () => {
      button.disabled = claimed(actor, message, key);
      const label = button.disabled ? `✓ ${text.Received}` : offer.label;
      button.textContent = key === "help" ? `${actor.name} · ${label}` : label;
    };
    update();
    button.addEventListener("click", async event => {
      event.stopPropagation();
      if (button.disabled) return;
      button.disabled = true;
      try {
        await inOrder(actor, () => claim(actor, message, key, offer, value));
      } catch (error) {
        console.error(text.Error, error);
        ui.notifications.error(text.Error);
      } finally {
        update();
      }
    });
    card.append(button);
  }
}
