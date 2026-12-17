// Bicep as Obsidian has it: prism-bicep.js (no other component changes it, no hook). Token
// types in Obsidian's order: `comment` (two, greedy), `property` (two, the second greedy),
// `string` (two, greedy), `interpolated-string` (greedy, with `interpolation` inside, whose
// `expression` is Bicep again), `datatype`, `boolean`, `keyword`, `decorator`, `function`,
// `number`, `operator`, `punctuation`.
//
// The string bodies are deterministic loops (each character has one way through), so where a
// body stops doesn't depend on where it started: the scans are memoized on the text.
import { at, isBoundary, isDigit, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const QUOTE = 0x27; // '
const BACKSLASH = 0x5c;
const DOLLAR = 0x24;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const COLON = 0x3a;
const CR = 0x0d;
const LF = 0x0a;
const TAB = 0x09;
const SPACE = 0x20;
const DOT = 0x2e;

/** `[ \t]` */
const isBlank = (c: number) => c === SPACE || c === TAB;
/** `[\r\n]` */
const isCrLf = (c: number) => c === CR || c === LF;
/** `[a-z_]` (i flag: only ASCII letters fold onto each other without `u`) */
const isNameStart = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;

/** The end of the `\w*` that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the `[ \t]*` that starts at `i`. */
function blanksEnd(text: string, i: number): number {
  while (i < text.length && isBlank(text.charCodeAt(i))) i++;
  return i;
}

/** `(?=[ \t]*X)` at `i` */
const followedBy = (text: string, i: number, c: number) => at(text, blanksEnd(text, i)) === c;

// ---------------------------------------------------------------------------------------------
// Comments

/** `(^|[^\\])\/\*[\s\S]*?(?:\*\/|$)`: up to the first `*\/`, or to the end of the text. */
const blockComment: Matcher = (text, from) => {
  for (
    let q = nextOccurrence(text, "/*", from === 0 ? 0 : from + 1);
    q >= 0;
    q = nextOccurrence(text, "/*", q + 1)
  ) {
    if (q > 0 && text.charCodeAt(q - 1) === BACKSLASH) continue;
    const close = nextBlockClose(text, q + 2);
    return { index: q, length: (close < 0 ? text.length : close + 2) - q };
  }
  return null;
};

/** `(^|[^\\:])\/\/.*` */
const lineComment: Matcher = (text, from) => {
  for (
    let q = nextOccurrence(text, "//", from === 0 ? 0 : from + 1);
    q >= 0;
    q = nextOccurrence(text, "//", q + 1)
  ) {
    if (q > 0) {
      const b = text.charCodeAt(q - 1);
      if (b === BACKSLASH || b === COLON) continue;
    }
    return { index: q, length: nextLineEnd(text, q + 2) - q };
  }
  return null;
};

// ---------------------------------------------------------------------------------------------
// Strings

/**
 * `(?:\\.|\$(?!\{)|[^'\\\r\n$])*` from `k` (after an opening quote): where it stops. Each
 * character has one way through the loop, and no position it passes is followed by a `'` it
 * didn't take, so the string closes there or nowhere.
 */
function plainBodyEnd(text: string, k: number): number {
  return memoized(memo(text, "bicep-string"), k, (p) => {
    if (p >= text.length) return { done: p };
    const c = text.charCodeAt(p);
    if (c === BACKSLASH) {
      return p + 1 < text.length && !isLineTerminator(text.charCodeAt(p + 1)) ? p + 2 : { done: p };
    }
    if (c === DOLLAR) return at(text, p + 1) === OPEN_BRACE ? { done: p } : p + 1;
    if (c === QUOTE || c === CR || c === LF) return { done: p };
    return p + 1;
  });
}

/** `\{[^{}\r\n]*\}` at `k` (a `{`): the end, or -1. */
function braceEnd(text: string, k: number): number {
  const stop = memoized(memo(text, "bicep-brace"), k + 1, (p) => {
    if (p >= text.length) return { done: p };
    const c = text.charCodeAt(p);
    return c === OPEN_BRACE || c === CLOSE_BRACE || c === CR || c === LF ? { done: p } : p + 1;
  });
  return at(text, stop) === CLOSE_BRACE ? stop + 1 : -1;
}

/** `(?:\\.|\$(?:(?!\{)|\{[^{}\r\n]*\})|[^'\\\r\n$])*` from `k`: where it stops (one way through). */
function interpolatedBodyEnd(text: string, k: number): number {
  return memoized(memo(text, "bicep-interpolated"), k, (p) => {
    if (p >= text.length) return { done: p };
    const c = text.charCodeAt(p);
    if (c === BACKSLASH) {
      return p + 1 < text.length && !isLineTerminator(text.charCodeAt(p + 1)) ? p + 2 : { done: p };
    }
    if (c === DOLLAR) {
      if (at(text, p + 1) !== OPEN_BRACE) return p + 1;
      const e = braceEnd(text, p + 1);
      return e < 0 ? { done: p } : e;
    }
    if (c === QUOTE || c === CR || c === LF) return { done: p };
    return p + 1;
  });
}

/** `'BODY'` at `q` (a `'`): the end, or -1. */
function quotedEnd(text: string, q: number, body: (text: string, k: number) => number): number {
  const e = body(text, q + 1);
  return at(text, e) === QUOTE ? e + 1 : -1;
}

/** `([\r\n][ \t]*)[a-z_]\w*(?=[ \t]*:)` (i flag) */
const nameProperty: Matcher = (text, from) => {
  // the line breaks by lookup, `\n` and `\r` merged in order
  let lf = nextOccurrence(text, "\n", from);
  let cr = nextOccurrence(text, "\r", from);
  while (lf >= 0 || cr >= 0) {
    let p: number;
    if (cr < 0 || (lf >= 0 && lf < cr)) {
      p = lf;
      lf = nextOccurrence(text, "\n", p + 1);
    } else {
      p = cr;
      cr = nextOccurrence(text, "\r", p + 1);
    }
    const s = blanksEnd(text, p + 1);
    if (s >= text.length || !isNameStart(text.charCodeAt(s))) continue;
    const e = wordEnd(text, s + 1);
    if (followedBy(text, e, COLON)) return { index: s, length: e - s };
  }
  return null;
};

/** `([\r\n][ \t]*)'(?:\\.|\$(?!\{)|[^'\\\r\n$])*'(?=[ \t]*:)` */
const quotedProperty: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "'", from); q >= 0; q = nextOccurrence(text, "'", q + 1)) {
    // the line break before the blanks before it: one per quote, in the quotes' order
    let p = q - 1;
    while (p >= from && isBlank(text.charCodeAt(p))) p--;
    if (p < from || !isCrLf(text.charCodeAt(p))) continue;
    const e = quotedEnd(text, q, plainBodyEnd);
    if (e >= 0 && followedBy(text, e, COLON)) return { index: q, length: e - q };
  }
  return null;
};

