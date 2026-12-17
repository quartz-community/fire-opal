// Odin as Obsidian has it: prism-odin.js (no other component changes it, no hook). Token types in
// Obsidian's order (`scripts/dump-grammar.ts odin 3`): three greedy comments, a greedy `char`, two
// greedy strings, then `directive`, `number`, `discard`, `procedure-definition`, `keyword`,
// `procedure-name`, `boolean`, `constant-parameter-sign`, `undefined`, `arrow`, `operator`,
// `punctuation`.
import { at, isBoundary, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { literal, oneOf, words } from "../core/match";
import { memo, memoized, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const QUOTE = 0x22;
const APOSTROPHE = 0x27;

/** `[\dA-Fa-f]` */
function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
}

// ------------------------------------------------------------------------------------- comments

/**
 * `\/\*(?:[^/*]|\/(?!\*)|\*(?!\/)|\/\*(?:\*(?!\/)|[^*])*(?:\*\/|$))*(?:\*\/|$)` (greedy, no m
 * flag: `$` is the end of the text). Every `/*` starts a match: the loop's units are told apart by
 * their first two characters, and each one's first choice succeeds (a nested `/*` runs to its
 * `*\/` or to the end of the text, where `$` holds). So the comment ends at the first `*\/` that
 * isn't a nested comment's, or at the end of the text; a nested comment ends at its first `*\/`
 * (one level only: a `/*` inside it is text).
 */
const blockComment: Matcher = (text, from) => {
  const q = nextOccurrence(text, "/*", from);
  if (q < 0) return null;
  // The outer loop's end from a position doesn't depend on where the comment started: memoized
  // (a `//` swallowing the start of a comment that runs to the end of the text makes Prism try
  // the next `/*` again, which runs to the end again, one nested comment at a time).
  const end = memoized(memo(text, "odin-block"), q + 2, (k) => {
    const close = nextOccurrence(text, "*/", k);
    const open = nextOccurrence(text, "/*", k);
    if (close < 0 && open < 0) return { done: text.length };
    if (close >= 0 && (open < 0 || close < open)) return { done: close + 2 };
    const inner = nextOccurrence(text, "*/", open + 2);
    return inner < 0 ? { done: text.length } : inner + 2;
  });
  return { index: q, length: end - q };
};

/** The end of `[^\n\r]*` from `i` (U+2028 and U+2029 are in it). */
function crlfEnd(text: string, i: number): number {
  // by lookup: Prism's greedy search finds a `//` inside each later comment token, skips it and
  // searches again, so every one of them is scanned to the line's end (quadratic in Prism)
  const lf = nextOccurrence(text, "\n", i);
  const cr = nextOccurrence(text, "\r", i);
  if (lf < 0) return cr < 0 ? text.length : cr;
  return cr < 0 ? lf : Math.min(lf, cr);
}

/** `X[^\n\r]*` for an opener X (greedy). */
function lineComment(opener: string): Matcher {
  return (text, from) => {
    const q = nextOccurrence(text, opener, from);
    if (q < 0) return null;
    return { index: q, length: crlfEnd(text, q + opener.length) - q };
  };
}

// ---------------------------------------------------------------------------------------- chars

/**
 * `'(?:\\(?:.|[0Uux][0-9A-Fa-f]{1,6})|[^\n\r'\\])'` at `q` (a `'`): the end, or -1. One unit: a
 * backslash and any character but a line terminator, then the `'`; failing that (backtracking
 * into the alternation), `0`, `U`, `u` or `x` and one to six hex digits: `{1,6}` gives back only
 * hex digits, so only the longest run can have the `'` after it. Or a character that isn't a CR,
 * LF, `'` or backslash (U+2028 is one).
 */
function charEnd(text: string, q: number): number {
  const c = at(text, q + 1);
  if (c === BACKSLASH) {
    const e = at(text, q + 2);
    if (e < 0) return -1;
    if (!isLineTerminator(e) && at(text, q + 3) === APOSTROPHE) return q + 4;
    if (e === 0x30 || e === 0x55 || e === 0x75 || e === 0x78) {
      let k = q + 3;
      while (k < q + 9 && isHex(at(text, k))) k++;
      if (k > q + 3 && at(text, k) === APOSTROPHE) return k + 1;
    }
    return -1;
  }
  if (c < 0 || c === 0x0a || c === 0x0d || c === APOSTROPHE) return -1;
  return at(text, q + 2) === APOSTROPHE ? q + 3 : -1;
}

/** The char pattern (greedy): the first `'` that starts one. */
const char: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "'", from); q >= 0; q = nextOccurrence(text, "'", q + 1)) {
    const end = charEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/**
 * `\\(?:["'\\abefnrtv]|0[0-7]{2}|U[\dA-Fa-f]{6}|u[\dA-Fa-f]{4}|x[\dA-Fa-f]{2})` at `s` (a
 * backslash): the length, or 0.
 */
function escapeLength(text: string, s: number): number {
  const c = at(text, s + 1);
  if (c < 0) return 0;
  if (c < 128 && `"'\\abefnrtv`.includes(String.fromCharCode(c))) return 2;
  const run = (n: number, ok: (d: number) => boolean) => {
    for (let k = 0; k < n; k++) if (!ok(at(text, s + 2 + k))) return 0;
    return n + 2;
  };
  if (c === 0x30) return run(2, (d) => d >= 0x30 && d <= 0x37);
  if (c === 0x55) return run(6, isHex);
  if (c === 0x75) return run(4, isHex);
  if (c === 0x78) return run(2, isHex);
  return 0;
}

const symbol: Matcher = (text, from) => {
  for (let s = text.indexOf("\\", from); s >= 0; s = text.indexOf("\\", s + 1)) {
    const length = escapeLength(text, s);
    if (length) return { index: s, length };
  }
  return null;
};

/** Prism's `{ symbol: escapes }` (two objects in Prism, alike). */
const escapes = (): Grammar => ({ symbol: { match: symbol } });

// -------------------------------------------------------------------------------------- strings

/** `` `[^`]*` `` (greedy): a backtick and the next one. */
const rawString: Matcher = (text, from) => {
  const b = nextOccurrence(text, "`", from);
  if (b < 0) return null;
  const close = nextOccurrence(text, "`", b + 1);
  return close < 0 ? null : { index: b, length: close + 1 - b };
};

/**
 * `"(?:\\.|[^\n\r"\\])*"` at `q` (a `"`): the end, or -1. A unit never starts with `"`, so the
 * first unescaped `"` closes it; a CR or LF fails it, as does a backslash before a line terminator
 * (U+2028 too: `.`) or the end. Where the body from a position ends doesn't depend on where the
 * string started: memoized.
 */
function quotedEnd(text: string, q: number): number {
  return memoized(memo(text, "odin-string"), q + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === QUOTE) return { done: k + 1 };
    if (c === BACKSLASH) {
      if (k + 1 >= text.length || isLineTerminator(text.charCodeAt(k + 1))) return { done: -1 };
      return k + 2;
    }
    return c === 0x0a || c === 0x0d ? { done: -1 } : k + 1;
  });
}

