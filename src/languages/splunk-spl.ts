// Splunk SPL as Obsidian has it: prism-splunk-spl.js (no component modifies it, no inside
// grammars, no hooks). Token types in Obsidian's order. One greedy pattern (string); the rest run
// on the fragments between tokens.
import { at, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, nextOccurrence, type MemoHandle } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** `\w` for ASCII, as a table. */
const WORD = new Uint8Array(128);
for (let c = 0; c < 128; c++) WORD[c] = isWord(c) ? 1 : 0;

/**
 * `(?:\\.|[^\\"])*"` from `i`: the position of the closing `"`, or -1. The loop can't give back
 * to a `"` (a position it gives back to holds a backslash or a character other than `"`), so the
 * first `"` it stops at closes; it stops without one at a backslash before a line terminator
 * (`.` takes none) or at the end. Where it ends doesn't depend on where it started, so long scans
 * are remembered (from the 65th step on): the closing quote, or -1.
 */
function bodyEnd(text: string, i: number, handle: MemoHandle): number {
  const n = text.length;
  let m: Map<number, number> | undefined;
  let path: number[] | undefined;
  let k = i;
  let steps = 0;
  let result = -1;
  for (;;) {
    if (++steps > 64) {
      if (steps === 65) m = handle();
      if (m) {
        const v = m.get(k);
        if (v !== undefined) {
          result = v;
          break;
        }
        (path ??= []).push(k);
      }
    }
    if (k >= n) break;
    const c = text.charCodeAt(k);
    if (c === 0x22) {
      result = k;
      break;
    }
    if (c === 0x5c) {
      if (k + 1 >= n || isLineTerminator(text.charCodeAt(k + 1))) break;
      k += 2;
    } else k++;
  }
  if (m && path) for (const p of path) m.set(p, result);
  return result;
}

const COMMENT_OPEN = '`comment("';

/** `` `comment\("(?:\\.|[^\\"])*"\)` `` (case-sensitive) */
const comment: Matcher = (text, from) => {
  const handle = memo(text, "splunk-spl-comment");
  for (
    let q = nextOccurrence(text, COMMENT_OPEN, from);
    q >= 0;
    q = nextOccurrence(text, COMMENT_OPEN, q + 1)
  ) {
    const close = bodyEnd(text, q + COMMENT_OPEN.length, handle);
    if (close >= 0 && text.startsWith(")`", close + 1)) return { index: q, length: close + 3 - q };
  }
  return null;
};

/** `"(?:\\.|[^\\"])*"` (greedy) */
const string: Matcher = (text, from) => {
  const handle = memo(text, "splunk-spl-string");
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    const close = bodyEnd(text, q + 1, handle);
    if (close >= 0) return { index: q, length: close + 1 - q };
  }
  return null;
};

/**
 * A pattern that starts with `\b\w`: it can only start where a run of word characters starts
 * (a `\b` before a word character), so each run from `from` on is tried in order: `test(text, s,
 * e)` for the run `s..e` gives the match's end, or -1. A run that started before `from` has no
 * `\b` inside it.
 */
function atRuns(test: (text: string, s: number, e: number) => number): Matcher {
  return (text, from) => {
    const n = text.length;
    let i = from;
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c >= 128 || !WORD[c]) {
        i++;
        continue;
      }
      const s = i;
      for (i++; i < n; i++) {
        const d = text.charCodeAt(i);
        if (d >= 128 || !WORD[d]) break;
      }
      if (s > 0 && isWord(text.charCodeAt(s - 1))) continue;
      const end = test(text, s, i);
      if (end >= 0) return { index: s, length: end - s };
    }
    return null;
  };
}

/**
 * `\b(?:a|b|…)\b` (i flag, no u flag: only ASCII letters fold) for lower-case words of `\w`
 * characters: a word ends at a `\b`, so the match is a whole run of word characters (all ASCII)
 * that is one of the words, whichever the alternatives' order.
 */
