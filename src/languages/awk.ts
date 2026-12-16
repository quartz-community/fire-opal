// AWK as Obsidian has it: prism-awk.js (also `gawk`). No other component changes it and it has
// no hook; it requires no other language. Token types in Obsidian's order
// (`scripts/dump-grammar.ts awk 3`): the four greedy patterns (hashbang, comment, string, regex)
// first, then the rest, which run on the text between tokens.
import { at, isBoundary, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const QUOTE = 0x22;
const SLASH = 0x2f;

/** `^#!.*` (greedy, no `m`): only at the start of the text. */
const hashbang: Matcher = (text, from) => {
  if (from !== 0 || !text.startsWith("#!")) return null;
  return { index: 0, length: nextLineEnd(text, 2) };
};

/** `#.*` (greedy) */
const comment: Matcher = (text, from) => {
  const q = nextOccurrence(text, "#", from);
  return q < 0 ? null : { index: q, length: nextLineEnd(text, q + 1) - q };
};

/**
 * The body of a string or regex literal after its opener at `q`, up to its closing `close`:
 * `(?:[^\\Q\r\n]|\\.)*Q`. A unit never starts with the closer (an escaped one is inside `\\.`),
 * so giving units back can't put one next: the first unescaped closer ends it. A CR or LF, or a
 * backslash before a line terminator (U+2028 too: `.`) or the end, fails it. Where the body from
 * a position ends doesn't depend on where the literal started: memoized, one memo per closer.
 */
function bodyEnd(text: string, q: number, close: number, name: string): number {
  return memoized(memo(text, name), q + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === close) return { done: k + 1 };
    if (c === BACKSLASH) {
      if (k + 1 >= text.length || isLineTerminator(text.charCodeAt(k + 1))) return { done: -1 };
      return k + 2;
    }
    return c === 0x0a || c === 0x0d ? { done: -1 } : k + 1;
  });
}

/**
 * `(^|[^\\])"(?:[^\\"\r\n]|\\.)*"` (greedy, lookbehind): a `"` at the start of the text, or
 * after a character other than a backslash that is at `from` or later.
 */
const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    if (q === 0 ? from !== 0 : q - 1 < from || text.charCodeAt(q - 1) === BACKSLASH) continue;
    const end = bodyEnd(text, q, QUOTE, "awk-string");
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/**
 * `((?:^|[^\w\s)])\s*)\/(?:[^\/\\\r\n]|\\.)*\/` (greedy, lookbehind). Between the lookbehind's
 * character and the `/` there are only spaces (`\s`, line breaks and U+00A0 included), so a `/`
 * has one possible start: the last character before it that isn't a space (not a word character
 * nor `)`), or the start of the text when only spaces precede it. Starts grow with the slashes,
 * so the slashes in order give the matches in order (at the start of the text, `^` with the `/`
 * at 0 comes before a first character `/` followed by spaces and another `/`).
 */
const regex: Matcher = (text, from) => {
  for (let p = nextOccurrence(text, "/", from); p >= 0; p = nextOccurrence(text, "/", p + 1)) {
    let b = p - 1;
    while (b >= from && isSpace(text.charCodeAt(b))) b--;
    if (b < from) {
      // only spaces between `from` and the slash: `^` (the start of the text) or nothing
      if (from !== 0) continue;
    } else {
      const c = text.charCodeAt(b);
      if (isWord(c) || c === 0x29) continue;
    }
    const end = bodyEnd(text, p, SLASH, "awk-regex");
    if (end >= 0) return { index: p, length: end - p };
  }
  return null;
};

/** `\$\w+` */
const variable: Matcher = (text, from) => {
  for (let s = text.indexOf("$", from); s >= 0; s = text.indexOf("$", s + 1)) {
    let e = s + 1;
    while (e < text.length && isWord(text.charCodeAt(e))) e++;
    if (e > s + 1) return { index: s, length: e - s };
  }
  return null;
};

// in the regex's order (`printf?` tries `printf` first)
const KEYWORDS = [
  "BEGIN",
  "BEGINFILE",
  "END",
  "ENDFILE",
  "break",
  "case",
  "continue",
  "default",
  "delete",
  "do",
  "else",
  "exit",
  "for",
  "function",
  "getline",
  "if",
  "in",
  "next",
  "nextfile",
  "printf",
  "print",
  "return",
  "switch",
  "while",
];
const KEYWORDS_BY_FIRST: Array<string[] | undefined> = [];
for (const w of KEYWORDS) (KEYWORDS_BY_FIRST[w.charCodeAt(0)] ??= []).push(w);