const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    const end = quotedEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

// ------------------------------------------------------------------------------------ directive

/** `#\w+` */
const directive: Matcher = (text, from) => {
  for (let s = text.indexOf("#", from); s >= 0; s = text.indexOf("#", s + 1)) {
    let e = s + 1;
    while (e < text.length && isWord(text.charCodeAt(e))) e++;
    if (e > s + 1) return { index: s, length: e - s };
  }
  return null;
};

// -------------------------------------------------------------------------------------- numbers

/** The end of the `\d*` from `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `\b0(?:b[01_]+|d[\d_]+|h_*(?:(?:(?:[\dA-Fa-f]_*){8}){1,2}|(?:[\dA-Fa-f]_*){4})|o[0-7_]+|
 * x[\dA-F_a-f]+|z[\dAB_ab]+)\b` at `s` (a `0` after a non-word): the end, or -1. Every class is
 * of word characters, so the `\b` holds only after the whole run (a shorter one has a word
 * character on both sides). After `h`, giving back an `_` puts an `_` next, which is neither a
 * hex digit nor a `\b`: the run's hex digits must number 16, 8 or 4.
 */
function prefixedEnd(text: string, s: number): number {
  const p = at(text, s + 1);
  let ok: (c: number) => boolean;
  if (p === 0x62) ok = (c) => c === 0x30 || c === 0x31 || c === 0x5f;
  else if (p === 0x64) ok = (c) => isDigit(c) || c === 0x5f;
  else if (p === 0x6f) ok = (c) => (c >= 0x30 && c <= 0x37) || c === 0x5f;
  else if (p === 0x78) ok = (c) => isHex(c) || c === 0x5f;
  else if (p === 0x7a)
    ok = (c) => isDigit(c) || c === 0x41 || c === 0x42 || c === 0x61 || c === 0x62 || c === 0x5f;
  else if (p === 0x68) {
    let k = s + 2;
    let hex = 0;
    for (; k < text.length; k++) {
      const c = text.charCodeAt(k);
      if (isHex(c)) hex++;
      else if (c !== 0x5f) break;
    }
    return (hex === 4 || hex === 8 || hex === 16) && !isWord(at(text, k)) ? k : -1;
  } else return -1;
  let k = s + 2;
  while (k < text.length && ok(text.charCodeAt(k))) k++;
  return k > s + 2 && !isWord(at(text, k)) ? k : -1;
}

