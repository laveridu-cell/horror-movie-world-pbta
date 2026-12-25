import assert from "node:assert/strict";
import { test } from "node:test";
import { hooks, metadata, setupSheet } from "./fixture.js";

const scope = metadata.id;

function setupMoves() {
  const sheet = setupSheet();
  const { actor } = sheet;
  const gm = { id: "gm", active: true, isGM: true };
  const owner = { id: "owner", active: true };
  const users = [gm, owner];
  game.user = gm;
  game.users = {
    get: id => users.find(u => u.id === id),
    getDesignatedUser: eligible => users.find(eligible)
  };
  foundry.utils = { randomID: () => "request" };
  globalThis.CONFIG = { Item: { documentClass: {
    getDefaultArtwork: data => ({ img: `pbta-default-${data.type}.svg` })
  } } };
  actor.id = "actor";
  actor.testUserPermission = user => users.includes(user);
  const items = [];
  actor.items = {
    contents: items,
    get: id => items.find(entry => entry.id === id)
  };
  function add(data) {
    const item = { ...data, id: data._id, uuid: `Actor.actor.Item.${data._id}` };
    Object.defineProperty(item, "actor", { value: actor });
    items.push(item);
    return item;
  }
  actor.toObject = () => ({ items: structuredClone(items) });
  actor.updateSource = changes => {
    items.length = 0;
    changes.items.forEach(add);
    actor.flags[scope] = { ...actor.flags[scope], commonMovesGranted: changes[`flags.${scope}.commonMovesGranted`] };
  };
  const batches = [];
  actor.createEmbeddedDocuments = async (type, moves, options) => {
    assert.equal(type, "Item");
    assert.equal(options.keepId, true);
    batches.push(moves);
    await Promise.resolve();
    return moves.map(add);
  };
  const create = () => hooks.preCreateActor(actor, {}, {}, game.user.id);
  const move = id => items.find(item => item.flags?.[scope]?.moveId === id);
  return { ...sheet, gm, owner, items, batches, add, create, move };
}

test("При создании до выбора архетипа выдаются восемь штатных ходов и все их исходы", () => {
  const { actor, items, create, move, api } = setupMoves();
  create();
  create();
  assert.ok(actor.flags[scope].commonMovesGranted);
  assert.equal(items.length, 8);
  assert.equal(new Set(items.map(item => item.flags[scope].moveId)).size, 8);
  assert.equal(new Set(items.map(item => item.id)).size, 8);
  assert.deepEqual(items.map(item => [item.name, item.system.rollType]), [
    ["Наехать", "body"], ["Прийти в себя", ""], ["Получить желаемое", "charm"],
    ["Разобраться в ситуации", "brains"], ["Словить удачу", ""],
    ["Собраться с силами", "courage"], ["Соображать на ходу", "brains"], ["Удрать", "ask"]
  ]);
  assert.equal(api.moves.loadCommon().length, 8);
  for (const item of items) {
    assert.match(item.id, /^[A-Za-z0-9]{16}$/);
    assert.equal(item.type, "move");
    assert.equal(item.img, "pbta-default-move.svg");
    assert.equal(item.system.moveType, "basic");
    assert.equal(item.system.actorType, "character");
    assert.ok(item.system.description);
    if (!item.system.rollType) continue;
    const results = item.system.moveResults;
    assert.deepEqual(Object.keys(results), ["success", "partial", "failure"]);
    for (const [key, result] of Object.entries(results)) {
      assert.equal(result.key, `system.moveResults.${key}.value`);
      assert.ok(result.value && result.label);
    }
  }
  assert.match(move("recover").system.description, /5 очков.*Невинный.*4.*Ботан.*только.*Ребёнок.*только/s);
  assert.match(move("luck").system.description, /1 очко.*до броска.*вещь.*шанс/s);
  for (const key of ["success", "partial", "failure"]) {
    assert.match(move("persuade").system.moveResults[key].value, /Второстепенный персонаж.*Персонаж другого игрока/);
  }
  for (const key of ["success", "partial"]) {
    assert.equal(move("investigate").system.moveResults[key].value.match(/\?/g).length, 6);
    assert.equal(move("improvise").system.moveResults[key].value.match(/\?/g).length, 4);
    assert.match(move("brace").system.moveResults[key].value, /помощи.*козырь/);
    assert.equal(move("attack").system.moveResults[key].value.match(/<li>/g).length, 5);
  }
});

