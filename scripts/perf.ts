// Tracks our speed against Prism (Obsidian's components) over time.
//
//   tsx scripts/perf.ts run [--languages a,b] [--passes 15] [--processes 3] [--max-chars 400000] [--no-save]
//     Every language we have (default), on its real files (test/parity/corpus.ts: RosettaCode,
//     GitHub, local lists, Prism's fixtures; `npx tsx scripts/fetch-corpus.ts` first), ours (the
//     built package: `npm run build` first) and Prism in one process, their passes alternating so
//     load on the machine hits both alike. Each pass is timed in CPU time; cold is the first pass,
//     warm the best of the rest. The tracked number is the warm ratio, ours / Prism: it holds
//     across machines and under load far better than either time does. Saved to
//     bench/history/<date>-<commit>.json (committed: the history is the point).
//     A full run (no --languages) also measures a site (see `site`), saved with it.
//   tsx scripts/perf.ts site [--processes 5]
//     A site's code blocks, each highlighted once, as a build does: about 1,000 small blocks
//     (sizes as in real Markdown, median ~130 characters) in a mix of 32 languages, cut from the
//     corpora. Each side in its own fresh processes: loading it, the first pass (everything cold),
//     and the steady state (the best of 5 more passes), in CPU and in wall time (CPU time also
//     counts V8 compiling our code on background threads). Prints the result; not saved.
//     `site-blocks` prints the blocks as JSON ({ language, text }[]), to try other highlighters on.
//   tsx scripts/perf.ts compare [base.json] [head.json] [--threshold 0.2] [--recheck] [--cold] [--fail]
//     Per language, the ratio's change from base to head (default: the two latest runs). Flags a
//     language whose ratio worsened by more than the threshold (relative, default 0.2: two runs of
//     one commit stay within it), and every language over
//     2x Prism. --recheck: measure each flagged language again in 5 processes (the current build)
//     and keep it only if the median still shows the change. --cold: compare the cold ratios
//     (first passes) instead of the warm ones. --fail: exit 1 when a language worsened (for CI).
//   tsx scripts/perf.ts report [run.json] [--out bench/REPORT.md]
//     The latest run (or the one given) as Markdown, with its change from the run before.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { corpus } from "../test/parity/corpus";
import { oracle, prismTokens } from "../test/parity/oracle";

const root = path.join(import.meta.dirname, "..");
const historyDir = path.join(root, "bench/history");
/** CPU time the faster side's pass takes at least (the texts are repeated to reach it). */
const MIN_PASS_MS = 30;
/** Relative change of a ratio that counts as a change: two runs of one commit stay within it. */
const THRESHOLD = 0.2;

interface LanguageResult {
  language: string;
  files: number;
  chars: number;
  coldMs: { ours: number; prism: number };
  warmMs: { ours: number; prism: number };
  /** ours / Prism, the median over adjacent pairs of passes: under 1 is faster than Prism */
  ratio: number;
  /**
   * ours / Prism on each side's first pass in a fresh process (median over the processes, which
   * goes first alternating): code and regexes not compiled yet, as for the first blocks of a
   * build. Absent in runs made before it was measured.
   */
  coldRatio?: number;
}
interface SiteSide {
  /** loading the highlighter: importing the package, or loading Prism and Obsidian's components */
  loadMs: number;
  /** every block once, in a process that has highlighted nothing yet (CPU time) */
  firstMs: number;
  /** the best of 5 more passes over the blocks (CPU time) */
  steadyMs: number;
  /**
   * The same in wall time. CPU time also counts V8's background threads (compiling, collecting
   * garbage), which run beside the highlighting when a core is free; wall time is what a build
   * waits for then, CPU time what it pays when every core is busy.
   */
  firstWallMs: number;
  steadyWallMs: number;
  /** the first pass by language (wall time, summed per block) */
  byLanguage: Record<string, number>;
}
interface SiteResult {
  blocks: number;
  chars: number;
  languages: number;
  processes: number;
  ours: SiteSide;
  prism: SiteSide;
  /** ours / Prism on the first pass: the number a build sees */
  ratio: number;
  steadyRatio: number;
  /** the same in wall time */
  wallRatio: number;
  steadyWallRatio: number;
  loadRatio: number;
}
interface Run {
  date: string;
  commit: string;
  dirty: boolean;
  node: string;
  cpu: string;
  cpus: number;
  /** 1-minute load average at the start and the end: a loaded machine makes cold times noisy */
  load: [number, number];
  passes: number;
  maxChars: number;
  results: LanguageResult[];
  failed: Array<{ language: string; error: string }>;
  /** a site's code blocks (full runs since 2026-12-18) */
  site?: SiteResult;
}

