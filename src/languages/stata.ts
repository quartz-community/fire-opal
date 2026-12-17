// Stata as Obsidian has it: prism-stata.js (no other component changes it, no hook). Token types
// in Obsidian's order. Its `mata:`, `java:` and `python:` blocks are tokenized with Mata, Java and
// Python (Prism's `inside` is those languages' grammars), and a string's `${…}` and `` `x' ``
// interpolations are Stata again.
import { at, isBoundary, isLineStart, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { java } from "./java";
import { mata, mataMatchers } from "./mata";
import { python } from "./python";

const SPACE = 0x20;
const TAB = 0x09;
const isBlank = (c: number) => c === SPACE || c === TAB;
const isLetter = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);

/** `\w*` at `i`: the end. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `[ \t]*` at `i`: the end. */
function blankEnd(text: string, i: number): number {
  while (i < text.length && isBlank(text.charCodeAt(i))) i++;
  return i;
}

/** The first of `needles` at or after `from`, or -1. */
function firstOf(text: string, needles: readonly string[], from: number): number {
  let best = -1;
  for (const n of needles) {
    const i = nextOccurrence(text, n, from);
    if (i >= 0 && (best < 0 || i < best)) best = i;
  }
  return best;
}

/** The first line start at `from` or later. */
const lineStartFrom = (text: string, from: number) =>
  isLineStart(text, from) ? from : nextLineEnd(text, from) + 1;

/**
 * The first line start at line start `k` or later whose line `test` accepts, or -1: a scan whose
 * result doesn't depend on where it started (memoized under `name`).
 */
function firstLine(
  text: string,
  name: string,
  k: number,
  test: (text: string, p: number) => boolean,
): number {
  return memoized(memo(text, name), k, (p) => {
    if (p > text.length) return { done: -1 };
    if (test(text, p)) return { done: p };
    return p === text.length ? { done: -1 } : nextLineEnd(text, p) + 1;
  });
}

/** Whether the line at `p` starts with blanks and a `*`. */
const isStarLine = (text: string, p: number) => at(text, blankEnd(text, p)) === 0x2a;

/** `(^[ \t]*)\*.*` (m flag): a `*` with only blanks before it on its line. */
const starComment: Matcher = (text, from) => {
  const p = firstLine(text, "stata-star", lineStartFrom(text, from), isStarLine);
  if (p < 0) return null;
  const q = blankEnd(text, p);
  return { index: q, length: nextLineEnd(text, q + 1) - q };
};

/**
 * The first `//` at `k` or later (and at 1 or later) with a `\s` before it: where a line comment
 * with its lookbehind character can be. Doesn't depend on where the search started: memoized.
 */
function spacedSlashes(text: string, k: number): number {
  return memoized(memo(text, "stata-line-comment"), Math.max(k, 1), (p) => {
    const q = nextOccurrence(text, "//", p);
    if (q < 0) return { done: -1 };
    return isSpace(text.charCodeAt(q - 1)) ? { done: q } : q + 1;
  });
}

/**
 * `(^|\s)\/\/.*|\/\*[\s\S]*?\*\/` (no m flag: `^` is the text's start). A line comment starts at
 * its lookbehind character, a block comment at its `/`: the leftmost of the two wins.
 */
const slashComment: Matcher = (text, from) => {
  let line = -1;
  let lineStart = -1;
  if (from === 0 && text.startsWith("//")) {
    line = 0;
    lineStart = 0;
  } else {
    line = spacedSlashes(text, from + 1);
    lineStart = line - 1;
  }
  const open = nextOccurrence(text, "/*", from);
  if (open >= 0 && (line < 0 || open < lineStart)) {
    const close = nextOccurrence(text, "*/", open + 2);
    // no `*/` after this opener: none after a later one either
    if (close >= 0) return { index: open, length: close + 2 - open };
  }
  if (line < 0) return null;
  return { index: line, length: nextLineEnd(text, line + 2) - line };
};

/** `(?=^end\b)` (m flag) at `k` or later: the first `end` at a line start, or -1. */
function blockEnd(text: string, k: number): number {
  return memoized(memo(text, "stata-end"), k, (p) => {
    const q = nextOccurrence(text, "end", p);
    if (q < 0) return { done: -1 };
    return isLineStart(text, q) && isBoundary(text, q + 3) ? { done: q } : q + 1;
  });
}