/** `'''[^'][\s\S]*?'''` */
const tripleString: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "'''", from); q >= 0; q = nextOccurrence(text, "'''", q + 1)) {
    if (q + 3 >= text.length || text.charCodeAt(q + 3) === QUOTE) continue;
    const close = nextOccurrence(text, "'''", q + 4);
    // no close after this one's start: none after a later one's either
    if (close < 0) return null;
    return { index: q, length: close + 3 - q };
  }
  return null;
};

/** `(^|[^\\'])'BODY'` */
function quoted(body: (text: string, k: number) => number): Matcher {
  return (text, from) => {
    for (
      let q = nextOccurrence(text, "'", from === 0 ? 0 : from + 1);
      q >= 0;
      q = nextOccurrence(text, "'", q + 1)
    ) {
      if (q > 0) {
        const b = text.charCodeAt(q - 1);
        if (b === BACKSLASH || b === QUOTE) continue;
      }
      const e = quotedEnd(text, q, body);
      if (e >= 0) return { index: q, length: e - q };
    }
    return null;
  };
}

/** `\$\{[^{}\r\n]*\}` */
const interpolation: Matcher = (text, from) => {
  for (let q = text.indexOf("${", from); q >= 0; q = text.indexOf("${", q + 1)) {
    const e = braceEnd(text, q + 1);
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

/** `(^\$\{)[\s\S]+(?=\}$)` */
const expression: Matcher = (text, from) =>
  from === 0 && text.startsWith("${") && text.length >= 4 && text.endsWith("}")
    ? { index: 2, length: text.length - 3 }
    : null;

/** `^\$\{|\}$` */
const interpolationPunctuation: Matcher = (text, from) => {
  if (from === 0 && text.startsWith("${")) return { index: 0, length: 2 };
  const last = text.length - 1;
  return last >= from && text.charCodeAt(last) === CLOSE_BRACE ? { index: last, length: 1 } : null;
};

/** `[\s\S]+` */
const rest: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

// ---------------------------------------------------------------------------------------------
// The rest

/** `(\b(?:output|param)\b[ \t]+\w+[ \t]+)\w+\b` */
const datatype: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    if (isBoundary(text, i) && (c === 0x6f || c === 0x70)) {
      const w = c === 0x6f ? "output" : "param";
      const k = i + w.length;
      if (text.startsWith(w, i) && isBlank(at(text, k))) {
        const s = blanksEnd(text, k);
        const e = wordEnd(text, s);
        if (e > s && isBlank(at(text, e))) {
          const t = blanksEnd(text, e);
          const u = wordEnd(text, t);
          if (u > t) return { index: t, length: u - t };
        }
      }
    }
    // past the word: no other start in it
    i = wordEnd(text, i + 1) - 1;
  }
  return null;
};

/** `@\w+\b` */
const decorator: Matcher = (text, from) => {
  for (let q = text.indexOf("@", from); q >= 0; q = text.indexOf("@", q + 1)) {
    const e = wordEnd(text, q + 1);
    if (e > q + 1) return { index: q, length: e - q };
  }
  return null;
};

