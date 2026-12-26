import assert from "node:assert/strict";
import { test } from "node:test";
import { setupSheet, metadata } from "./fixture.js";

const scope = metadata.id;
const tick = () => new Promise(resolve => setImmediate(resolve));

function setup(type = "nerd") {
  const sheet = setupSheet();
  const { actor, api } = sheet;
  Object.assign(actor, { id: "one", name: "Аня", visible: true, items: { contents: [] } });
  actor.flags[scope] = { archetypeId: type, commonMovesGranted: true };
  const person = { type: "character", visible: true, id: "two", name: "Борис" };
  game.users = { getDesignatedUser: () => undefined };
  game.actors = { contents: [
    actor, person,
    { ...person, id: "hidden", name: "Секрет", visible: false },
    { ...person, id: "npc", type: "npc" }
  ] };
  let n = 0;
  foundry.utils = { randomID: () => "manual" + ++n };
  document.querySelector(".sheet-wrapper").insertAdjacentHTML("beforeend",
    '<div class="tab description" data-tab="description"><div class="sheet-tab"><div class="cell--bio">Биография</div></div></div>');
  return { ...sheet, person, bonds: api.relationships, resources: api.uniqueResources };
}

const backup = { good: ["trust", "intel"], bad: ["slow", "weak"], notes: "Смена № 2" };
const shelter = { good: ["hidden", "supplies"], bad: ["far", "small"], notes: "Маяк" };
const car = { good: ["radio"], bad: ["start"] };

test("Все десять архетипов получают по шесть вариантов отношений, ресурсы доступны по буклету", async () => {
  const { actor, api, resources, bonds, render } = setup();
  const book = api.archetypes.load();
  assert.deepEqual(Object.keys(bonds.load().prompts), book.map(type => type.id));
  const bio = document.querySelector(".cell--bio");
  for (const { id } of book) {
    actor.flags[scope].archetypeId = id;
    await render();
    await render();
    assert.equal(document.querySelectorAll(".hmw-details").length, 1);
    assert.equal(document.querySelector(".cell--bio"), bio);
    const options = bonds.choices(actor, id).prompts;
    assert.equal(new Set(options.map(entry => entry.description)).size, 6);
    assert.equal(options.length, 6);
    assert.deepEqual(resources.list(actor).map(r => r.id), { survivor: ["shelter"], sheriff: ["backup"] }[id] ?? []);
  }
  assert.equal(actor.writes.length, 0);
});

test("Убежище и подкрепление проверяют число качеств, уникальность и варианты хода смерти", async () => {
  const { actor, resources, api } = setup("survivor");
  await resources.save(actor, "backup", backup);
  await resources.markUsed(actor, "shelter", true);
  for (const good of [["hidden"], ["hidden", "hidden"], ["hidden", "fake"], ["defense", "hidden", "supplies"]]) {
    await resources.save(actor, "shelter", { ...shelter, good });
  }
  assert.equal(actor.writes.length, 0);
  assert.ok(await resources.save(actor, "shelter", shelter));
  assert.ok(await resources.save(actor, "shelter", { ...shelter, good: [...shelter.good, "defense"], death: "add" }));
  assert.ok(await resources.save(actor, "shelter", { ...shelter, bad: ["far"], death: "remove" }));
  await api.archetypes.applySelection(actor, "sheriff", 0);
  assert.ok(await resources.save(actor, "backup", backup));
  assert.ok(await resources.markUsed(actor, "backup", true));
  assert.ok(!await resources.save(actor, "backup", { ...backup, death: "add", good: [...backup.good, "combat"] }));
  assert.ok(await resources.save(actor, "backup", { ...backup, bad: ["slow"], death: "remove" }));
  assert.ok(resources.list(actor)[0].used);
  await api.archetypes.applySelection(actor, "survivor", 0);
  assert.equal(resources.list(actor)[0].notes, "Маяк");
  assert.equal(resources.list(actor)[0].bad.filter(r => r.selected).length, 1);
  await api.archetypes.applySelection(actor, "sheriff", 0);
  assert.ok(resources.list(actor)[0].used);
  await resources.markUsed(actor, "backup", false);
  assert.ok(!resources.list(actor)[0].used);
});

test("Тачка требует выбранного и выданного хода. Повторный выбор возвращает её без перезаписи", async () => {
  const { actor, resources, render } = setup("sheriff");
  const flags = actor.flags[scope];
  flags.choices = { sheriff: { picked: ["car", "gun"] } };
  flags.specialGranted = { car: true, gun: true, ghosts: true, fearsheriff: true, deathsheriff: true };
  assert.ok(!await resources.save(actor, "car", car));
  actor.items.contents.push({ flags: { [scope]: { moveId: "car" } } });
  assert.ok(!await resources.save(actor, "car", { good: ["radio", "room"], bad: ["start"] }));
  assert.ok(await resources.save(actor, "car", car));
  flags.choices.sheriff.picked = ["ghosts", "gun"];
  await render();
  assert.equal(document.querySelector("[data-resource=car]"), null);
  flags.choices.sheriff.picked = ["car", "gun"];
  await render();
  assert.match(document.querySelector("[data-resource=car]").textContent, /радиосвязь.*Плохо заводится/s);
  assert.equal(actor.writes.length, 1);
});

