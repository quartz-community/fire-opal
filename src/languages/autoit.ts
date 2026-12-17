// AutoIt as Obsidian has it: prism-autoit.js (no other component changes it, no hook). Token
// types in Obsidian's order. Only the string is greedy, so the only rematches are of `comment` and
// `url`, after a string swallows a line comment (`"a;b"`).
import { at, isBoundary, isDigit, isLineStart, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const TAB = 0x09;
const LF = 0x0a;
const CR = 0x0d;
const SPACE = 0x20;
const DQUOTE = 0x22;
const HASH = 0x23;
const SQUOTE = 0x27;
const PLUS = 0x2b;
const MINUS = 0x2d;
const DOT = 0x2e;
const LT = 0x3c;
const EQ = 0x3d;
const GT = 0x3e;

const isBlank = (c: number) => c === SPACE || c === TAB;

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/**
 * Whether the `#` at `q` is a line's first character after tabs and spaces, for a pattern
 * `(^[\t ]*)#…` (`m`) searched from `from`: the line start (any of the four line terminators, or
 * the start of the text) has to be at `from` or later. `[\t ]*` takes every blank and `#` isn't
 * one, so each line has one candidate: the `#` positions in order give the matches in order.
 */
function hashAtLineStart(text: string, q: number, from: number): boolean {
  let l = q;
  while (l > from && isBlank(text.charCodeAt(l - 1))) l--;
  return l >= from && isLineStart(text, l);
}

/** `comment[0]`: `;.*`, the first `;` to the next line terminator (any of four) or the end. */
const lineComment: Matcher = (text, from) => {
  const q = text.indexOf(";", from);
  return q < 0 ? null : { index: q, length: nextLineEnd(text, q + 1) - q };
};

/** The end of `#(?:comments-start|cs)` at `q` (the `#`), or -1. Case-sensitive. */
function openerEnd(text: string, q: number): number {
  if (text.startsWith("comments-start", q + 1)) return q + 15;
  if (text.startsWith("cs", q + 1)) return q + 3;
  return -1;
}

/** The end of `[ \t]*#(?:ce|comments-end)` at the line start `p`, or -1. */
function closerEnd(text: string, p: number): number {
  let i = p;
  while (i < text.length && isBlank(text.charCodeAt(i))) i++;
  if (at(text, i) !== HASH) return -1;
  if (text.startsWith("ce", i + 1)) return i + 3;
  if (text.startsWith("comments-end", i + 1)) return i + 13;
  return -1;
}

/**
 * `[\s\S]*?^[ \t]*#(?:ce|comments-end)` from `b` (an opener's end, never a line start: its last
 * character is a letter): the lazy body stops at the first line start (after any of the four line
 * terminators) whose line is tabs and spaces, then `#ce` or `#comments-end` (anything may follow).
 * The end of the match, or -1 without such a line.
 */
function blockEnd(text: string, b: number): number {
  for (let t = nextLineEnd(text, b); t < text.length; t = nextLineEnd(text, t + 1)) {
    const e = closerEnd(text, t + 1);
    if (e >= 0) return e;
  }
  return -1;
}

/**
 * `comment[1]` (`m`): `(^[\t ]*)#(?:comments-start|cs)` + body (see `blockEnd`). The first opener
 * at a line start (`hashAtLineStart`); if no closing line follows it, none follows a later opener
 * either (a closing line doesn't depend on its opener), so there is no match at all: each call
 * scans the text at most once.
 */
const blockComment: Matcher = (text, from) => {
  for (let q = text.indexOf("#", from); q >= 0; q = text.indexOf("#", q + 1)) {
    const o = openerEnd(text, q);
    if (o < 0 || !hashAtLineStart(text, q, from)) continue;
    const e = blockEnd(text, o);
    return e < 0 ? null : { index: q, length: e - q };
  }
  return null;
};

/**
 * `url` (`m`): `(^[\t ]*#include\s+)(?:<[^\r\n>]+>|"[^\r\n"]+")`. `#include` at a line start,
 * whitespace (any `\s`, line breaks too: none of it is `<` or `"`, so `\s+` gives nothing back),
 * then `<…>` or `"…"` on one line (`\r`, `\n` end it, U+2028 and U+2029 don't), not empty.
 */
const url: Matcher = (text, from) => {
  const n = text.length;
  for (let q = text.indexOf("#include", from); q >= 0; q = text.indexOf("#include", q + 1)) {
    if (!hashAtLineStart(text, q, from)) continue;
    let s = q + 8;
    while (s < n && isSpace(text.charCodeAt(s))) s++;
    if (s === q + 8 || s >= n) continue;
    const open = text.charCodeAt(s);
    const close = open === LT ? GT : open === DQUOTE ? DQUOTE : -1;
    if (close < 0) continue;
    let e = s + 1;
    while (e < n) {
      const c = text.charCodeAt(e);
      if (c === close || c === CR || c === LF) break;
      e++;
    }
    if (e > s + 1 && at(text, e) === close) return { index: s, length: e + 1 - s };
  }
  return null;
};

/**
 * The end of a string whose quote `q` is at `i`: `Q(?:QQ|(?!Q)[^\r\n])*Q`. The loop takes doubled
 * quotes and every other character but `\r` and `\n` (U+2028 and U+2029 are string characters);
 * the first quote that isn't doubled closes the string. At a line break or the end of the text,
 * the regex gives back the last doubled quote and closes on its first half (`"a""` is `"a"`);
 * without one it fails (-1).
 *
 * Not memoized: no two scans cover the same stretch of a line. A string that fails has no quote
 * of its kind after it on its line; the pattern is never retried in a rematch (only `string` is
 * greedy, so it is the cause of every rematch, and a rematch retries only `comment` and `url`); a
 * match that starts inside a token is skipped and the search goes on from the next fragment, which
 * starts at or after the match's end, except after a `url` (`#include "a""b"`: one per line). A
 * memo cost more than the scan: a 300k-character string of doubled quotes took 27 ms with one
 * (Prism: 1 ms).
 */
function stringEnd(text: string, i: number, q: number): number {
  const n = text.length;
  let lastDoubled = -1;
  for (let k = i + 1; k < n;) {
    const c = text.charCodeAt(k);
    if (c === q) {
      if (at(text, k + 1) !== q) return k + 1;
      lastDoubled = k;
      k += 2;
    } else if (c === CR || c === LF) break;
    else k++;
  }
  return lastDoubled >= 0 ? lastDoubled + 1 : -1;
}

/**
 * `string` (greedy): `(["'])(?:\1\1|(?!\1)[^\r\n])*\1`. The first quote of either kind that
 * starts a string (see `stringEnd`). Quotes by lookup: the pattern is searched again after every
 * match.
 */
const string: Matcher = (text, from) => {
  let d = nextOccurrence(text, '"', from);
  let s = nextOccurrence(text, "'", from);
  while (d >= 0 || s >= 0) {
    if (d >= 0 && (s < 0 || d < s)) {
      const e = stringEnd(text, d, DQUOTE);
      if (e >= 0) return { index: d, length: e - d };
      d = nextOccurrence(text, '"', d + 1);
    } else {
      const e = stringEnd(text, s, SQUOTE);
      if (e >= 0) return { index: s, length: e - s };
      s = nextOccurrence(text, "'", s + 1);
    }
  }
  return null;
};

/** `string`'s `variable`: `([%$@])\w+\1` (the sigil is part of the token: no lookbehind). */
const stringVariable: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c !== 0x25 && c !== 0x24 && c !== 0x40) continue;
    let e = s + 1;
    while (e < n && isWord(text.charCodeAt(e))) e++;
    if (e > s + 1 && at(text, e) === c) return { index: s, length: e + 1 - s };
  }
  return null;
};