/** `\b(?:BEGIN|…|while)\b|@(?:include|load)\b` */
const keyword: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x40) {
      for (const w of ["include", "load"]) {
        if (text.startsWith(w, i + 1) && !isWord(at(text, i + 1 + w.length)))
          return { index: i, length: w.length + 1 };
      }
      continue;
    }
    if (!isWord(c)) continue;
    // a word: only its start can be a boundary
    const candidates = c < 128 ? KEYWORDS_BY_FIRST[c] : undefined;
    if (candidates && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      for (const w of candidates) {
        if (text.startsWith(w, i) && isBoundary(text, i + w.length))
          return { index: i, length: w.length };
      }
    }
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

/** `[a-z_]` (i flag, no `u`: ASCII letters only) */
const isNameStart = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;

/**
 * `\b[a-z_]\w*(?=\s*\()` (i flag). `\w*` giving back leaves a word character next, which neither
 * `\s` nor `(` is: only the whole word can be a name.
 */
const fn: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    let e = i + 1;
    while (e < n && isWord(text.charCodeAt(e))) e++;
    if (isNameStart(c) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      let k = e;
      while (k < n && isSpace(text.charCodeAt(k))) k++;
      if (k < n && text.charCodeAt(k) === 0x28) return { index: i, length: e - i };
    }
    i = e - 1;
  }
  return null;
};

const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `(?:e[+-]?\d+)?` at `i` (lowercase `e` only): the end with it, or -1 without. */
function exponentEnd(text: string, i: number): number {
  if (at(text, i) !== 0x65) return -1;
  let k = i + 1;
  const s = at(text, k);
  if (s === 0x2b || s === 0x2d) k++;
  if (!isDigit(at(text, k))) return -1;
  return digitsEnd(text, k);
}

/**
 * `\b(?:\d+(?:\.\d+)?(?:e[+-]?\d+)?|0x[a-fA-F0-9]+)\b` at `s` (a digit after a non-word
 * character): the end, or -1. Shrinking any run of digits leaves a digit next, where `\b` fails,
 * so the choices are the optional parts: with the fraction (with, then without the exponent),
 * then without it (likewise); `1.5x` is `1`. Then the hex alternative.
 */
function numberEnd(text: string, s: number): number {
  const d = digitsEnd(text, s);
  const ok = (e: number) => !isWord(at(text, e));
  if (at(text, d) === 0x2e && isDigit(at(text, d + 1))) {
    const f = digitsEnd(text, d + 1);
    const ef = exponentEnd(text, f);
    if (ef >= 0 && ok(ef)) return ef;
    if (ok(f)) return f;
  }
  const ed = exponentEnd(text, d);
  if (ed >= 0 && ok(ed)) return ed;
  if (ok(d)) return d;
  if (text.charCodeAt(s) === 0x30 && at(text, s + 1) === 0x78 && isHex(at(text, s + 2))) {
    let e = s + 3;
    while (e < text.length && isHex(text.charCodeAt(e))) e++;
    if (ok(e)) return e;
  }
  return -1;
}

const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    if (isDigit(c) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      const e = numberEnd(text, i);
      if (e >= 0) return { index: i, length: e - i };
    }
    // no start inside a word
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

/**
 * `--|\+\+|!?~|>&|>>|<<|(?:\*\*|[<>!=+\-*\/%^])=?|&&|\|[|&]|[?:]` at `s`: the length, or 0.
 */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  const eq = n === 0x3d ? 1 : 0;
  switch (c) {
    case 0x2d: // -
      return n === 0x2d ? 2 : 1 + eq;
    case 0x2b: // +
      return n === 0x2b ? 2 : 1 + eq;
    case 0x21: // !
      return n === 0x7e ? 2 : 1 + eq;
    case 0x7e: // ~
      return 1;
    case 0x3e: // >
      return n === 0x26 || n === 0x3e ? 2 : 1 + eq;
    case 0x3c: // <
      return n === 0x3c ? 2 : 1 + eq;
    case 0x2a: // *
      if (n === 0x2a) return at(text, s + 2) === 0x3d ? 3 : 2;
      return 1 + eq;
    case 0x3d: // =
    case 0x2f: // /
    case 0x25: // %
    case 0x5e: // ^
      return 1 + eq;
    case 0x26: // &
      return n === 0x26 ? 2 : 0;
    case 0x7c: // |
      return n === 0x7c || n === 0x26 ? 2 : 0;
    case 0x3f: // ?
    case 0x3a: // :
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

export const awk: Grammar = {
  hashbang: { match: hashbang, greedy: true, alias: "comment" },
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true },
  regex: { match: regex, greedy: true },
  variable: { match: variable },
  keyword: { match: keyword },
  function: { match: fn },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("()[]{},;") },
};

export const definition: LanguageDefinition = { prism: "awk", grammar: awk };
