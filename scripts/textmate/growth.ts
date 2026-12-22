// Dev-only: time growth on one long line, grammar by grammar (src/textmate/engine.ts on the
// generated grammars): texts of n and 4n characters on one line (a common token repeated, delimiters
// nested, a construct left unclosed, the grammar's own literals repeated); a text whose time grows
// more than GROWTH times (linear: 4) and takes over FLOOR ms at 4n is listed, with its times at 4n
// and 16n.
//   tsx scripts/textmate/growth.ts [name …] [--from k --to m] [--n chars] [--json file]
//   GROWTH=ratio (default 7), FLOOR=ms (default 15), LITERALS=literals per grammar (default 40)
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { Emitter } from "../../src/textmate/emit";
import { type GrammarData, Registry, tokenize } from "../../src/textmate/engine";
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

/** A text: a prefix, then a unit repeated. */
type Shape = readonly [label: string, prefix: string, unit: string];
const TOKENS = [
  "a < b ",
  "x = y + 1; ",
  "foo(bar) ",
  "a.b.c ",
  "<a> ",
  "</a> ",
  "{{x}} ",
  "# x ",
  "-- x ",
  "'a' ",
  '"a" ',
  "a, ",
  "a: b ",
  "$x ",
  "@x ",
  "\\x ",
  "a/b ",
  "a*b ",
  "x\t",
  "é < b ",
  "中 ",
  "😀 ",
];
const NESTED = [
  "(",
  "[",
  "{",
  "<",
  "<a ",
  "<a>",
  "{{",
  "{%",
  "<%",
  "<?",
  "${",
  "#{",
  "((a ",
  "[[",
  "/*",
  "<!--",
  '"(',
  "'(",
  "`${",
  "f(",
  "a[",
  "@{",
  "%{",
  "<<",
  "if (",
  "{-",
  "(*",
  "#|",
];
const UNCLOSED = [
  '"',
  "'",
  "`",
  "/*",
  "<!--",
  "<a ",
  "(* ",
  "#|",
  "{-",
  "--[[",
  '"""',
  "<<EOF ",
  'r#"',
];
const GENERIC: Shape[] = [
  ...TOKENS.map((u): Shape => ["token", "", u]),
  ...NESTED.map((u): Shape => ["nested", "", u]),
  ...UNCLOSED.map((p): Shape => ["unclosed", p, "a b "]),
];

/** A grammar's literals (keywords, punctuation, delimiters), from its regexes' sources. */
function literals(g: GrammarData): string[] {
  const [, regexes] = JSON.parse(g.body ?? "[[],[]]") as [unknown, string[][]];
  const out = new Set<string>();
  for (const r of regexes) {
    if (r[7]) out.add(r[7]);
    const plain = (r[0] ?? "")
      .replace(/[-]/g, " ")
      .replace(/\(\?[<!=:>ix-]*/g, " ")
      .replace(/\\[pPuk]\{[^}]*\}|\\u[0-9a-fA-F]{4}|\\x[0-9a-fA-F]{2}|\\[gk]<[^>]*>/g, " ");
    for (const m of plain.matchAll(/(?:\\.|[^\\()[\]{}|?*+^$.\s])+/g)) {
      const t = m[0].replace(/\\([^A-Za-z0-9])/g, "$1").replace(/\\[A-Za-z0-9]/g, "");
      if (t && t.length <= 12) out.add(t);
    }
  }
  return [...out].sort((a, b) => a.length - b.length || (a < b ? -1 : 1)).slice(0, LITERALS);
}

function text([, prefix, unit]: Shape, n: number): string {
  return prefix + unit.repeat(Math.ceil((n - prefix.length) / unit.length));
}

function time(reg: Registry, scope: string, code: string): number {
  const t = performance.now();
  tokenize(reg, scope, code, new Emitter(scope));
  return performance.now() - t;
}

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
  const shapes: Shape[] = [
    ...GENERIC,
    ...literals(own).flatMap((l): Shape[] => [
      ["literal", "", l],
      ["literal", "", l + " "],
    ]),
  ];
  const seen = new Set<string>();
  for (const shape of shapes) {
    const key = shape[1] + "\0" + shape[2];
    if (seen.has(key)) continue;
    seen.add(key);
    time(reg, scope, text(shape, 200));
    const a = time(reg, scope, text(shape, N));
    if (a > 1000) {
      report({ grammar: name, shape: shape[0], unit: shape[1] + shape[2], ms: [a] });
      continue;
    }
    const b = Math.min(time(reg, scope, text(shape, 4 * N)), time(reg, scope, text(shape, 4 * N)));
    if (b > FLOOR && b > GROWTH * Math.max(a, 0.5)) {
      // again, larger: one slow run isn't growth
      const c = a * 16 > 20_000 ? Infinity : time(reg, scope, text(shape, 16 * N));
      if (c > FLOOR * 4 && c > GROWTH * b)
        report({ grammar: name, shape: shape[0], unit: shape[1] + shape[2], ms: [a, b, c] });
    }
  }
  process.stderr.write(".");
}
process.stderr.write("\n");
console.log(
  `${list.length} grammars, ${slow.length} superlinear texts, ${((performance.now() - started) / 1000).toFixed(0)} s`,
);
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(slow, null, 1));