/** `directive` (`m`): `(^[\t ]*)#[\w-]+`. */
const directive: Matcher = (text, from) => {
  const n = text.length;
  for (let q = text.indexOf("#", from); q >= 0; q = text.indexOf("#", q + 1)) {
    let e = q + 1;
    while (e < n) {
      const c = text.charCodeAt(e);
      if (isWord(c) || c === MINUS) e++;
      else break;
    }
    if (e > q + 1 && hashAtLineStart(text, q, from)) return { index: q, length: e - q };
  }
  return null;
};

/**
 * Runs of word characters that start at a `\b` at `from` or later (a run `from` is inside of has
 * no `\b` before its next character): `test(start, end)` decides each run, in order.
 */
function wordRuns(test: (text: string, s: number, e: number) => boolean): Matcher {
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      if (!isWord(text.charCodeAt(i))) continue;
      const start = i === 0 || !isWord(text.charCodeAt(i - 1));
      let e = i + 1;
      while (e < n && isWord(text.charCodeAt(e))) e++;
      if (start && test(text, i, e)) return { index: i, length: e - i };
      i = e;
    }
    return null;
  };
}

/**
 * `function`: `\b\w+(?=\()`. `\w+` takes the whole run; giving back leaves a word character after
 * it, never `(`. So: a whole run with `(` right after it.
 */
const fn = wordRuns((text, _s, e) => at(text, e) === 0x28);

/** A whole run of word characters (all ASCII) equal to one of `list`, ASCII case ignored. */
function wordSet(list: readonly string[]): Matcher {
  const set = new Set(list.map((w) => w.toLowerCase()));
  const longest = Math.max(...list.map((w) => w.length));
  return wordRuns((text, s, e) => e - s <= longest && set.has(text.slice(s, e).toLowerCase()));
}

