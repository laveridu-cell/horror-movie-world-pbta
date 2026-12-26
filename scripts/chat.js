import { offersFor, renderActions } from "./chat-actions.js";
import { labels } from "../data/sheet-config.js";
import { MODULE_ID, renderTemplate } from "./resources.js";

// В редакторе PbtA исходы хранятся как HTML. Для карточки берём только текст,
// сохраняя абзацы и пункты. Handlebars экранирует его и имя предмета.
function instructionText(html) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const fragment = template.content;
  fragment.querySelectorAll("script, style").forEach(node => node.remove());
  fragment.querySelectorAll("li").forEach(node => node.prepend("• "));
  fragment.querySelectorAll("p, li, div, br").forEach(node => node.after("\n"));
  return fragment.textContent.trim();
}

// Исключения архетипа применяем к карточке конкретного броска.
// Само описание предмета, отметки на листе и очки симпатии не меняются.
function instructions(item, move, applied, result, upgrade) {
  if (!item) return;
  const replacement = applied.find(effect => effect.replace?.[result]);
  const lines = [replacement?.replace[result] ?? instructionText(item.system.moveResults[result]?.value ?? "")];
  for (const effect of applied) {
    const notes = [];
    if (effect === upgrade) notes.push(labels.Moves.Upgrade);
    if (effect.note) notes.push(effect.note);
    if (effect[result]) notes.push(effect[result]);
    if (effect.extraQuestion) {
      if (result === "failure") notes.push(...move.list.entries.map(entry => "• " + entry));
      else notes.push(labels.Moves.Extra);
    }
    if (effect.questions && result !== "failure") {
      notes.push(labels.Moves.Questions, ...effect.move.questions.map(entry => "• " + entry));
    }
    if (notes.length) lines.push(effect.move.name + " · " + notes.join("\n"));
  }
  return lines.join("\n");
}

export async function postResult({ actor, target, item, move, roll, stat, value, modifiers, base, result, reduced, applied = [], upgrade }) {
  const text = labels.Chat;
  const content = await renderTemplate("chat-result.hbs", {
    title: item?.name, helper: actor.name, target: target?.name,
    stat: labels.Stats[stat], value, modifiers,
    faces: roll.dice.flatMap(die => die.results.map(face => face.result)).join(" + "),
    dice: await roll.render(),
    total: roll.total, result, category: text[result],
    injury: reduced ? labels.Injury[stat] : null,
    explanation: base === "success" ? text.LowerSuccess : text.LowerPartial,
    instructions: instructions(item, move, applied, result, upgrade),
    text
  });
  const flags = { [MODULE_ID]: {
    stat, base, result, actorUuid: actor.uuid, offers: offersFor(move, result, applied, target)
  } };
  if (item) {
    flags.pbta = { itemUuid: item.uuid };
    flags[MODULE_ID].moveId = item.flags[MODULE_ID].moveId;
  }
  return roll.toMessage({
    author: game.user.id,
    speaker: foundry.documents.ChatMessage.getSpeaker({ actor, token: actor.token }),
    content,
    flags
  }, { messageMode: game.settings.get("core", "messageMode") });
}

export function renderResult(message, html) {
  if (!message.flags?.[MODULE_ID]) return;
  renderActions(message, html);
  // Сохраняем видимость текстовых напоминаний на карточках из старых версий.
  if (message.flags?.[MODULE_ID]?.result !== "failure") return;
  if (!message.isAuthor || !message.isContentVisible) {
    html.querySelector(".horror-movie-world-pbta .hmw-reminder")?.remove();
  }
}
