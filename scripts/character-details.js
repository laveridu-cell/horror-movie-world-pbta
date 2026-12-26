import { labels } from "../data/sheet-config.js";
import { canEdit, renderTemplate } from "./resources.js";
import { current } from "./archetypes.js";
import * as unique from "./unique-resources.js";
import * as bonds from "./relationships.js";

const text = labels.Details;

export function renderDetails(actor, editable) {
  return renderTemplate("character-details.hbs", {
    text, editable, resources: unique.list(actor), relationships: bonds.list(actor), reward: bonds.reward
  });
}

async function editor({ file, title, data, refresh, read, hide }) {
  const content = document.createElement("div");
  content.innerHTML = await renderTemplate(file, data);
  const buttons = [{
    action: "apply", label: text.Save, default: true,
    callback: (_event, button) => read(button.form.querySelector(".hmw-editor"))
  }];
  if (hide) buttons.push({ action: "hide", label: text.Hide, callback: () => "hide" });
  buttons.push({ action: "cancel", label: text.Cancel });
  return foundry.applications.api.DialogV2.wait({
    window: { title }, position: { width: 540 }, content, buttons, modal: true, rejectClose: false,
    render: (_event, dialog) => {
      const root = dialog.element.querySelector(".hmw-editor");
      const save = dialog.element.querySelector('button[data-action="apply"]');
      const update = () => { save.disabled = !refresh(root); };
      root.oninput = update;
      root.onchange = () => {
        update();
        dialog.setPosition({ height: "auto" });
      };
      update();
    }
  });
}

function readResource(root) {
  const checked = side => [...root.querySelectorAll(`input[name="${side}"]:checked`)].map(input => input.value);
  return {
    good: checked("good"), bad: checked("bad"),
    death: root.querySelector("select")?.value ?? "", notes: root.querySelector("textarea").value
  };
}

function resourceDialog(actor, id) {
  const resource = unique.list(actor).find(r => r.id === id);
  if (!resource) return;
  return editor({
    file: "unique-resource.hbs", title: resource.name, data: { ...resource, text }, read: readResource,
    refresh(root) {
      const choice = readResource(root);
      const limits = unique.limits(id, choice.death);
      let valid = true;
      for (const field of root.querySelectorAll("[data-side]")) {
        const side = field.dataset.side;
        const count = choice[side].length;
        field.querySelector("legend span").textContent = `${count}/${limits[side]}`;
        if (count !== limits[side]) valid = false;
        for (const input of field.querySelectorAll("input")) {
          input.disabled = !input.checked && count >= limits[side];
        }
      }
      return valid;
    }
  });
}

function bondDialog(actor, type, key) {
  const data = bonds.choices(actor, type, key);
  if (!data) return;
  return editor({
    file: "relationship.hbs", title: key ? text.EditTitle : text.AddTitle, data, hide: !!key,
    refresh(root) {
      const target = root.querySelector("select");
      if (target) root.querySelector("[data-manual]").hidden = target.value !== "manual";
      const chosen = target && target.value !== "manual" ? target.value : root.querySelector("[name=person]")?.value.trim();
      const prompt = root.querySelector("[name=prompt]:checked")?.value;
      root.querySelector("[data-custom]").hidden = prompt !== "custom";
      return (key || chosen) && prompt && (prompt !== "custom" || root.querySelector("[name=custom]").value.trim());
    },
    read(root) {
      const target = root.querySelector("select")?.value ?? "manual";
      return {
        key, actorId: target === "manual" ? "" : target,
        name: root.querySelector("[name=person]")?.value,
        prompt: root.querySelector("[name=prompt]:checked")?.value,
        custom: root.querySelector("[name=custom]").value,
        notes: root.querySelector("[name=notes]").value,
        alreadyPlayed: root.querySelector("[name=accounted]")?.checked ?? false
      };
    }
  });
}

export function bindDetails(panel, app, type, reportError) {
  const { actor } = app;
  const writable = () => app.isEditable && canEdit(actor) && current(actor)?.id === type;
  panel.addEventListener("change", async event => {
    event.stopPropagation();
    const input = event.target;
    if (!input.matches("[data-used]") || input.disabled || !writable()) return;
    input.disabled = true;
    try {
      await unique.markUsed(actor, input.closest("[data-resource]").dataset.resource, input.checked);
    } catch (error) {
      input.checked = !input.checked;
      reportError(error);
    } finally {
      input.disabled = !writable();
    }
  });
  panel.addEventListener("click", async event => {
    const button = event.target.closest("button[data-hmw]");
    if (!button || button.disabled || !writable()) return;
    event.preventDefault();
    event.stopPropagation();
    const action = button.dataset.hmw;
    const key = button.closest("[data-bond]")?.dataset.bond;
    const id = button.closest("[data-resource]")?.dataset.resource;
    button.disabled = true;
    try {
      if (action === "play") {
        await bonds.play(actor, type, key);
        return;
      }
      const result = await (id ? resourceDialog(actor, id) : bondDialog(actor, type, key));
      if (!result || result === "cancel") return;
      if (!writable()) return ui.notifications.warn(text.Changed);
      if (result === "hide") await bonds.hide(actor, type, key);
      else if (id) {
        if (!await unique.save(actor, id, result)) ui.notifications.warn(text.Changed);
      } else if (!await bonds.save(actor, type, result)) ui.notifications.warn(text.Conflict);
    } catch (error) {
      reportError(error);
    } finally {
      button.disabled = !writable();
    }
  });
}
