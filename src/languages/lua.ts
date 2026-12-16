// Lua as Obsidian has it: prism-lua.js (no other component changes it, no hook). Token types in
// Obsidian's order. Only `string` is greedy.
import { at, isBoundary, isDigit, isLineStart, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { words } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const OPEN = 0x5b; // [
const EQUALS = 0x3d; // =
const DOT = 0x2e;
const BACKSLASH = 0x5c;
const CR = 0x0d;
const LF = 0x0a;

/**
 * The closers `]`, `=`×level, `]` of a long text, by level: positions ascending. One pass over
 * the text, where an occurrence table per closer would cost a pass per level (closed brackets of
 * many levels: O(n·levels)). Kept on the text's memo, so it lasts one top-level tokenize.
 */
const closerTables = new WeakMap<Map<number, number>, Int32Array[]>();

function closersOf(root: string, m: Map<number, number>): Int32Array[] {
  let table = closerTables.get(m);
  if (table) return table;
  const found: number[][] = [];
  for (let p = root.indexOf("]"); p >= 0; p = root.indexOf("]", p + 1)) {
    let e = p + 1;
    while (e < root.length && root.charCodeAt(e) === EQUALS) e++;
    if (e < root.length && root.charCodeAt(e) === 0x5d) (found[e - p - 1] ??= []).push(p);
  }
  table = Array.from(found, (at) => Int32Array.from(at ?? []));
  closerTables.set(m, table);
  return table;
}

/** The first value in `sorted` at or after `from`, or -1. */
function firstFrom(sorted: Int32Array, from: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < from) lo = mid + 1;
    else hi = mid;
  }
  return lo < sorted.length ? sorted[lo]! : -1;
}

/** `text.indexOf("]" + "=".repeat(level) + "]", from)`, by lookup for a long text. */
function nextCloser(text: string, level: number, from: number): number {
  const [root, offset] = located(text);
  const m = memo(root, "lua-closers")();
  if (!m) return text.indexOf("]" + "=".repeat(level) + "]", from);
  const at = closersOf(root, m)[level];
  const c = at ? firstFrom(at, from + offset) : -1;
  return c < 0 || c + level + 2 > offset + text.length ? -1 : c - offset;
}

/**
 * `\[(=*)\[[\s\S]*?\]\1\]` at `i`: the end, or -1. The `=` run is taken whole (giving one back
 * leaves a `=` where `[` is needed), and the lazy body stops at the first `]`, as many `=`, `]`.
 */
function longBracketEnd(text: string, i: number): number {
  if (at(text, i) !== OPEN) return -1;
  let k = i + 1;
  while (k < text.length && text.charCodeAt(k) === EQUALS) k++;
  if (at(text, k) !== OPEN) return -1;
  const level = k - i - 1;
  const c = nextCloser(text, level, k + 1);
  return c < 0 ? -1 : c + level + 2;
}

/**
 * `^#!.+|--(?:\[(=*)\[[\s\S]*?\]\1\]|.*)` (m flag): a shebang at a line start (one character at
 * least), or `--` and a long bracket, or the rest of the line (which always matches).
 */
const comment: Matcher = (text, from) => {
  const dashes = nextOccurrence(text, "--", from);
  for (let q = nextOccurrence(text, "#!", from); q >= 0; q = nextOccurrence(text, "#!", q + 1)) {
    if (dashes >= 0 && q > dashes) break;
    if (!isLineStart(text, q) || q + 2 >= text.length) continue;
    const end = nextLineEnd(text, q + 2);
    if (end > q + 2) return { index: q, length: end - q };
  }
  if (dashes < 0) return null;
  const bracket = longBracketEnd(text, dashes + 2);
  if (bracket >= 0) return { index: dashes, length: bracket - dashes };
  return { index: dashes, length: nextLineEnd(text, dashes + 2) - dashes };
};

/**
 * The body of `(["'])(?:(?!\1)[^\\\r\n]|\\z(?:\r\n|\s)|\\(?:\r\n|[^z]))*\1` from `k` (after the
 * opening quote `q`): the end after the closing quote, or -1. Only the loop's greedy end can be
 * followed by the quote (a quote inside is always an escaped one, and the other ways to split
 * `\z\r\n` or `\\\r\n` leave an `\n` the loop can't take), so the scan never backtracks. Its
 * result doesn't depend on where it started: memoized, one memo per quote.
 */
function quotedEnd(text: string, i: number, q: number): number {
  // most strings end (or fail) within a few characters: scanned directly, without the memo
  let k = i + 1;
  for (let steps = 0; steps < QUOTED_DIRECT; steps++) {
    k = quotedStep(text, k, q);
    if (k < 0) return DONE - k;
  }
  return memoized(memo(text, q === 0x22 ? "lua-string-dq" : "lua-string-sq"), i + 1, (k) => {
    const next = quotedStep(text, k, q);
    return next < 0 ? { done: DONE - next } : next;
  });
}

