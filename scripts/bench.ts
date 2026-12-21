// Ours vs Prism (Obsidian's components) on a corpus: tokenizing time in a fresh process, first
// pass (cold) and third pass (warm). Usage: tsx scripts/bench.ts <ours|prism> <language> <files...>
import fs from "node:fs";
import { createRequire } from "node:module";

const [engine, language, ...files] = process.argv.slice(2);
const texts = files.map((f) => fs.readFileSync(f, "utf8"));
const chars = texts.reduce((n, t) => n + t.length, 0);

const t0 = performance.now();
let run: (text: string) => unknown;
if (engine === "prism") {
  const require = createRequire(import.meta.url);
  const Prism = require("prismjs");
  // Obsidian's components, in its order (javascript is changed by js-extras, jsdoc, …)
  const { oracle } = await import("../test/parity/oracle");
  const grammar = oracle().languages[language!];
  run = (text) => Prism.tokenize(text, grammar);
} else if (engine === "dist") {
  // the built package (npm run build): what Quartz runs
  const { tokenizerFor } = await import("../dist/prism.js");
  run = tokenizerFor(language!)!;
} else if (engine === "engine") {
  // the built package's pattern engine alone (no single-pass stage)
  const { tokenize, grammarFor } = await import("../dist/prism.js");
  const grammar = grammarFor(language!)!;
  run = (text) => tokenize(text, grammar);
} else {
  const { tokenize } = await import("../src/core/tokenize");
  const { grammarFor } = await import("../src/languages");
  const grammar = grammarFor(language!)!;
  run = (text) => tokenize(text, grammar);
}
const load = performance.now() - t0;
const passes: number[] = [];
for (let p = 0; p < 3; p++) {
  const s = performance.now();
  for (const t of texts) run(t);
  passes.push(performance.now() - s);
}
console.log(
  JSON.stringify({
    engine,
    language,
    files: texts.length,
    chars,
    loadMs: +load.toFixed(1),
    coldMs: +passes[0]!.toFixed(1),
    warmMs: +passes[2]!.toFixed(1),
  }),
);
