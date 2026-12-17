// SuperCollider (sclang) as Obsidian has it: prism-supercollider.js (no other component changes
// it, no hook). Token types in Obsidian's order.
import { at, isBoundary, isDigit, isLineTerminator, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** `\w+` / `\w*` at `i`: the end. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** The first word start (a `\w` with no `\w` before it) at or after `i`, or -1. */
function nextWordStart(text: string, i: number): number {
  // a word that began before `i`: its rest is no word start
  if (i > 0 && isWord(at(text, i - 1))) i = wordEnd(text, i);
  for (const n = text.length; i < n; i++) if (isWord(text.charCodeAt(i))) return i;
  return -1;
}

/** The earlier of two positions from searches that give -1 for none. */
const first = (a: number, b: number) => (a < 0 ? b : b < 0 ? a : Math.min(a, b));

/**
 * The body of `/\*(?:[^*\/]|\*(?!\/)|\/(?!\*)|\/\*(?:[^*]|\*(?!\/))*\*\/)*\*\/` from `k` (after
 * the opening `/*`): the end of the comment, or -1. A `/*` inside opens one nested comment that
 * ends at its first `*\/`; the outer one then needs its own. Every character takes exactly one
 * alternative, so there is no backtracking: the first of `*\/` (the end) and `/*` (a nested
 * comment, which must close) decides each step.
 */
function blockEnd(text: string, k: number): number {
  return memoized(memo(text, "supercollider-block"), k, (p) => {
    const close = nextOccurrence(text, "*/", p);
    if (close < 0) return { done: -1 };
    const open = nextOccurrence(text, "/*", p);
    if (open < 0 || close < open) return { done: close + 2 };
    const inner = nextOccurrence(text, "*/", open + 2);
    return inner < 0 ? { done: -1 } : inner + 2;
  });
}

/** `\/\/.*|\/\*(?:…)*\*\/`: a line comment, or a block comment with one level of nesting. */
const comment: Matcher = (text, from) => {
  const next = (q: number) => first(nextOccurrence(text, "//", q), nextOccurrence(text, "/*", q));
  for (let q = next(from); q >= 0; q = next(q + 1)) {
    if (text.charCodeAt(q + 1) === 0x2f) return { index: q, length: nextLineEnd(text, q + 2) - q };
    const end = blockEnd(text, q + 2);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/**
 * `(?:[^Q\\]|\\[\s\S])*Q` from `k` (after the opening quote): the end after the closing quote,
 * or -1. A backslash takes the next character, whatever it is; nothing else stops the body, and
 * giving characters back can't reach another closing quote, so the scan has one result.
 */
function quotedEnd(text: string, k: number, q: string, name: string): number {
  // a step per backslash: the next quote closes unless a backslash comes first
  return memoized(memo(text, name), k, (p) => {
    const close = nextOccurrence(text, q, p);
    if (close < 0) return { done: -1 };
    const b = nextOccurrence(text, "\\", p);
    if (b < 0 || close < b) return { done: close + 1 };
    return b + 2 > text.length ? { done: -1 } : b + 2;
  });
}

/**
 * Whether the quote at `q` may open the lookbehind form `(^|[^\\])Q` of a match searched from
 * `from`: at the start of the text (`^`, when the search starts there), or after a character
 * other than a backslash that the search reaches.
 */
const opens = (text: string, q: number, from: number) =>
  q === 0 ? from === 0 : q - 1 >= from && text.charCodeAt(q - 1) !== 0x5c;

/** The match of a quoted text at `q` (its lookbehind character not included), or null. */
function quotedAt(text: string, q: number, quote: string, name: string): Match | null {
  const end = quotedEnd(text, q + 1, quote, name);
  return end < 0 ? null : { index: q, length: end - q };
}

/** `(^|[^\\])"(?:[^"\\]|\\[\s\S])*"` */
const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    if (!opens(text, q, from)) continue;
    const m = quotedAt(text, q, '"', "supercollider-string");
    if (m) return m;
  }
  return null;
};

/** `\$(?:[^\\\r\n]|\\.)` */
const char: Matcher = (text, from) => {
  for (let d = nextOccurrence(text, "$", from); d >= 0; d = nextOccurrence(text, "$", d + 1)) {
    if (d + 1 >= text.length) return null;
    const c = text.charCodeAt(d + 1);
    if (c === 0x5c) {
      if (d + 2 < text.length && !isLineTerminator(text.charCodeAt(d + 2)))
        return { index: d, length: 3 };
    } else if (c !== 0x0a && c !== 0x0d) return { index: d, length: 2 };
  }
  return null;
};

/**
 * `(^|[^\\])'(?:[^'\\]|\\[\s\S])*'|\\\w+`: a quoted symbol or a backslash symbol, whichever
 * starts first (a quoted one starts at its lookbehind character, one before its quote; at the
 * same start the quoted one comes first, but a backslash there can't be its lookbehind).
 */
const symbol: Matcher = (text, from) => {
  let q = nextOccurrence(text, "'", from);
  let b = nextOccurrence(text, "\\", from);
  while (q >= 0 || b >= 0) {
    // the quote's match starts one before it (or at 0)
    const qs = q < 0 ? Infinity : q === 0 ? 0 : q - 1;
    if (b < 0 || qs <= b) {
      if (opens(text, q, from)) {
        const m = quotedAt(text, q, "'", "supercollider-symbol");
        if (m) return m;
      }
      q = nextOccurrence(text, "'", q + 1);
    } else {
      const e = wordEnd(text, b + 1);
      if (e > b + 1) return { index: b, length: e - b };
      b = nextOccurrence(text, "\\", b + 1);
    }
  }
  return null;
};

/** `\b[a-z_]\w*(?=\s*:)`: a word that starts in lower case and comes before a `:`. */
const label: Matcher = (text, from) => {
  for (let s = nextWordStart(text, from); s >= 0; s = nextWordStart(text, s + 1)) {
    const c = text.charCodeAt(s);
    const e = wordEnd(text, s);
    // a shorter `\w*` is followed by a word character, which neither `\s` nor `:` is
    if ((c === 0x5f || (c >= 0x61 && c <= 0x7a)) && at(text, skipSpace(text, e)) === 0x3a)
      return { index: s, length: e - s };
  }
  return null;
};

/** `\d+` / `\d*` at `i`: the end. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `[0-9a-zA-Z]` */
const isAlnum = (c: number) => isWord(c) && c !== 0x5f;

function alnumEnd(text: string, i: number): number {
  while (i < text.length && isAlnum(text.charCodeAt(i))) i++;
  return i;
}

const isHex = (c: number) => isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);