function wordsI(list: readonly string[]): Matcher {
  const set = new Set(list);
  const max = Math.max(...list.map((w) => w.length));
  // the words' first characters, both cases: other runs are skipped without a slice
  const first = new Uint8Array(128);
  for (const w of list) {
    const c = w.charCodeAt(0);
    first[c] = 1;
    if (c >= 0x61 && c <= 0x7a) first[c - 0x20] = 1;
  }
  return atRuns((text, s, e) =>
    e - s <= max && first[text.charCodeAt(s)] && set.has(text.slice(s, e).toLowerCase()) ? e : -1,
  );
}

// prism-splunk-spl.js's commands (its keyword list)
const KEYWORDS = [
  "abstract",
  "accum",
  "addcoltotals",
  "addinfo",
  "addtotals",
  "analyzefields",
  "anomalies",
  "anomalousvalue",
  "anomalydetection",
  "append",
  "appendcols",
  "appendcsv",
  "appendlookup",
  "appendpipe",
  "arules",
  "associate",
  "audit",
  "autoregress",
  "bin",
  "bucket",
  "bucketdir",
  "chart",
  "cluster",
  "cofilter",
  "collect",
  "concurrency",
  "contingency",
  "convert",
  "correlate",
  "datamodel",
  "dbinspect",
  "dedup",
  "delete",
  "delta",
  "diff",
  "erex",
  "eval",
  "eventcount",
  "eventstats",
  "extract",
  "fieldformat",
  "fields",
  "fieldsummary",
  "filldown",
  "fillnull",
  "findtypes",
  "folderize",
  "foreach",
  "format",
  "from",
  "gauge",
  "gentimes",
  "geom",
  "geomfilter",
  "geostats",
  "head",
  "highlight",
  "history",
  "iconify",
  "input",
  "inputcsv",
  "inputlookup",
  "iplocation",
  "join",
  "kmeans",
  "kv",
  "kvform",
  "loadjob",
  "localize",
  "localop",
  "lookup",
  "makecontinuous",
  "makemv",
  "makeresults",
  "map",
  "mcollect",
  "metadata",
  "metasearch",
  "meventcollect",
  "mstats",
  "multikv",
  "multisearch",
  "mvcombine",
  "mvexpand",
  "nomv",
  "outlier",
  "outputcsv",
  "outputlookup",
  "outputtext",
  "overlap",
  "pivot",
  "predict",
  "rangemap",
  "rare",
  "regex",
  "relevancy",
  "reltime",
  "rename",
  "replace",
  "rest",
  "return",
  "reverse",
  "rex",
  "rtorder",
  "run",
  "savedsearch",
  "script",
  "scrub",
  "search",
  "searchtxn",
  "selfjoin",
  "sendemail",
  "set",
  "setfields",
  "sichart",
  "sirare",
  "sistats",
  "sitimechart",
  "sitop",
  "sort",
  "spath",
  "stats",
  "strcat",
  "streamstats",
  "table",
  "tags",
  "tail",
  "timechart",
  "timewrap",
  "top",
  "transaction",
  "transpose",
  "trendline",
  "tscollect",
  "tstats",
  "typeahead",
  "typelearner",
  "typer",
  "union",
  "uniq",
  "untable",
  "where",
  "x11",
  "xmlkv",
  "xmlunescape",
  "xpath",
  "xyseries",
];

/** `\b(?:abstract|…|xyseries)\b` (i flag) */
const keyword = wordsI(KEYWORDS);

/** `\b(?:and|as|by|not|or|xor)\b` (i flag) */
const operatorWord = wordsI(["and", "as", "by", "not", "or", "xor"]);

/** `\b(?:f|false|t|true)\b` (i flag) */
const boolean = wordsI(["f", "false", "t", "true"]);

