// Dev-only: the generated grammars (src/textmate/grammars/, run by src/textmate/engine.ts) against
// Shiki (Oniguruma) itself, grammar by grammar: the full scope stack of every non-space character on
// (a) the Opal corpus where it has the language (test/inputs/corpus.ts; its ids are Prism's) and
// (b) tm-grammars' sample of the grammar (--samples) and (c) fuzz input made of the grammar's own literals and random code-ish text; speed (warm, both on
// the same texts) and, with --cold, a first highlight in a fresh process (import, regex
// compilation, one highlight) for both.
//   tsx scripts/textmate/check-grammars.ts [name …] [--cold] [--regex] [--diffs n] [--json file]
//     [--samples dir] [--dump dir]
//   --regex: also every translated regex against Oniguruma at every position of the texts' lines.
//   BUDGET=chars of corpus per language (default 40000), FUZZ=fuzz texts (default 24),
//   REGEX_LINES=lines for --regex (default 100), COLD_RUNS=cold runs per side, best kept (default 3).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import { corpus } from "../../test/inputs/corpus";
import { rng } from "../../test/inputs/fuzz";
import { Emitter } from "../../src/textmate/emit";
import { type GrammarData, Registry, tokenize } from "../../src/textmate/engine";
import { shiki } from "./shiki";
import { readAs, translate } from "../../src/compile/onig-to-js";

const args = process.argv.slice(2);
const flag = (f: string) => args.includes(f);
const opt = (f: string) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined);
const DIFFS = Number(opt("--diffs") ?? 0);
const jsonOut = opt("--json");
/**
 * tm-grammars' samples (one per grammar: the samples/ directory of
 * github.com/shikijs/textmate-grammars-themes), where they are on this machine.
 */
const samplesDir = opt("--samples") ?? process.env.SAMPLES_DIR;
/** A directory to write the texts that differ to. */
const dumpDir = opt("--dump");
const names = args.filter(
  (a, i) =>
    !a.startsWith("--") && !["--diffs", "--json", "--dump", "--samples"].includes(args[i - 1]!),
);
const BUDGET = Number(process.env.BUDGET ?? 40_000);
const FUZZ = Number(process.env.FUZZ ?? 24);
const root = path.join(import.meta.dirname, "../..");
const GRAMMARS = path.join(root, "src/textmate/grammars");
const manifest: Record<string, any> = JSON.parse(
  fs.readFileSync(path.join(GRAMMARS, "manifest.json"), "utf8"),
);
const langsDist = path.join(root, "node_modules/@shikijs/langs/dist");

