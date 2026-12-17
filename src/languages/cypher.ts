// Cypher as Obsidian has it: prism-cypher.js (no component changes it, no hook, no language
// inside it). Token types in Obsidian's order.
import { at, isBoundary, isDigit, isLineTerminator, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const BACKTICK = 0x60;
const COLON = 0x3a;
const CR = 0x0d;
const LF = 0x0a;

function is(text: string, i: number, c: string): boolean {
  return i < text.length && text.charCodeAt(i) === c.charCodeAt(0);
}

/** The end of the `\w*` that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** The first occurrence of any of `needles` at or after `from` (by lookup), or -1. */
function nextOf(text: string, needles: readonly string[], from: number): number {
  let best = -1;
  for (const n of needles) {
    const i = nextOccurrence(text, n, from);
    if (i >= 0 && (best < 0 || i < best)) best = i;
  }
  return best;
}

/** `\/\/.*` */
const comment: Matcher = (text, from) => {
  const s = nextOccurrence(text, "//", from);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 2) - s };
};

// ---------------------------------------------------------------------------------------------
// Scans whose end doesn't depend on where they started: memoized on the text the fragment is
// part of (`located`), one memo each.

/**
 * `(?:[^Q\\\r\n]|\\.)*Q` from `k` (after an opening quote `Q`): the end after the closing quote,
 * or -1. `[^Q\\\r\n]` takes U+2028 and U+2029, `\\.` doesn't. Deterministic: the units start
 * with different characters and none with `Q`, so the first `Q` reached closes.
 */
function quotedScan(text: string, k: number, q: number): number {
  const [root, offset] = located(text);
  const end = memoized(memo(root, q === QUOTE ? "cypher-dq" : "cypher-sq"), k + offset, (p) => {
    if (p >= root.length) return { done: -1 };
    const c = root.charCodeAt(p);
    if (c === q) return { done: p + 1 };
    if (c === BACKSLASH) {
      const n = at(root, p + 1);
      return n < 0 || isLineTerminator(n) ? { done: -1 } : p + 2;
    }
    if (c === CR || c === LF) return { done: -1 };
    return p + 1;
  });
  return end < 0 || end - offset > text.length ? -1 : end - offset;
}

/** `` `(?:[^`\\\r\n])*` `` at `i`: the end, or -1. */
function backtickEnd(text: string, i: number): number {
  if (at(text, i) !== BACKTICK) return -1;
  const [root, offset] = located(text);
  const end = memoized(memo(root, "cypher-backtick"), i + 1 + offset, (p) => {
    if (p >= root.length) return { done: -1 };
    const c = root.charCodeAt(p);
    if (c === BACKTICK) return { done: p + 1 };
    if (c === BACKSLASH || c === CR || c === LF) return { done: -1 };
    return p + 1;
  });
  return end < 0 || end - offset > text.length ? -1 : end - offset;
}

/** `\w+|`…`` at `i` (`\w+` whole: nothing after it in these patterns gives a run back): the end, or -1. */
function nameEnd(text: string, i: number): number {
  if (i < text.length && isWord(text.charCodeAt(i))) return wordEnd(text, i + 1);
  return backtickEnd(text, i);
}

// ---------------------------------------------------------------------------------------------

/** `"(?:[^"\\\r\n]|\\.)*"|'(?:[^'\\\r\n]|\\.)*'` (greedy) */
const string: Matcher = (text, from) => {
  for (let s = nextOf(text, ['"', "'"], from); s >= 0; s = nextOf(text, ['"', "'"], s + 1)) {
    const end = quotedScan(text, s + 1, text.charCodeAt(s));
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/**
 * `(:\s*)(?:\w+|`…`)(?=\s*[{):])` (greedy, lookbehind). The `\s*` before the name takes every
 * space (giving one back leaves a space where the name starts), and a shorter `\w+` leaves a word
 * character where the lookahead's `\s*[{):]` looks: one choice per `:`.
 */
const className: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, ":", from); q >= 0; q = nextOccurrence(text, ":", q + 1)) {
    const name = skipSpace(text, q + 1);
    const end = nameEnd(text, name);
    if (end < 0) continue;
    const c = at(text, skipSpace(text, end));
    if (c === 0x7b || c === 0x29 || c === COLON) return { index: name, length: end - name };
  }
  return null;
};

