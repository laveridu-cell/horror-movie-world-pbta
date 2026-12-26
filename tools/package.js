import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { zipSync } from "fflate";

// Включаем только файлы, необходимые работающему модулю.
const files = [
  "lang/ru.json",
  "styles/module.css",
  "assets/fonts/roboto-condensed-cyrillic-wght-normal.woff2",
  "assets/fonts/roboto-condensed-latin-wght-normal.woff2",
  "assets/fonts/OFL.txt",
  "assets/portraits/nerd.png",
  "assets/portraits/survivor.png",
  "assets/portraits/jock.png",
  "assets/portraits/innocent.png",
  "assets/portraits/loner.png",
  "assets/portraits/professor.png",
  "assets/portraits/child.png",
  "assets/portraits/chick.png",
  "assets/portraits/sheriff.png",
  "assets/portraits/exorcist.png",
  "templates/character-wizard.hbs",
  "templates/character-resources.hbs",
  "templates/chat-result.hbs",
  "templates/roll-dialog.hbs",
  "templates/move-choice.hbs",
  "templates/character-details.hbs",
  "templates/unique-resource.hbs",
  "templates/relationship.hbs",
  "templates/threat.hbs",
  "templates/threat-editor.hbs",
  "scripts/main.js",
  "scripts/api.js",
  "scripts/resources.js",
  "scripts/sheet-config.js",
  "scripts/character-wizard.js",
  "scripts/archetypes.js",
  "scripts/moves.js",
  "scripts/move-choice.js",
  "scripts/rolls.js",
  "scripts/adjustments.js",
  "scripts/chat-actions.js",
  "scripts/chat.js",
  "scripts/character-sheet.js",
  "scripts/threats.js",
  "scripts/tracks.js",
  "scripts/relationships.js",
  "scripts/unique-resources.js",
  "scripts/character-details.js",
  "scripts/archetype-mechanics.js",
  "scripts/migrations.js",
  "data/sheet-config.js",
  "data/archetypes.json",
  "data/threats.json",
  "data/moves/common.json",
  "data/moves/special.json",
  "data/rolls.json",
  "data/relationships.json",
  "data/unique-resources.json",
  "data/archetype-mechanics.json"
];

export function createPackage(tag) {
  const manifest = readFileSync("module.json");
  const metadata = JSON.parse(manifest);
  const { id, version, url } = metadata;
  const archiveName = `${id}.zip`;
  assert.equal(id, "horror-movie-world-pbta");
  assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  if (tag !== undefined) assert.equal(tag, `v${version}`, "Тег не соответствует версии модуля");
  assert.equal(url, `https://github.com/laveridu-cell/${id}`);
  assert.equal(metadata.manifest, `${url}/releases/latest/download/module.json`);
  assert.equal(metadata.download, `${url}/releases/download/v${version}/${archiveName}`);

  const entries = { "module.json": manifest };
  for (const file of files) {
    const bytes = readFileSync(file);
    if (file.endsWith(".json")) JSON.parse(bytes);
    if (file.endsWith(".js")) execFileSync(process.execPath, ["--check", file]);
    entries[file] = bytes;
  }
  for (const file of [
    ...metadata.esmodules,
    ...metadata.styles.map(style => style.src),
    ...metadata.languages.map(language => language.path)
  ]) {
    assert.ok(Object.hasOwn(entries, file), `В архиве отсутствует файл манифеста: ${file}`);
  }

  // Фиксированная дата исключает зависимость архива от времени сборки.
  const archive = zipSync(entries, { mtime: new Date(1980, 0, 1) });
  return { manifest, archiveName, archive };
}
