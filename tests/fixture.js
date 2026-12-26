import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { after, before } from "node:test";
import { pathToFileURL } from "node:url";
import { unzipSync } from "fflate";
import Handlebars from "handlebars";
import { JSDOM } from "jsdom";
import { createPackage } from "../tools/package.js";

const { manifest, archive } = createPackage();
const files = unzipSync(archive);
const metadata = JSON.parse(manifest);
const root = `modules/${metadata.id}/`;
const read = path => Buffer.from(files[path]).toString("utf8");
const allowedPaths = [
  /^module\.json$/,
  /^data\/sheet-config\.js$/,
  /^scripts\/[\w-]+\.js$/,
  /^styles\/[\w-]+\.css$/,
  /^assets\/portraits\/[a-z]+\.png$/,
  /^assets\/fonts\/(?:roboto-condensed-(?:cyrillic|latin)-wght-normal\.woff2|OFL\.txt)$/,
  /^templates\/[\w-]+\.hbs$/,
  /^(?:lang|data)\/(?:[\w-]+\/)*[\w-]+\.json$/
];

// Загружаем ES-модули из отдельной копии ZIP, чтобы заметить пропущенный импорт.
let installDir;
const hooks = {};
function register(name, callback) {
  assert.ok(!hooks[name], `Повторная регистрация: ${name}`);
  hooks[name] = callback;
}

before(async () => {
  mkdirSync("dist", { recursive: true });
  installDir = mkdtempSync(resolve("dist/test-"));
  for (const [file, bytes] of Object.entries(files)) {
    assert.ok(allowedPaths.some(pattern => pattern.test(file)), `Лишний файл в ZIP: ${file}`);
    const target = join(installDir, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
  globalThis.Hooks = { once: register, on: register };
  await import(pathToFileURL(join(installDir, metadata.esmodules[0])));
});

after(() => {
  delete globalThis.CONFIG;
  delete globalThis.document;
  delete globalThis.ui;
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
  hooks.init();
  return module;
}

function mockTemplates() {
  const strings = JSON.parse(read(metadata.languages[0].path));
  const engine = Handlebars.create();
  engine.registerHelper("localize", key => key.split(".").reduce((o, k) => o[k], strings));
  globalThis.foundry = { applications: { handlebars: {
    renderTemplate: async (path, data) => {
      assert.ok(path.startsWith(root));
      return engine.compile(read(path.slice(root.length)))(data);
    }
  } } };
}

function makeActor(api, owner = true) {
  const { stats, attributes, details } = api.sheetConfig.load().actorTypes.character;
  return {
    type: "character", isOwner: owner, flags: {}, writes: [],
    system: { stats, attributes, details, playbook: { uuid: "" } },
    async update(changes) {
      this.writes.push(changes);
      for (const [path, value] of Object.entries(changes)) {
        const keys = path.split(".");
        const last = keys.pop();
        const target = keys.reduce((object, key) => object[key] ??= {}, this);
        target[last] = value;
      }
    }
  };
}

function setupSheet(owner = true) {
  const { api } = initialize();
  mockTemplates();
  globalThis.ui = { notifications: { warn() {}, error: assert.fail } };
  const dom = new JSDOM(`<div class="window-app"><form><div class="sheet-wrapper">
    <div class="sheet-playbook"><select class="charplaybook"></select></div>
    <div class="sheet-top"><section class="sheet-attributes"></section></div>
    <div class="moves"><button class="item-create"></button></div>
  </div></form></div>`);
  globalThis.document = dom.window.document;
  const actor = makeActor(api, owner);
  const app = { actor, isEditable: owner };
  const render = () => hooks.renderPbtaActorSheet(app, [document.querySelector("form")]);
  const inputs = key => [...document.querySelectorAll(`input[data-key="${key}"]`)];
  const active = key => inputs(key).filter(input => !input.disabled).length;
  const marked = key => inputs(key).filter(input => input.checked).length;
  return { api, actor, app, render, inputs, active, marked };
}

export { archive, files, manifest, metadata, read, root, hooks, initialize, mockTemplates, makeActor, setupSheet };
