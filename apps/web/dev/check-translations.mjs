import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../src/", import.meta.url));
const english = JSON.parse(readFileSync(join(root, "messages.en.json"), "utf8"));
const placeholders = text => (text.match(/\{\d+\}/g) ?? []).sort().join(" ");
const han = /\p{Script=Han}/u;

for (const [source, translation] of Object.entries(english)) {
  if (typeof translation !== "string" || !translation.trim() || han.test(translation))
    throw new Error("Invalid English translation for " + source);
  if (placeholders(source) !== placeholders(translation))
    throw new Error("Translation placeholders differ for " + source);
}

for (const file of readdirSync(root, { recursive: true }).filter(name => /\.(ts|tsx)$/.test(name))) {
  const source = readFileSync(join(root, file), "utf8");
  // Include the string literals in shared label and error maps as well as direct t() calls.
  for (const [literal] of source.matchAll(/"(?:[^"\\\r\n]|\\.)*"/g)) {
    if (!han.test(literal)) continue;
    const key = JSON.parse(literal).trim();
    if (!Object.hasOwn(english, key)) throw new Error(`Missing English translation in ${file}: ${key}`);
  }
}
console.log("Workbench translation catalog is complete.");