/** `(^[ \t]*<word>[ \t]*:)[\s\S]+?(?=^end\b)` (m flag): a `mata:`, `java:` or `python:` block. */
function embedded(word: string): Matcher {
  const name = `stata-${word}`;
  /** The colon after `^[ \t]*<word>[ \t]*` on the line at `p`, or -1. */
  const colonAt = (text: string, p: number) => {
    const q = blankEnd(text, p);
    if (!text.startsWith(word, q)) return -1;
    const c = blankEnd(text, q + word.length);
    return at(text, c) === 0x3a ? c : -1;
  };
  const isHeader = (text: string, p: number) => colonAt(text, p) >= 0;
  return (text, from) => {
    const p = firstLine(text, name, lineStartFrom(text, from), isHeader);
    if (p < 0) return null;
    const body = colonAt(text, p) + 1;
    // `[\s\S]+?`: at least one character. No `end` line after this block's start means none
    // after a later one either.
    const end = body + 1 <= text.length ? blockEnd(text, body + 1) : -1;
    return end < 0 ? null : { index: body, length: end - body };
  };
}

/** The prefixes `(?:…)\b[^:\r\n]*:` takes, by word. */
const PREFIX = new Set([
  "bayes",
  "bootstrap",
  "by",
  "bysort",
  "capture",
  "collect",
  "fmm",
  "fp",
  "frame",
  "jackknife",
  "mfp",
  "mi",
  "nestreg",
  "noisily",
  "permute",
  "quietly",
  "rolling",
  "simulate",
  "statsby",
  "stepwise",
  "svy",
  "version",
  "xi",
]);
/** The prefixes `(?:capture|noisily|quietly|version)[ \t]+` takes. */
const BLANK_PREFIX = new Set(["capture", "noisily", "quietly", "version"]);

/** `[a-zA-Z]\w*` at `i`: the end, or -1. */
function nameEnd(text: string, i: number): number {
  return i < text.length && isLetter(text.charCodeAt(i)) ? wordEnd(text, i + 1) : -1;
}

/**
 * The command of the line that starts at `p`: `[ \t]*(?:\.[ \t]+)?(?:<prefix>)?[a-zA-Z]\w*`,
 * as [start, end], or undefined. No quantifier gives anything back that the rest could use (a
 * blank given back is followed by a blank, which nothing after accepts; `[^:\r\n]*` stops at
 * the first `:`), so each part has one candidate.
 */
function commandAt(text: string, p: number): Match2 | undefined {
  let s = blankEnd(text, p);
  // `(?:\.[ \t]+)?`
  if (at(text, s) === 0x2e && isBlank(at(text, s + 1))) s = blankEnd(text, s + 1);
  const e = wordEnd(text, s);
  if (e > s) {
    const w = text.slice(s, e);
    // `(?:…)\b[^:\r\n]*:[ \t]*` (the word must be the whole of its `\w` run)
    if (PREFIX.has(w)) {
      const stop = firstOf(text, [":", "\r", "\n"], e);
      if (stop >= 0 && text.charCodeAt(stop) === 0x3a) {
        const n = blankEnd(text, stop + 1);
        const end = nameEnd(text, n);
        if (end >= 0) return [n, end];
      }
    }
    // `(?:capture|noisily|quietly|version)[ \t]+`
    if (BLANK_PREFIX.has(w) && isBlank(at(text, e))) {
      const n = blankEnd(text, e);
      const end = nameEnd(text, n);
      if (end >= 0) return [n, end];
    }
  }
  const end = nameEnd(text, s);
  return end >= 0 ? [s, end] : undefined;
}
type Match2 = [start: number, end: number];

/** `command`: the first line start at `from` or later whose line has a command. */
const command: Matcher = (text, from) => {
  const p = firstLine(text, "stata-command", lineStartFrom(text, from), isCommandLine);
  const m = p < 0 ? undefined : commandAt(text, p);
  return m ? { index: m[0], length: m[1] - m[0] } : null;
};
const isCommandLine = (text: string, p: number) => commandAt(text, p) !== undefined;

