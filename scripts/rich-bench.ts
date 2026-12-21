// The rich mode's cost (`tokens: "rich"`) over the exact tokens, for every language with a
// refiner, on the built package (`npm run build` first):
//
//   npx tsx scripts/rich-bench.ts [--languages a,b] [--processes 2] [--ms 3000] [--chars 200000]
//                                 [--base <bundle.js>] [--mixed] [--json]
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
//
// `--mixed` runs every language in one process instead, a pass of each in turn (as a site's build
// meets them): code the languages share (the engine, `clike.ts`, `c.ts`) then sees all of their
// objects and functions, which one language per process hides (a megamorphic call there doubled
// the units' collecting). Each language's block is `--chars` long (default 50000 here).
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
  "objectivec",
  "glsl",
  "hlsl",
  "arduino",
  "go",
  "rust",
  "ruby",
  "php",
  "lua",
  "nix",
  "hcl",
  "sql",
  "bash",
  "powershell",
  "r",
  "julia",
  "ocaml",
  "fsharp",
  "apex",
  "solidity",
  "groovy",
  "gradle",
  "vala",
  "d",
  "crystal",
  "zig",
  "odin",
  "v",
  "haskell",
  "elm",
  "purescript",
  "lisp",
  "clojure",
  "scheme",
  "racket",
  "gdscript",
  "perl",
  "matlab",
  "tcl",
  "elixir",
  "erlang",
  "nim",
  "pascal",
  "fortran",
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
    let last = stream[stream.length - 1];
    if (last === undefined) return false;
    if (typeof last === "string" && last.includes(PROBE)) return true;
    // (a grammar with a token for every name, Haskell's and Elm's `hvariable`, Erlang's atom: the probe's token
    // before the line break)
    if (typeof last === "string" && !last.trim()) last = stream[stream.length - 2];
    if (last === undefined || typeof last === "string") return false;
    if (last.content === PROBE) return true;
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
const mixed = args.includes("--mixed");
const chars = Number(flag("chars") ?? (mixed ? 50_000 : 200_000));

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

/**
 * Languages' exact or rich passes, in this process: prints each one's mean pass and its block's
 * size. One language: its passes one after the other. Several (`--mixed`): a pass of each in turn.
 */
async function one(languages: string[], rich: boolean, bundle: string | undefined): Promise<void> {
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
  const texts = languages.map((l) => block(l, chars, tokenizerFor(l)! as Tokenize));
  const tokenizers = languages.map((l) =>
    rich ? tokenizerFor(l, { tokens: "rich" })! : tokenizerFor(l)!,
  );
  const round = () => {
    for (let i = 0; i < texts.length; i++) tokenizers[i]!(texts[i]!);
  };
  let s = performance.now();
  for (let k = 0; k < 10; k++) round();
  const passes = Math.max(10, Math.round(ms / ((performance.now() - s) / 10)));
  const times = texts.map(() => 0);
  gc();
  for (let k = 0; k < passes; k++) {
    for (let i = 0; i < texts.length; i++) {
      s = performance.now();
      tokenizers[i]!(texts[i]!);
      times[i]! += performance.now() - s;
    }
  }
  process.stdout.write(
    JSON.stringify(texts.map((t, i) => ({ ms: times[i]! / passes, chars: t.length }))),
  );
}

function child(
  languages: string[],
  rich: boolean,
  bundle?: string,
): Array<{ ms: number; chars: number }> {
  const out = execFileSync(
    process.execPath,
    [
      "--expose-gc",
      "--import",
      "tsx",
      path.join(import.meta.dirname, "rich-bench.ts"),
      "--one",
      languages.join(","),
      ...(rich ? ["--rich"] : []),
      "--ms",
      String(ms),
      "--chars",
      String(chars),
      ...(bundle ? ["--bundle", bundle] : []),
    ],
    { cwd: root, encoding: "utf8", timeout: 300_000, maxBuffer: 1 << 20 },
  );
  return JSON.parse(out) as Array<{ ms: number; chars: number }>;
}

/**
 * Languages' results for a build (`bundle`, or dist/): their processes, alternating. One language
 * per process, or (`--mixed`) all of them in each.
 */
function measure(languages: string[], bundle?: string): Result[] {
  const exact: number[][] = languages.map(() => []);
  const rich: number[][] = languages.map(() => []);
  const size: number[] = languages.map(() => 0);
  for (let p = 0; p < processes; p++) {
    for (const group of mixed ? [languages] : languages.map((l) => [l])) {
      const e = child(group, false, bundle);
      const r = child(group, true, bundle);
      group.forEach((l, k) => {
        const i = languages.indexOf(l);
        exact[i]!.push(e[k]!.ms);
        rich[i]!.push(r[k]!.ms);
        size[i] = e[k]!.chars;
      });
    }
  }
  return languages.map((language, i) => {
    const exactMs = median(exact[i]!);
    const richMs = median(rich[i]!);
    return { language, chars: size[i]!, exactMs, richMs, overhead: richMs / exactMs - 1 };
  });
}

const percent = (x: number) =>
  `${x < 0 ? "-" : "+"}${Math.abs(x * 100)
    .toFixed(0)
    .padStart(3)}%`;

async function main(): Promise<void> {
  const only = flag("one");
  if (only !== undefined) return one(only.split(","), args.includes("--rich"), flag("bundle"));
  const languages = flag("languages")?.split(",").filter(Boolean) ?? RICH_LANGUAGES;
  const base = flag("base");
  const results: Array<Result & { base?: Result }> = [];
  const print = (r: Result, before: Result | undefined) => {
    const line = `${r.language.padEnd(11)} ${String(r.chars).padStart(7)} chars  exact ${r.exactMs.toFixed(1).padStart(6)} ms  rich ${r.richMs.toFixed(1).padStart(6)} ms  ${percent(r.overhead)}`;
    console.log(
      before
        ? `${line}   (base: rich ${before.richMs.toFixed(1)} ms ${percent(before.overhead)})`
        : line,
    );
  };
  // one language at a time (its processes, then the next's), or all at once (`--mixed`)
  for (const group of mixed ? [languages] : languages.map((l) => [l])) {
    const before = base ? measure(group, base) : undefined;
    const after = measure(group);
    after.forEach((r, k) => {
      results.push({ ...r, base: before?.[k] });
      if (!args.includes("--json")) print(r, before?.[k]);
    });
  }
  if (mixed && !args.includes("--json")) {
    // all languages together: the sums of their times
    const sum = (rs: Result[]): Result => {
      const exactMs = rs.reduce((a, r) => a + r.exactMs, 0);
      const richMs = rs.reduce((a, r) => a + r.richMs, 0);
      const chars = rs.reduce((a, r) => a + r.chars, 0);
      return { language: "all", chars, exactMs, richMs, overhead: richMs / exactMs - 1 };
    };
    print(sum(results), base ? sum(results.map((r) => r.base!)) : undefined);
  }
  if (args.includes("--json")) console.log(JSON.stringify(results, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename))
  await main();
