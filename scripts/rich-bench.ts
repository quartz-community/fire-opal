// The rich mode's cost (`tokens: "rich"`) over the exact tokens, for every language with a
// refiner, on the built package (`npm run build` first):
//
//   npx tsx scripts/rich-bench.ts [--languages a,b] [--processes 2] [--ms 3000] [--chars 200000]
//                                 [--base <bundle.js>] [--json]
//
// One block of ~200 KB per language: its rich fixture and corpus files (test/parity/corpus.ts)
// joined whole until the block is long enough, repeated if they are too few. Exact and rich each
// run in processes of their own (alternating, `--processes` of each): after a warm-up, one
// collection and then passes over the block, one after the other, for about `--ms`; a process's
// time is the mean pass. The passes pay for every collection they cause, as in a build: the
// scavenges, and the full collections of what they promote. (Exact and rich in one process, or a
// collection forced between runs, move those costs from one to the other: a rich pass's garbage
// collected in an exact pass, or not at all.) The overhead is the median rich time over the median
// exact time, minus one. `--base` measures another build too (a copy of an earlier
// `dist/index.js`, say), each in the same number of processes, for a before and after.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { corpus } from "../test/parity/corpus";

const root = path.join(import.meta.dirname, "..");

/** Every language with a refiner (src/rich/registry.ts), JavaScript's family first. */
export const RICH_LANGUAGES = [
  "javascript",
  "typescript",
  "jsx",
  "tsx",
  "python",
  "java",
  "csharp",
  "kotlin",
  "swift",
  "dart",
  "scala",
  "c",
  "cpp",
  "go",
  "rust",
  "ruby",
  "php",
  "lua",
];

/** The files a language's block is made of: JSX and TSX also take JavaScript's and TypeScript's. */
function sources(language: string): string[] {
  const fixture = path.join(root, "test/rich/fixtures", `${language}.txt`);
  const base = language === "jsx" ? "javascript" : language === "tsx" ? "typescript" : undefined;
  return [
    ...(fs.existsSync(fixture) ? [fixture] : []),
    ...corpus(language),
    ...(base === undefined ? [] : corpus(base)),
  ];
}

type Tokenize = (text: string) => Array<string | { content: unknown; length: number }>;

const PROBE = "zz_rich_bench_probe";

/** The longest token (a string, a comment) in a block: longer is code a grammar swallowed. */
const LONGEST = 5000;

/**
 * Whether a block is code as a grammar sees it: everything closed at its end (a name after it is
 * plain text, not swallowed by an unclosed string or comment) and no token (but PHP's code) of
 * more than LONGEST characters (a grammar that lost its way, like Go's on a file's backquotes,
 * which can pair with the next file's). PHP's code is a token of its own (files leave `<?php`
 * open): the name is plain text inside it.
 */
function sound(tokenize: Tokenize, text: string): boolean {
  let stream = tokenize(`${text}\n\n${PROBE}\n`);
  for (;;) {
    for (let k = 0; k < stream.length - 1; k++) {
      const t = stream[k]!;
      if (typeof t !== "string" && t.length > LONGEST) return false;
    }
    const last = stream[stream.length - 1];
    if (last === undefined) return false;
    if (typeof last === "string") return last.includes(PROBE);
    if (!Array.isArray(last.content)) return false;
    stream = last.content as typeof stream;
  }
}

/**
 * A block of at least `chars` characters: whole files, in order, repeated if need be. A file
 * that would make the block unsound (`sound`) is left out.
 */
export function block(language: string, chars: number, tokenize: Tokenize): string {
  const files = sources(language).map((f) => fs.readFileSync(f, "utf8"));
  let text = "";
  let misses = 0;
  for (let k = 0; text.length < chars; k = (k + 1) % files.length) {
    const next = text ? `${text}\n\n${files[k]!}` : files[k]!;
    if (sound(tokenize, next)) {
      text = next;
      misses = 0;
    } else if (++misses > files.length) throw new Error(`no sound block for ${language}`);
  }
  return text;
}

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? undefined : (args[i + 1] ?? "");
};
const processes = Number(flag("processes") ?? 2);
const ms = Number(flag("ms") ?? 3000);
const chars = Number(flag("chars") ?? 200_000);

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[s.length >> 1]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};