/** `[‘`']`: an opening quote. */
const isOpener = (c: number) => c === 0x2018 || c === 0x60 || c === 0x27;
/** `[’`']`: a closing quote. */
const isCloser = (c: number) => c === 0x2019 || c === 0x60 || c === 0x27;
/** What `[^’`'\r\n]*` stops at. */
const QUOTE_STOPS = ["’", "`", "'", "\r", "\n"];

/** `[‘`']\w[^’`'\r\n]*[’`']` at `p`: the end, or -1. */
function quotedEnd(text: string, p: number): number {
  if (!isOpener(text.charCodeAt(p)) || !isWord(at(text, p + 1))) return -1;
  const stop = firstOf(text, QUOTE_STOPS, p + 2);
  return stop >= 0 && isCloser(text.charCodeAt(stop)) ? stop + 1 : -1;
}

/** `\$\w+|[‘`']\w[^’`'\r\n]*[’`']` */
const variable: Matcher = (text, from) => {
  for (let p = from; p < text.length; p++) {
    const c = text.charCodeAt(p);
    if (c === 0x24) {
      const e = wordEnd(text, p + 1);
      if (e > p + 1) return { index: p, length: e - p };
    } else if (isOpener(c)) {
      const e = quotedEnd(text, p);
      if (e >= 0) return { index: p, length: e - p };
    }
  }
  return null;
};

/** `\$\{[^{}]*\}|[‘`']\w[^’`'\r\n]*[’`']` */
const interpolation: Matcher = (text, from) => {
  for (let p = from; p < text.length; p++) {
    const c = text.charCodeAt(p);
    if (c === 0x24) {
      if (at(text, p + 1) !== 0x7b) continue;
      const close = firstOf(text, ["{", "}"], p + 2);
      if (close >= 0 && text.charCodeAt(close) === 0x7d) return { index: p, length: close + 1 - p };
    } else if (isOpener(c)) {
      const e = quotedEnd(text, p);
      if (e >= 0) return { index: p, length: e - p };
    }
  }
  return null;
};

/** `^\$\{|\}$` (no m flag: the fragment's start and end) */
const interpolationPunctuation: Matcher = (text, from) => {
  if (from === 0 && text.startsWith("${")) return { index: 0, length: 2 };
  const last = text.length - 1;
  return last >= from && text.charCodeAt(last) === 0x7d ? { index: last, length: 1 } : null;
};

/** `[\s\S]+` */
const everything: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

/** The keywords but `mi[ \t]+estimate`, by first letter. */
const KEYWORDS: Array<string[] | undefined> = [];
for (const w of [
  "bayes",
  "bootstrap",
  "by",
  "bysort",
  "capture",
  "clear",
  "collect",
  "fmm",
  "fp",
  "frame",
  "if",
  "in",
  "jackknife",
  "mfp",
  "nestreg",
  "noisily",
  "of",
  "permute",
  "quietly",
  "rolling",
  "simulate",
  "sort",
  "statsby",
  "stepwise",
  "svy",
  "varlist",
  "version",
  "xi",
])
  (KEYWORDS[w.charCodeAt(0)] ??= []).push(w);

/** The first word start (a `\w` with no `\w` before it) at or after `i`, or -1. */
function nextWordStart(text: string, i: number): number {
  if (i > 0 && isWord(at(text, i - 1))) i = wordEnd(text, i);
  for (const n = text.length; i < n; i++) if (isWord(text.charCodeAt(i))) return i;
  return -1;
}

/**
 * `\b(?:…|mi[ \t]+estimate|…)\b`: each word needs `\b` on both sides, so it is a whole `\w` run
 * (and `mi estimate` two of them); at one start at most one alternative can match.
 */
const keyword: Matcher = (text, from) => {
  for (let s = nextWordStart(text, from); s >= 0; s = nextWordStart(text, s + 1)) {
    const c = text.charCodeAt(s);
    const list = c < 128 ? KEYWORDS[c] : undefined;
    if (list) {
      for (const w of list) {
        if (text.startsWith(w, s) && isBoundary(text, s + w.length))
          return { index: s, length: w.length };
      }
    }
    if (c === 0x6d && text.startsWith("mi", s) && isBlank(at(text, s + 2))) {
      const k = blankEnd(text, s + 2);
      if (text.startsWith("estimate", k) && isBoundary(text, k + 8))
        return { index: s, length: k + 8 - s };
    }
  }
  return null;
};

