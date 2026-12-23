// Dev-only: time growth on one long line, grammar by grammar (src/textmate/engine.ts on the
// generated grammars): texts of n and 4n characters on one line (src/compile/growth.ts's: a common
// token repeated, delimiters nested, a construct left unclosed, the grammar's own literals
// repeated; `fire-opal compile` checks a grammar with the same); a text whose time grows
// more than GROWTH times (linear: 4) and takes over FLOOR ms at 4n is listed, with its times at 4n
// and 16n.
//   tsx scripts/textmate/growth.ts [name …] [--from k --to m] [--n chars] [--json file]
//   GROWTH=ratio (default 7), FLOOR=ms (default 15), LITERALS=literals per grammar (default 40)
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { shapesOf, slowTexts } from "../../src/compile/growth";
import { Registry } from "../../src/textmate/engine";
import { LANGS, LOADERS } from "../../src/textmate/grammars/index";

const args = process.argv.slice(2);
const opt = (f: string) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined);
const N = Number(opt("--n") ?? 4000);
const jsonOut = opt("--json");
const GROWTH = Number(process.env.GROWTH ?? 7);
const FLOOR = Number(process.env.FLOOR ?? 15);
const LITERALS = Number(process.env.LITERALS ?? 40);
const names = args.filter(
  (a, i) => !a.startsWith("--") && !["--n", "--json", "--from", "--to"].includes(args[i - 1]!),
);
const root = path.join(import.meta.dirname, "../..");
const manifest: Record<string, unknown> = JSON.parse(
  fs.readFileSync(path.join(root, "src/textmate/grammars/manifest.json"), "utf8"),
);

interface Slow {
  grammar: string;
  shape: string;
  unit: string;
  ms: number[];
}
const slow: Slow[] = [];
/** Listed as found (a long run can be cut short). */
function report(x: Slow): void {
  slow.push(x);
  console.log(
    `${x.grammar.padEnd(22)} ${x.shape.padEnd(9)} ${JSON.stringify(x.unit).padEnd(16)} ${x.ms.map((v) => v.toFixed(0)).join(" → ")} ms (${N} → ${4 * N} → ${16 * N} chars)`,
  );
}
// `--from k --to m`: a slice of the manifest's grammars (a run in parts)
const all = Object.keys(manifest);
const list = names.length
  ? names
  : all.slice(Number(opt("--from") ?? 0), Number(opt("--to") ?? all.length));
const started = performance.now();
for (const name of list) {
  const ids: string[] = [];
  const closure = (id: string) => {
    if (ids.includes(id)) return;
    ids.push(id);
    for (const e of LANGS[id]?.[1] ?? []) closure(e);
  };
  closure(name);
  const grammars = await Promise.all(ids.reverse().map(async (i) => (await LOADERS[i]!()).default));
  const reg = new Registry(grammars);
  const scope = LANGS[name]![0];
  const own = grammars[grammars.length - 1]!;
  for (const x of slowTexts(reg, scope, shapesOf(own, LITERALS), {
    n: N,
    growth: GROWTH,
    floor: FLOOR,
  }))
    report({ grammar: name, ...x });
  process.stderr.write(".");
}
process.stderr.write("\n");
console.log(
  `${list.length} grammars, ${slow.length} superlinear texts, ${((performance.now() - started) / 1000).toFixed(0)} s`,
);
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(slow, null, 1));