test("Повторные открытия, копия, правки и удаление не приводят к новой выдаче", async () => {
  const { actor, api, items, batches, move, add, render } = setupMoves();
  const custom = add({ _id: "custom", name: "Наехать", type: "move", system: {} });
  await Promise.all([render(), render(), api.moves.ensureMoves(actor)]);
  assert.equal(batches.length, 1);
  assert.equal(items.length, 9);
  assert.equal(items[0], custom);
  move("attack").name = "Моё название";
  items.splice(items.indexOf(move("brace")), 1);
  await api.archetypes.applySelection(actor, "child", 0);
  await render();
  assert.equal(batches.length, 1);
  assert.equal(move("attack").name, "Моё название");
  assert.ok(!move("brace"));
  const copy = setupMoves();
  copy.actor.flags = structuredClone(actor.flags);
  structuredClone(items).forEach(copy.add);
  copy.create();
  await copy.render();
  assert.equal(copy.items.length, 8);
  assert.ok(!copy.move("brace"));
  assert.equal(copy.actor.writes.length, 0);
  assert.equal(copy.move("attack").name, "Моё название");
});

test("Предметы с известными флагами сохраняются при возобновлении неполной выдачи", async () => {
  const { actor, api, batches, items, create, move } = setupMoves();
  create();
  delete actor.flags[scope].commonMovesGranted;
  items.splice(1);
  move("attack").system.description = "Собственный текст";
  await api.moves.ensureMoves(actor);
  assert.equal(batches[0].length, 7);
  assert.equal(items.length, 8);
  assert.equal(move("attack").system.description, "Собственный текст");
});

test("Одновременное открытие ведущим и владельцем поручает выдачу одному клиенту", async () => {
  const { gm, owner, actor, api, batches, items } = setupMoves();
  game.user = owner;
  await Promise.all([api.moves.ensureMoves(actor), api.moves.ensureMoves(actor)]);
  assert.equal(actor.writes.length, 1);
  assert.equal(batches.length, 0);
  game.user = gm;
  const changes = { flags: { [scope]: { movesRequest: "request" } } };
  await hooks.updateActor(actor, changes, {}, "stranger");
  assert.equal(batches.length, 0);
  await Promise.all([
    hooks.updateActor(actor, changes, {}, owner.id),
    api.moves.ensureMoves(actor),
    hooks.updateActor(actor, changes, {}, owner.id)
  ]);
  assert.equal(batches.length, 1);
  assert.equal(items.length, 8);
  assert.ok(actor.flags[scope].commonMovesGranted);
  const alone = setupMoves();
  alone.gm.active = false;
  game.user = alone.owner;
  await alone.api.moves.ensureMoves(alone.actor);
  assert.equal(alone.items.length, 8);
});

test("Наблюдатели, NPC, чужие листы и библиотечные записи исключены", async () => {
  for (const variant of [
    { type: "npc" }, { pack: "world.pack" }, { flags: { core: { sheetClass: "other.Sheet" } } },
    { isOwner: false }, { limited: true }, { system: { attributes: {} } }
  ]) {
    const { actor, create, items, api } = setupMoves();
    game.user.can = () => false;
    Object.assign(actor, variant);
    create();
    await api.moves.ensureMoves(actor);
    assert.equal(items.length, 0);
    assert.equal(actor.writes.length, 0);
  }
});

