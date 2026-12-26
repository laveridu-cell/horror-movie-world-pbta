import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createPackage } from "../tools/package.js";
import {
  archive, files, manifest, metadata, read, hooks, initialize, mockTemplates, makeActor, setupSheet
} from "./fixture.js";

test("Манифест задаёт окружение Foundry 14, PbtA и русский язык", () => {
  assert.equal(metadata.title, "Horror Movie World RU");
  assert.deepEqual(metadata.compatibility, { minimum: "14", verified: "14.370", maximum: "14" });
  assert.deepEqual(metadata.relationships.systems, [{
    id: "pbta", type: "system", compatibility: { minimum: "1.2.2", verified: "1.2.2" }
  }]);
  assert.equal(metadata.languages[0].lang, "ru");
});

test("В ZIP лежат корневой манифест и только файлы модуля", () => {
  assert.deepEqual(Buffer.from(files["module.json"]), manifest);
  for (const [file, bytes] of Object.entries(files)) {
    assert.deepEqual(Buffer.from(bytes), readFileSync(file));
  }
});

test("Сборка по тегу воспроизводима и отклоняет несовпадающую версию", () => {
  assert.deepEqual(createPackage(`v${metadata.version}`).archive, archive);
  assert.throws(() => createPackage("v0.0.0"), /Тег не соответствует/);
});

test("Инициализация изолирована, повторный вызов сохраняет существующий API", () => {
  assert.equal(initialize("other").api, undefined);
  assert.equal(initialize("pbta", { active: false }).api, undefined);
  const module = initialize();
  const api = module.api;
  assert.ok(api);
  assert.equal(initialize("pbta", module).api, api);
  const existing = Object.freeze({});
  assert.equal(initialize("pbta", { active: true, api: existing }).api, existing);
  assert.deepEqual(api.migrations.steps, []);
});

test("Ресурсы и отношения загружаются из архива без запросов к серверу", () => {
  const { api } = initialize();
  for (const [component, file] of [[api.relationships, "relationships"], [api.uniqueResources, "unique-resources"]]) {
    const source = JSON.parse(read(`data/${file}.json`));
    const data = component.load();
    assert.deepEqual(data, source);
    delete data[Object.keys(data)[0]];
    assert.deepEqual(component.load(), source);
  }
});

test("Диалог архетипов использует русские строки и изолированные классы", async () => {
  const { api } = initialize();
  mockTemplates();
  const wizard = await api.characterWizard.render();
  assert.match(wizard, /Выберите один набор характеристик/);
  assert.ok(wizard.includes(`class="${metadata.id} `));
});

test("В ZIP есть десять вертикальных портретов, обе части шрифта и его лицензия", () => {
  const { api } = initialize();
  const portraits = Object.keys(files).filter(path => path.startsWith("assets/portraits/"));
  assert.equal(portraits.length, 10);
  for (const { id } of api.archetypes.load()) {
    const png = Buffer.from(files[`assets/portraits/${id}.png`]);
    assert.equal(png.toString("hex", 0, 8), "89504e470d0a1a0a");
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [684, 912]);
  }
  const css = read("styles/module.css");
  for (const alphabet of ["cyrillic", "latin"]) {
    const path = `assets/fonts/roboto-condensed-${alphabet}-wght-normal.woff2`;
    assert.ok(css.includes(`../${path}`));
    assert.equal(Buffer.from(files[path]).toString("ascii", 0, 4), "wOF2");
  }
  assert.match(read("assets/fonts/OFL.txt"), /SIL OPEN FONT LICENSE Version 1.1/);
});

test("Выбор архетипа меняет штатный портрет, сохраняя свой рисунок и настройки токена", async () => {
  const { api } = initialize();
  const actor = makeActor(api);
  const base = `modules/${metadata.id}/assets/portraits/`;
  actor.img = "icons/svg/mystery-man.svg";
  actor.prototypeToken = { texture: { src: "worlds/film/token.webp" } };
  for (const type of api.archetypes.load()) {
    await api.archetypes.applySelection(actor, type.id, 0);
    assert.equal(actor.img, base + type.id + ".png");
  }
  assert.equal(actor.writes.length, 10);
  actor.img = "worlds/film/Хана.webp";
  await api.archetypes.applySelection(actor, "innocent", 1);
  assert.equal(actor.img, "worlds/film/Хана.webp");
  assert.ok(!Object.hasOwn(actor.writes.at(-1), "img"));
  assert.equal(actor.prototypeToken.texture.src, "worlds/film/token.webp");
  const other = makeActor(api);
  other.img = "worlds/film/portrait.png";
  await api.archetypes.applySelection(other, "child", 0);
  assert.equal(other.img, "worlds/film/portrait.png");
});