const args = process.argv.slice(2);
const command = args.shift() ?? "run";
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const value = args[i + 1];
  args.splice(i, value === undefined || value.startsWith("--") ? 1 : 2);
  return value === undefined || value.startsWith("--") ? "" : value;
};

/** CPU time (user and system) of `f`, in milliseconds. */
const cpu = (f: () => void) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};
const round = (n: number) => Math.round(n * 100) / 100;
const git = (...a: string[]) =>
  execFileSync("git", a, { cwd: root, encoding: "utf8", timeout: 30_000 }).trim();

async function run() {
  const passes = Number(flag("passes") ?? 15);
  const maxChars = Number(flag("max-chars") ?? 400_000);
  const processes = Number(flag("processes") ?? 3);
  const only = flag("languages")?.split(",").filter(Boolean);
  const save = flag("no-save") === undefined;

  const { tokenizerFor } = (await import("../dist/prism.js")) as {
    tokenizerFor: (name: string) => ((text: string) => unknown) | undefined;
  };
  const components = JSON.parse(
    fs.readFileSync(path.join(root, "node_modules/prismjs/components.json"), "utf8"),
  ).languages as Record<string, unknown>;
  // Prism's language ids we have (aliases share a tokenizer, so each language once)
  const languages = (only ?? Object.keys(components).filter((id) => id !== "meta")).filter(
    (id) => tokenizerFor(id) && oracle().languages[id],
  );

  const runInfo: Run = {
    date: new Date().toISOString(),
    commit: git("rev-parse", "--short=12", "HEAD"),
    dirty: git("status", "--porcelain", "--untracked-files=no") !== "",
    node: process.version,
    cpu: os.cpus()[0]?.model ?? "unknown",
    cpus: os.cpus().length,
    load: [round(os.loadavg()[0]!), 0],
    passes,
    maxChars,
    results: [],
    failed: [],
  };

  // each language in a fresh process: in one shared process the garbage and JIT state one
  // language leaves behind land in the next one's passes (two runs of one commit differed by up
  // to 60% that way)
  let n = 0;
  for (const language of languages) {
    n++;
    let result: LanguageResult | { error: string };
    try {
      result = measureMedian(language, passes, maxChars, processes);
    } catch (error) {
      // Prism can throw (its stack overflows on deep nesting); one language must not stop the run
      const e = error as { stderr?: string };
      const message = (e.stderr || String(error)).trim().split("\n").at(-1)!;
      runInfo.failed.push({ language, error: message.slice(0, 200) });
      continue;
    }
    if ("error" in result) {
      runInfo.failed.push({ language, error: result.error });
      continue;
    }
    runInfo.results.push(result);
    process.stderr.write(
      `[${n}/${languages.length}] ${language.padEnd(22)} ${result.ratio.toFixed(3)}x warm, ` +
        `${(result.coldRatio ?? NaN).toFixed(3)}x cold  ` +
        `(${result.warmMs.ours} vs ${result.warmMs.prism} ms, ${result.chars} chars)\n`,
    );
  }
  if (!only) {
    await prepareSiteSize();
    process.stderr.write("site: ");
    runInfo.site = measureSite(5);
    process.stderr.write(describeSite(runInfo.site) + "\n");
  }
  runInfo.load[1] = round(os.loadavg()[0]!);

  const summary = summarize(runInfo);
  console.log(
    `${runInfo.results.length} languages, median ${summary.median.toFixed(2)}x warm, ` +
      `${summary.coldMedian.toFixed(2)}x cold, ` +
      `${summary.over2.length} over 2x, ${runInfo.failed.length} failed; load ${runInfo.load.join(" -> ")}`,
  );
  if (save) {
    fs.mkdirSync(historyDir, { recursive: true });
    const name = `${runInfo.date.slice(0, 19).replace(/[:T]/g, "-")}-${runInfo.commit}.json`;
    const file = path.join(historyDir, name);
    fs.writeFileSync(file, JSON.stringify(runInfo, null, 1) + "\n");
    console.log(`saved ${path.relative(root, file)}`);
  }
}

