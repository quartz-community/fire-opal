// jq as Obsidian has it: prism-jq.js (no other component changes it, no hook). Token types in
// Obsidian's order: `comment`, `property` (a string before `:`, greedy), `string` (greedy), both
// with `interpolation` inside (`\(…)`, whose `content` is jq again), `function`, `variable`,
// `property-literal` (alias `property`), `keyword`, `boolean`, `number`, `operator` (two: the
// pipe, alias `pipe`, and the rest), `c-style-function` (alias `function`), `punctuation`, `dot`
// (alias `important`).
//
// A string's body and an interpolation's body are deterministic loops (each character has one
// way through, and the regex has nothing to give back that a later `"` or `)` could use), so
// where a body stops doesn't depend on where it started: the scans are memoized on the text.
import { at, isBoundary, isDigit, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const QUOTE = 0x22; // "
const BACKSLASH = 0x5c;
const OPEN = 0x28; // (
const CLOSE = 0x29; // )
const COLON = 0x3a;
const CR = 0x0d;
const LF = 0x0a;
const DOT = 0x2e;

/** `[a-z_]` (i flag: only ASCII letters fold onto each other without `u`) */
const isNameStart = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;

/** The end of the `\w*` that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the `\d*` that starts at `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

// ---------------------------------------------------------------------------------------------
// Strings and interpolations

/**
 * `(?:[^()]|\([^()]*\))*` from `k`: where it stops (at a `)`, at a `(` without a `)` before the
 * next parenthesis, or at the end). One way through: a `)` is only ever taken by a group.
 */
function interpolationBodyEnd(text: string, k: number): number {
  return memoized(memo(text, "jq-interpolation"), k, (p) => {
    if (p >= text.length) return { done: p };
    const c = text.charCodeAt(p);
    if (c === CLOSE) return { done: p };
    if (c !== OPEN) return p + 1;
    // `\([^()]*\)`
    let q = p + 1;
    while (q < text.length) {
      const d = text.charCodeAt(q);
      if (d === OPEN || d === CLOSE) break;
      q++;
    }
    return at(text, q) === CLOSE ? q + 1 : { done: p };
  });
}

/** `\\\((?:[^()]|\([^()]*\))*\)` at `p` (a `\`): the end, or -1. */
function interpolationEnd(text: string, p: number): number {
  if (at(text, p) !== BACKSLASH || at(text, p + 1) !== OPEN) return -1;
  const e = interpolationBodyEnd(text, p + 2);
  return at(text, e) === CLOSE ? e + 1 : -1;
}

/**
 * `(?:[^"\r\n\\]|\\[^\r\n(]|\\\((?:[^()]|\([^()]*\))*\))*` from `k` (after an opening quote):
 * where it stops. The alternatives start differently, and a body given back ends before a `\`
 * or a character other than `"`, so the string closes where the loop stops or nowhere.
 */
function stringBodyEnd(text: string, k: number): number {
  return memoized(memo(text, "jq-string"), k, (p) => {
    if (p >= text.length) return { done: p };
    const c = text.charCodeAt(p);
    if (c === BACKSLASH) {
      const n = at(text, p + 1);
      if (n < 0 || n === CR || n === LF) return { done: p };
      if (n !== OPEN) return p + 2;
      const e = interpolationEnd(text, p);
      return e < 0 ? { done: p } : e;
    }
    if (c === QUOTE || c === CR || c === LF) return { done: p };
    return p + 1;
  });
}

/** `"BODY"` at `q` (a `"`): the end, or -1. */
function stringEnd(text: string, q: number): number {
  const e = stringBodyEnd(text, q + 1);
  return at(text, e) === QUOTE ? e + 1 : -1;
}

/** `(?=\s*:(?!:))` at `i` */
function colonFollows(text: string, i: number): boolean {
  const k = skipSpace(text, i);
  return at(text, k) === COLON && at(text, k + 1) !== COLON;
}

/** `(^|[^\\])"BODY"` and then `follows(end)`, leftmost. */
function quoted(follows?: (text: string, end: number) => boolean): Matcher {
  return (text, from) => {
    for (
      let q = nextOccurrence(text, '"', from === 0 ? 0 : from + 1);
      q >= 0;
      q = nextOccurrence(text, '"', q + 1)
    ) {
      if (q > 0 && text.charCodeAt(q - 1) === BACKSLASH) continue;
      const e = stringEnd(text, q);
      if (e >= 0 && (!follows || follows(text, e))) return { index: q, length: e - q };
    }
    return null;
  };
}

/**
 * `((?:^|[^\\])(?:\\{2})*)\\\((?:[^()]|\([^()]*\))*\)`: a `\(` after an even number of
 * backslashes, which follow the start of the text or another character; the lookbehind (that
 * character) has to be at `from` or later.
 */
const interpolation: Matcher = (text, from) => {
  for (let p = text.indexOf("\\(", from); p >= 0; p = text.indexOf("\\(", p + 1)) {
    // the backslashes before this one: an even number, after a character at `from` or later
    let r = p;
    while (r > 0 && text.charCodeAt(r - 1) === BACKSLASH) r--;
    if ((p - r) % 2 !== 0) continue;
    if (r === 0 ? from !== 0 : r - 1 < from) continue;
    const e = interpolationEnd(text, p);
    if (e >= 0) return { index: p, length: e - p };
  }
  return null;
};

/** `^(\\\()[\s\S]+(?=\)$)` */
const content: Matcher = (text, from) =>
  from === 0 && text.startsWith("\\(") && text.length >= 4 && text.endsWith(")")
    ? { index: 2, length: text.length - 3 }
    : null;

/** `^\\\(|\)$` */
const interpolationPunctuation: Matcher = (text, from) => {
  if (from === 0 && text.startsWith("\\(")) return { index: 0, length: 2 };
  const last = text.length - 1;
  return last >= from && text.charCodeAt(last) === CLOSE ? { index: last, length: 1 } : null;
};

// ---------------------------------------------------------------------------------------------
// The rest

/** `#.*` */
const comment: Matcher = (text, from) => {
  const s = text.indexOf("#", from);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 1) - s };
};

