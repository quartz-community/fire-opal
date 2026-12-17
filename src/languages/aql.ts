// AQL (ArangoDB Query Language) as Obsidian has it: prism-aql.js (no other component changes it,
// no hook). Token types in Obsidian's order.
import {
  at,
  isBoundary,
  isDigit,
  isLineTerminator,
  isSpace,
  isWord,
  skipSpace,
} from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, memoized, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** The first of `needles` at or after `from` (by lookup), or -1. */
function nextOf(text: string, needles: readonly string[], from: number): number {
  let best = -1;
  for (const n of needles) {
    const i = nextOccurrence(text, n, from);
    if (i >= 0 && (best < 0 || i < best)) best = i;
  }
  return best;
}

/** `\/\/.*|\/\*[\s\S]*?\*\/` */
const comment: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "/", from); q >= 0; q = nextOccurrence(text, "/", q + 1)) {
    const n = at(text, q + 1);
    if (n === 0x2f) return { index: q, length: nextLineEnd(text, q + 2) - q };
    if (n === 0x2a) {
      const close = nextBlockClose(text, q + 2);
      if (close >= 0) return { index: q, length: close + 2 - q };
    }
  }
  return null;
};

/**
 * `Q(?:(?!Q)[^\\\r\n]|\\.)*Q` at `i` (where `text[i]` is the quote Q): the end, or -1. The loop
 * stops only at an unescaped Q, `\r`, `\n`, or a backslash before a line terminator (or the end),
 * so giving back never finds another Q. U+2028 and U+2029 are text, but not after a backslash.
 * Where the scan ends doesn't depend on where it started: memoized per quote on the whole text.
 */
function quotedEnd(text: string, i: number, q: number): number {
  return memoized(memo(text, `aql-quoted-${q}`), i + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === q) return { done: k + 1 };
    if (c === 0x5c) {
      return k + 1 < text.length && !isLineTerminator(text.charCodeAt(k + 1))
        ? k + 2
        : { done: -1 };
    }
    if (c === 0x0a || c === 0x0d) return { done: -1 };
    return k + 1;
  });
}

const isQuote = (c: number) => c === 0x22 || c === 0x27 || c === 0xb4 || c === 0x60;

/** `(?=\s*:)` at `i` */
const colonFollows = (text: string, i: number) => at(text, skipSpace(text, i)) === 0x3a;

/** The end of the `\w` run at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `([{,]\s*)(?:(?!\d)\w+|(["'´`])(?:(?!\2)[^\\\r\n]|\\.)*\2)(?=\s*:)`. Neither alternative can
 * start with a space, so `\s*` giving back changes nothing; a shorter `\w+` is followed by a word
 * character, not `\s*:`.
 */
const property: Matcher = (text, from) => {
  for (let q = nextOf(text, ["{", ","], from); q >= 0; q = nextOf(text, ["{", ","], q + 1)) {
    const k = skipSpace(text, q + 1);
    const c = at(text, k);
    if (c < 0) return null;
    if (isWord(c)) {
      if (isDigit(c)) continue;
      const e = wordEnd(text, k + 1);
      if (colonFollows(text, e)) return { index: k, length: e - k };
    } else if (isQuote(c)) {
      const e = quotedEnd(text, k, c);
      if (e >= 0 && colonFollows(text, e)) return { index: k, length: e - k };
    }
  }
  return null;
};

/** `([QQ])(?:(?!\1)[^\\\r\n]|\\.)*\1` for the two quotes in `quotes`. */
function quoted(quotes: readonly [string, string]): Matcher {
  const list = [...quotes];
  return (text, from) => {
    for (let q = nextOf(text, list, from); q >= 0; q = nextOf(text, list, q + 1)) {
      const e = quotedEnd(text, q, text.charCodeAt(q));
      if (e >= 0) return { index: q, length: e - q };
    }
    return null;
  };
}