/**
 * The real files the language's parity suite compares on: corpus() (RosettaCode, GitHub, local
 * lists, Prism's fixtures), then the files its pieces module finds on this machine, if it exports
 * any (markup, css, javascript, typescript, … list node_modules and /nix/store files there).
 */
async function realFiles(language: string): Promise<string[]> {
  const files = corpus(language);
  const pieces = path.join(root, "test/parity", `${language}-pieces.ts`);
  if (fs.existsSync(pieces)) {
    try {
      const found = ((await import(pieces)) as { files?: unknown }).files;
      if (Array.isArray(found))
        for (const f of found) if (typeof f === "string" && !files.includes(f)) files.push(f);
    } catch {
      // a pieces module that needs the test runner: corpus() alone
    }
  }
  return files;
}

/**
 * The median of `processes` fresh processes' measurements (by ratio). One process's ratio can be
 * off by a third: each Node process compiles the hot code its own way.
 */
function measureMedian(
  language: string,
  passes: number,
  maxChars: number,
  processes: number,
): LanguageResult | { error: string } {
  const results: LanguageResult[] = [];
  for (let i = 0; i < processes; i++) {
    // which side's first pass comes first alternates: the first one can pay for what the
    // process hasn't warmed yet (the corpus's strings, shared code)
    const r = measureInChild(language, passes, maxChars, i % 2 === 1);
    if ("error" in r) return r;
    results.push(r);
  }
  const colds = results.map((r) => r.coldRatio!).sort((a, b) => a - b);
  results.sort((a, b) => a.ratio - b.ratio);
  return {
    ...results[Math.floor(results.length / 2)]!,
    coldRatio: colds[Math.floor(colds.length / 2)]!,
  };
}

/** One language measured in a fresh process (see `measure`). Throws when the process fails. */
function measureInChild(
  language: string,
  passes: number,
  maxChars: number,
  prismFirst = false,
): LanguageResult | { error: string } {
  const out = execFileSync(
    process.execPath,
    [
      "--expose-gc",
      "--import",
      "tsx",
      path.join(import.meta.dirname, "perf.ts"),
      "measure",
      language,
      "--passes",
      String(passes),
      "--max-chars",
      String(maxChars),
      ...(prismFirst ? ["--prism-first"] : []),
    ],
    { cwd: root, encoding: "utf8", timeout: 600_000, stdio: ["ignore", "pipe", "pipe"] },
  );
  return JSON.parse(out) as LanguageResult | { error: string };
}