/** `d`, `e`, `f` in either case (i flag). */
const lower = (c: number) => c | 0x20;

/** `(\bdef\s+)[a-z_]\w+` (i flag) */
const fn: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    // a word: only its start can be a boundary
    if (
      lower(c) === 0x64 &&
      isBoundary(text, i) &&
      lower(at(text, i + 1)) === 0x65 &&
      lower(at(text, i + 2)) === 0x66 &&
      isSpace(at(text, i + 3))
    ) {
      const s = skipSpace(text, i + 4);
      if (isNameStart(at(text, s)) && isWord(at(text, s + 1)))
        return { index: s, length: wordEnd(text, s + 2) - s };
    }
    i = wordEnd(text, i + 1) - 1;
  }
  return null;
};

/** `\B\$\w+` */
const variable: Matcher = (text, from) => {
  for (let q = text.indexOf("$", from); q >= 0; q = text.indexOf("$", q + 1)) {
    if (isWord(at(text, q - 1))) continue;
    const e = wordEnd(text, q + 1);
    if (e > q + 1) return { index: q, length: e - q };
  }
  return null;
};

/** `\b[a-z_]\w*(?=X)` (i flag): a whole word (giving back leaves a word character before X). */
function nameBefore(follows: (text: string, end: number) => boolean): Matcher {
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      const c = text.charCodeAt(i);
      if (!isWord(c)) continue;
      const e = wordEnd(text, i + 1);
      if (isNameStart(c) && isBoundary(text, i) && follows(text, e))
        return { index: i, length: e - i };
      i = e - 1;
    }
    return null;
  };
}

/** `(?=\s*\()` */
const parenFollows = (text: string, i: number) => at(text, skipSpace(text, i)) === OPEN;

/** `(?:[eE][+-]?\d+)?\b` after `\d+` ending at `f` (`\b\d+` at a digit before): the end, or -1. */
function numberTail(text: string, f: number): number {
  const c = at(text, f);
  if (c === 0x65 || c === 0x45) {
    let k = f + 1;
    const s = at(text, k);
    if (s === 0x2b || s === 0x2d) k++;
    const g = digitsEnd(text, k);
    if (g > k && !isWord(at(text, g))) return g;
  }
  return isWord(c) ? -1 : f;
}

/** `\b\d+(?:[eE][+-]?\d+)?\b` at `p`: the end, or -1. */
function numberAt(text: string, p: number): number {
  if (!isDigit(at(text, p)) || !isBoundary(text, p)) return -1;
  return numberTail(text, digitsEnd(text, p + 1));
}

/** `(?:\b\d+\.|\B\.)?\b\d+(?:[eE][+-]?\d+)?\b` */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (isDigit(c)) {
      if (!isBoundary(text, s)) continue;
      const e = digitsEnd(text, s + 1);
      // `\b\d+\.` first, then no prefix
      if (at(text, e) === DOT) {
        const f = numberAt(text, e + 1);
        if (f >= 0) return { index: s, length: f - s };
      }
      const f = numberTail(text, e);
      if (f >= 0) return { index: s, length: f - s };
    } else if (c === DOT && !isWord(at(text, s - 1))) {
      // `\B\.`: no word character before it
      const f = numberAt(text, s + 1);
      if (f >= 0) return { index: s, length: f - s };
    }
  }
  return null;
};

