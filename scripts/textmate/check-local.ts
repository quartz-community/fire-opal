// Dev-only: Opal's own and vendored grammars (scripts/textmate/gen-local.ts) on Opal's engine
// against the same grammars run by Shiki (vscode-textmate and Oniguruma): the full scope stack of
// every non-space character on the test fixtures (test/textmate/fixtures/<id>/ and those listed
// below), the corpus (test/inputs/corpus.ts, by the language's id or aliases), texts made of their
// lines shuffled (with unclosed brackets and quotes) and fuzz input made of the grammar's own
// literals. A grammar that includes another local grammar gets Opal's version of it on both sides.
// Then linear time: each grammar on texts of n and 4n characters (one long line of its own text;
// its begin delimiters nested; an unclosed begin before a long tail), the time growing ~4x (over
// GROWTH, default 10, is reported). Siblings (grammars only other grammars include) are checked
// through those.
//   tsx scripts/textmate/check-local.ts [id …] [--diffs n] [--no-growth] [--json file]
//     (default: every local grammar)
import fs from "node:fs";
import path from "node:path";
import { corpus } from "../../test/inputs/corpus";
import { rng } from "../../test/inputs/fuzz";
import { Emitter } from "../../src/textmate/emit";
import { Registry, tokenize } from "../../src/textmate/engine";
import { LANGS, LOADERS } from "../../src/textmate/grammars/index";
import { localGrammars } from "./gen-local";
import { shiki } from "./shiki";

const args = process.argv.slice(2);
const opt = (f: string) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined);
const DIFFS = Number(opt("--diffs") ?? 3);
const jsonOut = opt("--json");
const growth = !args.includes("--no-growth");
const ids = args.filter(
  (a, i) => !a.startsWith("--") && !["--diffs", "--json"].includes(args[i - 1]!),
);
const GROWTH = Number(process.env.GROWTH ?? 10);

const local = localGrammars();
const root = path.join(import.meta.dirname, "../..");
const FIX = path.join(root, "test/textmate/fixtures");
const manifest: Record<string, any> = JSON.parse(
  fs.readFileSync(path.join(root, "src/textmate/grammars/manifest.json"), "utf8"),
);
/** Fixtures outside test/textmate/fixtures/<id>/. */
const extra: Record<string, string[]> = {
  gnuplot: [FIX + "/vendor/sample.gp"],
  org: [FIX + "/vendor/sample.org"],
  v: [FIX + "/vendor/sample.v"],
  tcl: [FIX + "/vendor/sample.tcl"],
  dax: [FIX + "/vendor/sample.dax"],
  glsl: [FIX + "/vendor/sample.glsl"],
};
/**
 * Growth texts left out: one-line texts of grammars over Shiki's HTML grammar, which is superlinear
 * on long lines of tags on the engine itself (an engine issue, not the grammars').
 */
const ONE_LINE_SLOW = new Set(["etlua", "smarty"]);
/** The corpus's name for a language, where it isn't the id. */
const CORPUS_NAME: Record<string, string> = { ahk2: "autohotkey" };

const read = (f: string) => fs.readFileSync(f, "utf8").replace(/\r\n?/g, "\n");

function fixtureTexts(id: string): string[] {
  const dir = path.join(FIX, id);
  const files = [...(extra[id] ?? [])];
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir).sort()) files.push(path.join(dir, f));
  return files.map(read);
}

function corpusTexts(id: string): string[] {
  for (const name of [CORPUS_NAME[id] ?? id, ...(manifest[id]?.aliases ?? [])]) {
    const out: string[] = [];
    for (const f of corpus(name).slice(0, 25)) {
      let t: string;
      try {
        t = read(f);
      } catch {
        continue;
      }
      if (t.length < 30_000 && t.trim()) out.push(t);
    }
    if (out.length) return out;
  }
  return [];
}

/** Lines of the texts shuffled, with unclosed brackets and quotes. */
function shuffled(texts: string[]): string[] {
  const r = rng(7);
  const lines = texts.join("\n").split("\n");
  const out: string[] = [];
  if (!texts.length) return out;
  for (let k = 0; k < 20; k++) {
    let t = "";
    for (let j = 0; j < 30; j++)
      t +=
        lines[Math.floor(r() * lines.length)] +
        (r() < 0.2 ? '"([{'[Math.floor(r() * 4)] : "") +
        "\n";
    out.push(t);
  }
  return out;
}

