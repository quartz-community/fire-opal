// Reason as Obsidian has it: prism-reason.js, which extends clike (no other component changes it,
// no hook). Token types in Obsidian's order (`scripts/dump-grammar.ts reason 3`): clike's two
// comments (greedy), Reason's `string` (double quotes only, greedy), `char` (greedy),
// `constructor`, `label` (alias `symbol`; these three are inserted before `class-name`),
// `class-name`, `keyword`, clike's `boolean`, clike's `number`, Reason's `operator`, clike's
// `punctuation`. clike's `function` is deleted.
import { at, isDigit, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { words } from "../core/match";
import { memo, memoized, nextOccurrence } from "../core/textindex";
import { clikeMatchers as c, quotedEnd } from "./clike";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const QUOTE = 0x27;

/** `[A-Z]` */
function isUpper(ch: number): boolean {
  return ch >= 0x41 && ch <= 0x5a;
}

/** `[a-z]` */
function isLower(ch: number): boolean {
  return ch >= 0x61 && ch <= 0x7a;
}

// --------------------------------------------------------------------------------------- string

/**
 * `"(?:\\(?:\r\n|[\s\S])|[^\\\r\n"])*"` (greedy): clike's string body for `"` only (`quotedEnd`,
 * memoized per position). The first `"` that starts a closed string. Where the search from a
 * position ends doesn't depend on where it started (no lookbehind), so it is memoized too: a run
 * of quotes that open no string (each line ends before its close) is passed once.
 */
const string: Matcher = (text, from) => {
  const start = memoized(memo(text, "reason-string-next"), from, (k) => {
    const q = nextOccurrence(text, '"', k);
    if (q < 0) return { done: -1 };
    return quotedEnd(text, q) >= 0 ? { done: q } : q + 1;
  });
  return start < 0 ? null : { index: start, length: quotedEnd(text, start) - start };
};

// ----------------------------------------------------------------------------------------- char

/** `[\da-f]` (no `i` flag: lowercase only) */
function isLowerHex(ch: number): boolean {
  return isDigit(ch) || (ch >= 0x61 && ch <= 0x66);
}

/** `[0-7]` */
function isOctal(ch: number): boolean {
  return ch >= 0x30 && ch <= 0x37;
}

/**
 * `'(?:\\x[\da-f]{2}|\\o[0-3][0-7][0-7]|\\\d{3}|\\.|[^'\\\r\n])'` at the quote `i`: the end, or
 * -1. Each alternative has a fixed length; the regex tries them in order, each followed by the
 * closing quote, so the first one followed by `'` wins: `'\x41'` is a hex escape, `'\x'` and
 * `'\o'` back off to `\\.`, `'\x4'` and `'\12'` are nothing. `.` excludes all four line
 * terminators, `[^'\\\r\n]` only \r and \n (`'` U+2028 `'` is a char, `'\` U+2028 `'` isn't).
 */
function charEnd(text: string, i: number): number {
  const a = at(text, i + 1);
  if (a === BACKSLASH) {
    const b = at(text, i + 2);
    if (
      b === 0x78 &&
      isLowerHex(at(text, i + 3)) &&
      isLowerHex(at(text, i + 4)) &&
      at(text, i + 5) === QUOTE
    )
      return i + 6;
    if (
      b === 0x6f &&
      at(text, i + 3) >= 0x30 &&
      at(text, i + 3) <= 0x33 &&
      isOctal(at(text, i + 4)) &&
      isOctal(at(text, i + 5)) &&
      at(text, i + 6) === QUOTE
    )
      return i + 7;
    if (
      isDigit(b) &&
      isDigit(at(text, i + 3)) &&
      isDigit(at(text, i + 4)) &&
      at(text, i + 5) === QUOTE
    )
      return i + 6;
    if (
      b >= 0 &&
      b !== 0x0a &&
      b !== 0x0d &&
      b !== 0x2028 &&
      b !== 0x2029 &&
      at(text, i + 3) === QUOTE
    )
      return i + 4;
    return -1;
  }
  if (a < 0 || a === QUOTE || a === 0x0a || a === 0x0d) return -1;
  return at(text, i + 2) === QUOTE ? i + 3 : -1;
}

/**
 * The char pattern (greedy): the first `'` that starts a char. A failed quote costs a constant;
 * the search from a position is memoized (no lookbehind), so runs of failing quotes are passed
 * once.
 */
const char: Matcher = (text, from) => {
  const start = memoized(memo(text, "reason-char-next"), from, (k) => {
    const q = nextOccurrence(text, "'", k);
    if (q < 0) return { done: -1 };
    return charEnd(text, q) >= 0 ? { done: q } : q + 1;
  });
  return start < 0 ? null : { index: start, length: charEnd(text, start) - start };
};

// ----------------------------------------------------------------------- constructor, label, …

/**
 * A word run's start that is a `\b` (the run doesn't continue before it) and an ASCII letter
 * `first` accepts, and the run's end: `\b[A-Z]\w*…` patterns. `\w*` takes the whole run, and
 * giving back any of it leaves a word character where the rest (`\b`, `::`) must hold, so the
 * whole run is the only candidate. A run that reaches `from` may continue before it: no `\b`.
 */
function wordRun(
  first: (ch: number) => boolean,
  accept: (text: string, end: number) => boolean,
): Matcher {
  return (text, from) => {
    const n = text.length;
    for (let s = from; s < n; s++) {
      if (!isWord(text.charCodeAt(s))) continue;
      const atStart = s === 0 || !isWord(text.charCodeAt(s - 1));
      let e = s + 1;
      while (e < n && isWord(text.charCodeAt(e))) e++;
      if (atStart && first(text.charCodeAt(s)) && accept(text, e))
        return { index: s, length: e - s };
      s = e;
    }
    return null;
  };
}

/** `\b[A-Z]\w*\b(?!\s*\.)`: an uppercase word not followed by `.` (behind any `\s`). */
const constructorName = wordRun(isUpper, (text, e) => at(text, skipSpace(text, e)) !== 0x2e);

/** `\b[a-z]\w*(?=::)`: a lowercase word right before `::`. */
const label = wordRun(isLower, (text, e) => at(text, e) === 0x3a && at(text, e + 1) === 0x3a);

/** `\b[A-Z]\w*`: an uppercase word. */
const className = wordRun(isUpper, () => true);

// ------------------------------------------------------------------------------------- operator

const WORD_OPERATORS = ["asr", "land", "lor", "lsl", "lsr", "lxor", "mod"];

/** `(?:asr|land|lor|lsl|lsr|lxor|mod)\b` at `i`: the length, or 0 (the first in order). */
function wordOperatorLength(text: string, i: number): number {
  for (const w of WORD_OPERATORS)
    if (text.startsWith(w, i) && !isWord(at(text, i + w.length))) return w.length;
  return 0;
}

/**
 * `\.{3}|:[:=]|\|>|->|=(?:==?|>)?|<=?|>=?|[|^?'#!~\`]|[+\-*\/]\.?` at `i`: the length, or 0.
 * Alternatives in order: `->` before `-.`, `|>` before `|`.
 */
function symbolLength(text: string, i: number): number {
  const ch = text.charCodeAt(i);
  const d = at(text, i + 1);
  switch (ch) {
    case 0x2e: // .
      return d === 0x2e && at(text, i + 2) === 0x2e ? 3 : 0;
    case 0x3a: // :
      return d === 0x3a || d === 0x3d ? 2 : 0;
    case 0x7c: // |
      return d === 0x3e ? 2 : 1;
    case 0x2d: // -
      return d === 0x3e || d === 0x2e ? 2 : 1;
    case 0x3d: // =
      if (d === 0x3d) return at(text, i + 2) === 0x3d ? 3 : 2;
      return d === 0x3e ? 2 : 1;
    case 0x3c: // <
    case 0x3e: // >
      return d === 0x3d ? 2 : 1;
    case 0x5e: // ^
    case 0x3f: // ?
    case 0x27: // '
    case 0x23: // #
    case 0x21: // !
    case 0x7e: // ~
    case 0x60: // `
      return 1;
    case 0x2b: // +
    case 0x2a: // *
    case 0x2f: // /
      return d === 0x2e ? 2 : 1;
    default:
      return 0;
  }
}

/**
 * The operator pattern: the symbols at any position, `\b(?:asr|land|lor|lsl|lsr|lxor|mod)\b` at
 * a word run's start (no symbol is a word character, so the two never start at one position).
 */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const ch = text.charCodeAt(i);
    if (isWord(ch)) {
      // a word run: only its start can be the `\b` a word operator needs
      const atStart = i === 0 || !isWord(text.charCodeAt(i - 1));
      if (atStart && (ch === 0x61 || ch === 0x6c || ch === 0x6d)) {
        const length = wordOperatorLength(text, i);
        if (length > 0) return { index: i, length };
      }
      while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
      continue;
    }
    const length = symbolLength(text, i);
    if (length > 0) return { index: i, length };
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

const KEYWORDS = [
  "and",
  "as",
  "assert",
  "begin",
  "class",
  "constraint",
  "do",
  "done",
  "downto",
  "else",
  "end",
  "exception",
  "external",
  "for",
  "fun",
  "function",
  "functor",
  "if",
  "in",
  "include",
  "inherit",
  "initializer",
  "lazy",
  "let",
  "method",
  "module",
  "mutable",
  "new",
  "nonrec",
  "object",
  "of",
  "open",
  "or",
  "private",
  "rec",
  "sig",
  "struct",
  "switch",
  "then",
  "to",
  "try",
  "type",
  "val",
  "virtual",
  "when",
  "while",
  "with",
];

/** Reason's own matchers. */
export const reasonMatchers = {
  string,
  char,
  constructorName,
  label,
  className,
  keyword: words(KEYWORDS),
  operator,
};

const m = reasonMatchers;

export const reason: Grammar = {
  comment: [
    { match: c.blockComment, greedy: true },
    { match: c.lineComment, greedy: true },
  ],
  string: { match: m.string, greedy: true },
  char: { match: m.char, greedy: true },
  constructor: { match: m.constructorName },
  label: { match: m.label, alias: "symbol" },
  "class-name": { match: m.className },
  keyword: { match: m.keyword },
  boolean: { match: c.boolean },
  number: { match: c.number },
  operator: { match: m.operator },
  punctuation: { match: c.punctuation },
};

export const definition: LanguageDefinition = { prism: "reason", grammar: reason };
