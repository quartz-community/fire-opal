// Dev-only: the vendored grammars (src/textmate/grammars-vendor/, compiled by gen-local.ts, run by the
// engine) against vscode-textmate with Oniguruma (Shiki's engine, as check-grammars.ts runs Shiki's
// grammars): the full scope stack of every non-space character on the Opal corpus where it has the
// language (test/parity/corpus.ts), the texts in test/textmate/fixtures/<id>/ and fuzz input made of
// the grammar's own literals. Then linear time: each grammar on texts of n and 4n characters (one
// long line of its own text; its begin delimiters nested; an unclosed begin before a long tail), the
// time growing ~4× (over GROWTH, default 10, is reported).
//   tsx scripts/textmate/check-vendor.ts [id …] [--diffs n] [--json file]
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { corpus } from "../../test/parity/corpus";
import { rng } from "../../test/parity/fuzz";
import { Emitter } from "../../src/textmate/emit";
import { Registry, tokenize } from "../../src/textmate/engine";
import { VENDOR_LANGUAGES } from "../../src/textmate/grammars/vendor";
import { shiki } from "./shiki";

const args = process.argv.slice(2);
const opt = (f: string) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined);
const DIFFS = Number(opt("--diffs") ?? 0);
const jsonOut = opt("--json");
const ids = args.filter(
  (a, i) => !a.startsWith("--") && !["--diffs", "--json"].includes(args[i - 1]!),
);
const BUDGET = Number(process.env.BUDGET ?? 40_000);
const GROWTH = Number(process.env.GROWTH ?? 10);
const root = path.join(import.meta.dirname, "../..");
const VENDOR = path.join(root, "src/textmate/grammars-vendor");
const manifest: Record<string, any> = JSON.parse(
  fs.readFileSync(path.join(root, "src/textmate/grammars/manifest.json"), "utf8"),
);
const langsDist = path.join(root, "node_modules/@shikijs/langs/dist");

/** The raw grammars vscode-textmate gets for a vendored language: its own and those it needs. */
async function rawGrammars(id: string): Promise<any[]> {
  const out = new Map<string, any>();
  const add = async (n: string) => {
    if (out.has(n)) return;
    const m = manifest[n];
    if (m?.source === "vendor") {
      const g = JSON.parse(fs.readFileSync(path.join(VENDOR, n + ".tmLanguage.json"), "utf8"));
      // (Shiki reads `aliases` as its own: robotframework's grammar has one of its name)
      const { aliases: _aliases, ...rest } = g;
      out.set(n, { ...rest, name: n, embeddedLangs: m.embedded ?? [] });
      for (const e of m.embedded ?? []) await add(e);
    } else {
      for (const g of (await import(pathToFileURL(path.join(langsDist, n + ".mjs")).href)).default)
        if (!out.has(g.name)) out.set(g.name, g);
    }
  };
  await add(id);
  return [...out.values()];
}

function corpusTexts(id: string): string[] {
  const out: string[] = [];
  let size = 0;
  for (const name of [id, ...(manifest[id]?.aliases ?? [])]) {
    for (const f of corpus(name)) {
      let t: string;
      try {
        t = fs.readFileSync(f, "utf8");
      } catch {
        continue;
      }
      t = t.replace(/\r\n?/g, "\n");
      if (t.length > 30_000 || !t.trim()) continue;
      out.push(t);
      size += t.length;
      if (size > BUDGET) return out;
    }
    if (out.length) return out;
  }
  return out;
}