test("Выбор партнёра исключает свой лист, NPC и скрытые документы. Связь отслеживает переименование", async () => {
  const { actor, bonds, person } = setup();
  assert.deepEqual(bonds.choices(actor, "nerd").people, [{ id: "two", name: "Борис" }]);
  for (const actorId of ["one", "hidden", "npc", "absent"]) {
    assert.ok(!await bonds.save(actor, "nerd", { actorId, prompt: "secret" }));
  }
  await bonds.save(actor, "nerd", { actorId: "two", prompt: "protect" });
  await bonds.save(actor, "nerd", { name: " Аня ", prompt: "love" });
  await bonds.save(actor, "sheriff", { actorId: "two", prompt: "protect" });
  assert.equal(actor.writes.length, 0);
  assert.ok(await bonds.save(actor, "nerd", { actorId: "two", prompt: "secret" }));
  assert.ok(!await bonds.save(actor, "nerd", { actorId: "two", prompt: "love" }));
  assert.ok(!await bonds.save(actor, "nerd", { name: "Борис", prompt: "love" }));
  assert.deepEqual(bonds.choices(actor, "nerd").people, []);
  person.name = "Другое имя";
  assert.equal(bonds.list(actor)[0].name, person.name);
  person.visible = false;
  assert.equal(bonds.list(actor)[0].name, "Персонаж недоступен");
  assert.equal(actor.writes.length, 1);
  assert.ok(!person.flags);
});

test("За одну связь начисляется ровно +2, включая двойной клик, правку, скрытие и повторный вход", async () => {
  const { actor, bonds, render } = setup();
  const data = { actorId: "two", prompt: "drift", notes: "Наша история" };
  await bonds.save(actor, "nerd", data);
  const [{ key }] = bonds.list(actor);
  await Promise.all([bonds.play(actor, "nerd", key), bonds.play(actor, "nerd", key)]);
  assert.equal(actor.system.attributes.hmwSympathy.value, 2);
  assert.equal(actor.writes.length, 2);
  assert.equal(Object.keys(actor.writes[1]).length, 2);
  await bonds.save(actor, "nerd", { key, prompt: "shame" });
  await bonds.hide(actor, "nerd", key);
  assert.deepEqual(bonds.list(actor), []);
  await bonds.save(actor, "nerd", data);
  await bonds.play(actor, "nerd", key);
  assert.equal(actor.system.attributes.hmwSympathy.value, 2);
  await render();
  assert.equal(document.querySelectorAll(".hmw-done").length, 1);
  const next = setup();
  next.actor.flags = structuredClone(actor.flags);
  next.actor.system = structuredClone(actor.system);
  await next.render();
  assert.equal(document.querySelector("[data-hmw=play]"), null);
  assert.equal(next.actor.writes.length, 0);
  assert.equal(next.bonds.list(next.actor)[0].notes, data.notes);
});

test("Очки, внесённые вручную, не начисляются снова при появлении героя в списке", async () => {
  const { actor, person, bonds } = setup();
  person.visible = false;
  assert.ok(await bonds.save(actor, "nerd", { name: "Борис", prompt: "family", alreadyPlayed: true }));
  assert.ok(!await bonds.save(actor, "nerd", { name: "  бОРИС ", prompt: "shame" }));
  person.visible = true;
  assert.deepEqual(bonds.choices(actor, "nerd").people, []);
  const [{ key }] = bonds.list(actor);
  await bonds.hide(actor, "nerd", key);
  await bonds.save(actor, "nerd", { actorId: "two", prompt: "love" });
  assert.equal(bonds.list(actor)[0].key, key);
  await bonds.play(actor, "nerd", key);
  assert.equal(actor.system.attributes.hmwSympathy.value, 0);
});

test("Лист экранирует имена и записи. Две разные связи дают +4 и сохраняются по архетипам", async () => {
  const { actor, bonds, api, render } = setup();
  await bonds.save(actor, "nerd", { name: "<img src=x>", prompt: "family", notes: "<script>1</script>" });
  await bonds.save(actor, "nerd", { name: "К. П.", prompt: "secret" });
  await render();
  assert.equal(document.querySelector(".hmw-details img, .hmw-details script"), null);
  assert.match(document.querySelector(".hmw-details").textContent, /<script>1/);
  for (const button of document.querySelectorAll("[data-hmw=play]")) button.click();
  await tick();
  assert.equal(actor.system.attributes.hmwSympathy.value, 4);
  await api.archetypes.applySelection(actor, "sheriff", 0);
  assert.deepEqual(bonds.list(actor), []);
  await api.archetypes.applySelection(actor, "nerd", 0);
  assert.equal(bonds.list(actor).filter(row => row.played).length, 2);
});