/** One language, in this process (run with --expose-gc): prints its result as JSON. */
async function measure() {
  const language = args[0]!;
  const prismFirst = flag("prism-first") !== undefined;
  const passes = Number(flag("passes") ?? 15);
  const maxChars = Number(flag("max-chars") ?? 400_000);
  const { tokenizerFor } = (await import("../dist/prism.js")) as {
    tokenizerFor: (name: string) => ((text: string) => unknown) | undefined;
  };
  // the same files every run: the list is deterministic; up to maxChars of them, in order
  const texts: string[] = [];
  let chars = 0;
  for (const file of await realFiles(language)) {
    if (chars >= maxChars) break;
    const text = fs.readFileSync(file, "utf8");
    texts.push(text);
    chars += text.length;
  }
  if (!texts.length) {
    console.log(JSON.stringify({ error: "no corpus (npx tsx scripts/fetch-corpus.ts)" }));
    return;
  }
  const ours = tokenizerFor(language)!;
  const prism = (text: string) => void prismTokens(text, language);
  const gc = (globalThis as { gc?: () => void }).gc;
  let reps = 1;
  const pass = (f: (text: string) => unknown) => {
    gc?.(); // each pass starts with an empty heap: it pays for its own garbage only
    return (
      cpu(() => {
        for (let r = 0; r < reps; r++) for (const t of texts) f(t);
      }) / reps
    );
  };
  const cold = { ours: 0, prism: 0 };
  if (prismFirst) {
    cold.prism = pass(prism);
    cold.ours = pass(ours);
  } else {
    cold.ours = pass(ours);
    cold.prism = pass(prism);
  }
  // the texts are tokenized several times per pass, so the faster side's pass takes at least
  // MIN_PASS_MS: a pass of a few milliseconds is mostly timer and scheduling noise
  const once = Math.max(0.05, Math.min(pass(ours), pass(prism)));
  reps = Math.max(1, Math.ceil(MIN_PASS_MS / once));
  // pairs of adjacent passes, which goes first alternating; the ratio is the median of the
  // pairs' ratios. Other work on the machine (cache, frequency) slows both passes of a pair alike,
  // where the best of each side could come from a quiet moment for one and a busy one for the
  // other.
  const warm = { ours: Infinity, prism: Infinity };
  const ratios: number[] = [];
  for (let p = 0; p < passes; p++) {
    let o: number, q: number;
    if (p % 2 === 0) {
      o = pass(ours);
      q = pass(prism);
    } else {
      q = pass(prism);
      o = pass(ours);
    }
    warm.ours = Math.min(warm.ours, o);
    warm.prism = Math.min(warm.prism, q);
    ratios.push(o / Math.max(q, 0.001));
  }
  ratios.sort((a, b) => a - b);
  const median = ratios[Math.floor(ratios.length / 2)]!;
  const result: LanguageResult = {
    language,
    files: texts.length,
    chars,
    coldMs: { ours: round(cold.ours), prism: round(cold.prism) },
    warmMs: { ours: round(warm.ours), prism: round(warm.prism) },
    ratio: Math.round(median * 1000) / 1000,
    coldRatio: Math.round((cold.ours / Math.max(cold.prism, 0.001)) * 1000) / 1000,
  };
  console.log(JSON.stringify(result));
}

/**
 * A site's languages and how many blocks of each per 112: a judgment, from the fences in about
 * 1,000 Markdown files (npm READMEs, Quartz's and its plugins' docs, local documentation: shell,
 * JavaScript and TypeScript lead, then a long tail), with the languages notes are often about
 * (Python, SQL, …) raised. Every language here needs a corpus (realFiles).
 */
const SITE_MIX: Record<string, number> = {
  bash: 14,
  javascript: 12,
  typescript: 10,
  python: 10,
  yaml: 6,
  json: 6,
  markup: 5,
  css: 4,
  sql: 4,
  markdown: 3,
  lua: 3,
  cpp: 3,
  java: 3,
  rust: 3,
  go: 3,
  c: 2,
  csharp: 2,
  php: 2,
  tsx: 2,
  jsx: 1,
  ruby: 1,
  nix: 1,
  haskell: 1,
  toml: 1,
  ini: 1,
  diff: 1,
  docker: 1,
  powershell: 1,
  kotlin: 1,
  swift: 1,
  latex: 1,
  mermaid: 1,
};
/**
 * Code block sizes in characters: the 20-quantiles of 3,124 non-empty fences in the same Markdown
 * files (mean 248, median 128). Block i of a language is cut to the i-th size (offset per language).
 */
const SITE_SIZES = [
  18, 26, 34, 42, 52, 62, 73, 88, 102, 118, 136, 155, 182, 208, 228, 271, 332, 430, 581, 1120,
];
const SITE_BLOCKS = 1000;

interface Block {
  language: string;
  text: string;
}

/**
 * The site's blocks, the same every run: each language's share of SITE_BLOCKS, cut from its real
 * files spread evenly over the list (the file's first lines up to the block's size, at a line
 * end), the languages interleaved as on a site's pages.
 */