/** Literal pieces of a grammar's regexes (keys: which regexes). */
function literals(raw: any, keys = ["match", "begin", "end", "while"]): string[] {
  const out = new Set<string>();
  const seen = new Set<any>();
  const walk = (r: any) => {
    if (!r || typeof r !== "object" || seen.has(r)) return;
    seen.add(r);
    for (const k of keys) {
      const s = r[k];
      if (typeof s !== "string") continue;
      const plain = s
        .replace(/\(\?[<!=:>ix-]*/g, " ")
        .replace(/\\[pPk]\{[^}]*\}|\\[gk]<[^>]*>/g, " ");
      for (const m of plain.matchAll(/(?:\\.|[^\\()[\]{}|?*+^$.\s])+/g)) {
        const t = m[0].replace(/\\([^A-Za-z0-9])/g, "$1").replace(/\\[A-Za-z0-9]/g, "");
        if (t && t.length <= 24) out.add(t);
      }
    }
    for (const v of Object.values(r)) walk(v);
  };
  walk(raw);
  return [...out];
}

const GENERIC = [
  ..." ,  ,\t,\n,\n,\n\n,x,foo,Bar,_a1,123,0x1F,1.5e3,\",',`,\"str\",'c',(,),{,},[,],<,>,=,;,.,:,#,//,/*,*/,--,-,+,*,/,\\,@,$,%,&,|,!,?,é,中,😀,->,=>,::,<=,==".split(
    ",",
  ),
  ",",
];

/** Random texts of generic pieces and the grammar's own literals. */
function fuzzTexts(id: string, raw: any): string[] {
  const pieces = [...GENERIC, ...GENERIC, ...literals(raw)];
  const random = rng(id.split("").reduce((a, c) => a * 31 + c.charCodeAt(0), 7) >>> 0);
  const out: string[] = [];
  for (let k = 0; k < 24; k++) {
    let s = "";
    const n = 40 + Math.floor(random() * 160);
    for (let i = 0; i < n; i++) s += pieces[Math.floor(random() * pieces.length)];
    out.push(s);
  }
  return out;
}

/** CPU ms of the best of 5 runs of each, interleaved (as the grammar tests measure). */
function times(f: () => void, g: () => void): [number, number] {
  f();
  g();
  let a = Infinity;
  let b = Infinity;
  const cpu = (h: () => void) => {
    const s = process.cpuUsage();
    h();
    const d = process.cpuUsage(s);
    return (d.user + d.system) / 1000;
  };
  for (let i = 0; i < 5; i++) {
    a = Math.min(a, cpu(f));
    b = Math.min(b, cpu(g));
  }
  return [a, b];
}

/** Growth texts of about `n` characters: one long line, nested begins, an unclosed begin. */
function growthTexts(raw: any, base: string, n: number): Record<string, string> {
  const flat = (base.replace(/\s+/g, " ").trim() || "x = 1 ") + " ";
  const line = flat.repeat(Math.ceil(n / flat.length)).slice(0, n);
  const begins = literals(raw, ["begin"]).filter((b) => b.trim());
  const opener = (begins.length ? begins : ["(", "[", "{", '"'])
    .slice(0, 12)
    .map((b) => b + " ")
    .join("");
  const nested = opener.repeat(Math.ceil(n / opener.length)).slice(0, n);
  const nestedLines = (opener + "\n").repeat(Math.ceil(n / (opener.length + 1))).slice(0, n);
  const tail = (flat + "\n").repeat(Math.ceil(n / (flat.length + 1)));
  const unclosed = (opener + tail).slice(0, n);
  return { line, nested, nestedLines, unclosed };
}

/** A language's grammar and those it embeds, theirs first. */
function closure(id: string, out: string[] = [], seen = new Set<string>()): string[] {
  if (seen.has(id)) return out;
  seen.add(id);
  for (const e of LANGS[id]?.[1] ?? []) closure(e, out, seen);
  out.push(id);
  return out;
}

/** What Shiki gets for a language: local grammars as Opal has them, Shiki's by id. */
function shikiLangs(id: string): any[] {
  // (Shiki's grammars by their language's id: one only embedded, cpp-macro, comes with cpp)
  return closure(id).flatMap((i) => {
    const l = local.get(i);
    if (!l) return manifest[i]?.bundled ? [i] : [];
    // (Shiki reads `aliases` as its own: robotframework's grammar has one of its name)
    const { aliases: _aliases, ...g } = l.grammar;
    return { ...g, name: i, embeddedLangs: [...LANGS[i]![1]] };
  });
}