/** `\|=?` */
const pipe: Matcher = (text, from) => {
  const s = text.indexOf("|", from);
  return s < 0 ? null : { index: s, length: at(text, s + 1) === 0x3d ? 2 : 1 };
};

/** The characters a symbol operator starts with. */
const OPERATOR_START = new Uint8Array(128);
for (const c of ".!=<>?/-+*%") OPERATOR_START[c.charCodeAt(0)] = 1;

/**
 * The symbol alternatives of `\.\.|[!=<>]?=|\?\/\/|\/\/=?|[-+*\/%]=?|[<>?]` at `s`, in the
 * regex's order: the length, or 0.
 */
function symbolLength(text: string, c: number, s: number): number {
  const n = at(text, s + 1);
  switch (c) {
    case 0x2e: // .
      return n === DOT ? 2 : 0;
    case 0x21: // !
      return n === 0x3d ? 2 : 0;
    case 0x3d: // =
      return n === 0x3d ? 2 : 1;
    case 0x3c: // <
    case 0x3e: // >
      return n === 0x3d ? 2 : 1;
    case 0x3f: // ?
      return n === 0x2f && at(text, s + 2) === 0x2f ? 3 : 1;
    case 0x2f: // /
      if (n === 0x2f) return at(text, s + 2) === 0x3d ? 3 : 2;
      return n === 0x3d ? 2 : 1;
    default: // - + * %
      return n === 0x3d ? 2 : 1;
  }
}

/** `\.\.|[!=<>]?=|\?\/\/|\/\/=?|[-+*\/%]=?|[<>?]|\b(?:and|not|or)\b` */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c < 128 && OPERATOR_START[c]) {
      const length = symbolLength(text, c, s);
      if (length) return { index: s, length };
    } else if (isWord(c)) {
      // a word: an operator word at its start, or none in it
      const e = wordEnd(text, s + 1);
      if (e - s <= 3 && isBoundary(text, s)) {
        const w = text.slice(s, e);
        if (w === "and" || w === "not" || w === "or") return { index: s, length: e - s };
      }
      s = e - 1;
    }
  }
  return null;
};

/** `::|[()\[\]{},:;]|\.(?=\s*[\[\w$])` */
const punctuation: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    switch (text.charCodeAt(s)) {
      case COLON:
        return { index: s, length: at(text, s + 1) === COLON ? 2 : 1 };
      case OPEN:
      case CLOSE:
      case 0x5b: // [
      case 0x5d: // ]
      case 0x7b: // {
      case 0x7d: // }
      case 0x2c: // ,
      case 0x3b: // ;
        return { index: s, length: 1 };
      case DOT: {
        const d = at(text, skipSpace(text, s + 1));
        if (d === 0x5b || d === 0x24 || (d >= 0 && isWord(d))) return { index: s, length: 1 };
        break;
      }
    }
  }
  return null;
};

/** `\.` */
const dot: Matcher = (text, from) => {
  const s = text.indexOf(".", from);
  return s < 0 ? null : { index: s, length: 1 };
};

const contentPattern: Pattern = { match: content };

const stringInterpolation: Grammar = {
  interpolation: {
    match: interpolation,
    inside: {
      content: contentPattern,
      punctuation: { match: interpolationPunctuation },
    },
  },
};

export const jq: Grammar = {
  comment: { match: comment },
  property: { match: quoted(colonFollows), greedy: true, inside: stringInterpolation },
  string: { match: quoted(), greedy: true, inside: stringInterpolation },
  function: { match: fn },
  variable: { match: variable },
  "property-literal": { match: nameBefore(colonFollows), alias: "property" },
  keyword: {
    match: words([
      "as",
      "break",
      "catch",
      "def",
      "elif",
      "else",
      "end",
      "foreach",
      "if",
      "import",
      "include",
      "label",
      "module",
      "modulemeta",
      "null",
      "reduce",
      "then",
      "try",
      "while",
    ]),
  },
  boolean: { match: words(["false", "true"]) },
  number: { match: number },
  operator: [{ match: pipe, alias: "pipe" }, { match: operator }],
  "c-style-function": { match: nameBefore(parenFollows), alias: "function" },
  punctuation: { match: punctuation },
  dot: { match: dot, alias: "important" },
};

// `\(…)` holds jq again
contentPattern.inside = jq;

export const definition: LanguageDefinition = { prism: "jq", grammar: jq };
