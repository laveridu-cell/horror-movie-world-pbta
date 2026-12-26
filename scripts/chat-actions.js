import rules from "../data/archetype-mechanics.json" with { type: "json" };
import { labels } from "../data/sheet-config.js";
import { canEdit, inOrder, MODULE_ID } from "./resources.js";
import { adjustmentPatch } from "./adjustments.js";
import { activeMoves } from "./archetype-mechanics.js";
import { definition } from "./moves.js";

const text = labels.Chat;

function price(actor, item) {
  const move = definition(item);
  const rule = rules.sympathyCosts[move?.id];
  if (!rule || item.actor !== actor) return;
  const present = new Set(actor.items.contents.map(entry => entry.flags?.[MODULE_ID]?.moveId));
  const abilities = activeMoves(actor).filter(entry => entry.required || present.has(entry.id));
  const discount = abilities.find(entry => rule.discounts?.[entry.id]);
  return {
    moveId: move.id,
    cost: discount ? rule.discounts[discount.id] : rule.cost,
    confirm: abilities.some(entry => entry.id === rule.blockedAfter)
  };
}

// PbtA 1.2.2 не ставит itemUuid в карточках без броска. Берём ID из её штатной
// разметки и сохраняем предложение в том же сообщении, не меняя текст хода.
export function prepareSpend(message, data, options, userId) {
  if (userId !== game.user.id || message.flags?.[MODULE_ID] || message.isRoll
    || !message.content?.includes("pbta-chat-card")) return;
  const actor = foundry.documents.ChatMessage.getSpeakerActor(message.speaker);
  if (!canEdit(actor)) return;
  const template = document.createElement("template");
  template.innerHTML = message.content;
  const card = template.content.querySelector(".pbta-chat-card[data-item-id]");
  if (!card || card.dataset.actorId !== actor.id) return;
  const item = actor.items.get(card.dataset.itemId);
  const offer = price(actor, item);
  if (!offer) return;
  message.updateSource({ [`flags.${MODULE_ID}`]: {
    actorUuid: actor.uuid, itemId: item.id, moveId: offer.moveId,
    confirm: offer.confirm, offers: { spend: offer.cost }
  } });
}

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
  if (key === "spend") {
    if (Number.isSafeInteger(value) && text.Spend[value]) return { label: text.Spend[value], sympathy: -value };
    return;
  }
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

async function claim(actor, message, key, offer, original, confirmed) {
  if (recipient(message, key) !== actor || claimed(actor, message, key)) return;
  if (message.flags[MODULE_ID].offers[key] !== original) return;
  const changes = { [`flags.${MODULE_ID}.received.${message.id}.${key}`]: true };
  if (offer.sympathy) {
    const value = actor.system.attributes.hmwSympathy.value;
    if (!Number.isSafeInteger(value) || !Number.isSafeInteger(value + offer.sympathy)) throw new Error(text.Error);
    if (key === "spend") {
      const data = message.flags[MODULE_ID];
      const current = price(actor, actor.items.get(data.itemId));
      if (!current || current.moveId !== data.moveId || current.cost !== original || (current.confirm && !confirmed)) {
        return ui.notifications.warn(text.Changed);
      }
      if (value < current.cost) return ui.notifications.warn(text.Insufficient);
    }
    changes["system.attributes.hmwSympathy.value"] = value + offer.sympathy;
  } else {
    if (actor.flags?.[MODULE_ID]?.adjustments?.[offer.id]) {
      ui.notifications.warn(text.Busy);
      return;
    }
    Object.assign(changes, adjustmentPatch(offer.id, offer.source));
  }
  // Баланс и отметка карточки сохраняются одним обновлением владельца.
  await actor.update(changes);
}

export function renderActions(message, html) {
  const data = message.flags?.[MODULE_ID];
  const offers = data?.offers;
  const spend = offers?.spend !== undefined;
  const card = html.querySelector(spend ? ".pbta-chat-card" : ".horror-movie-world-pbta.hmw-result");
  if (!card || !offers) return;
  card.querySelectorAll(".hmw-claim, .hmw-payment").forEach(element => element.remove());
  if (spend && card.dataset.itemId !== data.itemId) return;
  for (const [key, value] of Object.entries(offers)) {
    if (spend && key !== "spend") continue;
    const offer = action(key, value);
    const actor = offer && recipient(message, key);
    if (!actor) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "hmw-claim";
    button.dataset.claim = key;
    let confirm;
    if (spend) {
      const payment = document.createElement("div");
      payment.className = `${MODULE_ID} hmw-payment`;
      if (data.confirm) {
        confirm = document.createElement("input");
        confirm.type = "checkbox";
        const label = document.createElement("label");
        label.append(confirm, text.CanRecover);
        payment.append(label);
      }
      payment.append(button);
      card.append(payment);
    } else card.append(button);
    const update = () => {
      const done = claimed(actor, message, key);
      button.disabled = done || !!(confirm && !confirm.checked);
      if (confirm) confirm.parentElement.hidden = done;
      const label = done ? `✓ ${spend ? text.Spent : text.Received}` : offer.label;
      button.textContent = key === "help" ? `${actor.name} · ${label}` : label;
    };
    confirm?.addEventListener("change", update);
    update();
    button.addEventListener("click", async event => {
      event.stopPropagation();
      if (button.disabled) return;
      button.disabled = true;
      try {
        await inOrder(actor, () => claim(actor, message, key, offer, value, confirm?.checked));
      } catch (error) {
        console.error(text.Error, error);
        ui.notifications.error(text.Error);
      } finally {
        update();
      }
    });
  }
}
