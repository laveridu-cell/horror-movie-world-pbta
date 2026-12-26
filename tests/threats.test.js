import assert from "node:assert/strict";
import { test } from "node:test";
import { hooks, metadata, read, setupSheet } from "./fixture.js";

const scope = metadata.id;
const tick = () => new Promise(resolve => setImmediate(resolve));

function setupThreat() {
  const { actor, app } = setupSheet();
  Object.assign(actor, { type: "npc", name: "Гость", img: "guest.webp" });
  actor.system = { attributes: { legacy: { value: 3 } } };
  const wrapper = document.querySelector(".sheet-wrapper");
  wrapper.innerHTML = [
    '<div class="sheet-header"><div class="sheet-header__fields">',
    '<div class="cell--image"><img data-edit="img" class="profile-img" src="guest.webp"></div>',
    '<input class="input--title" name="name" value="Гость"></div></div>',
    '<section class="sheet-top"><input name="legacy" value="3"></section>',
    '<section class="sheet-bottom"></section>'
  ].join("");
  const render = () => hooks.renderPbtaActorNpcSheet(app, [wrapper.closest("form")]);
  const saved = () => actor.flags[scope]?.threat;
  async function edit() {
    let finish;
    const element = document.createElement("form");
    foundry.applications.api = { DialogV2: { wait: options => new Promise(resolve => {
      element.append(options.content);
      element.insertAdjacentHTML("beforeend", '<button data-action="apply"></button>');
      options.render(null, { element, setPosition() {} });
      finish = async (apply = true, lock = true) => {
        const button = element.querySelector("[data-action=apply]");
        if (lock) button.disabled = true;
        resolve(apply ? options.buttons[0].callback(null, button) : "cancel");
        await tick();
      };
    }) } };
    wrapper.querySelector(".hmw-edit-threat").click();
    await tick();
    const field = key => element.elements.namedItem(key);
    const set = (key, value) => {
      const input = field(key);
      input.value = value;
      const event = input.tagName === "SELECT" ? "change" : "input";
      input.dispatchEvent(new document.defaultView.Event(event, { bubbles: true }));
    };
    return { field, set, finish, apply: element.querySelector("[data-action=apply]") };
  }
  return { actor, app, wrapper, render, saved, edit };
}

test("Люди → Стрёмные местные сохраняются, даже если на время отправки заблокирована кнопка", async () => {
  const { actor, wrapper, render, saved, edit } = setupThreat();
  await render();
  const form = await edit();
  form.set("category", "people");
  form.set("type", "locals");
  assert.ok(!form.apply.disabled);
  const moves = form.field("moves").value.split("\n");
  assert.equal(moves.length, 6);
  await form.finish();
  assert.equal(actor.writes.length, 1);
  assert.equal(saved().type, "locals");
  assert.deepEqual(saved().variants.locals.moves, moves);
  assert.equal(wrapper.querySelector(".hmw-kind strong").textContent, "Стрёмные местные");
  assert.match(wrapper.querySelector(".hmw-impulse").textContent, /Выводить из себя/);
  assert.deepEqual([...wrapper.querySelectorAll(".hmw-threat-moves li")].map(li => li.textContent), moves);
  await render();
  assert.equal(wrapper.querySelectorAll(".hmw-threat-moves li").length, 6);
  assert.equal(wrapper.querySelector(".hmw-native"), null);
  assert.equal(wrapper.querySelector("[name=legacy]").value, "3");
});

test("Без повторного вызова хука от PbtA лист сразу показывает сохранённый тип и ручные правки", async () => {
  const { actor, wrapper, render, edit } = setupThreat();
  await render();
  const form = await edit();
  form.set("category", "place");
  form.set("type", "roads");
  form.set("moves", "Один ход");
  await form.finish(true, false);
  assert.equal(actor.writes.length, 1);
  assert.equal(wrapper.querySelector(".hmw-kind strong")?.textContent, "Дороги");
  assert.equal(wrapper.querySelector(".hmw-threat-moves li").textContent, "Один ход");
  const second = await edit();
  second.set("moves", "Другое описание");
  await second.finish();
  assert.equal(wrapper.querySelectorAll(".hmw-threat-moves li").length, 1);
  assert.equal(wrapper.querySelector(".hmw-threat-moves li").textContent, "Другое описание");
});