interface Result {
  language: string;
  chars: number;
  exactMs: number;
  richMs: number;
  overhead: number;
}

/** One language's exact or rich passes, in this process: prints the mean pass and the block's size. */
async function one(language: string, rich: boolean, bundle: string | undefined): Promise<void> {
  const gc = (globalThis as { gc?: () => void }).gc;
  if (!gc) throw new Error("run with --expose-gc");
  const { tokenizerFor } = (await import(
    bundle ? pathToFileURL(path.resolve(bundle)).href : "../dist/index.js"
  )) as {
    tokenizerFor: (
      name: string,
      o?: { tokens?: string },
    ) => ((text: string) => unknown) | undefined;
  };
  const exact = tokenizerFor(language)!;
  const text = block(language, chars, exact as Tokenize);
  const tokenize = rich ? tokenizerFor(language, { tokens: "rich" })! : exact;
  let s = performance.now();
  for (let k = 0; k < 10; k++) tokenize(text);
  const passes = Math.max(10, Math.round(ms / ((performance.now() - s) / 10)));
  gc();
  s = performance.now();
  for (let k = 0; k < passes; k++) tokenize(text);
  process.stdout.write(
    JSON.stringify({ ms: (performance.now() - s) / passes, chars: text.length }),
  );
}

function child(language: string, rich: boolean, bundle?: string): { ms: number; chars: number } {
  const out = execFileSync(
    process.execPath,
    [
      "--expose-gc",
      "--import",
      "tsx",
      path.join(import.meta.dirname, "rich-bench.ts"),
      "--one",
      language,
      ...(rich ? ["--rich"] : []),
      "--ms",
      String(ms),
      "--chars",
      String(chars),
      ...(bundle ? ["--bundle", bundle] : []),
    ],
    { cwd: root, encoding: "utf8", timeout: 300_000, maxBuffer: 1 << 20 },
  );
  return JSON.parse(out) as { ms: number; chars: number };
}

/** A language's result for a build (`bundle`, or dist/): its processes, alternating. */
function measure(language: string, bundle?: string): Result {
  const exact: number[] = [];
  const rich: number[] = [];
  let size = 0;
  for (let p = 0; p < processes; p++) {
    const e = child(language, false, bundle);
    rich.push(child(language, true, bundle).ms);
    exact.push(e.ms);
    size = e.chars;
  }
  const exactMs = median(exact);
  const richMs = median(rich);
  return { language, chars: size, exactMs, richMs, overhead: richMs / exactMs - 1 };
}

const percent = (x: number) =>
  `${x < 0 ? "-" : "+"}${Math.abs(x * 100)
    .toFixed(0)
    .padStart(3)}%`;

async function main(): Promise<void> {
  const only = flag("one");
  if (only !== undefined) return one(only, args.includes("--rich"), flag("bundle"));
  const languages = flag("languages")?.split(",").filter(Boolean) ?? RICH_LANGUAGES;
  const base = flag("base");
  const results: Array<Result & { base?: Result }> = [];
  for (const language of languages) {
    const before = base ? measure(language, base) : undefined;
    const r = { ...measure(language), base: before };
    results.push(r);
    if (args.includes("--json")) continue;
    const line = `${language.padEnd(11)} ${String(r.chars).padStart(7)} chars  exact ${r.exactMs.toFixed(1).padStart(6)} ms  rich ${r.richMs.toFixed(1).padStart(6)} ms  ${percent(r.overhead)}`;
    console.log(
      before
        ? `${line}   (base: rich ${before.richMs.toFixed(1)} ms ${percent(before.overhead)})`
        : line,
    );
  }
  if (args.includes("--json")) console.log(JSON.stringify(results, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename))
  await main();