/**
 * `(-\[\s*(?:\w+\s*|`…`\s*)?:\s*|\|\s*:\s*)(?:\w+|`…`)` (greedy, lookbehind, alias property).
 * Every `\s*` takes all spaces (one given back leaves a space where a word, backtick or `:` is
 * needed), the optional group's word or identifier can't be skipped (a `:` is needed where it
 * starts), and the name is a whole word or an identifier: one choice per `-[` and per `|`.
 */
function relationshipAt(text: string, s: number): Match | null {
  let colon: number;
  if (is(text, s, "|")) colon = skipSpace(text, s + 1);
  else {
    const p = skipSpace(text, s + 2);
    const c = at(text, p);
    if (c >= 0 && isWord(c)) colon = skipSpace(text, wordEnd(text, p + 1));
    else if (c === BACKTICK) {
      const e = backtickEnd(text, p);
      if (e < 0) return null;
      colon = skipSpace(text, e);
    } else colon = p;
  }
  if (at(text, colon) !== COLON) return null;
  const name = skipSpace(text, colon + 1);
  const end = nameEnd(text, name);
  return end < 0 ? null : { index: name, length: end - name };
}

const relationship: Matcher = (text, from) => {
  for (let s = nextOf(text, ["-[", "|"], from); s >= 0; s = nextOf(text, ["-[", "|"], s + 1)) {
    const m = relationshipAt(text, s);
    if (m) return m;
  }
  return null;
};

/** `` `(?:[^`\\\r\n])*` `` (greedy) */
const identifier: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "`", from); s >= 0; s = nextOccurrence(text, "`", s + 1)) {
    const end = backtickEnd(text, s);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/** `\$\w+` */
const variable: Matcher = (text, from) => {
  for (let s = text.indexOf("$", from); s >= 0; s = text.indexOf("$", s + 1)) {
    const end = wordEnd(text, s + 1);
    if (end > s + 1) return { index: s, length: end - s };
  }
  return null;
};

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** The word run `text[s..e)` in lower case (ASCII). */
function lowerRun(text: string, s: number, e: number): string {
  let out = "";
  for (let k = s; k < e; k++) out += String.fromCharCode(lower(text.charCodeAt(k)));
  return out;
}

/**
 * `\b(?:W1|W2|…)\b` for whole words in `list` (i flag): with `\b` on both sides, a match is a
 * whole word run (any order of the alternatives gives the same one). `extra(text, end, word)`
 * may refuse a word (ORDER's lookahead).
 */
function wholeWordsI(
  list: readonly string[],
  extra?: (text: string, end: number, word: string) => boolean,
): Matcher {
  const set = new Set(list.map((w) => w.toLowerCase()));
  let longest = 0;
  for (const w of set) longest = Math.max(longest, w.length);
  return (text, from) => {
    for (let s = from; s < text.length; s++) {
      if (!isWord(text.charCodeAt(s))) continue;
      const e = wordEnd(text, s + 1);
      if (isBoundary(text, s) && e - s <= longest) {
        const w = lowerRun(text, s, e);
        if (set.has(w) && (!extra || extra(text, e, w))) return { index: s, length: e - s };
      }
      s = e - 1;
    }
    return null;
  };
}

const KEYWORDS = [
  "ADD",
  "ALL",
  "AND",
  "AS",
  "ASC",
  "ASCENDING",
  "ASSERT",
  "BY",
  "CALL",
  "CASE",
  "COMMIT",
  "CONSTRAINT",
  "CONTAINS",
  "CREATE",
  "CSV",
  "DELETE",
  "DESC",
  "DESCENDING",
  "DETACH",
  "DISTINCT",
  "DO",
  "DROP",
  "ELSE",
  "END",
  "ENDS",
  "EXISTS",
  "FOR",
  "FOREACH",
  "IN",
  "INDEX",
  "IS",
  "JOIN",
  "KEY",
  "LIMIT",
  "LOAD",
  "MANDATORY",
  "MATCH",
  "MERGE",
  "NODE",
  "NOT",
  "OF",
  "ON",
  "OPTIONAL",
  "OR",
  "ORDER",
  "PERIODIC",
  "REMOVE",
  "REQUIRE",
  "RETURN",
  "SCALAR",
  "SCAN",
  "SET",
  "SKIP",
  "START",
  "STARTS",
  "THEN",
  "UNION",
  "UNIQUE",
  "UNWIND",
  "USING",
  "WHEN",
  "WHERE",
  "WITH",
  "XOR",
  "YIELD",
];

/**
 * `\b(?:ADD|…|ORDER(?=\s+BY)|…|YIELD)\b` (i flag). ORDER's lookahead needs one space or more
 * and `by` (any case) with no `\b` after it (`ORDER BYE` holds).
 */
const keyword = wholeWordsI(KEYWORDS, (text, end, word) => {
  if (word !== "order") return true;
  const k = skipSpace(text, end);
  return k > end && lower(at(text, k)) === 0x62 && lower(at(text, k + 1)) === 0x79;
});

/**
 * `\b\w+\b(?=\s*\()`: a whole word run (`\b` at both ends) followed by `\s*(`. A start inside a
 * run has no `\b`.
 */
const fn: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    const e = wordEnd(text, s + 1);
    if (isBoundary(text, s) && is(text, skipSpace(text, e), "("))
      return { index: s, length: e - s };
    s = e - 1;
  }
  return null;
};