/** `\b[a-z_]\w*(?=[ \t]*\()` (i flag) */
const fn: Matcher = (text, from) => {
  // from each `(` back over the blanks and the word before it: the words in the parentheses'
  // order. The word has to start at `from` or later (a `\b` inside a word is no start).
  for (let q = nextOccurrence(text, "(", from); q >= 0; q = nextOccurrence(text, "(", q + 1)) {
    let e = q;
    while (e > from && isBlank(text.charCodeAt(e - 1))) e--;
    let s = e;
    while (s > from && isWord(text.charCodeAt(s - 1))) s--;
    if (s === e || !isNameStart(text.charCodeAt(s)) || !isBoundary(text, s)) continue;
    return { index: s, length: e - s };
  }
  return null;
};

/** `\d+` from `i`: the end. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `(?:E[+-]?\d+)?` (i flag) at `i`: the end. */
function exponentEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c !== 0x45 && c !== 0x65) return i;
  let k = i + 1;
  const s = at(text, k);
  if (s === 0x2b || s === 0x2d) k++;
  const e = digitsEnd(text, k);
  return e > k ? e : i;
}

/** `(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:E[+-]?\d+)?` (i flag) */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (isDigit(c)) {
      if (!isBoundary(text, s)) continue;
      let e = digitsEnd(text, s + 1);
      if (at(text, e) === DOT) e = digitsEnd(text, e + 1);
      return { index: s, length: exponentEnd(text, e) - s };
    }
    // \B before a `.`: no word character before it either
    if (c === DOT && !isWord(at(text, s - 1)) && isDigit(at(text, s + 1))) {
      const e = digitsEnd(text, s + 2);
      return { index: s, length: exponentEnd(text, e) - s };
    }
  }
  return null;
};

/** The characters an operator starts with. */
const OPERATOR_START = new Uint8Array(128);
for (const c of "-+*=&|!<>/%^.?~:") OPERATOR_START[c.charCodeAt(0)] = 1;

/** The operator alternatives at `s` (an operator's first character), in the regex's order: the length, or 0. */
function operatorLength(text: string, c: number, s: number): number {
  const n = at(text, s + 1);
  const eq = (k: number) => (at(text, k) === 0x3d ? 1 : 0);
  switch (c) {
    case 0x2d: // -
    case 0x2b: // +
      return n === c ? 2 : 1 + eq(s + 1);
    case 0x2a: // *
    case 0x26: // &
    case 0x7c: // |
    case 0x3c: // <
      return n === c ? 2 + eq(s + 2) : 1 + eq(s + 1);
    case 0x3d: // =
      if (n === 0x3e) return 2;
      if (n === 0x3d && at(text, s + 2) === 0x3d) return 3;
      return 1 + eq(s + 1);
    case 0x21: // !
      if (n === 0x3d && at(text, s + 2) === 0x3d) return 3;
      return 1 + eq(s + 1);
    case 0x3e: // >
      if (n === 0x3e) {
        const k = at(text, s + 2) === 0x3e ? s + 3 : s + 2;
        return k - s + eq(k);
      }
      return 1 + eq(s + 1);
    case 0x2e: // .
      return n === DOT && at(text, s + 2) === DOT ? 3 : 0;
    case 0x3f: // ?
      if (n === 0x3f) return 2 + eq(s + 2);
      return n === DOT ? 2 : 1;
    case 0x2f: // /
    case 0x25: // %
    case 0x5e: // ^
      return 1 + eq(s + 1);
    default: // ~ :
      return 1;
  }
}

/** `--|\+\+|\*\*=?|=>|&&=?|\|\|=?|[!=]==|<<=?|>>>?=?|[-+*\/%&|^!=<>]=?|\.{3}|\?\?=?|\?\.?|[~:]` */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c >= 128 || !OPERATOR_START[c]) continue;
    const length = operatorLength(text, c, s);
    if (length) return { index: s, length };
  }
  return null;
};

const expressionPattern: Pattern = { match: expression };

export const bicep: Grammar = {
  comment: [
    { match: blockComment, greedy: true },
    { match: lineComment, greedy: true },
  ],
  property: [{ match: nameProperty }, { match: quotedProperty, greedy: true }],
  string: [
    { match: tripleString, greedy: true },
    { match: quoted(plainBodyEnd), greedy: true },
  ],
  "interpolated-string": {
    match: quoted(interpolatedBodyEnd),
    greedy: true,
    inside: {
      interpolation: {
        match: interpolation,
        inside: {
          expression: expressionPattern,
          punctuation: { match: interpolationPunctuation },
        },
      },
      string: { match: rest },
    },
  },
  datatype: { match: datatype, alias: "class-name" },
  boolean: { match: words(["false", "true"]) },
  keyword: {
    match: words([
      "existing",
      "for",
      "if",
      "in",
      "module",
      "null",
      "output",
      "param",
      "resource",
      "targetScope",
      "var",
    ]),
  },
  decorator: { match: decorator },
  function: { match: fn },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("{}[];(),.:") },
};

// `${…}` holds Bicep again
expressionPattern.inside = bicep;

export const definition: LanguageDefinition = { prism: "bicep", grammar: bicep };