/** Steps `quotedEnd` takes before it uses the memo. */
const QUOTED_DIRECT = 32;
/** `quotedStep`'s result for a scan that ends at `d` (-1 for a failure): `DONE - d`, negative. */
const DONE = -2;

/** One step of the body from `k`: the next position, or `DONE - end` (end -1: no match). */
function quotedStep(text: string, k: number, q: number): number {
  if (k >= text.length) return DONE + 1;
  const c = text.charCodeAt(k);
  if (c === q) return DONE - (k + 1);
  if (c === CR || c === LF) return DONE + 1;
  if (c !== BACKSLASH) return k + 1;
  if (k + 1 >= text.length) return DONE + 1;
  const n = text.charCodeAt(k + 1);
  if (n === 0x7a) {
    // `\z` and a space (`\r\n` as one), or nothing: `[^z]` doesn't take the `z`
    if (at(text, k + 2) === CR && at(text, k + 3) === LF) return k + 4;
    return k + 2 < text.length && isSpace(text.charCodeAt(k + 2)) ? k + 3 : DONE + 1;
  }
  if (n === CR && at(text, k + 2) === LF) return k + 3;
  return k + 2;
}

/**
 * `text.indexOf(ch, from)`: the next few characters directly (a string's next quote is usually
 * close, and a lookup costs a binary search), then by lookup (a character that doesn't occur
 * would make every search scan to the end).
 */
function nextChar(text: string, ch: string, from: number): number {
  const code = ch.charCodeAt(0);
  const near = Math.min(text.length, from + NEAR);
  for (let k = from; k < near; k++) if (text.charCodeAt(k) === code) return k;
  return near < text.length ? nextOccurrence(text, ch, near) : -1;
}

/** Characters `nextChar` looks at before it looks the character up. */
const NEAR = 64;

/** `string`: a quoted string, or a long bracket. Leftmost; greedy, so starts are looked up. */
const string: Matcher = (text, from) => {
  let dq = nextChar(text, '"', from);
  let sq = nextChar(text, "'", from);
  let br = nextChar(text, "[", from);
  for (;;) {
    let s = Infinity;
    if (dq >= 0) s = dq;
    if (sq >= 0 && sq < s) s = sq;
    if (br >= 0 && br < s) s = br;
    if (s === Infinity) return null;
    if (s === br) {
      const end = longBracketEnd(text, s);
      if (end >= 0) return { index: s, length: end - s };
      br = nextChar(text, "[", s + 1);
    } else {
      const end = quotedEnd(text, s, text.charCodeAt(s));
      if (end >= 0) return { index: s, length: end - s };
      if (s === dq) dq = nextChar(text, '"', s + 1);
      else sq = nextChar(text, "'", s + 1);
    }
  }
};

/** An ASCII letter in lower case (`i` without `u` folds only ASCII letters). */
const lower = (c: number) => (c >= 0x41 && c <= 0x5a ? c + 0x20 : c);
/** `[a-f\d]` (i flag) */
const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `[+-]?\d+` after an exponent letter at `i`: the end, or -1. Giving digits back leaves a digit
 * next, where no `\b` is, so only the whole run counts for what follows.
 */
function exponentEnd(text: string, i: number): number {
  let k = i;
  const c = at(text, k);
  if (c === 0x2b || c === 0x2d) k++;
  const e = digitsEnd(text, k);
  return e > k ? e : -1;
}

/**
 * `\b0x[a-f\d]+(?:\.[a-f\d]*)?(?:p[+-]?\d+)?\b` (i flag) at `s` (a `0` at a `\b`): the end, or -1.
 * Backtracking: with a fraction, the exponent then the fraction's end; then the fraction with no
 * digits (after the `.`, a `\b` if a hex digit follows); then without a fraction.
 */
function hexEnd(text: string, s: number): number {
  if (lower(at(text, s + 1)) !== 0x78) return -1;
  let e1 = s + 2;
  while (e1 < text.length && isHex(text.charCodeAt(e1))) e1++;
  if (e1 === s + 2) return -1;
  const exponent = (i: number) => {
    if (lower(at(text, i)) !== 0x70) return -1;
    const e = exponentEnd(text, i + 1);
    return e >= 0 && isBoundary(text, e) ? e : -1;
  };
  if (at(text, e1) === DOT) {
    let e2 = e1 + 1;
    while (e2 < text.length && isHex(text.charCodeAt(e2))) e2++;
    const x = exponent(e2);
    if (x >= 0) return x;
    if (isBoundary(text, e2)) return e2;
    if (e2 > e1 + 1) return e1 + 1; // `.` then a hex digit: a `\b`
  } else {
    const x = exponent(e1);
    if (x >= 0) return x;
  }
  return isBoundary(text, e1) ? e1 : -1;
}