/** Corpus ids (Prism's) for Shiki's languages where they differ. */
const PRISM: Record<string, string[]> = {
  html: ["markup"],
  xml: ["markup"],
  shellscript: ["bash"],
  "objective-c": ["objectivec"],
  "objective-cpp": ["objectivec"],
  vb: ["visual-basic", "vbnet"],
  make: ["makefile"],
  viml: ["vim"],
  jsonc: ["json"],
  json5: ["json5"],
  latex: ["latex"],
  tex: ["latex"],
  "actionscript-3": ["actionscript"],
  "ssh-config": [],
  powershell: ["powershell"],
  "git-commit": ["git"],
  "git-rebase": ["git"],
  "angular-ts": ["typescript"],
  "angular-html": ["markup"],
  vue: ["markup"],
  svelte: ["markup"],
  astro: ["markup"],
  emacs: ["lisp"],
  "common-lisp": ["lisp"],
  dotenv: ["properties"],
  "fortran-free-form": ["fortran"],
  "fortran-fixed-form": ["fortran"],
  proto: ["protobuf"],
  bat: ["batch"],
  ini: ["ini"],
  "c#": ["csharp"],
  razor: ["cshtml"],
  zsh: ["bash"],
  nginx: ["nginx"],
  wolfram: ["wolfram"],
  graphql: ["graphql"],
  llvm: ["llvm"],
  hlsl: ["hlsl"],
  wasm: ["wasm"],
  wgsl: ["wgsl"],
  rst: ["rest"],
  systemd: ["systemd"],
  apache: ["apacheconf"],
  ocaml: ["ocaml"],
  fsharp: ["fsharp"],
  plsql: ["plsql"],
  glsl: ["glsl"],
  lua: ["lua"],
  luau: ["lua"],
  regexp: ["regex"],
  riscv: [],
  asm: ["nasm"],
  mermaid: ["mermaid"],
  jinja: ["django"],
  twig: ["twig"],
  handlebars: ["handlebars"],
  erb: ["erb"],
  ejs: ["ejs"],
  liquid: ["liquid"],
  smalltalk: ["smalltalk"],
  kusto: ["kusto"],
  prisma: [],
  typst: [],
  terraform: ["hcl"],
  hcl: ["hcl"],
  docker: ["docker"],
  dockerfile: ["docker"],
  cmake: ["cmake"],
  coffee: ["coffeescript"],
  purescript: ["purescript"],
  racket: ["racket"],
  scheme: ["scheme"],
  clojure: ["clojure"],
  elm: ["elm"],
  nim: ["nim"],
  zig: ["zig"],
  v: ["v"],
  vala: ["vala"],
  d: ["d"],
  dart: ["dart"],
  crystal: ["crystal"],
  julia: ["julia"],
  r: ["r"],
  matlab: ["matlab"],
  sas: ["sas"],
  stata: ["stata"],
  abap: ["abap"],
  cobol: ["cobol"],
  ada: ["ada"],
  pascal: ["pascal"],
  prolog: ["prolog"],
  tcl: ["tcl"],
  perl: ["perl"],
  raku: [],
  haxe: ["haxe"],
  groovy: ["groovy"],
  scala: ["scala"],
  kotlin: ["kotlin"],
  java: ["java"],
  swift: ["swift"],
  rust: ["rust"],
};

// ------------------------------------------------------------------------------------------------
// grammars

const modules = new Map<string, GrammarData>();
async function grammar(name: string): Promise<GrammarData> {
  let g = modules.get(name);
  if (!g) {
    g = (await import(pathToFileURL(path.join(GRAMMARS, name + ".ts")).href))
      .default as GrammarData;
    modules.set(name, g);
  }
  return g;
}
/** The grammars Shiki loads for a language: its @shikijs/langs module's (it and those it embeds). */
async function closure(name: string): Promise<any[]> {
  return (await import(pathToFileURL(path.join(langsDist, name + ".mjs")).href)).default;
}

// ------------------------------------------------------------------------------------------------
// texts

function corpusTexts(name: string): string[] {
  const ids = [name, ...(PRISM[name] ?? []), ...(manifest[name]?.aliases ?? [])];
  for (const id of ids) {
    const out: string[] = [];
    let size = 0;
    for (const f of corpus(id)) {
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
      if (size > BUDGET) break;
    }
    if (out.length) return out;
  }
  return [];
}

function sampleTexts(name: string): string[] {
  if (!samplesDir) return [];
  for (const id of [name, ...(manifest[name]?.aliases ?? [])]) {
    const f = path.join(samplesDir, id + ".sample");
    if (fs.existsSync(f)) return [fs.readFileSync(f, "utf8").replace(/\r\n?/g, "\n")];
  }
  return [];
}