test("Портрет старого персонажа показывается без записи в документ и без замены редактора", async () => {
  const { actor, render } = setupSheet(false);
  const img = document.createElement("img");
  img.className = "profile-img";
  img.dataset.edit = "img";
  const cell = document.createElement("div");
  cell.className = "cell--image";
  cell.append(img);
  document.querySelector(".sheet-attributes").append(cell);
  actor.img = img.src = "icons/svg/mystery-man.svg";
  await render();
  assert.equal(img.srcset, "");
  actor.flags[metadata.id] = { archetypeId: "survivor" };
  await render();
  await render();
  assert.equal(img.srcset, `modules/${metadata.id}/assets/portraits/survivor.png`);
  assert.equal(img.getAttribute("src"), actor.img);
  assert.ok(img.classList.contains("hmw-portrait"));
  assert.equal(document.querySelector('[data-edit="img"]'), img);
  actor.img = img.src = "worlds/film/custom.jpg";
  await render();
  assert.equal(img.srcset, "");
  assert.ok(!img.classList.contains("hmw-portrait"));
  assert.equal(img.getAttribute("src"), "worlds/film/custom.jpg");
  img.srcset = "worlds/film/custom-2x.jpg 2x";
  await render();
  assert.equal(img.srcset, "worlds/film/custom-2x.jpg 2x");
  assert.equal(actor.writes.length, 0);
});

const statKeys = ["body", "courage", "charm", "brains"];
const statLabels = ["Тело", "Храбрость", "Обаяние", "Мозги"];

test("Первый запуск без сети, обычное открытие игроком, сохранение TOML и других типов", () => {
  delete globalThis.foundry;
  initialize("other");
  hooks.setup();
  hooks.pbtaSheetConfig();
  assert.equal(game.pbta, undefined);
  initialize("pbta", { active: false });
  hooks.pbtaSheetConfig();
  assert.equal(game.pbta, undefined);

  initialize();
  const previous = { tomlString: "не менять", actorTypes: { npc: { label: "NPC", attributes: { legacy: {} } }, extra: {} } };
  const writes = [];
  game.user = { isGM: true };
  game.settings = { set: async (...args) => { writes.push(args); } };
  game.pbta = { sheetConfig: structuredClone(previous) };
  assert.equal(hooks.pbtaSheetConfig(), undefined);
  const config = game.pbta.sheetConfig;
  assert.equal(config.rollFormula, "2d6");
  assert.deepEqual(config.rollResults, JSON.parse(read("data/rolls.json")).rollResults);
  assert.deepEqual(Object.values(config.rollResults).map(r => [r.start, r.end]), [[null, 6], [7, 9], [10, null]]);
  const character = config.actorTypes.character;
  assert.deepEqual(Object.keys(character.stats), statKeys);
  assert.deepEqual(Object.values(character.stats).map(s => s.label), statLabels);
  assert.deepEqual(Object.values(character.moveTypes).map(m => m.label), ["Основные ходы", "Ходы персонажа", "Ходы страха и смерти"]);
  assert.deepEqual(Object.keys(character.details), ["biography", "notes"]);
  assert.deepEqual(config.actorTypes.npc, { ...previous.actorTypes.npc, label: "Угроза" });
  assert.equal(previous.actorTypes.npc.label, "NPC");
  assert.deepEqual(config.actorTypes.extra, {});
  assert.deepEqual(writes, [["pbta", "sheetConfigOverride", true]]);

  game.user.isGM = false;
  game.pbta.sheetConfig = {};
  hooks.setup();
  assert.deepEqual(game.pbta.sheetConfig.actorTypes.character, character);
  assert.ok(game.pbta.sheetConfig.actorTypes.npc.details.biography);
  hooks.pbtaSheetConfig();
  assert.equal(writes.length, 1);
});

