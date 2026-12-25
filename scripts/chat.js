import { renderTemplate } from "./resources.js";

export function renderResult(text = "") {
  return renderTemplate("chat-result.hbs", { text });
}
