// Go as Obsidian has it: prism-go.js, which extends clike (no other component changes it). Token
// types in Obsidian's order (`scripts/dump-grammar.ts go 3`): clike's comments, Go's `char`
// (inserted before `string`), Go's own string, keyword, boolean and number patterns, clike's
// function and punctuation, Go's operator, and `builtin` last. clike's `class-name` is deleted.
import { at, isDigit, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { words } from "../core/match";
import { memo, memoized, nextOccurrence } from "../core/textindex";
import { clikeMatchers } from "./clike";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const QUOTE = 0x22;
const APOSTROPHE = 0x27;

// ---------------------------------------------------------------------------------------- chars

/**
 * `'(?:\\.|[^'\\\r\n]){0,10}'` at `q` (a `'`): the end, or -1. A unit never starts with `'` (an
 * escaped one is inside `\\.`), so giving back units can't put a `'` next: the first unescaped `'`
 * within ten units closes it, and nothing else does. A backslash before a line terminator (or the
 * end) fails it, as does a CR or LF.
 */
function charEnd(text: string, q: number): number {
  const n = text.length;
  let k = q + 1;
  for (let units = 0; ; units++) {
    if (k >= n) return -1;
    const c = text.charCodeAt(k);
    if (c === APOSTROPHE) return k + 1;
    if (units === 10) return -1;
    if (c === BACKSLASH) {
      if (k + 1 >= n || isLineTerminator(text.charCodeAt(k + 1))) return -1;
      k += 2;
    } else if (c === 0x0a || c === 0x0d) {
      return -1;
    } else {
      k++;
    }
  }
}

/** The char pattern (greedy): the first `'` that starts one. */
const char: Matcher = (text, from) => {
  for (let q = text.indexOf("'", from); q >= 0; q = text.indexOf("'", q + 1)) {
    const end = charEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

// -------------------------------------------------------------------------------------- strings

/**
 * `"(?:\\.|[^"\\\r\n])*"` at `q` (a `"`): the end, or -1. A unit never starts with `"`, so the
 * first unescaped `"` closes it. A backslash takes any character but a line terminator (U+2028
 * too: `.`); a CR or LF, or a backslash before a line terminator or the end, fails it. Where the
 * body from a position ends doesn't depend on where the string started: memoized.
 */
function quotedEnd(text: string, q: number): number {
  return memoized(memo(text, "go-string"), q + 1, (k) => {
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

/**
 * `(^|[^\\])"(?:\\.|[^"\\\r\n])*"|`[^`]*`` (greedy, lookbehind). The regex tries both
 * alternatives at each start `i`: first a `"` string at `i` (`^`, only at 0) or at `i + 1` (after
 * a character that isn't a backslash), then a raw string at `i`. So a `"` string whose quote is at
 * `q` is tried at start `q - 1` (or 0), before a raw string at `q - 1`: in `` `"a"` `` the
 * `"a"` wins. A raw string has no lookbehind group: its token starts at the backtick.
 */
const string: Matcher = (text, from) => {
  // the first raw string: a backtick with another one after it (no later one: none after it)
  let raw = -1;
  let rawEnd = -1;
  // by lookup: this pattern is greedy, searched again after every match, and a `"` or backtick
  // that doesn't occur would otherwise be searched for to the end of the text each time
  const b = nextOccurrence(text, "`", from);
  if (b >= 0) {
    const close = nextOccurrence(text, "`", b + 1);
    if (close >= 0) {
      raw = b;
      rawEnd = close + 1;
    }
  }
  // a `"` string tried at a start up to `raw` (its quote at `raw + 1` at most) comes first
  const last = raw < 0 ? text.length : raw + 1;
  for (
    let q = nextOccurrence(text, '"', from === 0 ? 0 : from + 1);
    q >= 0 && q <= last;
    q = nextOccurrence(text, '"', q + 1)
  ) {
    if (q === 0) {
      const end = quotedEnd(text, 0);
      if (end >= 0) return { index: 0, length: end };
      continue;
    }
    if (text.charCodeAt(q - 1) === BACKSLASH) continue;
    const end = quotedEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return raw < 0 ? null : { index: raw, length: rawEnd - raw };
};

// -------------------------------------------------------------------------------------- numbers

/** `[a-f\d_]` with the `i` flag (ASCII only without `u`). */
function isHexOrUnderscore(c: number): boolean {
  return isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66) || c === 0x5f;
}

/** `[\d_]` */
function isDigitOrUnderscore(c: number): boolean {
  return isDigit(c) || c === 0x5f;
}

/** Whether `c` is the ASCII letter `lower` in either case (`lower` is lower case). */
function isLetter(c: number, lower: number): boolean {
  return c === lower || c === lower - 0x20;
}

/** The end of the run of characters `accept` takes from `i`. */
function runEnd(text: string, i: number, accept: (c: number) => boolean): number {
  while (i < text.length && accept(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `i?(?!\w)` (`i` flag) at `k`: the end, or -1. Giving back the `i` leaves a word character next.
 */
function imaginaryEnd(text: string, k: number): number {
  const c = at(text, k);
  if (isLetter(c, 0x69) && !isWord(at(text, k + 1))) return k + 1;
  return isWord(c) ? -1 : k;
}

/**
 * `\b0(?:b[01_]+|o[0-7_]+)i?\b` (`i` flag) at the word start `s`: the end, or -1. Every character
 * it takes is a word character, so the final `\b` needs a non-word character after the run (and
 * the `i`, if any): giving any back leaves a word character next.
 */
function binaryOctalEnd(text: string, s: number): number {
  if (text.charCodeAt(s) !== 0x30) return -1;
  const x = at(text, s + 1);
  let k: number;
  if (isLetter(x, 0x62)) k = runEnd(text, s + 2, (c) => c === 0x30 || c === 0x31 || c === 0x5f);
  else if (isLetter(x, 0x6f))
    k = runEnd(text, s + 2, (c) => (c >= 0x30 && c <= 0x37) || c === 0x5f);
  else return -1;
  if (k === s + 2) return -1;
  return imaginaryEnd(text, k);
}

/**
 * `(?:p[+-]?\d+(?:_\d+)*)?i?(?!\w)` (`i` flag) at `k`: the end, or -1. A `p` is a word character
 * and every part of the exponent ends before one when given back, so with a `p` next only the
 * whole exponent can be followed by `i?(?!\w)`.
 */
function hexTailEnd(text: string, k: number): number {
  if (!isLetter(at(text, k), 0x70)) return imaginaryEnd(text, k);
  let e = k + 1;
  const sign = at(text, e);
  if (sign === 0x2b || sign === 0x2d) e++;
  if (!isDigit(at(text, e))) return -1;
  e = runEnd(text, e, isDigit);
  while (at(text, e) === 0x5f && isDigit(at(text, e + 1))) e = runEnd(text, e + 1, isDigit);
  return imaginaryEnd(text, e);
}

/**
 * `\b0x(?:[a-f\d_]+(?:\.[a-f\d_]*)?|\.[a-f\d_]+)(?:p[+-]?\d+(?:_\d+)*)?i?(?!\w)` (`i` flag) at the
 * word start `s`: the end, or -1. Giving back hex digits leaves a word character next, which
 * nothing after can take, so the only fallback is dropping a fraction: `0x1.g` is `0x1` (the `.`
 * satisfies `(?!\w)`).
 */
function hexEnd(text: string, s: number): number {
  if (text.charCodeAt(s) !== 0x30 || !isLetter(at(text, s + 1), 0x78)) return -1;
  const k = s + 2;
  if (isHexOrUnderscore(at(text, k))) {
    const r = runEnd(text, k + 1, isHexOrUnderscore);
    if (at(text, r) !== 0x2e) return hexTailEnd(text, r);
    const end = hexTailEnd(text, runEnd(text, r + 1, isHexOrUnderscore));
    return end >= 0 ? end : r;
  }
  if (at(text, k) === 0x2e && isHexOrUnderscore(at(text, k + 1)))
    return hexTailEnd(text, runEnd(text, k + 2, isHexOrUnderscore));
  return -1;
}

/**
 * `(?:e[+-]?[\d_]+)?i?(?!\w)` (`i` flag) at `k`: the end, or -1. As with the hex exponent, an `e`
 * next leaves only the whole exponent.
 */
function decimalTailEnd(text: string, k: number): number {
  if (!isLetter(at(text, k), 0x65)) return imaginaryEnd(text, k);
  let e = k + 1;
  const sign = at(text, e);
  if (sign === 0x2b || sign === 0x2d) e++;
  if (!isDigitOrUnderscore(at(text, e))) return -1;
  return imaginaryEnd(text, runEnd(text, e + 1, isDigitOrUnderscore));
}

/**
 * The first alternative of `number[2]` at the word start `s` (a digit): `\d[\d_]*(?:\.[\d_]*)?`
 * and the tail. Giving back digits leaves a word character next; dropping the fraction leaves the
 * `.`, which `(?!\w)` accepts: `1.e` is `1`.
 */
function decimalEnd(text: string, s: number): number {
  const r = runEnd(text, s + 1, isDigitOrUnderscore);
  if (at(text, r) !== 0x2e) return decimalTailEnd(text, r);
  const end = decimalTailEnd(text, runEnd(text, r + 1, isDigitOrUnderscore));
  return end >= 0 ? end : r;
}

/** A number pattern that starts at a word start: `end(text, s)` gives its end, or -1. */
function atWordStart(end: (text: string, s: number) => number): Matcher {
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      const c = text.charCodeAt(i);
      if (!isWord(c)) continue;
      // a word: only its start is a `\b` before a word character
      if (isDigit(c) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
        const e = end(text, i);
        if (e >= 0) return { index: i, length: e - i };
      }
      while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
    }
    return null;
  };
}

/**
 * `(?:\b\d[\d_]*(?:\.[\d_]*)?|\B\.\d[\d_]*)(?:e[+-]?[\d_]+)?i?(?!\w)` (`i` flag): at a word start
 * that is a digit, or at a `.` with no word character before it (`\B`) and a digit after.
 */
const decimal: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (isWord(c)) {
      if (isDigit(c) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
        const e = decimalEnd(text, i);
        if (e >= 0) return { index: i, length: e - i };
      }
      while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
      continue;
    }
    if (c === 0x2e && isDigit(at(text, i + 1)) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      const e = decimalTailEnd(text, runEnd(text, i + 2, isDigitOrUnderscore));
      if (e >= 0) return { index: i, length: e - i };
    }
  }
  return null;
};

// ----------------------------------------------------------------------------------- operators

/**
 * `[*\/%^!=]=?|\+[=+]?|-[=-]?|\|[=|]?|&(?:=|&|\^=?)?|>(?:>=?|=)?|<(?:<=?|=|-)?|:=|\.\.\.` at
 * `i`: the length, or 0.
 */
function operatorLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const next = at(text, i + 1);
  switch (c) {
    case 0x2a: // *
    case 0x2f: // /
    case 0x25: // %
    case 0x5e: // ^
    case 0x21: // !
    case 0x3d: // =
      return next === 0x3d ? 2 : 1;
    case 0x2b: // +
    case 0x2d: // -
    case 0x7c: // |
      return next === 0x3d || next === c ? 2 : 1;
    case 0x26: // &
      if (next === 0x3d || next === 0x26) return 2;
      if (next === 0x5e) return at(text, i + 2) === 0x3d ? 3 : 2;
      return 1;
    case 0x3e: // >
      if (next === 0x3e) return at(text, i + 2) === 0x3d ? 3 : 2;
      return next === 0x3d ? 2 : 1;
    case 0x3c: // <
      if (next === 0x3c) return at(text, i + 2) === 0x3d ? 3 : 2;
      return next === 0x3d || next === 0x2d ? 2 : 1;
    case 0x3a: // :
      return next === 0x3d ? 2 : 0;
    case 0x2e: // .
      return next === 0x2e && at(text, i + 2) === 0x2e ? 3 : 0;
    default:
      return 0;
  }
}

const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const length = operatorLength(text, i);
    if (length > 0) return { index: i, length } satisfies Match;
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

const KEYWORDS = [
  "break",
  "case",
  "chan",
  "const",
  "continue",
  "default",
  "defer",
  "else",
  "fallthrough",
  "for",
  "func",
  // go(?:to)?: the longer one first
  "goto",
  "go",
  "if",
  "import",
  "interface",
  "map",
  "package",
  "range",
  "return",
  "select",
  "struct",
  "switch",
  "type",
  "var",
];

const BUILTINS = [
  "append",
  "bool",
  "byte",
  "cap",
  "close",
  "complex",
  "complex64",
  "complex128",
  "copy",
  "delete",
  "error",
  "float32",
  "float64",
  // u?int(?:8|16|32|64)?
  "uint8",
  "uint16",
  "uint32",
  "uint64",
  "uint",
  "int8",
  "int16",
  "int32",
  "int64",
  "int",
  "imag",
  "len",
  "make",
  "new",
  "panic",
  "print",
  "println",
  "real",
  "recover",
  "rune",
  "string",
  "uintptr",
];

/** Go's matchers. */
export const goMatchers = {
  char,
  string,
  keyword: words(KEYWORDS),
  boolean: words(["_", "false", "iota", "nil", "true"]),
  binaryOctal: atWordStart(binaryOctalEnd),
  hex: atWordStart(hexEnd),
  decimal,
  operator,
  builtin: words(BUILTINS),
};

const c = clikeMatchers;
const g = goMatchers;

export const go: Grammar = {
  comment: [
    { match: c.blockComment, greedy: true },
    { match: c.lineComment, greedy: true },
  ],
  char: { match: g.char, greedy: true },
  string: { match: g.string, greedy: true },
  keyword: { match: g.keyword },
  boolean: { match: g.boolean },
  function: { match: c.function },
  number: [{ match: g.binaryOctal }, { match: g.hex }, { match: g.decimal }],
  operator: { match: g.operator },
  punctuation: { match: c.punctuation },
  builtin: { match: g.builtin },
};

export const definition: LanguageDefinition = { prism: "go", grammar: go };