test("На границах 6, 7, 9, 10 и 12 только нужная травма снижает исход ровно на одну ступень", () => {
  const { api, actor } = setupMoves();
  const injuries = actor.system.attributes.hmwInjuries.options;
  for (const [total, base, lower] of [
    [6, "failure", "failure"], [7, "partial", "failure"], [9, "partial", "failure"],
    [10, "success", "partial"], [12, "success", "partial"]
  ]) {
    for (const stat of ["body", "courage", "charm", "brains"]) {
      for (const key of Object.keys(injuries)) injuries[key].value = false;
      assert.equal(api.rolls.outcome(total, actor, stat).result, base);
      for (const key of Object.keys(injuries)) injuries[key].value = key !== stat;
      assert.equal(api.rolls.outcome(total, actor, stat).result, base);
      injuries[stat].value = true;
      assert.deepEqual(api.rolls.outcome(total, actor, stat), { base, result: lower, reduced: lower !== base });
    }
  }
});

// Считаем вызовы API, а вместо случайности подставляем известную сумму кубиков.
function rolling(dice = 10) {
  const sheet = setupMoves();
  sheet.create();
  const dialog = { action: null, modifier: 0, selected: [], calls: [] };
  const evaluated = [];
  const messages = [];
  game.settings = { get: (scope, key) => {
    assert.deepEqual([scope, key], ["core", "messageMode"]);
    return "gm";
  } };
  foundry.documents = { ChatMessage: { getSpeaker: ({ actor }) => ({ actor: actor.id }) } };
  foundry.applications.api = { DialogV2: { wait: async options => {
    dialog.calls.push(options.buttons);
    const form = document.createElement("form");
    form.append(options.content);
    assert.equal(form.elements.namedItem("hold"), null);
    form.elements.namedItem("modifier").value = dialog.modifier;
    for (const name of dialog.selected) form.elements.namedItem(name).checked = true;
    const choice = options.buttons.find(b => b.action === dialog.action) ?? options.buttons[0];
    return choice.callback ? choice.callback(null, { form }) : choice.action;
  } } };
  foundry.dice = { Roll: class {
    constructor(formula) {
      this.formula = formula;
      assert.match(formula, /^2d6( [+-] \d+)*$/);
    }
    async evaluate() {
      evaluated.push(this);
      this.dice = [{ results: [{ result: Math.floor(dice / 2) }, { result: Math.ceil(dice / 2) }] }];
      this.total = this.formula.slice(3).replaceAll(" ", "").match(/[+-]\d+/g)
        ?.reduce((sum, term) => sum + Number(term), dice) ?? dice;
    }
    async render() {
      return `<div class="dice-roll">${this.formula} = ${this.total}</div>`;
    }
    async toMessage(message, options) {
      messages.push({ ...message, options, roll: this });
    }
  } };
  return { ...sheet, evaluated, messages, dialog };
}

test("На вкладке ходов HMW остаются штатные поля поправок и обе шкалы, настройки персонажа сохраняются", async () => {
  for (const type of ["character", "npc"]) {
    const { actor, render, inputs } = setupSheet();
    actor.type = type;
    actor.flags.pbta = { rollMode: "dis" };
    actor.system.resources = { hold: { value: 3 }, rollFormula: "3d6kl2" };
    const before = JSON.stringify(actor);
    const tab = document.querySelector(".moves");
    tab.dataset.tab = "moves";
    tab.insertAdjacentHTML("afterbegin", `<section class="sheet-resources">
      <div class="cell cell--roll-formula"></div>
      <div class="cell cell--forward"><label class="cell__title"></label><button type="button">+</button></div>
      <div class="cell cell--ongoing"><label class="cell__title"></label><input type="number" value="-1"></div>
      <div class="cell cell--hold"></div>
      <div class="cell cell--roll-mode"></div>
    </section>`);
    const panel = tab.querySelector(".sheet-resources");
    const plus = panel.querySelector("button");
    const ongoing = panel.querySelector("input");
    await render();
    await render();
    assert.equal(panel.children.length, type === "npc" ? 5 : 2);
    assert.equal(panel.querySelector("button"), plus);
    assert.equal(panel.querySelector("input"), ongoing);
    assert.equal(JSON.stringify(actor), before);
    if (type === "character") {
      assert.deepEqual([...panel.querySelectorAll("label")].map(label => label.textContent),
        ["Временный козырь", "Постоянный козырь"]);
      assert.equal(inputs("hmwTrump").length, 4);
      assert.equal(inputs("hmwChance").length, 4);
      panel.replaceChildren();
      await render();
      assert.equal(tab.querySelector(".sheet-resources"), null);
    }
  }
});