async function siteBlocks(): Promise<Block[]> {
  const weight = Object.values(SITE_MIX).reduce((a, b) => a + b, 0);
  const perLanguage: Block[][] = [];
  let offset = 0;
  for (const [language, w] of Object.entries(SITE_MIX)) {
    offset += 7;
    const files = await realFiles(language);
    if (!files.length) continue;
    const count = Math.round((SITE_BLOCKS * w) / weight);
    const blocks: Block[] = [];
    for (let j = 0; j < count; j++) {
      const text = fs.readFileSync(files[Math.floor((j * files.length) / count)]!, "utf8");
      const size = SITE_SIZES[(j + offset) % SITE_SIZES.length]!;
      const lines = text.replace(/^\s*\n/, "").split("\n");
      let block = "";
      for (const line of lines) {
        block += (block ? "\n" : "") + line;
        if (block.length >= size) break;
      }
      if (block.trim()) blocks.push({ language, text: block });
    }
    perLanguage.push(blocks);
  }
  const blocks: Block[] = [];
  for (let j = 0; perLanguage.some((b) => j < b.length); j++)
    for (const b of perLanguage) if (j < b.length) blocks.push(b[j]!);
  return blocks;
}

/** One side of the site in this process (run with --expose-gc): prints a SiteSide as JSON. */
async function siteMeasure() {
  const side = args[0];
  const blocks = await siteBlocks();
  const start = performance.now();
  let highlight: (b: Block) => unknown;
  if (side === "ours") {
    const { tokenizerFor } = (await import("../dist/prism.js")) as {
      tokenizerFor: (name: string) => ((text: string) => unknown) | undefined;
    };
    highlight = (b) => tokenizerFor(b.language)!(b.text);
  } else {
    oracle();
    highlight = (b) => prismTokens(b.text, b.language);
  }
  const loadMs = performance.now() - start;
  const byLanguage: Record<string, number> = {};
  const firstStart = performance.now();
  const firstMs = cpu(() => {
    for (const b of blocks) {
      const t = performance.now();
      highlight(b);
      byLanguage[b.language] = (byLanguage[b.language] ?? 0) + performance.now() - t;
    }
  });
  const firstWallMs = performance.now() - firstStart;
  let steadyMs = Infinity;
  let steadyWallMs = Infinity;
  const gc = (globalThis as { gc?: () => void }).gc;
  for (let p = 0; p < 5; p++) {
    gc?.();
    const t = performance.now();
    steadyMs = Math.min(
      steadyMs,
      cpu(() => blocks.forEach(highlight)),
    );
    steadyWallMs = Math.min(steadyWallMs, performance.now() - t);
  }
  for (const k in byLanguage) byLanguage[k] = round(byLanguage[k]!);
  const result: SiteSide = {
    loadMs: round(loadMs),
    firstMs: round(firstMs),
    steadyMs: round(steadyMs),
    firstWallMs: round(firstWallMs),
    steadyWallMs: round(steadyWallMs),
    byLanguage,
  };
  console.log(JSON.stringify(result));
}

/**
 * The site, each side in `processes` fresh processes (which side goes first alternating): the
 * median of each number, and of the processes' ratios.
 */
function measureSite(processes: number): SiteResult {
  const child = (side: string) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [
          "--expose-gc",
          "--import",
          "tsx",
          path.join(import.meta.dirname, "perf.ts"),
          "site-measure",
          side,
        ],
        { cwd: root, encoding: "utf8", timeout: 600_000, stdio: ["ignore", "pipe", "pipe"] },
      ),
    ) as SiteSide;
  const ours: SiteSide[] = [];
  const prism: SiteSide[] = [];
  for (let i = 0; i < processes; i++) {
    if (i % 2) {
      prism.push(child("prism"));
      ours.push(child("ours"));
    } else {
      ours.push(child("ours"));
      prism.push(child("prism"));
    }
  }
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
  const combine = (sides: SiteSide[]): SiteSide => {
    const byLanguage: Record<string, number> = {};
    for (const k of Object.keys(sides[0]!.byLanguage))
      byLanguage[k] = median(sides.map((s) => s.byLanguage[k] ?? 0));
    return {
      loadMs: median(sides.map((s) => s.loadMs)),
      firstMs: median(sides.map((s) => s.firstMs)),
      steadyMs: median(sides.map((s) => s.steadyMs)),
      firstWallMs: median(sides.map((s) => s.firstWallMs)),
      steadyWallMs: median(sides.map((s) => s.steadyWallMs)),
      byLanguage,
    };
  };
  const ratio = (f: (s: SiteSide) => number) =>
    Math.round(median(ours.map((o, i) => f(o) / Math.max(f(prism[i]!), 0.001))) * 1000) / 1000;
  return {
    ...siteSize(),
    processes,
    ours: combine(ours),
    prism: combine(prism),
    ratio: ratio((s) => s.firstMs),
    steadyRatio: ratio((s) => s.steadyMs),
    wallRatio: ratio((s) => s.firstWallMs),
    steadyWallRatio: ratio((s) => s.steadyWallMs),
    loadRatio: ratio((s) => s.loadMs),
  };
}