/** Literal pieces of a grammar's regexes (keywords, punctuation, delimiters). */
function literals(raw: any): string[] {
  const out = new Set<string>();
  const seen = new Set<any>();
  const walk = (r: any) => {
    if (!r || typeof r !== "object" || seen.has(r)) return;
    seen.add(r);
    for (const k of ["match", "begin", "end", "while"]) {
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
  " ",
  " ",
  " ",
  "  ",
  "\t",
  "\n",
  "\n",
  "\n",
  "\n\n",
  "x",
  "foo",
  "Bar",
  "_a1",
  "123",
  "0x1F",
  "1.5e3",
  '"',
  "'",
  "`",
  '"str"',
  "'c'",
  "(",
  ")",
  "{",
  "}",
  "[",
  "]",
  "<",
  ">",
  "=",
  ";",
  ",",
  ".",
  ":",
  "#",
  "//",
  "/*",
  "*/",
  "--",
  "-",
  "+",
  "*",
  "/",
  "\\",
  "@",
  "$",
  "%",
  "&",
  "|",
  "!",
  "?",
  "é",
  "中",
  "😀",
  "->",
  "=>",
  "::",
  "<=",
  "==",
  "\r\n",
];

function fuzzTexts(name: string, raw: any[]): string[] {
  const lits = raw.flatMap(literals);
  const pieces = [...GENERIC, ...GENERIC, ...lits];
  const random = rng(name.split("").reduce((a, c) => a * 31 + c.charCodeAt(0), 7) >>> 0);
  const out: string[] = [];
  for (let k = 0; k < FUZZ; k++) {
    let s = "";
    const n = 40 + Math.floor(random() * 160);
    for (let i = 0; i < n; i++) s += pieces[Math.floor(random() * pieces.length)];
    out.push(s);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------
// comparison

/** Every character's scope stack (root first, space-separated), ours. */
function ours(reg: Registry, scope: string, code: string): string[] {
  const out = new Emitter(scope);
  tokenize(reg, scope, code, out);
  const at: string[] = [];
  for (const t of out.tokens) for (let i = 0; i < t.content.length; i++) at.push(t.scopes);
  if (at.length !== code.length)
    throw new Error(`covered ${at.length} of ${code.length} characters`);
  return at;
}

function theirs(hl: any, name: string, code: string): string[] {
  const at: string[] = new Array(code.length).fill("");
  const lines = hl.codeToTokensBase(code, {
    lang: name,
    theme: "github-dark",
    tokenizeTimeLimit: 0,
    includeExplanation: "scopeName",
  });
  // offsets: Shiki's tokens carry them (lines split at \r?\n)
  for (const line of lines)
    for (const tk of line) {
      let o = tk.offset;
      for (const e of tk.explanation ?? []) {
        const sc = e.scopes.map((x: any) => x.scopeName).join(" ");
        at.fill(sc, o, o + e.content.length);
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
let dumped = 0;
function compare(code: string, mine: string[], want: string[], s: Score): void {
  if (dumpDir && mine.some((x, k) => x !== want[k] && code[k]!.trim())) {
    fs.mkdirSync(dumpDir, { recursive: true });
    fs.writeFileSync(path.join(dumpDir, `${current}-${dumped++}.txt`), code);
  }
  for (let k = 0; k < code.length; k++) {
    const c = code.charCodeAt(k);
    if (c === 32 || c === 9 || c === 10 || c === 13) continue;
    s.total++;
    if (mine[k] === want[k]) s.same++;
    else if (s.diffs.length < DIFFS) {
      const ls = code.lastIndexOf("\n", k - 1) + 1;
      const le = code.indexOf("\n", k);
      const line = code.slice(ls, le < 0 ? code.length : le);
      s.diffs.push(
        `  ${JSON.stringify(line.slice(0, 160))} @${k - ls} ${JSON.stringify(code[k])}\n    shiki: ${want[k]}\n    ours:  ${mine[k]}`,
      );
    }
  }
}

function time(f: () => void, runs = 3): number {
  f();
  let best = Infinity;
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    f();
    best = Math.min(best, performance.now() - t);
  }
  return best;
}

// ------------------------------------------------------------------------------------------------
// regex check: each translated regex against Oniguruma, at every position of the texts' lines

let onig: any;
async function regexCheck(
  raw: any[],
  texts: string[],
): Promise<{ checked: number; bad: string[] }> {
  if (!onig) {
    const { createOnigurumaEngine } = await import(
      pathToFileURL(path.join(root, "node_modules/@shikijs/engine-oniguruma/dist/index.mjs")).href
    );
    onig = await createOnigurumaEngine(
      import(pathToFileURL(path.join(root, "node_modules/shiki/dist/wasm.mjs")).href),
    );
  }
  const sources = new Set<string>();
  const seen = new Set<any>();
  const walk = (r: any) => {
    if (!r || typeof r !== "object" || seen.has(r)) return;
    seen.add(r);
    for (const k of ["match", "begin", "end", "while"])
      if (typeof r[k] === "string" && !(k !== "match" && k !== "begin" && /\\\d/.test(r[k])))
        sources.add(r[k]);
    for (const v of Object.values(r)) walk(v);
  };
  raw.forEach(walk);
  // (REGEX_LINES distinct lines, each up to 240 characters)
  const lines = [...new Set(texts.flatMap((t) => t.split("\n")))]
    .slice(0, Number(process.env.REGEX_LINES ?? 100))
    .map((l) => l.slice(0, 240) + "\n");
  const bad: string[] = [];
  let checked = 0;
  for (const src of sources) {
    let t;
    try {
      t = translate(src, new Set(Array.from({ length: 40 }, (_, i) => i)));
    } catch {
      continue;
    }
    let scanner: any;
    try {
      scanner = onig.createScanner([src]);
    } catch {
      continue;
    }
    const ci = t.flags.includes("i") ? "i" : "";
    // sticky (at the position, `\G` matching there) and searching (`\G` not matching), per reading
    const res = [false, true].map((u) => ({
      at: new RegExp(readAs(t.src, u), "y" + ci + (u ? "u" : "")),
      from: new RegExp(readAs(t.src.replace(/\uE003/g, "(?!)"), u), "g" + ci + (u ? "u" : "")),
    }));
    checked++;
    outer: for (const line of lines) {
      const uni = /[^\0-\x7f]/.test(line);
      const re = res[uni ? 1 : 0]!;
      const str = onig.createString(line);
      for (let pos = 0; pos <= line.length; pos++) {
        // (not inside a surrogate pair)
        if (
          uni &&
          pos > 0 &&
          /[\udc00-\udfff]/.test(line[pos] ?? "") &&
          /[\ud800-\udbff]/.test(line[pos - 1]!)
        )
          continue;
        const m = scanner.findNextMatchSync(str, pos, 0);
        re.at.lastIndex = pos;
        let mine = re.at.exec(line);
        if (!mine && pos < line.length) {
          re.from.lastIndex = pos + (uni && line.codePointAt(pos)! > 0xffff ? 2 : 1);
          mine = re.from.exec(line);
          // (V8 tries the middle of a surrogate pair; the engine doesn't)
          while (mine && uni && isLowSurrogate(line, mine.index)) {
            re.from.lastIndex = mine.index + 1;
            mine = re.from.exec(line);
          }
        }
        const a = m ? `${m.captureIndices[0].start}-${m.captureIndices[0].end}` : "none";
        const b = mine ? `${mine.index}-${mine.index + mine[0].length}` : "none";
        if (a !== b) {
          const near = m ? m.captureIndices[0].start : mine ? mine.index : pos;
          bad.push(
            `${JSON.stringify(src).slice(0, 200)} on ${JSON.stringify(line.slice(Math.max(0, near - 30), near + 30))} @${pos}: onig ${a}, ours ${b}`,
          );
          break outer;
        }
      }
    }
  }
  return { checked, bad };
}

const isLowSurrogate = (s: string, i: number) =>
  i > 0 && /[\udc00-\udfff]/.test(s[i] ?? "") && /[\ud800-\udbff]/.test(s[i - 1]!);

// ------------------------------------------------------------------------------------------------
// cold: a fresh process, a first highlight

function cold(
  name: string,
  sample: string,
): {
  ours: number;
  oursImport: number;
  shiki: number;
  regexes: number;
  all: number;
  total: number;
} {
  const file = path.join(root, ".dev-cold-sample.txt");
  fs.writeFileSync(file, sample);
  try {
    const run = (script: string) =>
      JSON.parse(
        execFileSync(
          "npx",
          ["tsx", path.join(import.meta.dirname, "cold.ts"), script, name, file],
          {
            encoding: "utf8",
            timeout: 120_000,
            cwd: root,
          },
        )
          .trim()
          .split("\n")
          .pop()!,
      );
    const best = (script: string) => {
      const r = Array.from({ length: Number(process.env.COLD_RUNS ?? 3) }, () => run(script));
      return r.reduce((a, b) => (b.first + b.import < a.first + a.import ? b : a));
    };
    const o = best("ours");
    const s = best("shiki");
    return {
      ours: o.first,
      oursImport: o.import,
      shiki: s.first + s.import,
      regexes: o.regexes,
      all: o.all,
      total: o.total,
    };
  } finally {
    fs.rmSync(file, { force: true });
  }
}

// ------------------------------------------------------------------------------------------------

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
const list = names.length
  ? names
  : Object.keys(manifest)
      // (not Opal's own or vendored grammars: they aren't Shiki's)
      .filter((n) => manifest[n].bundled && !manifest[n].source)
      .sort();

interface Row {
  name: string;
  rules: number;
  regexes: number;
  corpus?: number;
  corpusChars: number;
  sample?: number;
  fuzz: number;
  ours?: number;
  shiki?: number;
  coldOurs?: number;
  coldImport?: number;
  coldShiki?: number;
  coldRegexes?: number;
  /** Compiling every regex of the grammar (and those it embeds) after the first highlight: ms, count. */
  compileAll?: number;
  totalRegexes?: number;
  regexChecked?: number;
  regexBad?: number;
  error?: string;
}
const rows: Row[] = [];
let current = "";
for (const name of list) {
  current = name;
  const row: Row = {
    name,
    rules: manifest[name]?.rules ?? 0,
    regexes: manifest[name]?.regexes ?? 0,
    corpusChars: 0,
    fuzz: 0,
  };
  rows.push(row);
  try {
    const raw = await closure(name);
    const hl = await createHighlighterCore({ engine, langs: [raw], themes: [theme] });
    const reg = new Registry();
    for (const g of raw) reg.add(await grammar(g.name));
    const scope = raw.find((g: any) => g.name === name).scopeName;
    const texts = corpusTexts(name);
    const fuzz = fuzzTexts(name, raw);
    const sc: Score = { same: 0, total: 0, diffs: [] };
    for (const t of texts) compare(t, ours(reg, scope, t), theirs(hl, name, t), sc);
    if (texts.length) row.corpus = sc.same / Math.max(1, sc.total);
    row.corpusChars = texts.reduce((a, t) => a + t.length, 0);
    const samples = sampleTexts(name);
    const ss: Score = { same: 0, total: 0, diffs: [] };
    for (const t of samples) compare(t, ours(reg, scope, t), theirs(hl, name, t), ss);
    if (samples.length) row.sample = ss.same / Math.max(1, ss.total);
    const sf: Score = { same: 0, total: 0, diffs: [] };
    for (const t of fuzz) compare(t, ours(reg, scope, t), theirs(hl, name, t), sf);
    row.fuzz = sf.same / Math.max(1, sf.total);
    const bench = texts.length ? texts : samples.length ? samples : fuzz;
    row.ours = time(() => bench.forEach((t) => ours(reg, scope, t)));
    row.shiki = time(() =>
      bench.forEach((t) =>
        hl.codeToTokensBase(t, { lang: name, theme: "github-dark", tokenizeTimeLimit: 0 }),
      ),
    );
    if (flag("--regex")) {
      const r = await regexCheck(raw, [...texts, ...fuzz]);
      row.regexChecked = r.checked;
      row.regexBad = r.bad.length;
      for (const b of r.bad.slice(0, 5)) console.log("  regex: " + b);
    }
    if (flag("--cold")) {
      const sample = bench.join("\n").slice(0, 4000);
      const c = cold(name, sample);
      row.coldOurs = c.ours;
      row.coldImport = c.oursImport;
      row.coldShiki = c.shiki;
      row.coldRegexes = c.regexes;
      row.compileAll = c.all;
      row.totalRegexes = c.total;
    }
    hl.dispose();
    const pct = (x?: number) => (x === undefined ? "–" : (100 * x).toFixed(2) + "%");
    console.log(
      `${name}: corpus ${pct(row.corpus)} (${row.corpusChars} chars), sample ${pct(row.sample)}, fuzz ${pct(row.fuzz)}, ${row.ours!.toFixed(1)} ms vs shiki ${row.shiki!.toFixed(1)} ms` +
        (row.coldOurs !== undefined
          ? `, cold ${row.coldOurs.toFixed(1)}+${row.coldImport!.toFixed(1)} ms vs ${row.coldShiki!.toFixed(1)} ms (${row.coldRegexes} regexes)`
          : "") +
        (row.regexChecked !== undefined
          ? `, regexes ${row.regexChecked - row.regexBad!}/${row.regexChecked} same`
          : ""),
    );
    for (const d of [...sc.diffs, ...ss.diffs, ...sf.diffs]) console.log(d);
  } catch (e) {
    row.error = (e as Error).message;
    console.log(`${name}: ERROR ${(e as Error).stack?.split("\n").slice(0, 3).join(" | ")}`);
  }
}
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(rows, null, 1));

// ------------------------------------------------------------------------------------------------
// the table

const pc = (x?: number) => (x === undefined ? "–" : x === 1 ? "100%" : (100 * x).toFixed(2) + "%");
const ms = (x?: number) => (x === undefined ? "–" : x.toFixed(1));
console.log(
  "\n| grammar | rules | regexes | corpus | sample | fuzz | warm ms (ours / Shiki) | cold ms (ours / Shiki) | regexes compiled: first highlight / all (ms) |\n|---|---|---|---|---|---|---|---|---|",
);
for (const r of rows)
  console.log(
    `| ${r.name} | ${r.rules} | ${r.regexes} | ${r.error ? "error" : pc(r.corpus)} | ${pc(r.sample)} | ${pc(r.fuzz)} | ${ms(r.ours)} / ${ms(r.shiki)} | ${r.coldOurs === undefined ? "–" : ms(r.coldOurs + r.coldImport!) + " / " + ms(r.coldShiki)} | ${r.coldRegexes === undefined ? "–" : `${r.coldRegexes} / ${r.totalRegexes} (${ms(r.compileAll)})`} |`,
  );
const done = rows.filter((r) => !r.error);
const exact = (k: "corpus" | "sample" | "fuzz") => {
  const has = done.filter((r) => r[k] !== undefined);
  return `${has.filter((r) => r[k] === 1).length}/${has.length}`;
};
const median = (xs: number[]) => xs.sort((a, b) => a - b)[xs.length >> 1] ?? NaN;
console.log(
  `\nexact: corpus ${exact("corpus")}, sample ${exact("sample")}, fuzz ${exact("fuzz")}; all exact ${done.filter((r) => (r.corpus ?? 1) === 1 && (r.sample ?? 1) === 1 && r.fuzz === 1).length}/${done.length}` +
    `; warm Shiki/ours median ${median(done.map((r) => r.shiki! / Math.max(r.ours!, 0.01))).toFixed(1)}×` +
    (done.some((r) => r.coldOurs !== undefined)
      ? `; cold Shiki/ours median ${median(done.filter((r) => r.coldOurs !== undefined).map((r) => r.coldShiki! / (r.coldOurs! + r.coldImport!))).toFixed(1)}×`
      : ""),
);