test("Прямая проверка Храбрости с Паникой даёт частичный успех на 13 без скрытых параметров PbtA", async () => {
  const { actor, render, evaluated, messages, dialog } = rolling(12);
  actor.flags.pbta = { rollMode: "adv" };
  actor.system.resources = { hold: { value: 2 }, rollFormula: "3d6kh2" };
  actor.system.stats.courage.value = 1;
  actor.system.attributes.hmwInjuries.options.courage.value = true;
  const before = JSON.stringify([actor.flags, actor.system]);
  const stats = document.querySelector(".sheet-attributes");
  stats.innerHTML = `<div class="stat" data-stat="courage">
    <label class="stat-rollable rollable"><i></i>Храбрость</label></div>`;
  let native = 0;
  stats.querySelector("label").addEventListener("click", () => native++);
  await render();
  await render();
  stats.querySelector("i").click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(native, 0);
  assert.equal(dialog.calls.length, 0);
  assert.equal(evaluated.length, 1);
  assert.equal(evaluated[0].formula, "2d6 + 1");
  assert.equal(messages.length, 1);
  assert.equal(messages[0].flags[scope].result, "partial");
  assert.equal(messages[0].flags.pbta, undefined);
  assert.match(messages[0].content, /Храбрость.*Итого 13. Паника снижает полный успех до частичного/s);
  assert.doesNotMatch(messages[0].content, /hmw-instructions|undefined/);
  assert.equal(JSON.stringify([actor.flags, actor.system]), before);
});

test("Проверки четырёх характеристик учитывают только свою травму, чужая кнопка остаётся штатной", async () => {
  const { actor, app, render, evaluated, messages, dialog } = rolling(7);
  const stats = document.querySelector(".sheet-attributes");
  stats.innerHTML = '<div class="stat"><label class="stat-rollable rollable"></label></div>';
  const button = stats.querySelector("label");
  let native = 0;
  button.addEventListener("click", () => native++);
  await render();
  const click = async key => {
    button.parentElement.dataset.stat = key;
    button.click();
    await new Promise(resolve => setImmediate(resolve));
  };
  for (const [stat, injury] of Object.entries(actor.system.attributes.hmwInjuries.options)) {
    await click(stat);
    assert.equal(messages.at(-1).flags[scope].result, "partial");
    injury.value = true;
    await click(stat);
    assert.deepEqual(messages.at(-1).flags[scope], { stat, base: "partial", result: "failure" });
    assert.equal(messages.at(-1).content.match(/Отметь 1 очко симпатии за провал/g).length, 1);
  }
  await click("token");
  assert.equal(native, 1);
  app.isEditable = false;
  await click("body");
  assert.equal(native, 1);
  assert.equal(dialog.calls.length, 0);
  assert.equal(evaluated.length, 8);
  assert.equal(messages.length, 8);
  assert.equal(actor.writes.length, 0);
});

test("При выборе поправок для характеристики доступны только два козыря, отмена не расходует их", async () => {
  const { actor, render, evaluated, messages, dialog } = rolling(8);
  actor.flags.pbta = { rollMode: "dis" };
  actor.system.resources = {
    hold: { value: 3 }, rollFormula: "3d6kl2", forward: { value: 1 }, ongoing: { value: -1 }
  };
  const stats = document.querySelector(".sheet-attributes");
  stats.innerHTML = '<div class="stat" data-stat="brains"><label class="stat-rollable rollable"></label></div>';
  await render();
  const button = stats.querySelector("label");
  dialog.action = "cancel";
  button.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(messages.length + evaluated.length + actor.writes.length, 0);
  dialog.action = "brains";
  dialog.selected = ["ongoing"];
  button.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(dialog.calls.length, 2);
  assert.equal(evaluated[0].formula, "2d6 - 1");
  assert.equal(messages.length, 1);
  assert.match(messages[0].content, /Постоянный штраф -1/);
  assert.equal(actor.writes.length, 0);
});

