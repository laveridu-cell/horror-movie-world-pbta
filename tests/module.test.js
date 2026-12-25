import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { unzipSync } from "fflate";
import Handlebars from "handlebars";
import { createPackage } from "../tools/package.js";

const { manifest, archive } = createPackage();
const files = unzipSync(archive);
const metadata = JSON.parse(manifest);
const root = `modules/${metadata.id}/`;
const read = path => Buffer.from(files[path]).toString("utf8");
const allowedPaths = [
  /^module\.json$/,
  /^scripts\/[\w-]+\.js$/,
  /^styles\/[\w-]+\.css$/,
  /^templates\/[\w-]+\.hbs$/,
  /^(?:lang|data)\/(?:[\w-]+\/)*[\w-]+\.json$/
];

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

// Загружаем ES-модули из отдельной копии ZIP, чтобы заметить пропущенный импорт.
let installDir;
let init;
before(async () => {
  mkdirSync("dist", { recursive: true });
  installDir = mkdtempSync(resolve("dist/test-"));
  for (const [file, bytes] of Object.entries(files)) {
    assert.ok(allowedPaths.some(pattern => pattern.test(file)), `Лишний файл в ZIP: ${file}`);
    const target = join(installDir, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
  globalThis.Hooks = {
    once(name, callback) {
      assert.equal(name, "init");
      assert.equal(init, undefined);
      init = callback;
    }
  };
  await import(pathToFileURL(join(installDir, metadata.esmodules[0])));
});

after(() => {
  delete globalThis.Hooks;
  delete globalThis.game;
  delete globalThis.foundry;
  if (installDir) rmSync(installDir, { recursive: true, force: true });
});

function initialize(systemId = "pbta", module = { active: true }) {
  globalThis.game = {
    system: { id: systemId },
    modules: new Map([[metadata.id, module]])
  };
  init();
  return module;
}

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

test("Компоненты запрашивают только свои пустые данные с учётом префикса сервера", async () => {
  const { api } = initialize();
  const prefix = `/foundry/${root}data/`;
  globalThis.foundry = { utils: {
    getRoute: path => `/foundry/${path}`,
    fetchJsonWithTimeout: async url => url
  } };
  const sources = [
    [api.archetypes.load, "archetypes", []],
    [api.moves.loadCommon, "moves/common", []],
    [api.moves.loadSpecial, "moves/special", []],
    [api.sheetConfig.load, "sheet-config", {}],
    [api.archetypeMechanics.load, "archetype-mechanics", {}],
    [api.rolls.load, "rolls", {}],
    [api.health.load, "health", {}],
    [api.fear.load, "fear", {}],
    [api.relationships.load, "relationships", {}]
  ];
  for (const [load, name, empty] of sources) {
    assert.equal(await load(), `${prefix}${name}.json`);
    const data = JSON.parse(read(`data/${name}.json`));
    assert.deepEqual(data, empty);
  }
});

test("Шаблоны используют русские строки, изолированные классы и экранирование HTML", async () => {
  const { api } = initialize();
  const strings = JSON.parse(read(metadata.languages[0].path));
  const engine = Handlebars.create();
  engine.registerHelper("localize", key => key.split(".").reduce((o, k) => o[k], strings));
  globalThis.foundry = { applications: { handlebars: {
    renderTemplate: async (path, data) => {
      assert.ok(path.startsWith(root));
      return engine.compile(read(path.slice(root.length)))(data);
    }
  } } };
  const wizard = await api.characterWizard.render();
  const result = await api.chat.renderResult("<b>текст</b>");
  assert.match(wizard, /Создание персонажа/);
  assert.match(result, /Результат броска/);
  assert.match(result, /&lt;b&gt;текст&lt;\/b&gt;/);
  for (const html of [wizard, result]) assert.ok(html.includes(`class="${metadata.id} `));
});
