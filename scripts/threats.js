import categories from "../data/threats.json" with { type: "json" };
import { labels } from "../data/sheet-config.js";
import { isActive, MODULE_ID, renderTemplate } from "./resources.js";

const text = labels.Threat;
const fields = {
  description: labels.Description, appearance: text.Appearance, tips: text.Tips, notes: labels.Notes
};
const renders = new WeakMap();

function eligible(app) {
  const { actor } = app;
  const native = game.pbta?.applications?.actor?.PbtaActorNpcSheet;
  return isActive() && actor?.type === "npc" && !actor.limited && !actor.pack
    && !actor.system?.customType && (!native || app.constructor === native);
}

function editable(app) {
  return eligible(app) && app.isEditable && app.actor.isOwner;
}

function read(actor) {
  return actor.flags?.[MODULE_ID]?.threat ?? {};
}

function details(threat) {
  return Object.entries(fields).map(([key, name]) => ({ key, name, value: threat[key] ?? "" }));
}

// Ключи флагов строятся только из известных идентификаторов. Названия мастера остаются текстом.
function preset(category, type) {
  const group = categories.find(entry => entry.id === category);
  if (!group && category !== "custom") return;
  if (type === "custom") {
    return { key: category + "Custom", categoryName: group?.name ?? "", typeName: "", impulse: "", moves: [] };
  }
  const entry = group?.types.find(entry => entry.id === type);
  if (!entry) return;
  return {
    key: entry.id, categoryName: group.name, typeName: entry.name,
    impulse: entry.impulse, moves: entry.moves ?? group.moves
  };
}

function readVariant(form) {
  const value = key => form.elements.namedItem(key).value.trim();
  return {
    categoryName: value("categoryName"), typeName: value("typeName"),
    impulse: value("impulse"), moves: value("moves").split("\n").map(line => line.trim()).filter(Boolean)
  };
}

// Во время отправки DialogV2 может заблокировать кнопку. Проверяем сами поля.
function selection(form) {
  const category = form.elements.namedItem("category").value;
  const type = form.elements.namedItem("type").value;
  const base = preset(category, type);
  if (!base) return;
  const variant = readVariant(form);
  if (!variant.categoryName || !variant.typeName) return;
  return { category, type, key: base.key, variant };
}

function readThreat(form) {
  const selected = selection(form);
  if (!selected) return;
  return {
    ...selected,
    fields: Object.fromEntries(Object.keys(fields).map(key => [key, form.elements.namedItem(key).value]))
  };
}

function bindEditor(dialog, saved) {
  const root = dialog.element.querySelector(".hmw-threat-editor");
  const form = root.closest("form");
  const field = key => form.elements.namedItem(key);
  const category = field("category");
  const type = field("type");
  const apply = dialog.element.querySelector('[data-action="apply"]');
  const drafts = new Map();
  let active;

  function validate() {
    apply.disabled = !selection(form);
  }

  function refreshTypes(selected) {
    const group = categories.find(entry => entry.id === category.value);
    type.replaceChildren();
    for (const { id, name } of [{ id: "", name: text.PickType }, ...(group?.types ?? []),
      { id: "custom", name: text.Custom }]) {
      const option = document.createElement("option");
      option.value = id;
      option.textContent = name;
      type.append(option);
    }
    type.disabled = !group;
    type.value = category.value === "custom" ? "custom" : selected;
  }

  function refresh() {
    const last = active && readVariant(form);
    if (active) drafts.set(active.key, last);
    active = preset(category.value, type.value);
    const custom = type.value === "custom";
    root.querySelector("[data-custom]").hidden = !custom;
    field("categoryName").parentElement.hidden = category.value !== "custom";
    const data = drafts.get(active?.key) ?? saved.variants?.[active?.key] ?? active;
    field("categoryName").value = data?.categoryName ?? "";
    field("typeName").value = data?.typeName ?? "";
    // При создании своего варианта можно взять за основу только что открытый тип.
    const copy = custom && data === active && last ? last : data;
    field("impulse").value = copy?.impulse ?? "";
    field("moves").value = copy?.moves.join("\n") ?? "";
    field("impulse").disabled = field("moves").disabled = !active;
    validate();
    dialog.setPosition({ height: "auto" });
  }

  category.value = saved.category ?? "";
  refreshTypes(saved.type ?? "");
  refresh();
  category.onchange = () => { refreshTypes(""); refresh(); };
  type.onchange = refresh;
  root.oninput = validate;
  root.querySelector("details").ontoggle = () => dialog.setPosition({ height: "auto" });
}

async function edit(app) {
  if (!editable(app)) return;
  const saved = structuredClone(read(app.actor));
  const content = document.createElement("div");
  const values = details(saved);
  content.innerHTML = await renderTemplate("threat-editor.hbs", {
    text, categories, fields: values, expanded: values.some(field => field.value)
  });
  const result = await foundry.applications.api.DialogV2.wait({
    window: { title: `${text.Title} · ${app.actor.name}` },
    position: { width: 580 }, modal: true, rejectClose: false, content,
    render: (_event, dialog) => bindEditor(dialog, saved),
    buttons: [
      { action: "apply", label: text.Save, default: true, callback: (_event, button) => readThreat(button.form) },
      { action: "cancel", label: text.Cancel }
    ]
  });
  if (!result?.variant || !editable(app)) return;
  if (JSON.stringify(read(app.actor)) !== JSON.stringify(saved)) {
    ui.notifications.warn(text.Stale);
    return;
  }
  const path = `flags.${MODULE_ID}.threat`;
  await app.actor.update({
    [path + ".category"]: result.category,
    [path + ".type"]: result.type,
    [path + ".variants." + result.key]: result.variant,
    ...Object.fromEntries(Object.entries(result.fields).map(([key, value]) => [path + "." + key, value]))
  });
  const stored = read(app.actor);
  if (stored.category !== result.category || stored.type !== result.type || !stored.variants?.[result.key]) {
    throw new Error(text.SaveError);
  }
  return true;
}

export async function renderThreatSheet(app, html) {
  if (!eligible(app)) return;
  const wrapper = (html.querySelector ? html : html[0])?.querySelector(".sheet-wrapper");
  const header = wrapper?.querySelector(".sheet-header");
  const row = header?.querySelector(".sheet-header__fields");
  if (!row) return;

  const id = Symbol();
  renders.set(app, id);
  const saved = read(app.actor);
  const base = preset(saved.category, saved.type);
  const fragment = document.createElement("template");
  fragment.innerHTML = await renderTemplate("threat.hbs", {
    text, editable: editable(app), fields: details(saved),
    variant: saved.variants?.[base?.key] ?? base
  });
  if (renders.get(app) !== id || !eligible(app)) return;
  wrapper.classList.add(MODULE_ID, "hmw-threat");
  wrapper.closest(".window-app")?.classList.add(MODULE_ID, "hmw-window");
  row.querySelector(".hmw-threat-summary")?.remove();
  wrapper.querySelector(".hmw-threat-body")?.remove();
  row.append(fragment.content.querySelector(".hmw-threat-summary"));
  header.after(fragment.content);
  row.querySelector(".hmw-edit-threat")?.addEventListener("click", async () => {
    try {
      const changed = await edit(app);
      // Если система уже обновила лист, второй раз его не перестраиваем.
      if (changed && wrapper.isConnected && renders.get(app) === id) await renderThreatSheet(app, html);
    } catch (error) {
      console.error(text.SaveError, error);
      ui.notifications.error(text.SaveError);
    }
  });
}