/** `variable`: `[$@]\w+`. */
const variable: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n - 1; s++) {
    const c = text.charCodeAt(s);
    if ((c === 0x24 || c === 0x40) && isWord(text.charCodeAt(s + 1))) {
      let e = s + 2;
      while (e < n && isWord(text.charCodeAt(e))) e++;
      return { index: s, length: e - s };
    }
  }
  return null;
};

const KEYWORDS = [
  "Case",
  "Const",
  "ContinueCase",
  "ContinueLoop",
  "Default",
  "Dim",
  "Do",
  "Else",
  "ElseIf",
  "EndFunc",
  "EndIf",
  "EndSelect",
  "EndSwitch",
  "EndWith",
  "Enum",
  "Exit",
  "ExitLoop",
  "For",
  "Func",
  "Global",
  "If",
  "In",
  "Local",
  "Next",
  "Null",
  "ReDim",
  "Select",
  "Static",
  "Step",
  "Switch",
  "Then",
  "To",
  "Until",
  "Volatile",
  "WEnd",
  "While",
  "With",
];

const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/** The end of the run of digits from `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * The end of `(?:e[+-]?\d+)?\b` at `i` (`i` flag), or -1: the exponent (the sign tried first; its
 * digits end at a `\b` only at the end of their run), else `\b` at `i` itself.
 */
function exponentThenBoundary(text: string, i: number): number {
  if (lower(at(text, i)) === 0x65) {
    const c = at(text, i + 1);
    const d = c === PLUS || c === MINUS ? i + 2 : i + 1;
    const e = digitsEnd(text, d);
    if (e > d && !isWord(at(text, e))) return e;
  }
  return isBoundary(text, i) ? i : -1;
}

/**
 * `number` (`i`): `\b(?:0x[\da-f]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)\b`. At a digit after a `\b`: hex
 * (its digits run to a non-word character, or it fails), else digits, a fraction if it reaches a
 * `\b` (with or without an exponent), else the integer part with an exponent or a `\b`. `\d+`
 * giving back only ever leaves a digit after it, which is neither `.`, `e` nor a `\b`.
 */
function numberEnd(text: string, s: number): number {
  if (text.charCodeAt(s) === 0x30 && lower(at(text, s + 1)) === 0x78) {
    let e = s + 2;
    while (e < text.length && isHex(text.charCodeAt(e))) e++;
    if (e > s + 2 && !isWord(at(text, e))) return e;
  }
  const e1 = digitsEnd(text, s + 1);
  if (at(text, e1) === DOT && isDigit(at(text, e1 + 1))) {
    const e = exponentThenBoundary(text, digitsEnd(text, e1 + 2));
    if (e >= 0) return e;
  }
  return exponentThenBoundary(text, e1);
}

const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isDigit(text.charCodeAt(s)) || !isBoundary(text, s)) continue;
    const e = numberEnd(text, s);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

const WORD_OPERATORS = new Set(["and", "not", "or"]);

/**
 * `operator` (`i`): `<[=>]?|[-+*\/=&>]=?|[?^]|\b(?:And|Not|Or)\b`. The words match whole runs of
 * word characters only.
 */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === LT) {
      const d = at(text, s + 1);
      return { index: s, length: d === EQ || d === GT ? 2 : 1 };
    }
    if (c === MINUS || c === PLUS || c === 0x2a || c === 0x2f || c === EQ || c === 0x26 || c === GT)
      return { index: s, length: at(text, s + 1) === EQ ? 2 : 1 };
    if (c === 0x3f || c === 0x5e) return { index: s, length: 1 };
    if (isWord(c)) {
      const start = s === 0 || !isWord(text.charCodeAt(s - 1));
      let e = s + 1;
      while (e < n && isWord(text.charCodeAt(e))) e++;
      if (start && e - s <= 3 && WORD_OPERATORS.has(text.slice(s, e).toLowerCase()))
        return { index: s, length: e - s };
      s = e - 1;
    }
  }
  return null;
};

export const autoit: Grammar = {
  comment: [{ match: lineComment }, { match: blockComment }],
  url: { match: url },
  string: {
    match: string,
    greedy: true,
    inside: { variable: { match: stringVariable } },
  },
  directive: { match: directive, alias: "keyword" },
  function: { match: fn },
  variable: { match: variable },
  keyword: { match: wordSet(KEYWORDS) },
  number: { match: number },
  boolean: { match: wordSet(["False", "True"]) },
  operator: { match: operator },
  punctuation: { match: oneOf("[]().,:") },
};

export const definition: LanguageDefinition = { prism: "autoit", grammar: autoit };