interface Row {
  id: string;
  texts: number;
  same: number;
  total: number;
  growth: Record<string, number>;
  linear: boolean;
  error?: string;
}
const rows: Row[] = [];
const pct = (r: Row) => (r.same === r.total ? "100%" : ((100 * r.same) / r.total).toFixed(3) + "%");
for (const id of ids.length ? ids : [...local.keys()]) {
  const l = local.get(id);
  if (!l) throw new Error(`${id}: not a local grammar`);
  if (l.record.sibling && !ids.length) continue;
  const row: Row = { id, texts: 0, same: 0, total: 0, growth: {}, linear: true };
  rows.push(row);
  const reg = new Registry();
  for (const i of closure(id)) reg.add((await LOADERS[i]!()).default);
  const scope = LANGS[id]![0];
  const run = (code: string) => {
    const out = new Emitter(scope);
    tokenize(reg, scope, code, out);
    return out.tokens;
  };
  const fixtures = fixtureTexts(id);
  const corp = corpusTexts(id);
  const texts = [...fixtures, ...corp].filter((t) => t.length < 30_000);
  texts.push(...shuffled(texts), ...fuzzTexts(id, l.grammar));
  row.texts = texts.length;
  const ex: string[] = [];
  try {
    const hl = await shiki.createHighlighter({ themes: ["github-dark"], langs: shikiLangs(id) });
    for (const code of texts) {
      const want: string[] = new Array(code.length).fill("");
      for (const line of hl.codeToTokensBase(code, {
        lang: id,
        theme: "github-dark",
        tokenizeTimeLimit: 0,
        includeExplanation: "scopeName",
      }))
        for (const tk of line) {
          let o = tk.offset;
          for (const e of tk.explanation ?? []) {
            want.fill(e.scopes.map((x: any) => x.scopeName).join(" "), o, o + e.content.length);
            o += e.content.length;
          }
        }
      const mine: string[] = new Array(code.length).fill("");
      let p = 0;
      for (const t of run(code)) {
        mine.fill(t.scopes, p, p + t.content.length);
        p += t.content.length;
      }
      for (let k = 0; k < code.length; k++) {
        if (/\s/.test(code[k]!)) continue;
        row.total++;
        if (mine[k] === want[k]) row.same++;
        else if (ex.length < DIFFS) {
          const ls = code.lastIndexOf("\n", k - 1) + 1;
          ex.push(
            `${JSON.stringify(code.slice(ls, ls + 80))} @${k - ls}\n   shiki ${want[k]}\n   ours  ${mine[k]}`,
          );
        }
      }
    }
    hl.dispose();
  } catch (e) {
    row.error = (e as Error).message.split("\n")[0];
  }
  if (growth) {
    const base = [...fixtures, ...corp].join("\n").slice(0, 4000);
    const N = 20_000;
    for (const [kind, small] of Object.entries(growthTexts(l.grammar, base, N))) {
      if (ONE_LINE_SLOW.has(id) && (kind === "line" || kind === "nested")) continue;
      const big = growthTexts(l.grammar, base, 4 * N)[kind]!;
      const [a, b] = times(
        () => run(small),
        () => run(big),
      );
      const ratio = b / Math.max(a, 0.5);
      row.growth[kind] = Math.round(ratio * 10) / 10;
      if (ratio > GROWTH) row.linear = false;
    }
  }
  console.log(
    `${id}: ${row.texts} texts, ${pct(row)} of ${row.total}` +
      (growth
        ? `; growth ${Object.entries(row.growth)
            .map(([k, v]) => `${k} ${v}x`)
            .join(", ")}${row.linear ? "" : " NOT LINEAR"}`
        : "") +
      (row.error ? `; vscode-textmate error: ${row.error}` : ""),
  );
  for (const e of ex) console.log("  " + e);
}
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(rows, null, 1));
const exact = rows.filter((r) => !r.error && r.same === r.total);
console.log(
  `\n${exact.length}/${rows.length} exact; ${rows.filter((r) => r.linear).length}/${rows.length} linear; ${rows.filter((r) => r.error).length} vscode-textmate errors`,
);
for (const r of rows.filter((r) => r.error || r.same < r.total || !r.linear))
  console.log(`  ${r.id}: ${pct(r)}${r.linear ? "" : ", not linear"}${r.error ? ", error" : ""}`);
if (exact.length < rows.length || rows.some((r) => !r.linear)) process.exitCode = 1;