/** `\b(?:false|null|true)\b` (i flag) */
const boolean = wholeWordsI(["false", "null", "true"]);

const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/** `\d+` at `i`: the end (`i` when there is none). */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `(?:[eE][+-]?\d+)?` at `i`: the end with the exponent, or -1 without one. */
function exponentEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c !== 0x65 && c !== 0x45) return -1;
  let k = i + 1;
  const sign = at(text, k);
  if (sign === 0x2b || sign === 0x2d) k++;
  const d = digitsEnd(text, k);
  return d > k ? d : -1;
}

/**
 * `\b(?:0x[\da-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b`. The closing `\b` decides: the
 * regex backs off the exponent, then the fraction, and a run of digits can't end inside itself
 * (`1.5x` and `1.5e5x` are `1`; `1e5x`, `0x1g` and `0X1` are none).
 */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (!isDigit(c) || !isBoundary(text, s)) {
      s = wordEnd(text, s + 1) - 1;
      continue;
    }
    if (c === 0x30 && at(text, s + 1) === 0x78) {
      let e = s + 2;
      while (e < text.length && isHex(text.charCodeAt(e))) e++;
      if (e > s + 2 && !isWord(at(text, e))) return { index: s, length: e - s };
    }
    const d = digitsEnd(text, s + 1);
    const ends: number[] = [];
    if (is(text, d, ".") && isDigit(at(text, d + 1))) {
      const f = digitsEnd(text, d + 2);
      const x = exponentEnd(text, f);
      if (x >= 0) ends.push(x);
      ends.push(f);
    }
    const x = exponentEnd(text, d);
    if (x >= 0) ends.push(x);
    ends.push(d);
    for (const e of ends) if (!isWord(at(text, e))) return { index: s, length: e - s };
    s = wordEnd(text, s + 1) - 1;
  }
  return null;
};

/** `:|<--?|--?>?|<>|=~?|[<>]=?|[+*\/%^|]|\.\.\.?` at `s`: the length, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  switch (c) {
    case COLON:
      return 1;
    case 0x3c: // <
      if (n === 0x2d) return at(text, s + 2) === 0x2d ? 3 : 2;
      return n === 0x3e || n === 0x3d ? 2 : 1;
    case 0x2d: {
      // -
      let k = s + 1;
      if (at(text, k) === 0x2d) k++;
      if (at(text, k) === 0x3e) k++;
      return k - s;
    }
    case 0x3d: // =
      return n === 0x7e ? 2 : 1;
    case 0x3e: // >
      return n === 0x3d ? 2 : 1;
    case 0x2b:
    case 0x2a:
    case 0x2f:
    case 0x25:
    case 0x5e:
    case 0x7c:
      return 1;
    case 0x2e: // .
      if (n !== 0x2e) return 0;
      return at(text, s + 2) === 0x2e ? 3 : 2;
    default:
      return 0;
  }
}

const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const length = operatorLength(text, s);
    if (length) return { index: s, length };
  }
  return null;
};

export const cypher: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  "class-name": { match: className, greedy: true },
  relationship: { match: relationship, greedy: true, alias: "property" },
  identifier: { match: identifier, greedy: true },
  variable: { match: variable },
  keyword: { match: keyword },
  function: { match: fn },
  boolean: { match: boolean },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("()[]{},;.") },
};

export const definition: LanguageDefinition = { prism: "cypher", grammar: cypher };