/** The site's size, filled in by `site` and `run` (measured in the parent from the same blocks). */
let siteSize = (): { blocks: number; chars: number; languages: number } => ({
  blocks: 0,
  chars: 0,
  languages: 0,
});
async function prepareSiteSize() {
  const blocks = await siteBlocks();
  const size = {
    blocks: blocks.length,
    chars: blocks.reduce((n, b) => n + b.text.length, 0),
    languages: new Set(blocks.map((b) => b.language)).size,
  };
  siteSize = () => size;
}

function describeSite(s: SiteResult): string {
  return (
    `${s.blocks} blocks (${s.chars} chars, ${s.languages} languages): ` +
    `first pass ${s.ratio.toFixed(2)}x (${s.ours.firstMs} vs ${s.prism.firstMs} ms), ` +
    `steady ${s.steadyRatio.toFixed(2)}x (${s.ours.steadyMs} vs ${s.prism.steadyMs} ms) CPU; ` +
    `wall: first ${s.wallRatio.toFixed(2)}x (${s.ours.firstWallMs} vs ${s.prism.firstWallMs} ms), ` +
    `steady ${s.steadyWallRatio.toFixed(2)}x (${s.ours.steadyWallMs} vs ${s.prism.steadyWallMs} ms); ` +
    `loading ${s.loadRatio.toFixed(2)}x (${s.ours.loadMs} vs ${s.prism.loadMs} ms)`
  );
}

async function site() {
  const processes = Number(flag("processes") ?? 5);
  await prepareSiteSize();
  const s = measureSite(processes);
  console.log(describeSite(s));
  console.log("\nfirst pass by language (ms, ours vs Prism):");
  for (const [language, t] of Object.entries(s.ours.byLanguage).sort((a, b) => b[1] - a[1]))
    console.log(
      `  ${language.padEnd(12)} ${t.toFixed(2).padStart(8)} ${s.prism.byLanguage[language]!.toFixed(2).padStart(8)}`,
    );
}

function summarize(r: Run) {
  const ratios = r.results.map((x) => x.ratio).sort((a, b) => a - b);
  const median = ratios.length ? ratios[Math.floor(ratios.length / 2)]! : NaN;
  const over2 = r.results.filter((x) => x.ratio > 2).sort((a, b) => b.ratio - a.ratio);
  // total time over all languages: dominated by the big corpora, so a second view
  const total = r.results.reduce(
    (t, x) => ({ ours: t.ours + x.warmMs.ours, prism: t.prism + x.warmMs.prism }),
    { ours: 0, prism: 0 },
  );
  const colds = r.results
    .map((x) => x.coldRatio)
    .filter((x): x is number => x !== undefined)
    .sort((a, b) => a - b);
  const coldMedian = colds.length ? colds[Math.floor(colds.length / 2)]! : NaN;
  return { median, over2, total, coldMedian };
}

function history(): string[] {
  if (!fs.existsSync(historyDir)) return [];
  return fs
    .readdirSync(historyDir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => path.join(historyDir, f));
}
const load = (file: string) => JSON.parse(fs.readFileSync(file, "utf8")) as Run;

interface Change {
  language: string;
  base: number;
  head: number;
  /** relative change of the ratio: +0.2 = 20% slower relative to Prism */
  change: number;
}
/** The ratio compared: warm (the default) or cold. */
type Metric = "warm" | "cold";
const ratioOf = (x: LanguageResult, metric: Metric) => (metric === "cold" ? x.coldRatio : x.ratio);

