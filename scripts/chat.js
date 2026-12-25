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

export async function postResult({ actor, item, roll, stat, value, modifiers, base, result, reduced }) {
  const text = labels.Chat;
  const content = await renderTemplate("chat-result.hbs", {
    title: item?.name,
    stat: labels.Stats[stat], value, modifiers,
    faces: roll.dice.flatMap(die => die.results.map(face => face.result)).join(" + "),
    dice: await roll.render(),
    total: roll.total, result, category: text[result],
    injury: reduced ? labels.Injury[stat] : null,
    explanation: base === "success" ? text.LowerSuccess : text.LowerPartial,
    instructions: item && instructionText(item.system.moveResults[result]?.value ?? ""),
    reminder: result === "failure" ? text.Sympathy : null,
    text
  });
  const flags = { [MODULE_ID]: { stat, base, result } };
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

// Напоминание остаётся частью единственной карточки и не всплывает заново при входе.
export function filterReminder(message, html) {
  if (message.flags?.[MODULE_ID]?.result !== "failure") return;
  if (!message.isAuthor || !message.isContentVisible) {
    html.querySelector(".horror-movie-world-pbta .hmw-reminder")?.remove();
  }
}
