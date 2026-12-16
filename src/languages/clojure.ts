// Clojure as Obsidian has it: prism-clojure.js (no other component changes it, no hook). Token
// types in Obsidian's order. `comment` and `string` are greedy.
import { at, isDigit, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import { KEYWORDS } from "./clojure-keywords";
import type { LanguageDefinition } from "./definition";

const DQUOTE = 0x22;
const BACKSLASH = 0x5c;
const COLON = 0x3a;
const CLOSE_PAREN = 0x29;
const QUOTE = 0x27;

/** `[\w*+!?'<>=/.-]`: a symbol's (and a called function's) characters. */
const NAME = new Uint8Array(128);
for (let c = 0; c < 128; c++) NAME[c] = isWord(c) ? 1 : 0;
for (const ch of "*+!?'<>=/.-") NAME[ch.charCodeAt(0)] = 1;
const isName = (c: number) => c >= 0 && c < 128 && NAME[c] === 1;

/** The end of the `[\w*+!?'<>=/.-]*` that starts at `i`. */
function nameEnd(text: string, i: number): number {
  while (i < text.length && isName(text.charCodeAt(i))) i++;
  return i;
}

/** `(?=[\s)]|$)` at `i` (`$` without `m`: the end of the text). */
function closes(text: string, i: number): boolean {
  if (i >= text.length) return true;
  const c = text.charCodeAt(i);
  return c === CLOSE_PAREN || isSpace(c);
}

/** `;.*` (greedy): every `;` starts one. */
const comment: Matcher = (text, from) => {
  const q = nextOccurrence(text, ";", from);
  return q < 0 ? null : { index: q, length: nextLineEnd(text, q + 1) - q };
};

/**
 * The scan of `(?:[^"\\]|\\.)*"` from `k`: the end after the closing `"`, or `-(f + 2)` where it
 * fails at `f` (a `\` before a line terminator or at the end, or the end of the text). Each unit
 * is forced (a `\` is only taken with the character after it), so the scan has no choices and
 * where it ends doesn't depend on where it started: memoized.
 */
function stringScan(text: string, k: number): number {
  const n = text.length;
  return memoized(memo(text, "clojure-string"), k, (j) => {
    if (j >= n) return { done: -(n + 2) };
    const c = text.charCodeAt(j);
    if (c === DQUOTE) return { done: j + 1 };
    if (c !== BACKSLASH) return j + 1;
    const d = at(text, j + 1);
    // `.`: no line terminator
    if (d < 0 || d === 0x0a || d === 0x0d || d === 0x2028 || d === 0x2029)
      return { done: -(j + 2) };
    return j + 2;
  });
}

/**
 * `"(?:[^"\\]|\\.)*"` (greedy). A string that fails at `f` fails for every `"` before `f` too
 * (they are escaped, so their scans join this one's), so the search goes on after `f`.
 */
const string: Matcher = (text, from) => {
  let q = nextOccurrence(text, '"', from);
  while (q >= 0) {
    const r = stringScan(text, q + 1);
    if (r >= 0) return { index: q, length: r - q };
    const f = -r - 2;
    if (f >= text.length) return null;
    q = nextOccurrence(text, '"', f + 1);
  }
  return null;
};

/** `\\\w+` */
const char: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "\\", from); q >= 0; q = nextOccurrence(text, "\\", q + 1)) {
    let e = q + 1;
    while (e < text.length && isWord(text.charCodeAt(e))) e++;
    if (e > q + 1) return { index: q, length: e - q };
  }
  return null;
};

/** `[\s()\[\]{},]` */
const isSymbolBefore = (c: number) => isSpace(c) || "()[]{},".includes(String.fromCharCode(c));

/**
 * `(^|[\s()\[\]{},])::?[\w*+!?'<>=/.-]+` (lookbehind): `::?` gives its second `:` back only to
 * fail (a `:` is no name character), so `::` and `:::x` are none.
 */
const symbol: Matcher = (text, from) => {
  for (
    let q = nextOccurrence(text, ":", from === 0 ? 0 : from + 1);
    q >= 0;
    q = nextOccurrence(text, ":", q + 1)
  ) {
    if (q === 0 ? from !== 0 : !isSymbolBefore(text.charCodeAt(q - 1))) continue;
    const s = at(text, q + 1) === COLON ? q + 2 : q + 1;
    const e = nameEnd(text, s);
    if (e > s) return { index: q, length: e - q };
  }
  return null;
};

const KEYWORD_SET = new Set(KEYWORDS);
const KEYWORD_MAX = Math.max(...KEYWORDS.map((k) => k.length));

/**
 * `(\()(?:KEYWORDS)(?=[\s)]|$)` (lookbehind). No keyword has whitespace or `)` in it, so at most
 * one of them is followed by the lookahead: the one that runs up to the next `[\s)]` or the end.
 */