function diff(base: Run, head: Run, metric: Metric = "warm"): Change[] {
  const before = new Map(
    base.results.flatMap((x) => {
      const r = ratioOf(x, metric);
      return r === undefined ? [] : [[x.language, r] as const];
    }),
  );
  return head.results
    .filter((x) => before.has(x.language) && ratioOf(x, metric) !== undefined)
    .map((x) => ({
      language: x.language,
      base: before.get(x.language)!,
      head: ratioOf(x, metric)!,
      change: ratioOf(x, metric)! / before.get(x.language)! - 1,
    }))
    .sort((a, b) => b.change - a.change);
}

function compare() {
  const threshold = Number(flag("threshold") ?? THRESHOLD);
  const fail = flag("fail") !== undefined;
  const files = args.length >= 2 ? args.slice(0, 2) : history().slice(-2);
  if (files.length < 2) throw new Error("need two runs (bench/history has fewer)");
  const [base, head] = files.map(load) as [Run, Run];
  const recheck = flag("recheck") !== undefined;
  const metric: Metric = flag("cold") !== undefined ? "cold" : "warm";
  const changes = diff(base, head, metric);
  let worse = changes.filter((c) => c.change > threshold);
  let better = changes.filter((c) => c.change < -threshold);
  if (recheck && worse.length + better.length) {
    // on a busy machine one run's ratio can be off by a third: measure each flagged language
    // again in 5 fresh processes (the current build) and keep it only if the median still shows the change
    const confirm = (c: Change): Change => {
      const r = measureMedian(c.language, head.passes, head.maxChars, 5);
      const median = "error" in r ? c.head : (ratioOf(r, metric) ?? c.head);
      return { ...c, head: median, change: median / c.base - 1 };
    };
    const total = worse.length + better.length;
    worse = worse.map(confirm).filter((c) => c.change > threshold);
    better = better.map(confirm).filter((c) => c.change < -threshold);
    console.log(
      `rechecked ${total} flagged languages (median of 5 fresh processes): ${worse.length + better.length} confirmed\n`,
    );
  }
  const describe = (r: Run) =>
    `${r.commit}${r.dirty ? "+" : ""} (${r.date.slice(0, 16)}, load ${r.load[0]})`;
  console.log(`base ${describe(base)}\nhead ${describe(head)}\n${metric} ratios\n`);
  const row = (c: Change) =>
    `  ${c.language.padEnd(22)} ${c.base.toFixed(2)}x -> ${c.head.toFixed(2)}x  (${c.change >= 0 ? "+" : ""}${(c.change * 100).toFixed(0)}%)`;
  console.log(`worse by more than ${threshold * 100}%: ${worse.length}`);
  worse.forEach((c) => console.log(row(c)));
  console.log(`better by more than ${threshold * 100}%: ${better.length}`);
  better.forEach((c) => console.log(row(c)));
  const over2 = summarize(head).over2;
  console.log(`over 2x Prism: ${over2.length}`);
  over2.forEach((x) => console.log(`  ${x.language.padEnd(22)} ${x.ratio.toFixed(2)}x`));
  if (base.site && head.site)
    console.log(
      `site, first pass: ${base.site.wallRatio.toFixed(2)}x -> ${head.site.wallRatio.toFixed(2)}x wall, ` +
        `${base.site.ratio.toFixed(2)}x -> ${head.site.ratio.toFixed(2)}x CPU; ` +
        `steady: ${base.site.steadyWallRatio.toFixed(2)}x -> ${head.site.steadyWallRatio.toFixed(2)}x wall`,
    );
  const added = head.results.filter((x) => !base.results.some((y) => y.language === x.language));
  if (added.length) console.log(`new: ${added.map((x) => x.language).join(" ")}`);
  if (fail && worse.length) process.exit(1);
}

