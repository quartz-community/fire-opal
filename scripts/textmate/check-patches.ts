// Dev-only: each regex patch (scripts/textmate/regex-patches.ts) against its original under
// Oniguruma (vscode-oniguruma, as Shiki runs it): at every position of every text, the same match or
// none, with the same captures the rule reads. Texts: all of up to `exhaustive` of the patch's
// pieces, random longer ones, the corpus's lines in the language, and its slow texts at growing
// sizes while the original takes under 300 ms on one. Also the time of each at those sizes.
//   tsx scripts/textmate/check-patches.ts [grammar …]      RANDOM=texts (default 20000)
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import { corpus } from "../../test/inputs/corpus";
import { rng } from "../../test/inputs/fuzz";
import { REGEX_PATCHES, type RegexPatch, where } from "./regex-patches";

const root = path.join(import.meta.dirname, "../..");
const only = process.argv.slice(2);
const RANDOM = Number(process.env.RANDOM_TEXTS ?? 20_000);
const { createOnigurumaEngine } = await import(
  pathToFileURL(path.join(root, "node_modules/@shikijs/engine-oniguruma/dist/index.mjs")).href
);
const onig = await createOnigurumaEngine(
  import(pathToFileURL(path.join(root, "node_modules/shiki/dist/wasm.mjs")).href),
);

/** The rule a patch replaces a regex of, as Shiki has it. */
async function ruleOf(p: RegexPatch): Promise<any> {
  const mod = (
    await import(
      pathToFileURL(path.join(root, "node_modules/@shikijs/langs/dist", p.grammar + ".mjs")).href
    )
  ).default;
  let r = mod.find((g: any) => g.name === p.grammar);
  for (const k of p.rule.split("/")) r = r?.[k];
  if (r?.[p.key] !== p.original) throw new Error(`${where(p)}: stale (the source changed)`);
  return r;
}

/** The groups the rule reads from this regex: its captures, `$n` in its names, the end's `\n`. */
function readGroups(rule: any, key: RegexPatch["key"]): number[] {
  const caps =
    key === "match"
      ? rule.captures
      : key === "begin"
        ? (rule.beginCaptures ?? rule.captures)
        : key === "end"
          ? (rule.endCaptures ?? rule.captures)
          : (rule.whileCaptures ?? rule.captures);
  const out = new Set<number>([0]);
  for (const k of Object.keys(caps ?? {})) if (/^\d+$/.test(k)) out.add(Number(k));
  const names = [
    rule.name,
    rule.contentName,
    ...Object.values<any>(caps ?? {}).map((c) => c?.name),
  ];
  if (key === "match" || key === "begin")
    for (const n of names)
      for (const m of String(n ?? "").matchAll(/\$(\d+)|\$\{(\d+):/g))
        out.add(Number(m[1] ?? m[2]));
  if (key === "begin")
    for (const m of String(rule.end ?? rule.while ?? "").matchAll(/\\(\d+)/g))
      out.add(Number(m[1]));
  return [...out].sort((a, b) => a - b);
}

function describe(m: any, groups: number[]): string {
  if (!m) return "none";
  return groups
    .map((g) => {
      const c = m.captureIndices[g];
      return c ? `${c.start}-${c.end}` : "-";
    })
    .join(" ");
}

let failures = 0;
for (const p of REGEX_PATCHES) {
  if (only.length && !only.includes(p.grammar)) continue;
  const rule = await ruleOf(p);
  const groups = readGroups(rule, p.key);
  const a = onig.createScanner([p.original]);
  const b = onig.createScanner([p.replacement]);
  let texts = 0;
  let positions = 0;
  let bad = 0;
  const check = (text: string): number => {
    const s = onig.createString(text);
    for (let pos = 0; pos <= text.length; pos++) {
      const x = describe(a.findNextMatchSync(s, pos, 0), groups);
      const y = describe(b.findNextMatchSync(s, pos, 0), groups);
      positions++;
      if (x !== y) {
        if (bad++ < 10)
          console.log(`  differs on ${JSON.stringify(text)} @${pos}: original ${x}, patch ${y}`);
        return 1;
      }
    }
    texts++;
    return 0;
  };
  const started = performance.now();
  // all texts of up to `exhaustive` pieces (and with a line break at the end, as lines are scanned)
  let level = [""];
  for (let n = 1; n <= p.exhaustive; n++) {
    const next: string[] = [];
    for (const t of level) for (const piece of p.pieces) next.push(t + piece);
    for (const t of next) (check(t), check(t + "\n"));
    level = next;
  }
  const exhaustive = texts;
  // random ones, longer
  const random = rng(7);
  for (let k = 0; k < RANDOM; k++) {
    let t = "";
    const n = 6 + Math.floor(random() * 40);
    for (let i = 0; i < n; i++) t += p.pieces[Math.floor(random() * p.pieces.length)];
    check(t + "\n");
  }
  // the corpus's lines in the language
  let lines = 0;
  for (const f of corpus(p.grammar)) {
    let src: string;
    try {
      src = fs.readFileSync(f, "utf8");
    } catch {
      continue;
    }
    for (const line of new Set(src.split(/\r\n?|\n/))) {
      if (line.length > 400) continue;
      check(line + "\n");
      lines++;
    }
  }
  console.log(
    `${where(p)}: groups ${groups.join(", ")}; ${exhaustive} exhaustive texts, ${RANDOM} random, ${lines} corpus lines: ${bad ? bad + " differ" : "the same"} (${positions} positions, ${((performance.now() - started) / 1000).toFixed(0)} s)`,
  );
  // the slow texts: compared and timed (from position 0, as a line's first search) while the
  // original takes under 300 ms
  for (const unit of p.slow) {
    const row: string[] = [];
    for (let n = 50; n <= 64_000; n *= 2) {
      const text = unit.repeat(Math.ceil(n / unit.length)) + "\n";
      const s = onig.createString(text);
      const t0 = performance.now();
      const x = describe(a.findNextMatchSync(s, 0, 0), groups);
      const t1 = performance.now();
      const y = describe(b.findNextMatchSync(s, 0, 0), groups);
      const t2 = performance.now();
      if (x !== y) {
        bad++;
        console.log(`  differs on ${JSON.stringify(unit)} × ${n}: original ${x}, patch ${y}`);
      }
      // (every position too, on the small ones)
      if (n <= 400) bad += check(text);
      row.push(`${n}: ${(t1 - t0).toFixed(1)} / ${(t2 - t1).toFixed(1)}`);
      if (t1 - t0 > 300) break;
    }
    console.log(`  ${JSON.stringify(unit)} repeated, ms original / patch: ${row.join(", ")}`);
  }
  if (bad) failures++;
}
if (failures) {
  console.log(`${failures} patches differ from their originals`);
  process.exitCode = 1;
}
