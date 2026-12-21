// How well the rich tokens (`tokens: "rich"`) colour identifiers by what they are, against a
// reference per language: `npm run oracle:rich [-- --language python]` (dev only, not shipped).
//
// Each language is a module in scripts/rich-oracle/<language>.ts (default export: an
// `OracleLanguage`, see lib.ts): its files, and a labeller that gives each identifier a row (type
// use, parameter decl, call, …) and the colours it should have (`category()` names). TypeScript's
// reference is the TypeScript compiler; the others' is a tree-sitter grammar's syntax tree (a
// pinned release, fetched into .corpus/tree-sitter). Each identifier counts as coloured
// consistently if Opal's colour for it is one of those. Columns: Obsidian's tokens, the rich
// tokens, and other highlighters for comparison (tree-sitter with nvim-treesitter's highlight
// queries at a pinned commit: an editor's). A second table scores the rich tokens on the
// identifiers Obsidian leaves plain (the only ones the rich mode may colour); the oracle exits 1
// when one of its rows falls under the language's threshold.
//
// Usage: tsx scripts/rich-oracle.ts [--language python,typescript] [--no-tree-sitter]
//        [--files a.py,b.py] [--misses "type use"] [--limit 40] [--where]
import fs from "node:fs";
import path from "node:path";
import { tokenizerFor } from "../src/prism";
import { colours, type Engine, type OracleLanguage } from "./rich-oracle/lib";

const dir = path.join(import.meta.dirname, "rich-oracle");

function option(args: string[], name: string): string | undefined {
  return args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
}

async function score(oracle: OracleLanguage, args: string[]): Promise<boolean> {
  const only = option(args, "--files")?.split(",");
  const inputs = oracle.inputs(only);
  if (!inputs.length)
    throw new Error(`${oracle.name}: no corpus (run \`npx tsx scripts/fetch-corpus.ts <id>\`)`);
  await oracle.setup?.();
  const engines: Record<string, Engine> = {
    obsidian: (code, language) => colours(code, tokenizerFor(language)!(code)),
    rich: (code, language) => colours(code, tokenizerFor(language, { tokens: "rich" })!(code)),
    ...(!args.includes("--no-tree-sitter") && oracle.engines ? await oracle.engines() : {}),
  };
  const misses = option(args, "--misses");
  const limit = Number(option(args, "--limit") ?? 40);
  const shown: string[] = [];
  let missed = 0;
  // null prototypes: a row named like an Object.prototype key ("constructor") must count too
  const scores: Record<string, Record<string, [number, number]>> = Object.create(null);
  // the identifiers Obsidian leaves plain: the only ones the rich mode may colour (it never
  // changes an exact token)
  const reachable: Record<string, [number, number]> = Object.create(null);
  // identifiers with any colour, Obsidian's and rich
  const coloured = [0, 0];
  let total = 0;
  inputs.forEach(({ file, language }, i) => {
    const code = fs.readFileSync(file, "utf8");
    const labels = oracle.labels(code, language, i);
    total += labels.length;
    const exact = engines.obsidian!(code, language);
    const rich = engines.rich!(code, language);
    for (const l of labels) {
      if (exact.slice(l.from, l.to).some((c) => c !== null)) coloured[0]++;
      if (rich.slice(l.from, l.to).some((c) => c !== null)) coloured[1]++;
      if (exact.slice(l.from, l.to).some((c) => c !== null)) continue;
      const seen = new Set(rich.slice(l.from, l.to));
      const r = (reachable[l.row] ??= [0, 0]);
      r[1]++;
      if (seen.size === 1 && l.expect.includes([...seen][0]!)) r[0]++;
    }
    for (const [name, run] of Object.entries(engines)) {
      const c = name === "obsidian" ? exact : name === "rich" ? rich : run(code, language);
      const rows = (scores[name] ??= Object.create(null) as Record<string, [number, number]>);
      for (const l of labels) {
        const seen = new Set(c.slice(l.from, l.to));
        const colour = seen.size === 1 ? [...seen][0]! : "mixed";
        const r = (rows[l.row] ??= [0, 0]);
        r[1]++;
        if (l.expect.includes(colour)) r[0]++;
        else if (
          name === "rich" &&
          l.row === misses &&
          exact.slice(l.from, l.to).every((x) => x === null) &&
          ++missed <= limit
        ) {
          const line = code
            .slice(code.lastIndexOf("\n", l.from) + 1, code.indexOf("\n", l.to) >>> 0)
            .trim();
          const where = args.includes("--where")
            ? `${file}:${code.slice(0, l.from).split("\n").length}: `
            : "";
          shown.push(`${where}${code.slice(l.from, l.to)} (${colour}): ${line.slice(0, 110)}`);
        }
      }
    }
  });

  console.log(`## ${oracle.name}\n`);
  if (shown.length) console.log(shown.join("\n") + "\n");
  if (misses !== undefined) console.log(`${missed} reachable misses of "${misses}"\n`);
  const names = Object.keys(engines);
  console.log(`${inputs.length} files, ${total} identifiers labelled by ${oracle.reference}\n`);
  console.log(`| kind (n) | ${names.join(" | ")} |\n|---|${names.map(() => "---").join("|")}|`);
  const pct = (a: number, b: number) => `${Math.round((a / b) * 100)}%`;
  for (const row of oracle.rows) {
    const n = scores.rich![row]?.[1];
    if (!n) continue;
    console.log(`| ${row} (${n}) | ${names.map((e) => pct(scores[e]![row]![0], n)).join(" | ")} |`);
  }
  const all = (e: string) => {
    let a = 0;
    let b = 0;
    for (const [x, y] of Object.values(scores[e]!)) [a, b] = [a + x, b + y];
    return pct(a, b);
  };
  console.log(`| **all** | ${names.map(all).join(" | ")} |`);
  console.log(
    `\nidentifiers with a colour: obsidian ${pct(coloured[0]!, total)}, rich ${pct(coloured[1]!, total)}`,
  );

  console.log(`\nrich, on the identifiers Obsidian leaves plain:\n`);
  console.log("| kind (n) | rich | threshold |\n|---|---|---|");
  for (const row of oracle.rows) {
    const r = reachable[row];
    const min = oracle.thresholds[row];
    if (r?.[1])
      console.log(`| ${row} (${r[1]}) | ${pct(r[0], r[1])} | ${min ? `${min * 100}%` : ""} |`);
  }
  const failed = Object.entries(oracle.thresholds).filter(([row, min]) => {
    const r = reachable[row];
    return r && r[0] / r[1] < min;
  });
  for (const [row, min] of failed) {
    const r = reachable[row]!;
    console.error(
      `FAIL ${oracle.name} ${row}: ${((r[0] / r[1]) * 100).toFixed(1)}% < ${min * 100}%`,
    );
  }
  if (!failed.length) console.log(`\n${oracle.name}: thresholds met\n`);
  return !failed.length;
}

async function main() {
  const args = process.argv.slice(2);
  const wanted = option(args, "--language")?.split(",");
  const available = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".ts") && f !== "lib.ts" && f !== "scopes.ts")
    .map((f) => f.slice(0, -3))
    .sort();
  const unknown = wanted?.filter((w) => !available.includes(w)) ?? [];
  if (unknown.length)
    throw new Error(`no oracle for ${unknown.join(", ")} (${available.join(", ")})`);
  let ok = true;
  for (const name of wanted ?? available) {
    const oracle = (await import(path.join(dir, `${name}.ts`))).default as OracleLanguage;
    ok = (await score(oracle, args)) && ok;
  }
  if (!ok) process.exit(1);
}

await main();