test("Наблюдатель видит записи без кнопок, право на запись проверяется заново", async () => {
  const { actor, app, bonds, resources, render } = setup("sheriff");
  await bonds.save(actor, "sheriff", { actorId: "two", prompt: "law" });
  const [{ key }] = bonds.list(actor);
  actor.isOwner = app.isEditable = false;
  actor.flags[scope].specialGranted = { fearsheriff: true, deathsheriff: true };
  await render();
  assert.equal(document.querySelectorAll(".hmw-details button, .hmw-details input:enabled").length, 0);
  assert.equal(document.querySelectorAll(".hmw-bond").length, 1);
  await bonds.play(actor, "sheriff", key);
  await bonds.hide(actor, "sheriff", key);
  await bonds.save(actor, "sheriff", { key, prompt: "help" });
  await resources.save(actor, "backup", backup);
  await resources.markUsed(actor, "backup", true);
  assert.equal(actor.writes.length, 1);
});

function mockEditor() {
  let dialog;
  foundry.applications.api = { DialogV2: { wait: options => new Promise(resolve => {
    const form = document.createElement("form");
    document.body.append(form);
    form.append(options.content);
    for (const action of options.buttons) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.action = action.action;
      button.addEventListener("click", event => {
        resolve(action.callback ? action.callback(event, button) : action.action);
        form.remove();
      });
      form.append(button);
    }
    options.render(null, { element: form, setPosition() {} });
    dialog = form;
  }) } };
  return async selector => {
    document.querySelector(selector).click();
    await tick();
    return query => dialog.querySelector(query);
  };
}

test("При отсутствии доступных героев можно ввести имя. Отмена и смена прав не меняют актёра", async () => {
  const { actor, render, person, bonds } = setup();
  person.visible = false;
  await render();
  const open = mockEditor();
  for (const mode of ["cancel", "lost", "save"]) {
    const get = await open("[data-hmw=add]");
    assert.equal(get("select"), null);
    assert.ok(!get("[data-manual]").hidden);
    assert.ok(get("[data-action=apply]").disabled);
    get("[name=person]").value = "Джейн";
    get('[value="drift"]').click();
    assert.ok(!get("[data-action=apply]").disabled);
    if (mode === "lost") actor.isOwner = false;
    get(mode === "cancel" ? "[data-action=cancel]" : "[data-action=apply]").click();
    await tick();
    actor.isOwner = true;
    await render();
    assert.equal(actor.writes.length, mode === "save" ? 1 : 0);
  }
  assert.equal(bonds.list(actor)[0].name, "Джейн");
});

test("Редактор убежища требует два достоинства и два недостатка, редактирование можно отменить", async () => {
  const { actor, resources, render } = setup("survivor");
  await render();
  const open = mockEditor();
  const get = await open("[data-hmw=resource]");
  const apply = get("[data-action=apply]");
  for (const option of ["hidden", "supplies", "small"]) {
    get(`[value="${option}"]`).click();
    assert.ok(apply.disabled);
  }
  assert.ok(get("[value=defense]").disabled);
  get("[value=far]").click();
  assert.ok(!apply.disabled);
  get("textarea").value = "Маяк";
  apply.click();
  await tick();
  assert.equal(resources.list(actor)[0].notes, "Маяк");
  await render();
  const edit = await open("[data-hmw=resource]");
  assert.ok(edit("[value=small]").checked);
  edit("textarea").value = "Другое место";
  edit("[data-action=cancel]").click();
  await tick();
  assert.equal(resources.list(actor)[0].notes, "Маяк");
  assert.equal(actor.writes.length, 1);
});

test("Свой вариант хранит отдельный текст и подробности, редактирование сохраняет отыгрыш", async () => {
  const { actor, render, bonds } = setup("innocent");
  await render();
  const open = mockEditor();
  const get = await open("[data-hmw=add]");
  get("select").value = "two";
  assert.ok(get("[data-custom]").hidden);
  get('[value="custom"]').click();
  assert.ok(!get("[data-custom]").hidden);
  get("[name=custom]").value = "   ";
  const refresh = () => get("[name=custom]").dispatchEvent(new document.defaultView.Event("input", { bubbles: true }));
  refresh();
  assert.ok(get("[data-action=apply]").disabled);
  assert.ok(!await bonds.save(actor, "innocent", { actorId: "two", prompt: "custom", custom: " " }));
  get("[name=custom]").value = " Текст <img src=x>\nиз двух строк ";
  get("[name=notes]").value = "Подробности связи";
  refresh();
  get("[data-action=apply]").click();
  await tick();
  const [row] = bonds.list(actor);
  assert.equal(row.description, "Текст <img src=x>\nиз двух строк");
  assert.equal(row.notes, "Подробности связи");
  await bonds.play(actor, "innocent", row.key);
  await render();
  assert.ok(!document.querySelector(".hmw-bond img"));
  const edit = await open("[data-hmw=edit]");
  assert.ok(edit('[value="custom"]').checked);
  assert.equal(edit("[name=custom]").value, row.description);
  edit("[name=custom]").value = "Мы больше не друзья";
  edit("[data-action=apply]").click();
  await tick();
  assert.equal(bonds.list(actor)[0].description, "Мы больше не друзья");
  assert.equal(bonds.list(actor)[0].played, true);
  assert.ok(!await bonds.play(actor, "innocent", row.key));
  assert.equal(actor.system.attributes.hmwSympathy.value, 2);
});