/** `[ijk]?(?!\w)` at `t`: the end, or -1. */
function suffixEnd(text: string, t: number): number {
  const c = at(text, t);
  if ((c === 0x69 || c === 0x6a || c === 0x6b) && !isWord(at(text, t + 1))) return t + 1;
  return isWord(c) ? -1 : t;
}

/**
 * `(?:[Ee][+-]?\d*)?[ijk]?(?!\w)` at `r`: the end, or -1. Giving back digits leaves a digit next
 * (a word character); giving back a sign leaves the sign next, where `(?!\w)` holds: `1e+x` is
 * `1e`. Without the exponent, an `E` is next: no match.
 */
function tailEnd(text: string, r: number): number {
  const c = at(text, r);
  if (c !== 0x45 && c !== 0x65) return suffixEnd(text, r);
  const a = r + 1;
  const sign = at(text, a) === 0x2b || at(text, a) === 0x2d;
  const end = suffixEnd(text, digitsEnd(text, sign ? a + 1 : a));
  if (end >= 0) return end;
  return sign ? a : -1;
}

/**
 * `(?:\b\d+(?:\.(?!\.)\d*)?|\B\.\d+)(?:[Ee][+-]?\d*)?[ijk]?(?!\w)` at `s`: the end, or -1. Giving
 * back integer or fraction digits leaves a digit next, which nothing after takes; without the
 * fraction, its `.` is next, where `(?!\w)` holds.
 */
function decimalEnd(text: string, s: number): number {
  const c = text.charCodeAt(s);
  if (isDigit(c)) {
    const p = digitsEnd(text, s + 1);
    if (at(text, p) === 0x2e && at(text, p + 1) !== 0x2e) {
      const end = tailEnd(text, digitsEnd(text, p + 1));
      if (end >= 0) return end;
    }
    return tailEnd(text, p);
  }
  // `\B\.\d+`
  const r = digitsEnd(text, s + 1);
  return r > s + 1 ? tailEnd(text, r) : -1;
}