function fixtureTexts(id: string): string[] {
  const dir = path.join(root, "test/textmate/fixtures", id);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .sort()
    .map((f) => fs.readFileSync(path.join(dir, f), "utf8").replace(/\r\n?/g, "\n"));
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

function fuzzTexts(id: string, raw: any[]): string[] {
  const pieces = [...GENERIC, ...GENERIC, ...literals(raw[0])];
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

function ours(reg: Registry, scope: string, code: string): string[] {
  const out = new Emitter(scope);
  tokenize(reg, scope, code, out);
  const at: string[] = [];
  for (const t of out.tokens) for (let i = 0; i < t.content.length; i++) at.push(t.scopes);
  if (at.length !== code.length) throw new Error(`covered ${at.length} of ${code.length}`);
  return at;
}

function theirs(hl: any, id: string, code: string): string[] {
  const at: string[] = new Array(code.length).fill("");
  const lines = hl.codeToTokensBase(code, {
    lang: id,
    theme: "github-dark",
    tokenizeTimeLimit: 0,
    includeExplanation: "scopeName",
  });
  for (const line of lines)
    for (const tk of line) {
      let o = tk.offset;
      for (const e of tk.explanation ?? []) {
        at.fill(e.scopes.map((x: any) => x.scopeName).join(" "), o, o + e.content.length);
        o += e.content.length;
      }
    }
  return at;
}

interface Score {
  same: number;
  total: number;
  diffs: string[];
}
function compare(code: string, mine: string[], want: string[], s: Score): void {
  for (let k = 0; k < code.length; k++) {
    const c = code.charCodeAt(k);
    if (c === 32 || c === 9 || c === 10 || c === 13) continue;
    s.total++;
    if (mine[k] === want[k]) s.same++;
    else if (s.diffs.length < DIFFS) {
      const ls = code.lastIndexOf("\n", k - 1) + 1;
      const le = code.indexOf("\n", k);
      s.diffs.push(
        `  ${JSON.stringify(code.slice(ls, le < 0 ? code.length : le).slice(0, 160))} @${k - ls} ${JSON.stringify(code[k])}\n    vscode-textmate: ${want[k]}\n    ours:            ${mine[k]}`,
      );
    }
  }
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

const { createHighlighterCore } = shiki;
const { createOnigurumaEngine } = await import(
  pathToFileURL(path.join(root, "node_modules/@shikijs/engine-oniguruma/dist/index.mjs")).href
);
const engine = await createOnigurumaEngine(
  import(pathToFileURL(path.join(root, "node_modules/shiki/dist/wasm.mjs")).href),
);
const theme = (
  await import(
    pathToFileURL(path.join(root, "node_modules/@shikijs/themes/dist/github-dark.mjs")).href
  )
).default;

interface Row {
  id: string;
  rules: number;
  corpusChars: number;
  fixtureChars: number;
  corpus?: number;
  fixture?: number;
  fuzz?: number;
  growth: Record<string, number>;
  ms: Record<string, [number, number]>;
  linear: boolean;
  error?: string;
}
const rows: Row[] = [];
const list = ids.length ? ids : Object.keys(VENDOR_LANGUAGES).sort();
const pct = (x?: number) => (x === undefined ? "–" : x === 1 ? "100%" : (100 * x).toFixed(2) + "%");
for (const id of list) {
  const [scope, grammars] = VENDOR_LANGUAGES[id]!;
  const row: Row = {
    id,
    rules: manifest[id].rules,
    corpusChars: 0,
    fixtureChars: 0,
    growth: {},
    ms: {},
    linear: true,
  };
  rows.push(row);
  const reg = new Registry(grammars);
  const texts = corpusTexts(id);
  const fixtures = fixtureTexts(id);
  row.corpusChars = texts.reduce((a, t) => a + t.length, 0);
  row.fixtureChars = fixtures.reduce((a, t) => a + t.length, 0);
  const raw = await rawGrammars(id);
  const diffs: string[] = [];
  try {
    const hl = await createHighlighterCore({ engine, langs: raw, themes: [theme] });
    const run = (ts: string[]) => {
      if (!ts.length) return undefined;
      const s: Score = { same: 0, total: 0, diffs: [] };
      for (const t of ts) compare(t, ours(reg, scope, t), theirs(hl, id, t), s);
      diffs.push(...s.diffs);
      return s.same / Math.max(1, s.total);
    };
    row.corpus = run(texts);
    row.fixture = run(fixtures);
    row.fuzz = run(fuzzTexts(id, raw));
    hl.dispose();
  } catch (e) {
    row.error = (e as Error).message.split("\n")[0];
  }
  // linear time
  const base = [...fixtures, ...texts].join("\n").slice(0, 4000);
  const N = 20_000;
  for (const [kind, small] of Object.entries(growthTexts(raw[0], base, N))) {
    const big = growthTexts(raw[0], base, 4 * N)[kind]!;
    const [a, b] = times(
      () => ours(reg, scope, small),
      () => ours(reg, scope, big),
    );
    const ratio = b / Math.max(a, 0.5);
    row.growth[kind] = Math.round(ratio * 10) / 10;
    row.ms[kind] = [Math.round(a * 10) / 10, Math.round(b * 10) / 10];
    if (ratio > GROWTH) row.linear = false;
  }
  console.log(
    `${id}: corpus ${pct(row.corpus)} (${row.corpusChars}), fixtures ${pct(row.fixture)} (${row.fixtureChars}), fuzz ${pct(row.fuzz)}` +
      `; growth ${Object.entries(row.growth)
        .map(([k, v]) => `${k} ${v}× (${row.ms[k]![0]}→${row.ms[k]![1]} ms)`)
        .join(
          ", ",
        )}${row.linear ? "" : " NOT LINEAR"}${row.error ? "; vscode-textmate error: " + row.error : ""}`,
  );
  for (const d of diffs) console.log(d);
}
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(rows, null, 1));
const done = rows.filter((r) => !r.error);
const exact = (r: Row) => (r.corpus ?? 1) === 1 && (r.fixture ?? 1) === 1 && (r.fuzz ?? 1) === 1;
console.log(
  `\n${done.filter(exact).length}/${done.length} exact everywhere; ${rows.filter((r) => r.linear).length}/${rows.length} linear; ${rows.length - done.length} vscode-textmate errors`,
);