/** `@@?\w+` */
const variable: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "@", from); s >= 0; s = nextOccurrence(text, "@", s + 1)) {
    let k = s + 1;
    if (at(text, k) === 0x40) k++;
    if (isWord(at(text, k))) return { index: s, length: wordEnd(text, k + 1) - s };
  }
  return null;
};

/** `\w` for ASCII. */
const WORD = new Uint8Array(128);
for (let c = 0; c < 128; c++) WORD[c] = isWord(c) ? 1 : 0;

/** A table of the ASCII letters `words` start with, in either case. */
function firstLetters(words: readonly string[]): Uint8Array {
  const t = new Uint8Array(128);
  for (const w of words) {
    t[w.toLowerCase().charCodeAt(0)] = 1;
    t[w.toUpperCase().charCodeAt(0)] = 1;
  }
  return t;
}

/**
 * Calls `f(s, e)` for each `\w` run [s, e) at `from` or later that starts at a `\b` with one of
 * the characters in `first` (a run that `from` cuts has no `\b` in it): the first match it
 * returns.
 */
function eachWord(
  text: string,
  from: number,
  first: Uint8Array,
  f: (s: number, e: number) => Match | null,
): Match | null {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c >= 128 || !first[c]) continue;
    if (i > 0) {
      const b = text.charCodeAt(i - 1);
      if (b < 128 && WORD[b]) continue;
    }
    const e = wordEnd(text, i + 1);
    const m = f(i, e);
    if (m) return m;
    i = e;
  }
  return null;
}

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
const lower = (c: number) => (c >= 0x41 && c <= 0x5a ? c + 0x20 : c);