test("Применяются ровно 39 целых наборов десяти архетипов, порядок полей фиксирован", async () => {
  const { api } = initialize();
  const types = api.archetypes.load();
  assert.equal(types.length, 10);
  assert.equal(new Set(types.map(t => t.id)).size, 10);
  assert.equal(types.flatMap(t => t.statSets).length, 39);
  assert.deepEqual(types.map(t => [t.name, t.healthMax, t.fearMax]), [
    ["Ботан", 1, 4], ["Выживший", 3, 2], ["Качок", 3, 2], ["Невинный", 2, 3],
    ["Одиночка", 2, 3], ["Профессор", 2, 3], ["Ребёнок", 1, 4], ["Цыпочка", 2, 3],
    ["Шериф", 3, 2], ["Экзорцист", 1, 4]
  ]);
  const actor = makeActor(api);
  for (const type of types) {
    assert.equal(type.statSets.length, type.id === "child" ? 3 : 4);
    for (const [index, values] of type.statSets.entries()) {
      assert.equal(values.length, 4);
      assert.ok(values.every(Number.isInteger));
      await api.archetypes.applySelection(actor, type.id, index);
      assert.equal(actor.flags[metadata.id].archetypeId, type.id);
      assert.equal(actor.system.playbook.name, type.name);
      assert.deepEqual(Object.values(actor.system.stats).map(s => s.value), values);
    }
  }
  for (const [id, index] of [["child", 3], ["unknown", 0], ["jock", -1], ["jock", 0.5]]) {
    await api.archetypes.applySelection(actor, id, index);
  }
  assert.equal(actor.writes.length, 39);
});

test("Четыре шкалы, редактирование, уменьшение пределов и независимость персонажей", async () => {
  const { actor, api, render, inputs, active, marked } = setupSheet();
  const other = makeActor(api);
  const snapshot = JSON.stringify(other);
  await render();
  assert.ok(document.querySelector(".hmw-hint"));
  for (const key of ["hmwHealth", "hmwFear", "hmwTrump", "hmwChance"]) {
    assert.equal(inputs(key).length, 4);
    assert.equal(active(key), ["hmwHealth", "hmwFear"].includes(key) ? 0 : 4);
  }
  inputs("hmwHealth")[0].click();
  assert.equal(actor.writes.length, 0);
  await api.archetypes.applySelection(actor, "nerd", 0);
  await render();
  assert.equal(marked("hmwHealth") + marked("hmwFear"), 0);
  assert.deepEqual([active("hmwHealth"), active("hmwFear")], [1, 4]);
  for (const input of inputs("hmwFear")) input.click();
  inputs("hmwHealth")[0].click();
  inputs("hmwTrump")[3].click();
  inputs("hmwChance")[1].click();
  await api.archetypes.applySelection(actor, "jock", 1);
  await render();
  assert.deepEqual([active("hmwHealth"), active("hmwFear")], [3, 2]);
  assert.deepEqual([marked("hmwHealth"), marked("hmwFear")], [1, 2]);
  assert.deepEqual([marked("hmwTrump"), marked("hmwChance")], [1, 1]);
  inputs("hmwHealth")[0].click();
  inputs("hmwHealth")[2].click();
  inputs("hmwFear")[1].click();
  await api.archetypes.applySelection(actor, "professor", 3);
  await render();
  assert.deepEqual([active("hmwHealth"), active("hmwFear")], [2, 3]);
  assert.deepEqual([marked("hmwHealth"), marked("hmwFear")], [1, 1]);
  assert.equal(JSON.stringify(other), snapshot);
  const before = actor.writes.length;
  const disabled = inputs("hmwHealth")[3];
  disabled.disabled = false;
  disabled.click();
  assert.equal(actor.writes.length, before);
});

test("Очки симпатии, Козырь, Шанс и травмы изменяются вручную, без модификаторов", async () => {
  const { actor, render, inputs } = setupSheet();
  await render();
  const sympathy = inputs("hmwSympathy")[0];
  for (const value of ["-1", "1.5", "", "7", "0"]) {
    sympathy.value = value;
    sympathy.dispatchEvent(new document.defaultView.Event("change", { bubbles: true }));
  }
  assert.deepEqual(actor.writes.map(w => w["system.attributes.hmwSympathy.value"]), [7, 0]);
  const injuries = inputs("hmwInjuries");
  assert.deepEqual(injuries.map(el => el.parentNode.textContent.trim()), [
    "Увечье Тело", "Паника Храбрость", "Уродство Обаяние", "Шок Мозги"
  ]);
  for (const key of ["hmwInjuries", "hmwTrump", "hmwChance"]) {
    for (const control of inputs(key)) {
      control.click();
      assert.equal(actor.system.attributes[key].options[control.dataset.slot].value, true);
      control.click();
      assert.equal(actor.system.attributes[key].options[control.dataset.slot].value, false);
    }
  }
  assert.ok(Object.values(actor.system.stats).every(s => s.value === 0 && !s.toggle));
});