/**
 * `\d+(?:\.\d+)?(?:[eE][+-]?\d+)?(?:pi)?\b` at `s` (digits there): the end, or -1. Each `\d+`
 * is taken whole (a shorter run leaves a digit, which no later part nor `\b` accepts), so the
 * choices are the optional parts, each tried taken first, in the regex's backtracking order.
 */
function decimalEnd(text: string, s: number): number {
  const d = digitsEnd(text, s);
  const fraction = at(text, d) === 0x2e && isDigit(at(text, d + 1)) ? digitsEnd(text, d + 2) : -1;
  for (const p of fraction >= 0 ? [fraction, d] : [d]) {
    const e = at(text, p);
    let exponent = -1;
    if (e === 0x65 || e === 0x45) {
      let k = p + 1;
      const sign = at(text, k);
      if (sign === 0x2b || sign === 0x2d) k++;
      if (isDigit(at(text, k))) exponent = digitsEnd(text, k);
    }
    for (const r of exponent >= 0 ? [exponent, p] : [p]) {
      if (text.startsWith("pi", r) && isBoundary(text, r + 2)) return r + 2;
      if (isBoundary(text, r)) return r;
    }
  }
  return -1;
}

/**
 * `\b(?:inf|pi|0x[0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?(?:pi)?|\d+r[0-9a-zA-Z]+(?:\.[0-9a-zA-Z]+)?|\d+[sb]{1,4}\d*)\b`
 * at the word start `s`: the end, or -1. The alternatives in order; every run in them is taken
 * whole (a shorter one leaves a character of the run, which the rest refuses).
 */
function numberEnd(text: string, s: number): number {
  const c = text.charCodeAt(s);
  if (c === 0x69) return text.startsWith("inf", s) && isBoundary(text, s + 3) ? s + 3 : -1;
  if (c === 0x70) return text.startsWith("pi", s) && isBoundary(text, s + 2) ? s + 2 : -1;
  if (!isDigit(c)) return -1;
  if (c === 0x30 && at(text, s + 1) === 0x78 && isHex(at(text, s + 2))) {
    let e = s + 3;
    while (e < text.length && isHex(text.charCodeAt(e))) e++;
    if (isBoundary(text, e)) return e;
  }
  const decimal = decimalEnd(text, s);
  if (decimal >= 0) return decimal;
  const d = digitsEnd(text, s);
  const k = at(text, d);
  if (k === 0x72 && isAlnum(at(text, d + 1))) {
    // `r` and a radix number: `\.` and its digits, then `\b`; or `\b` after the integer part
    const a = alnumEnd(text, d + 2);
    if (at(text, a) === 0x2e && isAlnum(at(text, a + 1))) {
      const f = alnumEnd(text, a + 2);
      if (isBoundary(text, f)) return f;
    }
    if (isBoundary(text, a)) return a;
  }
  if (k === 0x73 || k === 0x62) {
    // `[sb]{1,4}`: as many as there are, up to four (fewer leaves an `s` or `b`), then `\d*`
    let e = d;
    while (e < d + 4 && (at(text, e) === 0x73 || at(text, e) === 0x62)) e++;
    e = digitsEnd(text, e);
    if (isBoundary(text, e)) return e;
  }
  return -1;
}