const keyword: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "(", from); q >= 0; q = nextOccurrence(text, "(", q + 1)) {
    const limit = Math.min(text.length, q + 1 + KEYWORD_MAX);
    let e = q + 1;
    while (e < limit && !closes(text, e)) e++;
    if (e > q + 1 && closes(text, e) && KEYWORD_SET.has(text.slice(q + 1, e)))
      return { index: q + 1, length: e - q - 1 };
  }
  return null;
};

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters). */
const lower = (c: number) => (c >= 0x41 && c <= 0x5a ? c + 0x20 : c);
/** `[\w$@]` */
const isWordish = (c: number) => c >= 0 && (isWord(c) || c === 0x24 || c === 0x40);
const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);
/** `[a-z0-9]` (i flag) */
const isAlnum = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x7a);

function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `[lmn]?(?![\w$@])` at `e` (i flag): the end, or -1. Without the suffix, a suffix letter fails
 * the lookahead (it is `\w`), so a suffix letter must be taken.
 */
function suffixEnd(text: string, e: number): number {
  const c = lower(at(text, e));
  if (c === 0x6c || c === 0x6d || c === 0x6e) return isWordish(at(text, e + 1)) ? -1 : e + 1;
  return isWordish(at(text, e)) ? -1 : e;
}

/** `(?:e[+-]?\d+)?` at `m`, then the suffix: the end, or -1. */
function exponentEnd(text: string, m: number): number {
  if (lower(at(text, m)) === 0x65) {
    let j = m + 1;
    const s = at(text, j);
    if ((s === 0x2b || s === 0x2d) && isDigit(at(text, j + 1))) j++;
    if (isDigit(at(text, j))) {
      const e = suffixEnd(text, digitsEnd(text, j));
      if (e >= 0) return e;
    }
  }
  return suffixEnd(text, m);
}

/**
 * `(?:\d+(?:[/.]\d+)?(?:e[+-]?\d+)?|0x[a-f0-9]+|[1-9]\d?r[a-z0-9]+)[lmn]?(?![\w$@])` (i flag) at
 * `s` (a digit): the end, or -1. Every run is taken whole (giving a digit back leaves a `\w`
 * before the lookahead); a fraction that fails later is given back, and the `/` or `.` after the
 * integer then passes the lookahead (`1.5x` is `1`).
 */
function numberEnd(text: string, s: number): number {
  const d = digitsEnd(text, s);
  const sep = at(text, d);
  if ((sep === 0x2f || sep === 0x2e) && isDigit(at(text, d + 1))) {
    const e = exponentEnd(text, digitsEnd(text, d + 1));
    return e >= 0 ? e : d;
  }
  const e = exponentEnd(text, d);
  if (e >= 0) return e;
  const c = text.charCodeAt(s);
  if (c === 0x30 && lower(at(text, s + 1)) === 0x78) {
    let h = s + 2;
    while (h < text.length && isHex(text.charCodeAt(h))) h++;
    if (h > s + 2) {
      const e2 = suffixEnd(text, h);
      if (e2 >= 0) return e2;
    }
  }
  if (c !== 0x30) {
    // `\d?` takes a second digit; giving it back leaves a digit where the `r` is needed
    const r = isDigit(at(text, s + 1)) ? s + 2 : s + 1;
    if (lower(at(text, r)) === 0x72) {
      let k = r + 1;
      while (k < text.length && isAlnum(text.charCodeAt(k))) k++;
      if (k > r + 1) return suffixEnd(text, k);
    }
  }
  return -1;
}

/** `(^|[^\w$@])NUMBER` (lookbehind) */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isDigit(text.charCodeAt(s))) continue;
    if (s === 0 ? from !== 0 : s - 1 < from || isWordish(text.charCodeAt(s - 1))) continue;
    const e = numberEnd(text, s);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

/**
 * `((?:^|[^'])\()[\w*+!?'<>=/.-]+(?=[\s)]|$)` (lookbehind): the name is taken whole (a name
 * character given back fails the lookahead).
 */
const fn: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "(", from); q >= 0; q = nextOccurrence(text, "(", q + 1)) {
    if (q === 0 ? from !== 0 : q - 1 < from || text.charCodeAt(q - 1) === QUOTE) continue;
    const e = nameEnd(text, q + 1);
    if (e > q + 1 && closes(text, e)) return { index: q + 1, length: e - q - 1 };
  }
  return null;
};

export const clojure: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true },
  char: { match: char },
  symbol: { match: symbol },
  keyword: { match: keyword },
  boolean: { match: words(["false", "nil", "true"]) },
  number: { match: number },
  function: { match: fn },
  operator: { match: oneOf("#@^`~") },
  punctuation: { match: oneOf("{}[](),") },
};

export const definition: LanguageDefinition = { prism: "clojure", grammar: clojure };