test("Принудительная отправка формы без типа или имени не сохраняет пустую угрозу", async () => {
  const { actor, render, edit } = setupThreat();
  await render();
  const first = await edit();
  first.set("category", "people");
  await first.finish();
  const second = await edit();
  second.set("category", "custom");
  second.set("categoryName", "Категория");
  second.set("typeName", "   ");
  await second.finish();
  assert.equal(actor.writes.length, 0);
});

test("Если запись отклонена, лист не показывает несохранённую угрозу и сообщает об ошибке", async t => {
  const { actor, wrapper, render, edit } = setupThreat();
  await render();
  const form = await edit();
  form.set("category", "people");
  form.set("type", "locals");
  actor.update = async () => undefined;
  t.mock.method(console, "error", () => {});
  const error = t.mock.fn();
  ui.notifications.error = error;
  await form.finish();
  assert.equal(error.mock.callCount(), 1);
  assert.match(error.mock.calls[0].arguments[0], /сохранить угрозу/);
  assert.equal(wrapper.querySelector(".hmw-kind"), null);
});

test("Все 19 типов угроз заполняют импульс и ходы, отмена не затрагивает старый лист", async () => {
  const { actor, wrapper, render, edit } = setupThreat();
  const photo = wrapper.querySelector(".profile-img");
  const original = structuredClone(actor.system);
  await Promise.all([render(), render()]);
  assert.equal(wrapper.querySelectorAll(".hmw-edit-threat").length, 1);
  assert.equal(wrapper.querySelector(".profile-img"), photo);
  assert.equal(wrapper.querySelector("[name=name]").value, "Гость");
  assert.equal(wrapper.querySelector("[name=legacy]").value, "3");
  const groups = JSON.parse(read("data/threats.json"));
  assert.deepEqual(groups.map(group => [group.name, group.types.length]), [["Монстр", 9], ["Люди", 4], ["Место", 6]]);
  assert.equal(groups[2].moves.length, 8);
  assert.equal(new Set(groups.flatMap(group => group.types.map(entry => entry.id))).size, 19);
  const { field, set, apply, finish } = await edit();
  assert.ok(apply.disabled && field("type").disabled);
  for (const group of groups) {
    set("category", group.id);
    assert.ok(apply.disabled);
    assert.equal(field("type").options.length, group.types.length + 2);
    for (const entry of group.types) {
      set("type", entry.id);
      assert.equal(field("impulse").value, entry.impulse);
      assert.deepEqual(field("moves").value.split("\n"), entry.moves ?? group.moves);
      assert.ok(!apply.disabled);
    }
  }
  await finish(false);
  assert.equal(actor.writes.length, 0);
  assert.deepEqual(actor.system, original);
});