test("Удрать с 10 и Паникой даёт выбор цены только для Храбрости, отмена ничего не меняет", async () => {
  const { actor, api, move, dialog, evaluated, messages } = rolling();
  const item = move("escape");
  actor.system.attributes.hmwInjuries.options.courage.value = true;
  actor.system.stats.body.value = 2;
  actor.system.stats.courage.value = -1;
  const before = JSON.stringify([actor.system, item]);
  dialog.action = "cancel";
  await api.rolls.rollMove(actor, item);
  assert.deepEqual(dialog.calls[0].map(b => b.label), ["Тело +2", "Храбрость -1", "Отмена"]);
  assert.equal(evaluated.length + messages.length + actor.writes.length, 0);
  assert.equal(JSON.stringify([actor.system, item]), before);
  for (const [index, stat, modifier] of [[0, "courage", 1], [1, "body", -2]]) {
    dialog.action = stat;
    dialog.modifier = modifier;
    await api.rolls.rollMove(actor, item);
    assert.equal(evaluated[index].total, 10);
    assert.equal(messages[index].roll, evaluated[index]);
    assert.equal(messages[index].flags[scope].stat, stat);
  }
  assert.equal(dialog.calls.length, 3);
  assert.equal(evaluated.length, 2);
  assert.equal(messages.length, 2);
  assert.match(messages[0].content, /Паника снижает полный успех до частичного.*Выбери одну цену.*Получи травму/s);
  assert.doesNotMatch(messages[0].content, /оставить позади|Режиссёр описывает/);
  assert.match(messages[1].content, /Полный успех.*оставить позади/s);
  assert.doesNotMatch(messages[1].content, /Паника|цену|Получи травму/);
  assert.equal(JSON.stringify([actor.system, item]), before);
});

test("Наехать с 7 и Увечьем даёт один провал без цен, напоминание видит только автор", async () => {
  const { actor, api, move, messages, evaluated } = rolling(7);
  actor.system.attributes.hmwInjuries.options.body.value = true;
  await api.rolls.rollMove(actor, move("attack"));
  assert.equal(evaluated.length, 1);
  assert.equal(messages.length, 1);
  const message = messages[0];
  assert.equal(message.options.messageMode, "gm");
  assert.equal(message.author, game.user.id);
  assert.equal(message.speaker.actor, actor.id);
  assert.match(message.content, /Кубики 3 \+ 4/);
  assert.match(message.content, /Итого 7. Увечье снижает частичный успех до провала/);
  assert.match(message.content, /Действие сорвалось/);
  assert.doesNotMatch(message.content, /преимущества|Получи.+урон|раз за фильм/);
  assert.equal(message.content.match(/Отметь 1 очко симпатии за провал/g).length, 1);
  const root = document.createElement("section");
  root.innerHTML = message.content;
  hooks.renderChatMessageHTML({ ...message, isAuthor: true, isContentVisible: true }, root);
  assert.ok(root.querySelector(".hmw-reminder"));
  hooks.renderChatMessageHTML({ ...message, isAuthor: false, isContentVisible: true }, root);
  assert.ok(!root.querySelector(".hmw-reminder"));
  assert.equal(actor.writes.length, 0);
});

test("Поправки учитываются один раз, пользовательский текст экранируется, ресурсы не расходуются", async () => {
  const { actor, api, move, dialog, messages, evaluated } = rolling(6);
  const item = move("attack");
  item.name = "<b>Своё название</b>";
  item.system.moveResults.success.value = "<p>Мой &amp; ваш текст</p><img src=x onerror=alert(1)>";
  item.system.rollMod = 1;
  actor.system.stats.body.value = 2;
  actor.system.resources = { forward: { value: 1 }, ongoing: { value: -1 }, hold: { value: 2 } };
  actor.system.attributes.hmwTrump.options[1].value = true;
  actor.system.attributes.hmwChance.options[1].value = true;
  const before = JSON.stringify(actor.system);
  dialog.modifier = 1;
  dialog.selected = ["forward", "ongoing"];
  await api.rolls.rollMove(actor, item);
  assert.equal(evaluated[0].total, 10);
  assert.equal(evaluated[0].formula, "2d6 + 2 + 1 + 1 + 1 - 1");
  assert.match(messages[0].content, /&lt;b&gt;Своё название&lt;\/b&gt;/);
  assert.match(messages[0].content, /Мой &amp; ваш текст/);
  assert.doesNotMatch(messages[0].content, /onerror|<img/);
  assert.equal(JSON.stringify(actor.system), before);
  assert.equal(actor.writes.length, 0);
});

