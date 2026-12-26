import assert from "node:assert/strict";
import { test } from "node:test";
import { hooks, makeActor, metadata, setupSheet } from "./fixture.js";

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
    actor.flags[scope] = { ...actor.flags[scope], commonMovesGranted: changes[`flags.${scope}.commonMovesGranted`],
      helpGranted: changes[`flags.${scope}.helpGranted`] };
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

test("При создании до выбора архетипа выдаются девять штатных ходов и все их исходы", () => {
  const { actor, items, create, move, api } = setupMoves();
  create();
  create();
  assert.ok(actor.flags[scope].commonMovesGranted);
  assert.equal(items.length, 9);
  assert.equal(new Set(items.map(item => item.flags[scope].moveId)).size, 9);
  assert.equal(new Set(items.map(item => item.id)).size, 9);
  assert.deepEqual(items.map(item => [item.name, item.system.rollType]), [
    ["Наехать", "body"], ["Прийти в себя", ""], ["Получить желаемое", "charm"],
    ["Разобраться в ситуации", "brains"], ["Словить удачу", ""],
    ["Собраться с силами", "courage"], ["Соображать на ходу", "brains"], ["Удрать", "ask"],
    ["Помочь персонажу", "courage"]
  ]);
  assert.equal(api.moves.loadCommon().length, 9);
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
  assert.equal(items.length, 10);
  assert.equal(items[0], custom);
  move("attack").name = "Моё название";
  items.splice(items.indexOf(move("brace")), 1);
  await api.archetypes.applySelection(actor, "child", 0);
  await render();
  await api.moves.ensureMoves(actor);
  assert.equal(batches.length, 2);
  assert.ok(move("fearchild") && move("deathchild"));
  assert.equal(move("attack").name, "Моё название");
  assert.ok(!move("brace"));
  const copy = setupMoves();
  copy.actor.flags = structuredClone(actor.flags);
  structuredClone(items).forEach(copy.add);
  copy.create();
  await copy.render();
  assert.equal(copy.items.length, 11);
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
  assert.equal(batches[0].length, 8);
  assert.equal(items.length, 9);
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
  assert.equal(items.length, 9);
  assert.ok(actor.flags[scope].commonMovesGranted);
  const alone = setupMoves();
  alone.gm.active = false;
  game.user = alone.owner;
  await alone.api.moves.ensureMoves(alone.actor);
  assert.equal(alone.items.length, 9);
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
  Object.assign(sheet.actor, { name: "Аня", uuid: "Actor.actor", visible: true });
  const other = Object.assign(makeActor(sheet.api), { name: "Лена", id: "other", visible: true });
  game.actors = { contents: [sheet.actor, other], get(id) { return this.contents.find(actor => actor.id === id); } };
  foundry.documents = { ChatMessage: {
    getSpeaker: ({ actor }) => ({ actor: actor.id }), getSpeakerActor: speaker => game.actors.get(speaker.actor)
  } };
  foundry.applications.api = { DialogV2: { wait: async options => {
    dialog.calls.push(options.buttons);
    const form = document.createElement("form");
    form.append(options.content);
    assert.equal(options.window.title, "Бросок");
    assert.equal(form.querySelector('[name="hold"], [name="forward"], [name="ongoing"], .notes'), null);
    if (dialog.target) form.elements.namedItem("target").value = dialog.target;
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
      const saved = { ...message, options, roll: this, id: "msg" + messages.length, isAuthor: true, isContentVisible: true };
      messages.push(saved);
      return saved;
    }
  } };
  return { ...sheet, evaluated, messages, dialog, other };
}

test("У HMW скрыта вся строка счётчиков, обе шкалы и данные PbtA сохраняются", async () => {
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
    assert.equal(JSON.stringify(actor), before);
    if (type === "npc") {
      assert.equal(panel.children.length, 5);
      assert.equal(panel.querySelector("button"), plus);
      assert.equal(panel.querySelector("input"), ongoing);
    } else {
      assert.equal(inputs("hmwTrump").length, 4);
      assert.equal(inputs("hmwChance").length, 4);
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
  assert.equal(dialog.calls.length, 1);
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
    assert.deepEqual(messages.at(-1).flags[scope], {
      stat, base: "partial", result: "failure", actorUuid: actor.uuid, offers: { sympathy: 1 }
    });
  }
  await click("token");
  assert.equal(native, 1);
  app.isEditable = false;
  await click("body");
  assert.equal(native, 1);
  assert.equal(dialog.calls.length, 8);
  assert.equal(evaluated.length, 8);
  assert.equal(messages.length, 8);
  assert.equal(actor.writes.length, 0);
});

test("Прямая проверка учитывает только отмеченные на листе поправки", async () => {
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
  actor.flags[scope].adjustments = { ongoing: { token: "mark" } };
  button.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(dialog.calls.length, 2);
  assert.equal(evaluated[0].formula, "2d6 + 1");
  assert.equal(messages.length, 1);
  assert.match(messages[0].content, /Козырь по условию \+1/);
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

test("Наехать с 7 и Увечьем даёт один провал без цен, кнопку видит только автор", async () => {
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
  assert.equal(message.flags[scope].offers.sympathy, 1);
  const root = document.createElement("section");
  root.innerHTML = message.content;
  hooks.renderChatMessageHTML({ ...message, isAuthor: true, isContentVisible: true }, root);
  assert.equal(root.querySelector(".hmw-claim").textContent, "Получить симпатию +1");
  hooks.renderChatMessageHTML({ ...message, isAuthor: false, isContentVisible: true }, root);
  assert.ok(!root.querySelector(".hmw-claim"));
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
  actor.flags[scope].adjustments = { forward: { token: "first" }, ongoing: { token: "second" } };
  await api.rolls.rollMove(actor, item);
  assert.equal(evaluated[0].total, 12);
  assert.equal(evaluated[0].formula, "2d6 + 2 + 1 + 1 + 1 + 1");
  assert.match(messages[0].content, /&lt;b&gt;Своё название&lt;\/b&gt;/);
  assert.match(messages[0].content, /Мой &amp; ваш текст/);
  assert.doesNotMatch(messages[0].content, /onerror|<img/);
  assert.equal(JSON.stringify(actor.system), before);
  assert.deepEqual(actor.writes, [{ [`flags.${scope}.adjustments.forward`]: null }]);
  assert.ok(actor.flags[scope].adjustments.ongoing);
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
  assert.match(check.parentElement.title, /^Бросок$/);
  assert.ok(passthrough.every(icon => !icon.parentElement.title));
  assert.equal(native, 5);
  assert.equal(dialog.calls.length, 0);
  check.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(native, 5);
  assert.equal(dialog.calls.length, 1);
  assert.equal(evaluated.length, 1);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].content.match(/class="dice-roll"/g).length, 1);
  dialog.modifier = -1;
  check.dispatchEvent(new document.defaultView.MouseEvent("click", { bubbles: true, shiftKey: true }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(dialog.calls.length, 2);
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
      hooks.renderChatMessageHTML(message, card);
      assert.equal(card.querySelectorAll("[data-claim=sympathy]").length, result === "failure" ? 1 : 0);
      assert.equal(message.flags[scope].result, result);
      assert.equal(message.flags[scope].stat, item.system.rollType === "ask" ? "body" : item.system.rollType);
    }
    assert.equal(messages.length, 7);
    assert.equal(evaluated.length, 7);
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

test("У 10 архетипов 58 уникальных ходов, 20 ходов страха и смерти и 6 общих ходов страха", async () => {
  const { actor, items, move, api, create } = setupMoves();
  create();
  const catalog = api.moves.loadSpecial();
  const { eras } = api.archetypeMechanics.load();
  assert.deepEqual(Object.keys(catalog), api.archetypes.load().map(type => type.id));
  assert.deepEqual(Object.values(catalog).map(group => group.moves.length), [6, 5, 6, 6, 6, 6, 6, 6, 5, 6]);
  assert.equal(eras.length, 6);
  for (const [id, { moves }] of Object.entries(catalog)) {
    await api.archetypes.applySelection(actor, id, 0);
    await Promise.all([api.moves.ensureMoves(actor), api.moves.ensureMoves(actor)]);
    for (const key of ["fear", "death"]) {
      const item = move(key + id);
      assert.equal(item.system.moveType, "fate");
      assert.equal(item.system.rollType, "");
      assert.match(item.name, /Ход (страха|смерти) · /);
      assert.ok(item.system.description.length > 30);
    }
    const required = moves.filter(m => m.required).map(m => m.id);
    assert.deepEqual(required, { survivor: ["years"], innocent: ["audience"], loner: ["talents"] }[id] ?? []);
    assert.deepEqual(api.archetypeMechanics.activeMoves(actor).slice(2).map(m => m.id), required);
    for (const [i, entry] of moves.entries()) {
      if (entry.required) continue;
      const picked = [entry.id, (moves[0] === entry ? moves[1] : moves[0]).id];
      const borrowed = id === "loner" ? "fan" : picked.includes("secrets") ? "exorcise" : "";
      await api.moveChoice.save(actor, id, { picked, borrowed, era: eras[i].id });
      assert.equal(move(entry.id).name, entry.name);
      assert.equal(move(entry.id).system.moveType, "character");
      assert.ok(move("era" + eras[i].id).system.description.includes("страха"));
    }
  }
  assert.equal(items.length, 9 + 58 + 20 + 6);
  assert.equal(new Set(items.map(item => item.id)).size, items.length);
  assert.ok(items.every(item => /^[A-Za-z0-9]{16}$/.test(item.id)));
  assert.equal(items.filter(item => item.system.moveType === "character" && item.system.rollType).length, 10);
});

test("Нельзя обойти обязательный ход, получить лишний, чужой ход или выбрать неизвестную эру", async () => {
  const { actor, api, items } = setupMoves();
  for (const [id, picked, borrowed, era] of [
    ["innocent", ["queen", "clever"]], ["nerd", ["fan", "fan"]], ["child", ["games"]],
    ["nerd", ["lion", "fan", "getout"]], ["nerd", ["lion", "fan"], "pressure"],
    ["nerd", ["lion", "fan"], "", "invalid"], ["professor", ["secrets", "created"], "fist"],
    ["loner", ["talents", "cool"], "archives"], ["loner", ["talents", "friend"]],
    ["survivor", ["years", "exorcise"]], ["professor", ["secrets", "created"]]
  ]) {
    actor.flags[scope] = { archetypeId: id };
    await api.moveChoice.save(actor, id, { picked, borrowed, era });
  }
  await api.moveChoice.save(actor, "nerd", { picked: ["lion", "fan"] });
  actor.isOwner = false;
  await api.moveChoice.save(actor, "professor", { picked: ["secrets", "created"], borrowed: "faith" });
  assert.equal(actor.writes.length + items.length, 0);
});

test("Одиночка выбирает один из 18 чужих ходов, Профессор с Тайными знаниями один из 6", async () => {
  for (const [id, first, second, borrowed, count] of [
    ["loner", "talents", "friend", "betray", 18],
    ["professor", "secrets", "scientist", "exorcise", 6]
  ]) {
    const { actor, api, create, move, items, render } = setupMoves();
    create();
    const tab = document.querySelector(".moves");
    tab.dataset.tab = "moves";
    tab.innerHTML = '<div class="cell--character"><h2 class="cell__title"><div><button class="item-create"></button></div></h2></div>';
    await api.archetypes.applySelection(actor, id, 0);
    await api.moves.ensureMoves(actor);
    await render();
    await render();
    assert.equal(tab.querySelectorAll(".hmw-choose").length, 1);
    assert.ok(tab.querySelector(".item-create"));
    const before = JSON.stringify(actor.system);
    let cancel = true;
    foundry.applications.api = { DialogV2: { wait: async options => {
      const form = document.createElement("form");
      document.body.append(form);
      form.append(options.content);
      form.insertAdjacentHTML("beforeend", '<button type="button" data-action="apply"></button>');
      options.render(null, { element: form, setPosition() {} });
      const apply = form.querySelector("button");
      const source = form.querySelector("[data-source]");
      const input = form.querySelector(`[value="${first}"]`);
      assert.ok(apply.disabled);
      if (id === "loner") assert.ok(input.checked && input.disabled);
      else {
        assert.ok(source.hidden);
        input.click();
      }
      assert.equal(source.hidden, false);
      form.querySelector(`[value="${second}"]`).click();
      assert.equal(form.querySelectorAll('input[name="own"]:enabled:not(:checked)').length, 0);
      assert.ok(apply.disabled);
      const select = source.querySelector("select");
      assert.equal(select.options.length, count + 1);
      select.value = borrowed;
      select.dispatchEvent(new document.defaultView.Event("change", { bubbles: true }));
      assert.ok(!apply.disabled);
      const result = cancel ? "cancel" : options.buttons[0].callback(null, apply);
      form.remove();
      return result;
    } } };
    await api.moveChoice.chooseMoves(actor);
    assert.ok(!move(borrowed));
    cancel = false;
    await api.moveChoice.chooseMoves(actor);
    assert.equal(items.length, 14);
    assert.ok(move(borrowed) && move(first) && move(second));
    assert.equal(JSON.stringify(actor.system), before);
  }
});

test("Смена выбора и архетипа сохраняет правки, ручное удаление и чужие предметы", async () => {
  const { actor, items, api, create, move, render, add } = setupMoves();
  create();
  const custom = add({ _id: "custom", name: "Монолог", type: "move", system: {} });
  await api.archetypes.applySelection(actor, "professor", 0);
  const original = { picked: ["monologue", "secrets"], borrowed: "faith", era: "meta" };
  await api.moveChoice.save(actor, "professor", original);
  move("monologue").system.description = "Мой монолог";
  items.splice(items.indexOf(move("faith")), 1);
  await api.moveChoice.save(actor, "professor", { picked: ["stride", "created"] });
  assert.equal(api.moves.definition(move("monologue")), undefined);
  const tab = document.querySelector(".moves");
  tab.dataset.tab = "moves";
  tab.innerHTML = items.map(item => `<li class="item" data-item-id="${item.id}"></li>`).join("");
  await render();
  assert.equal(tab.querySelectorAll(".item").length, 9 + 1 + 4);
  assert.ok(tab.querySelector(`[data-item-id="${custom.id}"]`));
  await api.moveChoice.save(actor, "professor", original);
  await api.archetypes.applySelection(actor, "nerd", 0);
  await api.moves.ensureMoves(actor);
  assert.equal(api.moves.definition(move("monologue")), undefined);
  await api.archetypes.applySelection(actor, "professor", 0);
  await api.moves.ensureMoves(actor);
  assert.equal(api.moves.definition(move("monologue")).id, "monologue");
  assert.equal(move("monologue").system.description, "Мой монолог");
  assert.equal(items.filter(item => item.flags?.[scope]?.moveId === "monologue").length, 1);
  assert.ok(!move("faith"));
  assert.deepEqual(api.archetypeMechanics.effectsFor(actor, "brace"), []);
});

test("Десять особых проверок дают по одному исходу, Подлый ход отменяет очко симпатии", async () => {
  for (const [total, result] of [[6, "failure"], [9, "partial"], [10, "success"]]) {
    const { api, actor, move, messages, evaluated } = rolling(total);
    const catalog = api.moves.loadSpecial();
    for (const [id, { moves }] of Object.entries(catalog)) {
      actor.flags[scope].archetypeId = id;
      for (const entry of moves.filter(entry => entry.rollType)) {
        const picked = [entry.id, moves.find(m => m.id !== entry.id).id];
        await api.moveChoice.save(actor, id, { picked, borrowed: id === "loner" ? "lion" : "" });
        const item = move(entry.id);
        await api.rolls.rollMove(actor, item);
        const message = messages.at(-1);
        assert.equal(message.flags[scope].result, result);
        assert.equal(message.flags[scope].moveId, entry.id);
        assert.equal(message.flags[scope].stat, entry.rollType);
        assert.ok(message.content.includes(entry.results[result]));
        assert.equal(!!message.flags[scope].offers.sympathy, result === "failure" && entry.id !== "betray");
        if (entry.list?.outcomes.includes(result)) assert.ok(entry.list.entries.every(s => message.content.includes(s)));
      }
    }
    assert.equal(messages.length, 10);
    assert.equal(evaluated.length, 10);
  }
});

test("Исключения основных ходов применяются только для выбранных способностей и условий", async () => {
  const { actor, messages, dialog, api, move, evaluated } = rolling(8);
  const check = async (id, picked, basic, selected = []) => {
    actor.flags[scope].archetypeId = id;
    await api.moveChoice.save(actor, id, { picked });
    dialog.selected = selected;
    await api.rolls.rollMove(actor, move(basic));
    return messages.at(-1).content;
  };
  assert.match(await check("nerd", ["fan", "lion"], "investigate"), /Фанат ужастиков.*\n• Кто следующим/);
  assert.doesNotMatch(await check("nerd", ["virgin", "lion"], "investigate"), /Фанат ужастиков/);
  assert.match(await check("child", ["openmind", "games"], "investigate"), /Частичный успех/);
  assert.match(await check("child", ["openmind", "games"], "investigate", ["openmind"]), /Полный успех/);
  assert.equal(evaluated.at(-1).formula, "2d6");
  dialog.action = "brains";
  actor.system.attributes.hmwInjuries.options.brains.value = true;
  assert.match(await check("innocent", ["audience", "clever"], "attack"), /Шок снижает/);
  assert.deepEqual(dialog.calls.at(-1).map(b => b.action), ["body", "brains", "cancel"]);
  assert.match(await check("innocent", ["audience", "survive"], "improvise"), /задать 1 вопрос.*Как выбраться/s);
  assert.doesNotMatch(await check("sheriff", ["ghosts", "gun"], "investigate"), /Отметь 1 пункт страха/);
  dialog.modifier = -2;
  assert.match(await check("innocent", ["audience", "queen"], "brace"), /за этот провал тебе полагается 2 очка симпатии/i);
  assert.equal(messages.length, evaluated.length);
});

test("Красотка в беде допускает ручную отметку −1, выбор не меняет Обаяние и ресурсы", async () => {
  const { actor, api, create, render, inputs } = setupMoves();
  create();
  await api.archetypes.applySelection(actor, "chick", 0);
  await api.moveChoice.save(actor, "chick", { picked: ["beauty", "betray"] });
  await render();
  assert.equal(actor.system.stats.charm.value, 2);
  assert.equal(actor.system.attributes.hmwSympathy.value, 0);
  const [field] = inputs("hmwSympathy");
  assert.equal(field.min, "-1");
  field.value = -1;
  field.dispatchEvent(new document.defaultView.Event("change", { bubbles: true }));
  assert.equal(actor.system.attributes.hmwSympathy.value, -1);
  await api.moveChoice.save(actor, "chick", { picked: ["alpha", "betray"] });
  await render();
  assert.equal(inputs("hmwSympathy")[0].min, "0");
  assert.equal(actor.system.attributes.hmwSympathy.value, -1);
});

test("Обновление старого листа Ботана и одновременный выбор владельца выдают ходы без дублей", async () => {
  const { actor, gm, owner, api, create, items, move, batches } = setupMoves();
  create();
  actor.flags[scope].archetypeId = "nerd";
  actor.system.attributes.hmwChance.options[2].value = true;
  actor.system.resources = { forward: { value: 7 }, ongoing: { value: -2 } };
  const before = JSON.stringify(actor.system);
  game.user = owner;
  await api.moves.ensureMoves(actor);
  assert.equal(items.length, 9);
  await api.moveChoice.save(actor, "nerd", { picked: ["fan", "lion"] });
  const requests = actor.writes.filter(patch => patch[`flags.${scope}.movesRequest`]);
  assert.equal(requests.length, 2);
  game.user = gm;
  await Promise.all(requests.map(changes => hooks.updateActor(actor, changes, {}, owner.id)));
  assert.equal(batches.length, 1);
  assert.equal(items.length, 13);
  assert.ok(move("fearnerd") && move("deathnerd") && move("lion") && move("fan"));
  await api.moves.ensureMoves(actor);
  assert.equal(items.length, 13);
  assert.equal(JSON.stringify(actor.system), before);
});

test("Смена архетипа и скрытые значения PbtA не дают лишних бросков и поправок", async () => {
  const { actor, api, move, evaluated, messages } = rolling();
  actor.system.resources = { forward: { value: 4 }, ongoing: { value: 3 } };
  actor.system.attributes.hmwTrump.options[1].value = true;
  actor.flags[scope].archetypeId = "sheriff";
  await api.moveChoice.save(actor, "sheriff", { picked: ["gun", "pressure"] });
  const wait = foundry.applications.api.DialogV2.wait;
  foundry.applications.api.DialogV2.wait = async options => {
    assert.equal(options.position.width, 400);
    assert.equal(options.content.querySelectorAll("input").length, 1);
    assert.match(api.adjustments.groups(actor)[1].buttons[0].hint, /Мужик со стволом/);
    assert.equal(options.content.querySelectorAll("input:checked").length, 0);
    return wait(options);
  };
  await api.rolls.rollMove(actor, move("attack"));
  assert.equal(evaluated[0].formula, "2d6");
  foundry.applications.api.DialogV2.wait = async () => {
    actor.flags[scope].archetypeId = "nerd";
    return { stat: "body", modifier: 0, selected: [] };
  };
  await api.rolls.rollMove(actor, move("pressure"));
  assert.equal(messages.length, 1);
  assert.equal(evaluated.length, 1);
  assert.equal(actor.system.resources.ongoing.value, 3);
});

function card(message) {
  const root = document.createElement("section");
  root.innerHTML = message.content;
  hooks.renderChatMessageHTML(message, root);
  return root;
}

const tick = () => new Promise(resolve => setImmediate(resolve));

test("После обновления 0.1.4 добавляется только помощь и ровно один раз", async () => {
  const { actor, api, items, batches, move, create } = setupMoves();
  create();
  delete actor.flags[scope].helpGranted;
  items.splice(items.indexOf(move("assist")), 1);
  items.splice(items.indexOf(move("attack")), 1);
  move("brace").name = "Свой текст";
  await Promise.all([api.moves.ensureMoves(actor), api.moves.ensureMoves(actor)]);
  assert.deepEqual(batches.flat().map(item => item.name), ["Помочь персонажу"]);
  assert.equal(move("brace").name, "Свой текст");
  assert.ok(!move("attack"));
  items.splice(items.indexOf(move("assist")), 1);
  await api.moves.ensureMoves(actor);
  assert.ok(!move("assist"));
});

test("Симпатия за провал начисляется один раз. Права и видимость проверяются и после открытия", async () => {
  const { actor, api, move } = rolling(7);
  actor.system.attributes.hmwInjuries.options.courage.value = true;
  actor.flags[scope].archetypeId = "innocent";
  await api.moveChoice.save(actor, "innocent", { picked: ["audience", "queen"] });
  for (const id of ["brace", "assist", "escape"]) {
    const message = await api.rolls.rollMove(actor, move(id));
    // «Удрать» по умолчанию использует Тело, на нём нет Паники.
    if (id === "escape") {
      assert.equal(message.flags[scope].result, "partial");
      continue;
    }
    assert.deepEqual(message.flags[scope].offers, { sympathy: 2 });
    assert.ok(!card({ ...message, isAuthor: false }).querySelector("button"));
    assert.ok(!card({ ...message, isContentVisible: false }).querySelector("button"));
    const first = card(message).querySelector("button");
    assert.equal(first.textContent, "Получить симпатию +2");
    actor.isOwner = false;
    first.click();
    await tick();
    assert.ok(!card(message).querySelector("button"));
    actor.isOwner = true;
    const before = actor.system.attributes.hmwSympathy.value;
    first.click();
    first.click();
    card(message).querySelector("button").click();
    await tick();
    assert.equal(actor.system.attributes.hmwSympathy.value, before + 2);
    const again = card(message).querySelector("button");
    assert.ok(again.disabled);
    assert.equal(again.textContent, "✓ Получено");
  }
  actor.system.attributes.hmwInjuries.options.body.value = true;
  const escape = await api.rolls.rollMove(actor, move("escape"));
  const attack = await api.rolls.rollMove(actor, move("attack"));
  assert.equal(escape.flags[scope].offers.sympathy, 2);
  assert.equal(attack.flags[scope].offers.sympathy, 1);
  card(attack).querySelector("button").click();
  await tick();
  assert.equal(actor.system.attributes.hmwSympathy.value, 5);
});

test("Разовые кнопки действуют на один отправленный бросок, условные остаются до снятия", async () => {
  const { actor, api, move, dialog, render, evaluated, inputs } = rolling(9);
  const roll = () => api.rolls.rollMove(actor, move("attack"));
  await render();
  inputs("hmwTrump")[0].click();
  inputs("hmwChance")[1].click();
  const attrs = JSON.stringify(actor.system.attributes);
  const button = id => document.querySelector(`[data-adjustment="${id}"]`);
  assert.equal(document.querySelectorAll("[data-adjustment]").length, 4);
  button("forwardPenalty").click();
  button("ongoing").click();
  await tick();
  await render();
  assert.equal(button("forwardPenalty").getAttribute("aria-pressed"), "true");
  dialog.action = "cancel";
  await roll();
  dialog.action = null;
  await api.rolls.rollMove(actor, move("recover"));
  assert.equal(evaluated.length, 0);
  const send = foundry.dice.Roll.prototype.toMessage;
  foundry.dice.Roll.prototype.toMessage = async () => { throw new Error("Сеть"); };
  await assert.rejects(roll(), /Сеть/);
  foundry.dice.Roll.prototype.toMessage = async () => null;
  await roll();
  foundry.dice.Roll.prototype.toMessage = send;
  assert.ok(actor.flags[scope].adjustments.forwardPenalty);
  const results = await Promise.all([roll(), roll()]);
  assert.deepEqual(results.map(message => message.roll.formula), ["2d6 - 1 + 1", "2d6 + 1"]);
  assert.equal(actor.flags[scope].adjustments.forwardPenalty, null);
  button("ongoing").click();
  button("forward").click();
  button("ongoingPenalty").click();
  await tick();
  assert.equal((await roll()).roll.formula, "2d6 + 1 - 1");
  assert.equal((await roll()).roll.formula, "2d6 - 1");
  assert.equal(JSON.stringify(actor.system.attributes), attrs);
});

test("Помощь на 7–9 разделяет последствия между помощником и выбранным героем", async () => {
  const { actor, api, other, move } = rolling(10);
  actor.system.attributes.hmwInjuries.options.courage.value = true;
  other.isOwner = false;
  const message = await api.rolls.rollMove(actor, move("assist"));
  assert.match(message.content, /Аня.*Лена/s);
  assert.match(message.content, /Паника снижает/);
  assert.deepEqual(message.flags[scope].offers, { forwardPenalty: "brace", help: other.id });
  assert.equal(other.writes.length + actor.writes.length, 0);
  const helper = card(message);
  assert.equal(helper.querySelectorAll("button").length, 1);
  helper.querySelector("[data-claim=forwardPenalty]").click();
  await tick();
  assert.ok(actor.flags[scope].adjustments.forwardPenalty);
  assert.ok(!actor.flags[scope].adjustments.forward);
  other.isOwner = true;
  actor.isOwner = false;
  message.isAuthor = false;
  assert.ok(!card({ ...message, isContentVisible: false }).querySelector("button"));
  const recipient = card(message);
  assert.equal(recipient.querySelectorAll("button").length, 1);
  recipient.querySelector("[data-claim=help]").click();
  await tick();
  assert.ok(other.flags[scope].adjustments.forward);
  await api.adjustments.toggle(other, "forward");
  assert.ok(card(message).querySelector("[data-claim=help]").disabled);
  assert.equal(other.flags[scope].adjustments.forward, null);
});

test("Помощь учитывает молитву, недоступную цель и отсутствие других героев", async () => {
  const { actor, api, other, move, dialog, messages } = rolling(8);
  actor.flags[scope].archetypeId = "exorcist";
  await api.moveChoice.save(actor, "exorcist", { picked: ["faith", "archives"] });
  dialog.selected = ["faith"];
  const assist = () => api.rolls.rollMove(actor, move("assist"));
  const message = await assist();
  assert.deepEqual(message.flags[scope].offers, { help: other.id });
  assert.match(message.content, /без временного штрафа/);
  const wait = foundry.applications.api.DialogV2.wait;
  foundry.applications.api.DialogV2.wait = async options => {
    const choice = await wait(options);
    other.visible = false;
    return choice;
  };
  await assist();
  await assist();
  assert.equal(messages.length, 1);
  assert.equal(dialog.calls.length, 2);
});

test("Поправка из чата не затирает активную. Исключения Выжившего и Цыпочки ограничивают ходы", async () => {
  const { actor, api, move, dialog } = rolling(8);
  const roll = id => api.rolls.rollMove(actor, move(id));
  actor.flags[scope].archetypeId = "survivor";
  await api.moveChoice.save(actor, "survivor", { picked: ["years", "revenge"] });
  const years = await roll("years");
  await api.adjustments.toggle(actor, "forward");
  const receive = card(years).querySelector("[data-claim=forward]");
  receive.click();
  await tick();
  assert.ok(!receive.disabled);
  assert.equal((await roll("brace")).roll.formula, "2d6 + 1");
  receive.click();
  await tick();
  assert.ok(receive.disabled);
  assert.equal((await roll("escape")).roll.formula, "2d6");
  assert.equal((await roll("attack")).roll.formula, "2d6 + 1");
  assert.equal((await roll("attack")).roll.formula, "2d6");
  actor.flags[scope].archetypeId = "chick";
  await api.moveChoice.save(actor, "chick", { picked: ["looks", "beauty"] });
  dialog.selected = ["looks"];
  const persuade = await roll("persuade");
  card(persuade).querySelector("[data-claim=forwardPenalty]").click();
  await tick();
  dialog.selected = [];
  assert.equal((await roll("persuade")).roll.formula, "2d6");
  assert.equal((await roll("attack")).roll.formula, "2d6 - 1");
});

test("Бонус за сведения и штраф Выжившего действуют до ручного снятия", async () => {
  const { actor, api, move, dialog } = rolling(8);
  const roll = id => api.rolls.rollMove(actor, move(id));
  const information = await roll("improvise");
  card(information).querySelector("[data-claim=ongoing]").click();
  await tick();
  assert.equal((await roll("attack")).roll.formula, "2d6 + 1");
  assert.equal((await roll("escape")).roll.formula, "2d6 + 1");
  await api.adjustments.toggle(actor, "ongoing");
  actor.flags[scope].archetypeId = "survivor";
  await api.moveChoice.save(actor, "survivor", { picked: ["years", "revenge"] });
  dialog.modifier = -2;
  const failure = card(await roll("years"));
  failure.querySelector("[data-claim=ongoingPenalty]").click();
  failure.querySelector("[data-claim=sympathy]").click();
  await tick();
  assert.equal(actor.system.attributes.hmwSympathy.value, 1);
  dialog.modifier = 0;
  assert.equal((await roll("brace")).roll.formula, "2d6 - 1");
  assert.equal((await roll("attack")).roll.formula, "2d6 - 1");
});

test("Разовая отметка, изменённая во время доставки сообщения, сохраняется", async () => {
  const { actor, api, move } = rolling(9);
  await api.adjustments.toggle(actor, "forward");
  const send = foundry.dice.Roll.prototype.toMessage;
  foundry.dice.Roll.prototype.toMessage = async function (...args) {
    actor.flags[scope].adjustments.forward = { token: "new" };
    return send.apply(this, args);
  };
  const message = await api.rolls.rollMove(actor, move("attack"));
  assert.equal(message.roll.total, 10);
  assert.equal(actor.flags[scope].adjustments.forward.token, "new");
});

function linkMove(item, overrides = {}) {
  const message = {
    id: "linked" + item.id, isAuthor: true, isContentVisible: true, speaker: { actor: item.actor.id },
    flags: {},
    content: '<section class="pbta-chat-card" data-actor-id="' + item.actor.id + '" data-item-id="' +
      item.id + '">' + item.system.description + "</section>",
    updateSource(changes) { this.flags[scope] = changes["flags." + scope]; },
    ...overrides
  };
  hooks.preCreateChatMessage(message, {}, {}, game.user.id);
  return message;
}

test("Отправка хода бесплатна, потратить симпатию с одной карточки можно однократно", async () => {
  const { actor, move, evaluated } = rolling();
  const attrs = actor.system.attributes;
  actor.flags[scope].adjustments = { forward: true };
  attrs.hmwSympathy.value = 6;
  const before = structuredClone(attrs);
  for (const [id, cost] of [["recover", 5], ["luck", 1]]) {
    const writes = actor.writes.length;
    const message = linkMove(move(id));
    const first = card(message);
    hooks.renderChatMessageHTML(message, first);
    assert.ok(message.content.includes(move(id).system.description));
    assert.equal(first.querySelectorAll(".hmw-payment").length, 1);
    const button = first.querySelector("button");
    assert.ok(button.textContent.startsWith("Потратить " + cost));
    assert.equal(actor.writes.length, writes);
    const duplicate = card(message).querySelector("button");
    button.click();
    button.click();
    duplicate.click();
    await tick();
    assert.equal(actor.writes.length, writes + 1);
    before.hmwSympathy.value -= cost;
    assert.deepEqual(attrs, before);
    assert.deepEqual(actor.flags[scope].adjustments, { forward: true });
    assert.ok(button.disabled);
    const reopened = card(message).querySelector("button");
    assert.ok(reopened.disabled);
    assert.equal(reopened.textContent, "✓ Потрачено");
  }
  assert.equal(evaluated.length, 0);
});

test("Цена восстановления учитывает обязательные, выбранные и заимствованные ходы", async () => {
  for (const [id, picked, borrowed, cost] of [
    ["innocent", null, "", 4],
    ["nerd", ["virgin", "fan"], "", 4],
    ["nerd", ["fan", "lion"], "", 5],
    ["child", ["favorite", "bait"], "", 4],
    ["child", ["safe", "bait"], "", 5],
    ["loner", ["talents", "friend"], "virgin", 4],
    ["loner", ["talents", "friend"], "lion", 5]
  ]) {
    const { actor, api, move } = rolling();
    actor.flags[scope].archetypeId = id;
    if (picked) await api.moveChoice.save(actor, id, { picked, borrowed });
    actor.system.attributes.hmwSympathy.value = 5;
    const recovery = linkMove(move("recover"));
    assert.equal(recovery.flags[scope].offers.spend, cost, id);
    assert.equal(linkMove(move("luck")).flags[scope].offers.spend, 1, id);
    card(recovery).querySelector("button").click();
    await tick();
    assert.equal(actor.system.attributes.hmwSympathy.value, 5 - cost);
  }
});

test("Нехватка симпатии оставляет кнопку доступной, «Красотка в беде» не позволяет тратить в долг", async () => {
  const { actor, api, move } = rolling();
  actor.flags[scope].archetypeId = "chick";
  await api.moveChoice.save(actor, "chick", { picked: ["alpha", "beauty"] });
  const button = card(linkMove(move("luck"))).querySelector("button");
  const balance = actor.system.attributes.hmwSympathy;
  const writes = actor.writes.length;
  let warning;
  ui.notifications.warn = message => { warning = message; };
  balance.value = 0;
  button.click();
  await tick();
  assert.match(warning, /Недостаточно/);
  assert.equal(actor.writes.length, writes);
  assert.equal(balance.value, 0);
  assert.ok(!button.disabled);
  balance.value = 1;
  button.click();
  await tick();
  assert.ok(button.disabled);
  assert.equal(balance.value, 0);
});

test("Профессор с «Что я наделал?!» подтверждает возможность восстановления только при оплате", async () => {
  const { actor, api, move } = rolling();
  actor.flags[scope].archetypeId = "professor";
  await api.moveChoice.save(actor, "professor", { picked: ["created", "monologue"] });
  actor.system.attributes.hmwSympathy.value = 5;
  assert.equal(card(linkMove(move("luck"))).querySelector("input"), null);
  const payment = card(linkMove(move("recover")));
  document.body.append(payment);
  const button = payment.querySelector("button");
  assert.ok(button.disabled);
  const check = payment.querySelector("input[type=checkbox]");
  check.click();
  assert.ok(!button.disabled);
  button.click();
  await tick();
  assert.equal(actor.system.attributes.hmwSympathy.value, 0);
  assert.ok(check.parentElement.hidden && button.disabled);
});

test("Платить может только автор-владелец с видимой карточкой, актуальной ценой и ходом", async () => {
  const { actor, move, api, items } = rolling();
  actor.system.attributes.hmwSympathy.value = 6;
  const luck = move("luck");
  for (const wrong of [linkMove(move("attack")), linkMove(luck, { isRoll: true }),
    linkMove(luck, { speaker: { actor: "other" } }), linkMove(luck, { content: "<p>Словить удачу</p>" })]) {
    assert.equal(wrong.flags[scope], undefined);
  }
  const message = linkMove(luck);
  assert.equal(card({ ...message, isAuthor: false }).querySelector("button"), null);
  assert.equal(card({ ...message, isContentVisible: false }).querySelector("button"), null);
  const button = card(message).querySelector("button");
  actor.isOwner = false;
  assert.equal(card(message).querySelector("button"), null);
  button.click();
  await tick();
  assert.equal(actor.writes.length, 0);
  actor.isOwner = true;
  items.splice(items.indexOf(luck), 1);
  button.click();
  await tick();
  assert.equal(actor.writes.length, 0);
  actor.flags[scope].archetypeId = "nerd";
  await api.moveChoice.save(actor, "nerd", { picked: ["virgin", "fan"] });
  const stale = card(linkMove(move("recover"))).querySelector("button");
  await api.moveChoice.save(actor, "nerd", { picked: ["lion", "fan"] });
  assert.ok(move("virgin"));
  let warning;
  ui.notifications.warn = message => { warning = message; };
  stale.click();
  await tick();
  assert.match(warning, /заново/);
  assert.equal(actor.system.attributes.hmwSympathy.value, 6);
  assert.equal(linkMove(move("recover")).flags[scope].offers.spend, 5);
});