test("Правки типов независимы, у своего типа можно взять за основу готовую угрозу", async () => {
  const { actor, wrapper, render, saved, edit } = setupThreat();
  await render();
  const first = await edit();
  first.set("category", "monster");
  first.set("type", "slasher");
  first.set("moves", "Первый\n\nВторой\n");
  first.set("impulse", "Изменённый импульс");
  first.set("notes", "Запись мастера");
  first.set("type", "vampire");
  assert.match(first.field("impulse").value, /Соблазнять/);
  first.set("type", "slasher");
  assert.equal(first.field("moves").value, "Первый\nВторой");
  await first.finish();
  await render();
  assert.equal(wrapper.querySelectorAll(".hmw-threat-moves li").length, 2);
  assert.match(wrapper.querySelector(".hmw-impulse").textContent, /Изменённый/);
  const second = await edit();
  second.set("type", "custom");
  assert.ok(second.apply.disabled);
  assert.equal(second.field("moves").value, "Первый\nВторой");
  second.set("typeName", "Другой тип");
  second.set("moves", "Первый\nТретий");
  await second.finish();
  await render();
  assert.equal(saved().variants.monsterCustom.categoryName, "Монстр");
  assert.deepEqual(saved().variants.monsterCustom.moves, ["Первый", "Третий"]);
  const third = await edit();
  third.set("type", "slasher");
  assert.equal(third.field("moves").value, "Первый\nВторой");
  assert.equal(third.field("notes").value, "Запись мастера");
  await third.finish();
  assert.equal(actor.writes.length, 3);
  assert.ok(actor.writes.flatMap(Object.keys).every(path => path.startsWith("flags." + scope + ".threat.")));
  assert.equal(actor.system.attributes.legacy.value, 3);
});

test("Своя категория и тип с нуля, редактируемые поля и ходы выводятся обычным текстом", async () => {
  const { wrapper, render, saved, edit } = setupThreat();
  await render();
  const { set, field, apply, finish } = await edit();
  set("category", "custom");
  assert.equal(field("moves").value, "");
  set("categoryName", "  ");
  set("typeName", "<img src=x>");
  assert.ok(apply.disabled);
  set("categoryName", "Аномалия");
  set("moves", "Начало\n<script>1</script>");
  set("description", "Первая строка\nВторая строка");
  set("tips", "Совет");
  set("appearance", "Внешность");
  set("notes", "</textarea><img>");
  assert.ok(!apply.disabled);
  await finish();
  await render();
  await render();
  assert.equal(wrapper.querySelector(".hmw-native"), null);
  assert.equal(wrapper.querySelectorAll(".hmw-threat-body").length, 1);
  assert.equal(wrapper.querySelector(".hmw-kind strong").textContent, "<img src=x>");
  assert.equal(wrapper.querySelectorAll(".hmw-threat-body img, .hmw-kind img, script").length, 0);
  assert.equal(saved().description, "Первая строка\nВторая строка");
  const again = await edit();
  assert.equal(again.field("notes").value, "</textarea><img>");
  assert.equal(again.field("typeName").value, "<img src=x>");
  assert.equal(again.field("moves").value, "Начало\n<script>1</script>");
  await again.finish(false);
});

test("Угроза учитывает штатные права при открытии и записи, защищает от устаревшей формы", async () => {
  const { actor, app, render, wrapper, edit } = setupThreat();
  for (const prop of ["limited", "pack"]) {
    actor[prop] = true;
    await render();
    assert.equal(wrapper.querySelector(".hmw-threat-body"), null);
    delete actor[prop];
  }
  actor.system.customType = "extra";
  await render();
  assert.equal(wrapper.querySelector(".hmw-threat-body"), null);
  delete actor.system.customType;
  actor.isOwner = false;
  await render();
  assert.ok(wrapper.querySelector(".hmw-threat-body"));
  assert.equal(wrapper.querySelector(".hmw-edit-threat"), null);
  actor.isOwner = true;
  app.isEditable = false;
  await render();
  assert.equal(wrapper.querySelector(".hmw-edit-threat"), null);
  app.isEditable = true;
  await render();
  const first = await edit();
  first.set("category", "place");
  first.set("type", "homes");
  actor.isOwner = false;
  await first.finish();
  actor.isOwner = true;
  const second = await edit();
  second.set("category", "people");
  second.set("type", "locals");
  let warning;
  ui.notifications.warn = message => { warning = message; };
  actor.flags[scope] = { threat: { notes: "Правки другого владельца" } };
  await second.finish();
  assert.match(warning, /изменилась/);
  assert.equal(actor.writes.length, 0);
});
