// Ours (the built package) against Prism (Obsidian's components) on a language's corpus, in one
// process with their passes alternating, so load on the machine hits both alike: the first pass
// of each (cold) and the best of the rest (warm). Usage:
// tsx scripts/compare-speed.ts <language> [files…] (default: test/corpus/<language>.txt)
import fs from "node:fs";
import { corpus } from "../test/parity/corpus";
import { oracle, prismTokens } from "../test/parity/oracle";

const [language, ...given] = process.argv.slice(2);
if (!language) throw new Error("usage: compare-speed.ts <language> [files…]");
const files = given.length ? given : corpus(language);
const texts = files.map((f) => fs.readFileSync(f, "utf8"));
const chars = texts.reduce((n, t) => n + t.length, 0);

if (!oracle().languages[language]) throw new Error(`Prism has no language "${language}"`);
// with Prism's hooks, as Obsidian runs it (markup-templating's languages tokenize in them)
const prism = (text: string) => prismTokens(text, language);
const { tokenizerFor } = (await import("../dist/prism.js")) as {
  tokenizerFor: (name: string) => ((text: string) => unknown) | undefined;
};
const ours = tokenizerFor(language);
if (!ours) throw new Error(`we have no language "${language}" (npm run build?)`);

const pass = (run: (text: string) => unknown) => {
  const s = performance.now();
  for (const t of texts) run(t);
  return performance.now() - s;
};
const cold = { ours: pass(ours), prism: pass(prism) };
const warm = { ours: Infinity, prism: Infinity };
for (let r = 0; r < 6; r++) {
  warm.ours = Math.min(warm.ours, pass(ours));
  warm.prism = Math.min(warm.prism, pass(prism));
}
console.log(
  JSON.stringify({
    language,
    files: files.length,
    chars,
    coldMs: { ours: +cold.ours.toFixed(1), prism: +cold.prism.toFixed(1) },
    warmMs: { ours: +warm.ours.toFixed(1), prism: +warm.prism.toFixed(1) },
    warmRatio: +(warm.ours / warm.prism).toFixed(2),
  }),
);
