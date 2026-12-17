// Finds inputs where tokenizing time grows faster than the input: each fuzz piece repeated, and
// random pairs and triples of pieces repeated, timed at ~4k and ~16k characters. Linear growth
// is a ratio of ~4; quadratic ~16. Prints those above the threshold, worst first, with Prism's.
// Usage: tsx scripts/growth.ts <language> [threshold] [combinations]
import { oracle, prismTokens } from "../test/parity/oracle";
import { rng } from "../test/parity/fuzz";

const [language = "javascript", thresholdArg = "8", combosArg = "800"] = process.argv.slice(2);
const { tokenizerFor } = await import("../dist/index.js");
const run = tokenizerFor(language)!;
const Prism = oracle();
if (!Prism.languages[language]) throw new Error(`Prism has no language "${language}"`);
// each language's fuzz pieces: test/parity/<language>-pieces.ts
// TSX's pieces are with JSX's
const { PIECES } =
  language === "tsx"
    ? { PIECES: (await import("../test/parity/jsx-pieces")).TSX_PIECES }
    : ((await import(`../test/parity/${language}-pieces`)) as { PIECES: string[] });

const random = rng(99);
const units: string[] = [...PIECES];
for (let k = 0; k < Number(combosArg); k++) {
  const n = 2 + Math.floor(random() * 2);
  let u = "";
  for (let i = 0; i < n; i++) u += PIECES[Math.floor(random() * PIECES.length)];
  units.push(u);
}

const time = (f: () => unknown) => {
  // the best of three: noise only adds
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const s = performance.now();
    f();
    best = Math.min(best, performance.now() - s);
  }
  return best;
};

const results: Array<{
  unit: string;
  ratio: number;
  ms: number;
  prismRatio: number;
  prismMs: number;
}> = [];
for (const unit of new Set(units)) {
  if (!unit) continue;
  const small = unit.repeat(Math.ceil(4000 / unit.length));
  const large = unit.repeat(Math.ceil(16000 / unit.length));
  const a = time(() => run(small));
  const b = time(() => run(large));
  if (b < 5) continue; // too fast to tell
  const ratio = b / Math.max(a, 0.05);
  if (ratio < Number(thresholdArg)) continue;
  // Prism with its hooks, as Obsidian runs it; it can throw where we don't (its stack overflows
  // on deeply nested insides): reported as NaN, not a crash of the search
  const prism = (text: string) => {
    try {
      return time(() => prismTokens(text, language));
    } catch {
      return NaN;
    }
  };
  const pa = prism(small);
  const pb = prism(large);
  results.push({ unit, ratio, ms: b, prismRatio: pb / Math.max(pa, 0.05), prismMs: pb });
}
results.sort((x, y) => y.ms - x.ms);
console.log(
  `${results.length} of ${new Set(units).size} inputs grow faster than ${thresholdArg}x for 4x the text:`,
);
for (const r of results.slice(0, 40)) {
  console.log(
    `${JSON.stringify(r.unit).padEnd(40)} ours ${r.ratio.toFixed(1).padStart(5)}x ${r.ms.toFixed(0).padStart(5)} ms   ${Number.isNaN(r.prismMs) ? "Prism throws" : `Prism ${r.prismRatio.toFixed(1).padStart(5)}x ${r.prismMs.toFixed(0).padStart(5)} ms`}`,
  );
}