/** `\b(?:off|on)\b` */
const boolean: Matcher = (text, from) => {
  for (let s = nextWordStart(text, from); s >= 0; s = nextWordStart(text, s + 1)) {
    if (text.charCodeAt(s) !== 0x6f) continue;
    if (text.startsWith("off", s) && isBoundary(text, s + 3)) return { index: s, length: 3 };
    if (text.startsWith("on", s) && isBoundary(text, s + 2)) return { index: s, length: 2 };
  }
  return null;
};

const isDigitCode = (c: number) => c >= 0x30 && c <= 0x39;
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigitCode(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `\b\d+(?:\.\d+)?\b|\B\.\d+`. The first: a run of digits with no `\w` before it, its fraction
 * if a `\b` follows that, else the digits alone if a `\b` follows them (giving back digits
 * leaves no `\b`). The second: a `.` with no `\w` before it (or at the start), and its digits.
 */
const number: Matcher = (text, from) => {
  for (let p = from; p < text.length; p++) {
    const c = text.charCodeAt(p);
    if (isDigitCode(c)) {
      if (p > 0 && isWord(text.charCodeAt(p - 1))) continue;
      const e = digitsEnd(text, p);
      if (at(text, e) === 0x2e && isDigitCode(at(text, e + 1))) {
        const f = digitsEnd(text, e + 1);
        if (isBoundary(text, f)) return { index: p, length: f - p };
      }
      if (isBoundary(text, e)) return { index: p, length: e - p };
      p = e - 1;
    } else if (c === 0x2e) {
      if (!isDigitCode(at(text, p + 1)) || (p > 0 && isWord(text.charCodeAt(p - 1)))) continue;
      return { index: p, length: digitsEnd(text, p + 1) - p };
    }
  }
  return null;
};

/** `\b[a-z_]\w*(?=\()` (i flag, ASCII only) */
const fn: Matcher = (text, from) => {
  for (let s = nextWordStart(text, from); s >= 0; s = nextWordStart(text, s + 1)) {
    const c = text.charCodeAt(s);
    if (!isLetter(c) && c !== 0x5f) continue;
    const e = wordEnd(text, s);
    if (at(text, e) === 0x28) return { index: s, length: e - s };
  }
  return null;
};

/** `\+\+|--|##?|[<>!=~]=?|[+\-*^&|/]` */
const operator: Matcher = (text, from) => {
  for (let p = from; p < text.length; p++) {
    const c = text.charCodeAt(p);
    switch (c) {
      case 0x2b: // +
      case 0x2d: // -
      case 0x23: // #
        return { index: p, length: at(text, p + 1) === c ? 2 : 1 };
      case 0x3c: // <
      case 0x3e: // >
      case 0x21: // !
      case 0x3d: // =
      case 0x7e: // ~
        return { index: p, length: at(text, p + 1) === 0x3d ? 2 : 1 };
      case 0x2a: // *
      case 0x5e: // ^
      case 0x26: // &
      case 0x7c: // |
      case 0x2f: // /
        return { index: p, length: 1 };
    }
  }
  return null;
};

export const stata: Grammar = {};

const interpolationInside: Grammar = {
  punctuation: { match: interpolationPunctuation },
  expression: { match: everything, inside: stata },
};

Object.assign(stata, {
  comment: [
    { match: starComment, greedy: true },
    { match: slashComment, greedy: true },
  ],
  "string-literal": {
    match: mataMatchers.string,
    greedy: true,
    inside: {
      interpolation: { match: interpolation, inside: interpolationInside },
      string: { match: everything },
    },
  },
  mata: { match: embedded("mata"), greedy: true, alias: "language-mata", inside: mata },
  java: { match: embedded("java"), greedy: true, alias: "language-java", inside: java },
  python: { match: embedded("python"), greedy: true, alias: "language-python", inside: python },
  command: { match: command, greedy: true, alias: "keyword" },
  variable: { match: variable },
  keyword: { match: keyword },
  boolean: { match: boolean },
  number: { match: number },
  function: { match: fn },
  operator: { match: operator },
  punctuation: { match: oneOf("(){}[],:") },
} satisfies Grammar);

export const definition: LanguageDefinition = { prism: "stata", grammar: stata };