/** `\b\d+(?:\.\B|(?:\.\d*)?(?:e[+-]?\d+)?\b)` (i flag) at `s` (a digit at a `\b`): the end, or -1. */
function decimalEnd(text: string, s: number): number {
  const e = digitsEnd(text, s);
  const exponent = (i: number) => {
    if (lower(at(text, i)) !== 0x65) return -1;
    const x = exponentEnd(text, i + 1);
    return x >= 0 && isBoundary(text, x) ? x : -1;
  };
  if (at(text, e) === DOT) {
    const n = at(text, e + 1);
    if (n < 0 || !isWord(n)) return e + 1; // `\.\B`
    const f = digitsEnd(text, e + 1);
    const x = exponent(f);
    if (x >= 0) return x;
    if (isBoundary(text, f)) return f;
    return e + 1; // the fraction without digits: `.` then a digit is a `\b`
  }
  const x = exponent(e);
  if (x >= 0) return x;
  return isBoundary(text, e) ? e : -1;
}

/** `\B\.\d+(?:e[+-]?\d+)?\b` (i flag) at `s` (a `.` with no word character before): end or -1. */
function dotEnd(text: string, s: number): number {
  const d = digitsEnd(text, s + 1);
  if (d === s + 1) return -1;
  if (lower(at(text, d)) === 0x65) {
    const x = exponentEnd(text, d + 1);
    if (x >= 0 && isBoundary(text, x)) return x;
  }
  return isBoundary(text, d) ? d : -1;
}

const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (isWord(c)) {
      if (isDigit(c) && !isWord(at(text, s - 1))) {
        if (c === 0x30) {
          const h = hexEnd(text, s);
          if (h >= 0) return { index: s, length: h - s };
        }
        const d = decimalEnd(text, s);
        if (d >= 0) return { index: s, length: d - s };
      }
      // no `\b` before a word character inside a word
      while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
    } else if (c === DOT && !isWord(at(text, s - 1))) {
      const d = dotEnd(text, s);
      if (d >= 0) return { index: s, length: d - s };
    }
  }
  return null;
};

const keyword = words([
  "and",
  "break",
  "do",
  "else",
  "elseif",
  "end",
  "false",
  "for",
  "function",
  "goto",
  "if",
  "in",
  "local",
  "nil",
  "not",
  "or",
  "repeat",
  "return",
  "then",
  "true",
  "until",
  "while",
]);

/**
 * `(?!\d)\w+(?=\s*(?:[({]))`: a word run followed by spaces and `(` or `{` (giving characters
 * back leaves a word character next), from its first character that isn't a digit (the match can
 * start inside a word).
 */
const fn: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    let e = s + 1;
    while (e < n && isWord(text.charCodeAt(e))) e++;
    let start = s;
    while (start < e && isDigit(text.charCodeAt(start))) start++;
    if (start < e) {
      const c = at(text, skipSpace(text, e));
      if (c === 0x28 || c === 0x7b) return { index: start, length: e - start };
    }
    s = e;
  }
  return null;
};

/** `[-+*%^&|#]|\/\/?|<[<=]?|>[>=]?|[=~]=?` */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text[s]!;
    const next = text[s + 1];
    switch (c) {
      case "-":
      case "+":
      case "*":
      case "%":
      case "^":
      case "&":
      case "|":
      case "#":
        return { index: s, length: 1 };
      case "/":
        return { index: s, length: next === "/" ? 2 : 1 };
      case "<":
        return { index: s, length: next === "<" || next === "=" ? 2 : 1 };
      case ">":
        return { index: s, length: next === ">" || next === "=" ? 2 : 1 };
      case "=":
      case "~":
        return { index: s, length: next === "=" ? 2 : 1 };
    }
  }
  return null;
};

/** `(^|[^.])\.\.(?!\.)` (lookbehind): `..` not followed by a `.`, at the start or after a non-`.`. */
const concat: Matcher = (text, from) => {
  for (let q = text.indexOf("..", from); q >= 0; q = text.indexOf("..", q + 1)) {
    if (at(text, q + 2) === DOT) continue;
    if (q === 0 || (q - 1 >= from && text.charCodeAt(q - 1) !== DOT))
      return { index: q, length: 2 };
  }
  return null;
};

const BRACKETS = "[](){},;";

/** `[\[\](){},;]|\.+|:+` */
const punctuation: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === DOT || c === 0x3a) {
      let e = s + 1;
      while (e < text.length && text.charCodeAt(e) === c) e++;
      return { index: s, length: e - s };
    }
    if (BRACKETS.includes(text[s]!)) return { index: s, length: 1 };
  }
  return null;
};

export const lua: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  number: { match: number },
  keyword: { match: keyword },
  function: { match: fn },
  operator: [{ match: operator }, { match: concat }],
  punctuation: { match: punctuation },
};

export const definition: LanguageDefinition = { prism: "lua", grammar: lua };