test("Штатные описания, два информационных хода и чужие кнопки остаются у PbtA", async () => {
  const { render, move, add, dialog, evaluated, messages } = rolling();
  const list = document.querySelector(".moves");
  const userMove = add({ _id: "custom", type: "move", system: { ...move("attack").system } });
  let native = 0;
  function button(item, cls) {
    const row = document.createElement("li");
    row.className = "item";
    row.dataset.itemId = item.id;
    row.innerHTML = `<span class="${cls}"><i></i></span>`;
    list.append(row);
    row.firstChild.addEventListener("click", () => native++);
    return row.querySelector("i");
  }
  const check = button(move("attack"), "rollable move-rollable");
  const passthrough = [
    button(move("recover"), "rollable move-rollable"),
    button(move("luck"), "rollable move-rollable"),
    button(move("attack"), "showable"),
    button(move("attack"), "item-label"),
    button(userMove, "rollable move-rollable")
  ];
  await render();
  await render();
  for (const icon of passthrough) icon.click();
  assert.match(check.parentElement.title, /Shift/);
  assert.ok(passthrough.every(icon => !icon.parentElement.title));
  assert.equal(native, 5);
  assert.equal(dialog.calls.length, 0);
  check.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(native, 5);
  assert.equal(dialog.calls.length, 0);
  assert.equal(evaluated.length, 1);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].content.match(/class="dice-roll"/g).length, 1);
  dialog.modifier = -1;
  check.dispatchEvent(new document.defaultView.MouseEvent("click", { bubbles: true, shiftKey: true }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(dialog.calls.length, 1);
  assert.equal(evaluated.length, 2);
  assert.equal(messages.length, 2);
  assert.equal(evaluated[1].formula, "2d6 - 1");
  assert.equal(native, 5);
});

test("У каждого броскового хода в карточке только инструкции итоговой категории", async () => {
  for (const [total, result] of [[6, "failure"], [9, "partial"], [12, "success"]]) {
    const { api, actor, items, messages, evaluated } = rolling(total);
    for (const item of items.filter(item => item.system.rollType)) {
      await api.rolls.rollMove(actor, item);
      const message = messages.at(-1);
      const card = document.createElement("section");
      card.innerHTML = message.content;
      const instructions = card.querySelector(".hmw-instructions").textContent;
      const expected = document.createElement("section");
      expected.innerHTML = item.system.moveResults[result].value;
      const normalize = s => s.replace(/[•\s]/g, "");
      assert.equal(normalize(instructions), normalize(expected.textContent));
      assert.equal(card.querySelectorAll(".hmw-reminder").length, result === "failure" ? 1 : 0);
      assert.equal(message.flags[scope].result, result);
      assert.equal(message.flags[scope].stat, item.system.rollType === "ask" ? "body" : item.system.rollType);
    }
    assert.equal(messages.length, 6);
    assert.equal(evaluated.length, 6);
  }
});

test("Отзыв прав и удаление предмета во время диалога отменяют проверку", async () => {
  const { actor, api, items, move, evaluated, messages } = rolling();
  const item = move("attack");
  foundry.applications.api.DialogV2.wait = async () => {
    actor.isOwner = false;
    return { stat: "body", modifier: 0, selected: [] };
  };
  await api.rolls.rollMove(actor, item);
  actor.isOwner = true;
  foundry.applications.api.DialogV2.wait = async () => {
    items.splice(items.indexOf(item), 1);
    return { stat: "body", modifier: 0, selected: [] };
  };
  await api.rolls.rollMove(actor, item);
  assert.equal(evaluated.length + messages.length + actor.writes.length, 0);
});