/** Whether the run [s, e) is `word` (lower case), ignoring ASCII case. */
function isWordI(text: string, s: number, e: number, word: string): boolean {
  if (e - s !== word.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(s + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

/**
 * {@link eachWord} for words starting with one letter (lower case), in either case: jumps to them
 * with `indexOf`, each case's next position kept until it is passed.
 */
function eachWordOf(
  text: string,
  from: number,
  letter: string,
  f: (s: number, e: number) => Match | null,
): Match | null {
  const upper = letter.toUpperCase();
  let l = text.indexOf(letter, from);
  let u = text.indexOf(upper, from);
  while (l >= 0 || u >= 0) {
    const i = u < 0 || (l >= 0 && l < u) ? l : u;
    let next = i + 1;
    if (!isWord(at(text, i - 1))) {
      const e = wordEnd(text, i + 1);
      const m = f(i, e);
      if (m) return m;
      next = e;
    }
    if (l >= 0 && l < next) l = text.indexOf(letter, next);
    if (u >= 0 && u < next) u = text.indexOf(upper, next);
  }
  return null;
}

/** `(\bWITH\s+)COUNT(?=\s+INTO\b)` (i flag) */
const withCount: Matcher = (text, from) =>
  eachWordOf(text, from, "w", (s, e) => {
    if (!isWordI(text, s, e, "with") || !isSpace(at(text, e))) return null;
    const k = skipSpace(text, e);
    const c = wordEnd(text, k);
    if (!isWordI(text, k, c, "count") || !isSpace(at(text, c))) return null;
    const i = skipSpace(text, c);
    return isWordI(text, i, wordEnd(text, i), "into") ? { index: k, length: 5 } : null;
  });

/** Matches a whole run against `list` (in order), ignoring ASCII case or not. */
function wordList(list: readonly string[], ignoreCase: boolean) {
  const byFirst = new Map<number, string[]>();
  for (const w of list) {
    const c = w.toLowerCase().charCodeAt(0);
    byFirst.set(c, [...(byFirst.get(c) ?? []), ignoreCase ? w.toLowerCase() : w]);
  }
  const first = ignoreCase ? firstLetters(list) : firstLetters([]);
  if (!ignoreCase) for (const w of list) first[w.charCodeAt(0)] = 1;
  const is = (text: string, s: number, e: number): boolean => {
    const candidates = byFirst.get(lower(text.charCodeAt(s)));
    if (!candidates) return false;
    for (const w of candidates) {
      if (ignoreCase ? isWordI(text, s, e, w) : e - s === w.length && text.startsWith(w, s))
        return true;
    }
    return false;
  };
  return { first, is };
}

const KEYWORDS = wordList(
  "AGGREGATE ALL AND ANY ASC COLLECT DESC DISTINCT FILTER FOR GRAPH IN INBOUND INSERT INTO K_PATHS K_SHORTEST_PATHS LET LIKE LIMIT NONE NOT NULL OR OUTBOUND REMOVE REPLACE RETURN SHORTEST_PATH SORT UPDATE UPSERT WINDOW WITH".split(
    " ",
  ),
  true,
);

/** `\b(?:AGGREGATE|…|WITH)\b` (i flag): a whole word, as every keyword is `\w` only. */
const keyword: Matcher = (text, from) =>
  eachWord(text, from, KEYWORDS.first, (s, e) =>
    KEYWORDS.is(text, s, e) ? { index: s, length: e - s } : null,
  );

/**
 * `(^|[^\w.[])(?:W1|W2|…)\b`: a whole word (the character before isn't `\w`), not after `.` or
 * `[`, whose lookbehind (that character, or `^`) is at `from` or later.
 */
function pseudo(list: string, ignoreCase: boolean): Matcher {
  const words = wordList(list.split(" "), ignoreCase);
  return (text, from) =>
    eachWord(text, from === 0 ? 0 : from + 1, words.first, (s, e) => {
      const before = at(text, s - 1);
      if (before === 0x2e || before === 0x5b) return null;
      return words.is(text, s, e) ? { index: s, length: e - s } : null;
    });
}

/** `\bOPTIONS(?=\s*\{)` (i flag) */
const options: Matcher = (text, from) =>
  eachWordOf(text, from, "o", (s, e) =>
    isWordI(text, s, e, "options") && at(text, skipSpace(text, e)) === 0x7b
      ? { index: s, length: 7 }
      : null,
  );

/**
 * `\b(?!\d)\w+(?=\s*\()`: by the `(`s: the word before each (only spaces between), which has to
 * start at a `\b` at `from` or later. Words before later `(`s lie after earlier ones.
 */
const fn: Matcher = (text, from) => {
  for (let p = text.indexOf("(", from); p >= 0; p = text.indexOf("(", p + 1)) {
    let e = p;
    while (e > from && isSpace(text.charCodeAt(e - 1))) e--;
    let s = e;
    while (s > from && isWord(text.charCodeAt(s - 1))) s--;
    if (s === e || isWord(at(text, s - 1)) || isDigit(text.charCodeAt(s))) continue;
    return { index: s, length: e - s };
  }
  return null;
};

const BOOLEANS = wordList(["false", "true"], true);

/** `\b(?:false|true)\b` (i flag) */
const boolean: Matcher = (text, from) =>
  eachWord(text, from, BOOLEANS.first, (s, e) =>
    BOOLEANS.is(text, s, e) ? { index: s, length: e - s } : null,
  );

/** `\.\.` */
const range: Matcher = (text, from) => {
  const i = nextOccurrence(text, "..", from);
  return i < 0 ? null : { index: i, length: 2 };
};

const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);
const isBin = (c: number) => c === 0x30 || c === 0x31;

/** `\b0X[digits]+` (i flag) for a letter `x` (lower case) and its digits. */
function prefixed(x: number, digit: (c: number) => boolean): Matcher {
  return (text, from) => {
    for (let s = text.indexOf("0", from); s >= 0; s = text.indexOf("0", s + 1)) {
      if (!isBoundary(text, s)) continue;
      const l = at(text, s + 1);
      if ((l === x || l === x - 0x20) && digit(at(text, s + 2))) {
        let e = s + 3;
        while (e < text.length && digit(text.charCodeAt(e))) e++;
        return { index: s, length: e - s };
      }
    }
    return null;
  };
}

/** The end of `\d+` at `i` (at least one digit there). */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `(?:e[+-]?\d+)?` at `i`: its end. */
function exponentEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c !== 0x65 && c !== 0x45) return i;
  let k = i + 1;
  const s = at(text, k);
  if (s === 0x2b || s === 0x2d) k++;
  return isDigit(at(text, k)) ? digitsEnd(text, k + 1) : i;
}