test("Диалог сбрасывает прежний набор и сохраняет изменения только после подтверждения", async () => {
  const { actor, api } = setupSheet();
  await api.archetypes.applySelection(actor, "nerd", 0);
  const original = JSON.stringify(actor);
  let confirm = false;
  foundry.applications.api = { DialogV2: {
    async wait(options) {
      const element = document.createElement("form");
      element.append(options.content);
      element.insertAdjacentHTML("beforeend", '<button data-action="apply"></button>');
      document.body.append(element);
      options.render(null, { element, setPosition() {} });
      const button = element.querySelector("button");
      const select = element.querySelector("select");
      const pick = id => {
        select.value = id;
        select.dispatchEvent(new document.defaultView.Event("change", { bubbles: true }));
      };
      pick("jock");
      assert.ok(element.querySelector('[data-archetype="jock"] .hmw-warning'));
      const radios = () => [...element.querySelectorAll("input:enabled")];
      assert.equal(radios().length, 4);
      radios()[3].click();
      assert.equal(button.disabled, false);
      pick("child");
      assert.equal(radios().length, 3);
      assert.equal(button.disabled, true);
      assert.equal(element.querySelector("input:checked"), null);
      radios()[2].click();
      assert.equal(JSON.stringify(actor), original);
      const result = confirm ? options.buttons[0].callback(null, button) : "cancel";
      element.remove();
      return result;
    }
  } };
  await api.characterWizard.choose(actor);
  assert.equal(JSON.stringify(actor), original);
  confirm = true;
  await api.characterWizard.choose(actor);
  assert.equal(api.archetypes.current(actor).id, "child");
  assert.deepEqual(Object.values(actor.system.stats).map(s => s.value), [-1, 0, 1, 2]);
  assert.equal(actor.writes.length, 2);
});

test("Повторные рендеры и повторный вход сохраняют данные и штатный список ходов", async () => {
  const { actor, api, render, inputs } = setupSheet();
  const moves = document.querySelector(".moves");
  const button = moves.firstElementChild;
  await api.archetypes.applySelection(actor, "professor", 0);
  actor.system.stats.body.value = 5;
  actor.system.details.notes.value = "Заметка";
  await Promise.all([render(), render()]);
  await render();
  hooks.init();
  assert.equal(document.querySelectorAll(".hmw-entry").length, 1);
  assert.equal(document.querySelectorAll(".hmw-resources").length, 1);
  assert.equal(document.querySelector(".moves"), moves);
  assert.equal(moves.firstElementChild, button);
  assert.equal(actor.writes.length, 1);
  inputs("hmwFear")[0].click();
  await render();
  assert.equal(actor.writes.length, 2);
  assert.equal(inputs("hmwFear")[0].checked, true);
  assert.equal(actor.system.stats.body.value, 5);
  assert.equal(actor.system.details.notes.value, "Заметка");

  const reopened = setupSheet();
  reopened.actor.system = JSON.parse(JSON.stringify(actor.system));
  reopened.actor.flags = structuredClone(actor.flags);
  await reopened.render();
  assert.equal(document.querySelector(".hmw-entry").textContent, "Профессор");
  assert.equal(reopened.marked("hmwFear"), 1);
  assert.equal(reopened.actor.system.stats.body.value, 5);
  assert.equal(reopened.actor.writes.length, 0);
});

test("Наблюдатель, чужие листы и NPC не получают возможность записи", async () => {
  const { actor, api, render } = setupSheet(false);
  await render();
  assert.equal(document.querySelectorAll(".hmw-resources input, .hmw-entry").length, 22);
  for (const control of document.querySelectorAll(".hmw-resources input, .hmw-entry")) {
    assert.ok(control.disabled);
    control.click();
  }
  await api.archetypes.applySelection(actor, "nerd", 1);
  assert.equal(actor.writes.length, 0);
  for (const variant of [{ type: "npc" }, { limited: true }, { system: { attributes: {} } }]) {
    const other = setupSheet();
    Object.assign(other.actor, variant);
    await other.render();
    assert.equal(document.querySelector(".hmw-resources"), null);
    await other.api.archetypes.applySelection(other.actor, "nerd", 1);
    assert.equal(other.actor.writes.length, 0);
  }
});
