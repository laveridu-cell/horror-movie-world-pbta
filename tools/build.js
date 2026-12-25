import { mkdirSync, writeFileSync } from "node:fs";
import { createPackage } from "./package.js";

const { manifest, archiveName, archive } = createPackage(process.argv[2]);
mkdirSync("dist", { recursive: true });
writeFileSync("dist/module.json", manifest);
writeFileSync(`dist/${archiveName}`, archive);
console.log(`Готовы dist/module.json и dist/${archiveName}`);