function report() {
  const out = flag("out") ?? path.join(root, "bench/REPORT.md");
  const runs = history();
  const file = args[0] ?? runs.at(-1);
  if (!file) throw new Error("no runs in bench/history (tsx scripts/perf.ts run)");
  const head = load(file);
  const previous = runs.filter((f) => f < file).at(-1);
  const base =
    previous && path.resolve(previous) !== path.resolve(file) ? load(previous) : undefined;
  const s = summarize(head);
  const lines = [
    "# Speed against Prism",
    "",
    `Generated by \`npx tsx scripts/perf.ts report\` from \`${path.relative(root, file)}\`.`,
    "Ratio = our warm time / Prism's warm time on the language's real files, same process (under 1",
    "is faster than Prism). Cold ratio = the same for each side's first pass in a fresh process (no",
    "code or regex compiled yet, as for the first blocks of a build). Comparable across machines;",
    "absolute times are not.",
    "",
    `- Commit ${head.commit}${head.dirty ? " (uncommitted changes)" : ""}, ${head.date.slice(0, 16)}, Node ${head.node}, ${head.cpu} (${head.cpus} threads), load ${head.load.join(" → ")}`,
    `- ${head.results.length} languages; median ratio **${s.median.toFixed(2)}x** warm, **${s.coldMedian.toFixed(2)}x** cold; all languages together ${(s.total.ours / s.total.prism).toFixed(2)}x (${Math.round(s.total.ours)} vs ${Math.round(s.total.prism)} ms)`,
    `- Over 2x Prism: ${s.over2.length ? s.over2.map((x) => `${x.language} (${x.ratio.toFixed(2)}x)`).join(", ") : "none"}`,
  ];
  if (head.site) {
    const t = head.site;
    lines.push(
      `- A site (\`perf.ts site\`: ${t.blocks} code blocks, ${t.chars} characters, ${t.languages} languages, each highlighted once, fresh processes): first pass **${t.wallRatio.toFixed(2)}x** Prism in wall time (${t.ours.firstWallMs} vs ${t.prism.firstWallMs} ms), ${t.ratio.toFixed(2)}x in CPU time (${t.ours.firstMs} vs ${t.prism.firstMs} ms, with V8's background compiling); warm ${t.steadyWallRatio.toFixed(2)}x wall, ${t.steadyRatio.toFixed(2)}x CPU; loading ${t.ours.loadMs} vs ${t.prism.loadMs} ms`,
    );
  }
  if (head.failed.length)
    lines.push(
      `- Not measured: ${head.failed.map((f) => `${f.language} (${f.error})`).join(", ")}`,
    );
  if (base) {
    const changes = diff(base, head);
    const moved = changes.filter((c) => Math.abs(c.change) > THRESHOLD);
    lines.push(
      "",
      `## Change since ${base.commit} (${base.date.slice(0, 16)})`,
      "",
      moved.length
        ? "| language | before | now | change |\n| --- | ---: | ---: | ---: |\n" +
            moved
              .map(
                (c) =>
                  `| ${c.language} | ${c.base.toFixed(2)}x | ${c.head.toFixed(2)}x | ${c.change >= 0 ? "+" : ""}${(c.change * 100).toFixed(0)}% |`,
              )
              .join("\n")
        : `No language moved by more than ${THRESHOLD * 100}%.`,
    );
  }
  lines.push(
    "",
    "## All languages",
    "",
    "| language | ratio | cold ratio | ours (ms) | Prism (ms) | cold ours | cold Prism | files | chars |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...[...head.results]
      .sort((a, b) => b.ratio - a.ratio)
      .map(
        (x) =>
          `| ${x.language} | ${x.ratio.toFixed(2)}x | ${x.coldRatio === undefined ? "" : `${x.coldRatio.toFixed(2)}x`} | ${x.warmMs.ours} | ${x.warmMs.prism} | ${x.coldMs.ours} | ${x.coldMs.prism} | ${x.files} | ${x.chars} |`,
      ),
    "",
  );
  fs.writeFileSync(out, lines.join("\n"));
  console.log(`wrote ${path.relative(root, out)}`);
}

if (command === "run") await run();
else if (command === "measure") await measure();
else if (command === "compare") compare();
else if (command === "report") report();
else if (command === "site") await site();
else if (command === "site-measure") await siteMeasure();
else if (command === "site-blocks") console.log(JSON.stringify(await siteBlocks()));
else throw new Error(`unknown command "${command}" (run, site, compare, report)`);