/**
 * `\b\w+(?=\s*X)` for the character `X` (with `follows(q)` for what must come after it): a run of
 * word characters, whole (giving part of it back leaves a word character where the lookahead
 * needs a space or `X`), then spaces, then `X`. Each `X` from `from` on has at most one such run
 * before it, and those runs are in text order, so the first `X` whose run starts at `from` or
 * later (at a `\b`) gives the leftmost match.
 */
function runBefore(x: number, follows: (text: string, q: number) => boolean): Matcher {
  const ch = String.fromCharCode(x);
  return (text, from) => {
    for (let q = text.indexOf(ch, from); q >= 0; q = text.indexOf(ch, q + 1)) {
      let e = q;
      while (e > from && isSpace(text.charCodeAt(e - 1))) e--;
      let s = e;
      while (s > from && isWord(text.charCodeAt(s - 1))) s--;
      // no run, or one that started before `from` (no `\b` inside it)
      if (s === e || (s > 0 && isWord(text.charCodeAt(s - 1)))) continue;
      if (follows(text, q)) return { index: s, length: e - s };
    }
    return null;
  };
}

/** `\b\w+(?=\s*\()` */
const fn = runBefore(0x28, () => true);

/** `\b\w+(?=\s*=(?!=))` */
const property = runBefore(0x3d, (text, q) => at(text, q + 1) !== 0x3d);

/** The end of the run of digits at `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `\d{min,max}` at `i` followed by something other than a digit (giving back leaves a digit,
 * which no part of the date accepts after it): the end, or -1.
 */
function digits(text: string, i: number, max: number): number {
  const e = digitsEnd(text, i);
  return e > i && e - i <= max ? e : -1;
}

/**
 * `\b\d{1,2}\/\d{1,2}\/\d{1,4}(?:(?::\d{1,2}){3})?\b`: each digit count is the whole run (a
 * shorter one leaves a digit before a `/`, `:` or `\b`); the time is taken if all three parts are
 * there and a `\b` follows, else the date ends at the year, at a `\b`.
 */
const date = atRuns((text, s) => {
  const d1 = digits(text, s, 2);
  if (d1 < 0 || at(text, d1) !== 0x2f) return -1;
  const d2 = digits(text, d1 + 1, 2);
  if (d2 < 0 || at(text, d2) !== 0x2f) return -1;
  const year = digits(text, d2 + 1, 4);
  if (year < 0) return -1;
  let k = year;
  for (let part = 0; part < 3 && k >= 0; part++)
    k = at(text, k) === 0x3a ? digits(text, k + 1, 2) : -1;
  if (k >= 0 && !isWord(at(text, k))) return k;
  return isWord(at(text, year)) ? -1 : year;
});

/** `\b\d+(?:\.\d+)?\b`: the fraction if a `\b` follows its digits, else the integer at a `\b`. */
const number = atRuns((text, s) => {
  const e = digitsEnd(text, s);
  if (e === s) return -1;
  if (at(text, e) === 0x2e) {
    const f = digitsEnd(text, e + 1);
    if (f > e + 1 && !isWord(at(text, f))) return f;
  }
  return isWord(at(text, e)) ? -1 : e;
});

/** `[<>=]=?|[-+*\/%|]` */
const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x3c || c === 0x3e || c === 0x3d)
      return { index: i, length: at(text, i + 1) === 0x3d ? 2 : 1 };
    if (c === 0x2d || c === 0x2b || c === 0x2a || c === 0x2f || c === 0x25 || c === 0x7c)
      return { index: i, length: 1 };
  }
  return null;
};

export const splunkSpl: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  keyword: { match: keyword },
  "operator-word": { match: operatorWord, alias: "operator" },
  function: { match: fn },
  property: { match: property },
  date: { match: date, alias: "number" },
  number: { match: number },
  boolean: { match: boolean },
  operator: { match: operator },
  punctuation: { match: oneOf("()[],") },
};

export const definition: LanguageDefinition = { prism: "splunk-spl", grammar: splunkSpl };