const number: Matcher = (text, from) => {
  for (let s = nextWordStart(text, from); s >= 0; s = nextWordStart(text, s + 1)) {
    const e = numberEnd(text, s);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

/** `\b[A-Z]\w*\b`: a word that starts in upper case, whole. */
const className: Matcher = (text, from) => {
  for (let s = nextWordStart(text, from); s >= 0; s = nextWordStart(text, s + 1)) {
    const c = text.charCodeAt(s);
    if (c >= 0x41 && c <= 0x5a) return { index: s, length: wordEnd(text, s) - s };
  }
  return null;
};

/** The operator regex's alternatives at `s`, in order: the length, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  switch (c) {
    case 0x2e: // `\.{2,3}`
      return n === 0x2e ? (at(text, s + 2) === 0x2e ? 3 : 2) : 0;
    case 0x23: // `#(?![[{])`
      return n === 0x5b || n === 0x7b ? 0 : 1;
    case 0x26: // `&&`, `&`
      return n === 0x26 ? 2 : 1;
    case 0x21: // `!==?`, `!\?`, `!`
      if (n === 0x3d) return at(text, s + 2) === 0x3d ? 3 : 2;
      return n === 0x3f ? 2 : 1;
    case 0x3d: // `===?`, `=>`, `=`
      if (n === 0x3d) return at(text, s + 2) === 0x3d ? 3 : 2;
      return n === 0x3e ? 2 : 1;
    case 0x2b: {
      // `\+>>`, `\+{1,3}`
      if (n === 0x3e && at(text, s + 2) === 0x3e) return 3;
      if (n !== 0x2b) return 1;
      return at(text, s + 2) === 0x2b ? 3 : 2;
    }
    case 0x2d: // `-[->]`, `-`
      return n === 0x2d || n === 0x3e ? 2 : 1;
    case 0x3e: // `>>`, `>`
      return n === 0x3e ? 2 : 1;
    case 0x3f: // `\?\?`, `?`
      return n === 0x3f ? 2 : 1;
    case 0x40: // `@\|?@`, `@`
      if (n === 0x40) return 2;
      return n === 0x7c && at(text, s + 2) === 0x40 ? 3 : 1;
    case 0x7c: {
      // `\|(?:@|[!=]=)?\|`, `|`
      if (n === 0x40 && at(text, s + 2) === 0x7c) return 3;
      if ((n === 0x21 || n === 0x3d) && at(text, s + 2) === 0x3d && at(text, s + 3) === 0x7c)
        return 4;
      return n === 0x7c ? 2 : 1;
    }
    case 0x3c: {
      // `<[!=>]`, `<{2,3}\*?`, `<`
      if (n === 0x21 || n === 0x3d || n === 0x3e) return 2;
      if (n !== 0x3c) return 1;
      const e = at(text, s + 2) === 0x3c ? s + 3 : s + 2;
      return (at(text, e) === 0x2a ? e + 1 : e) - s;
    }
    case 0x2a: // `\*{1,2}`
      return n === 0x2a ? 2 : 1;
    case 0x25: // `%`
    case 0x2f: // `/`
    case 0x60: // `` ` ``
      return 1;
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

/** `[{}()[\].:,;]|#[[{]` */
const PUNCTUATION = new Uint8Array(128);
for (const ch of "{}()[].:,;") PUNCTUATION[ch.charCodeAt(0)] = 1;

const punctuation: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c < 128 && PUNCTUATION[c]) return { index: s, length: 1 };
    if (c === 0x23) {
      const n = at(text, s + 1);
      if (n === 0x5b || n === 0x7b) return { index: s, length: 2 };
    }
  }
  return null;
};

export const supercollider: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true },
  char: { match: char, greedy: true },
  symbol: { match: symbol, greedy: true },
  keyword: { match: words(["_", "arg", "classvar", "const", "nil", "var", "while"]) },
  boolean: { match: words(["false", "true"]) },
  label: { match: label, alias: "property" },
  number: { match: number },
  "class-name": { match: className },
  operator: { match: operator },
  punctuation: { match: punctuation },
};

export const definition: LanguageDefinition = { prism: "supercollider", grammar: supercollider };