/** `(?:\B\.\d+|\b(?:0|[1-9]\d*)(?:\.\d+)?)(?:e[+-]?\d+)?` (i flag) */
const decimal: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x2e) {
      // \B before a `.`: no word character before it
      if (!isWord(at(text, s - 1)) && isDigit(at(text, s + 1))) {
        const e = exponentEnd(text, digitsEnd(text, s + 2));
        return { index: s, length: e - s };
      }
    } else if (c < 128 && WORD[c]) {
      if (c <= 0x39 && c >= 0x30 && !isWord(at(text, s - 1))) {
        let e = c === 0x30 ? s + 1 : digitsEnd(text, s + 1);
        if (at(text, e) === 0x2e && isDigit(at(text, e + 1))) e = digitsEnd(text, e + 2);
        e = exponentEnd(text, e);
        return { index: s, length: e - s };
      }
      // no `\b` inside a word
      s = wordEnd(text, s + 1) - 1;
    }
  }
  return null;
};

/** `\*{2,}|[=!]~|[!=<>]=?|&&|\|\||[-+*\/%]` at `s`: the length, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  switch (c) {
    case 0x2a: {
      let e = s + 1;
      while (at(text, e) === 0x2a) e++;
      return e - s;
    }
    case 0x3d: // =
    case 0x21: // !
      return n === 0x7e || n === 0x3d ? 2 : 1;
    case 0x3c: // <
    case 0x3e: // >
      return n === 0x3d ? 2 : 1;
    case 0x26: // &
      return n === 0x26 ? 2 : 0;
    case 0x7c: // |
      return n === 0x7c ? 2 : 0;
    case 0x2d:
    case 0x2b:
    case 0x2f:
    case 0x25:
      return 1;
    default:
      return 0;
  }
}

/** The characters an operator can start with. */
const OPERATOR_FIRST = new Uint8Array(128);
for (const c of "*=!<>&|-+/%") OPERATOR_FIRST[c.charCodeAt(0)] = 1;

const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c >= 128 || !OPERATOR_FIRST[c]) continue;
    const length = operatorLength(text, s);
    if (length) return { index: s, length };
  }
  return null;
};

const punctuationChar = oneOf("?.:,;()[]{}");

/** `::|[?.:,;()[\]{}]` */
const punctuation: Matcher = (text, from) => {
  const m = punctuationChar(text, from);
  if (m && text.startsWith("::", m.index)) return { index: m.index, length: 2 };
  return m;
};

export const aql: Grammar = {
  comment: { match: comment },
  property: { match: property, greedy: true },
  string: { match: quoted(['"', "'"]), greedy: true },
  identifier: { match: quoted(["´", "`"]), greedy: true },
  variable: { match: variable },
  keyword: [
    { match: withCount },
    { match: keyword },
    { match: pseudo("keep prune search to", true) },
    { match: pseudo("CURRENT NEW OLD", false) },
    { match: options },
  ],
  function: { match: fn },
  boolean: { match: boolean },
  range: { match: range, alias: "operator" },
  number: [{ match: prefixed(0x62, isBin) }, { match: prefixed(0x78, isHex) }, { match: decimal }],
  operator: { match: operator },
  punctuation: { match: punctuation },
};

export const definition: LanguageDefinition = { prism: "aql", grammar: aql };