const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (isDigit(c)) {
      if (!isWord(at(text, s - 1))) {
        if (c === 0x30) {
          const end = prefixedEnd(text, s);
          if (end >= 0) return { index: s, length: end - s };
        }
        const end = decimalEnd(text, s);
        if (end >= 0) return { index: s, length: end - s };
      }
    } else if (c === 0x2e) {
      if (!isWord(at(text, s - 1))) {
        const end = decimalEnd(text, s);
        if (end >= 0) return { index: s, length: end - s };
      }
      continue;
    } else if (!isWord(c)) continue;
    // inside a word: no `\b` (and no `\B\.`) until it ends
    while (s + 1 < text.length && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

// ---------------------------------------------------------------------------------------- names

/** `\b_\b` */
const discard: Matcher = (text, from) => {
  for (let s = text.indexOf("_", from); s >= 0; s = text.indexOf("_", s + 1)) {
    if (!isWord(at(text, s - 1)) && !isWord(at(text, s + 1))) return { index: s, length: 1 };
  }
  return null;
};

/** The end of `[ \t]*` from `i`. */
function blanksEnd(text: string, i: number): number {
  for (;;) {
    const c = at(text, i);
    if (c !== 0x20 && c !== 0x09) return i;
    i++;
  }
}

/** The end of `\s*` from `i`. */
function spacesEnd(text: string, i: number): number {
  while (i < text.length && isSpace(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `\b\w+(?=X)`: a whole word (giving back word characters leaves one next, which `X` can't start
 * with here) where `follows(end)` holds.
 */
function wordBefore(follows: (text: string, end: number) => boolean): Matcher {
  return (text, from) => {
    for (let s = from; s < text.length; s++) {
      if (!isWord(text.charCodeAt(s))) continue;
      let e = s + 1;
      while (e < text.length && isWord(text.charCodeAt(e))) e++;
      if (isBoundary(text, s) && follows(text, e)) return { index: s, length: e - s };
      s = e;
    }
    return null;
  };
}

/** `(?=[ \t]*(?::\s*){2}proc\b)`: `\s*` gives back only spaces, which `:` and `p` aren't. */
const procedureDefinition = wordBefore((text, e) => {
  let k = blanksEnd(text, e);
  for (let n = 0; n < 2; n++) {
    if (at(text, k) !== 0x3a) return false;
    k = spacesEnd(text, k + 1);
  }
  return text.startsWith("proc", k) && !isWord(at(text, k + 4));
});

/** `(?=[ \t]*\()` */
const procedureName = wordBefore((text, e) => at(text, blanksEnd(text, e)) === 0x28);

// ------------------------------------------------------------------------------------ operators

/** `\+\+|--|\.\.[<=]?|(?:&~|[-!*+/=~]|[%&<>|]{1,2})=?|[?^]` at `s`: the length, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  if ((c === 0x2b || c === 0x2d) && n === c) return 2;
  if (c === 0x2e) {
    if (n !== 0x2e) return 0;
    const m = at(text, s + 2);
    return m === 0x3c || m === 0x3d ? 3 : 2;
  }
  if (c === 0x3f || c === 0x5e) return 1;
  let length: number;
  if (c === 0x26 && n === 0x7e) length = 2;
  else if (c < 128 && "-!*+/=~".includes(String.fromCharCode(c))) length = 1;
  else if (c < 128 && "%&<>|".includes(String.fromCharCode(c)))
    length = n >= 0 && n < 128 && "%&<>|".includes(String.fromCharCode(n)) ? 2 : 1;
  else return 0;
  return at(text, s + length) === 0x3d ? length + 1 : length;
}

const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const length = operatorLength(text, s);
    if (length) return { index: s, length } satisfies Match;
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

const KEYWORDS = [
  "asm",
  "auto_cast",
  "bit_set",
  "break",
  "case",
  "cast",
  "context",
  "continue",
  "defer",
  "distinct",
  "do",
  "dynamic",
  "else",
  "enum",
  "fallthrough",
  "for",
  "foreign",
  "if",
  "import",
  "in",
  "map",
  "matrix",
  "not_in",
  "or_else",
  "or_return",
  "package",
  "proc",
  "return",
  "struct",
  "switch",
  "transmute",
  "typeid",
  "union",
  "using",
  "when",
  "where",
];

export const odin: Grammar = {
  comment: [
    { match: blockComment, greedy: true },
    { match: lineComment("#!"), greedy: true },
    { match: lineComment("//"), greedy: true },
  ],
  char: { match: char, greedy: true, inside: escapes() },
  string: [
    { match: rawString, greedy: true },
    { match: string, greedy: true, inside: escapes() },
  ],
  directive: { match: directive, alias: "property" },
  number: { match: number },
  discard: { match: discard, alias: "keyword" },
  "procedure-definition": { match: procedureDefinition, alias: "function" },
  keyword: { match: words(KEYWORDS) },
  "procedure-name": { match: procedureName, alias: "function" },
  boolean: { match: words(["false", "nil", "true"]) },
  "constant-parameter-sign": { match: literal("$"), alias: "important" },
  undefined: { match: literal("---"), alias: "operator" },
  arrow: { match: literal("->"), alias: "punctuation" },
  operator: { match: operator },
  punctuation: { match: oneOf("(),.:;@[]{}") },
};

export const definition: LanguageDefinition = { prism: "odin", grammar: odin };
