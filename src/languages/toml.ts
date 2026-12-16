// TOML as Obsidian has it: prism-toml.js (no other component changes it, no hook). Token types in
// Obsidian's order.
//
// `table` and `key` share KEY = `(?:[\w-]+|'[^'\n\r]*'|"(?:\\.|[^\\"\r\n])*")` and the chain
// `KEY(?:\s*\.\s*KEY)*` followed by a lookahead (`(?=\s*\])`, `(?=\s*=)`). None of the regex's
// backtracking choices helps there: every shorter end of a KEY or of the chain is followed by a
// word character, `-`, a quote's body or `\s*\.`, where the lookahead fails, and every `\s*` given
// back leaves a space where a KEY, `[` or `.` would have to be. So the chain is the longest one,
// and the lookahead is tested at its end only.
import { at, isBoundary, isDigit, isLineStart, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const code = (text: string, i: number) => (i >= 0 && i < text.length ? text.charCodeAt(i) : -1);

const QUOTE = 0x22; // "
const APOS = 0x27; // '
const BACKSLASH = 0x5c;

/** `\r` or `\n` (the one-line strings' bodies take U+2028 and U+2029). */
const isCrLf = (c: number) => c === 0x0a || c === 0x0d;

/** `.`: anything but a line terminator. */
const isDot = (c: number) => c !== 0x0a && c !== 0x0d && c !== 0x2028 && c !== 0x2029;

/** The end of the `\s*` that starts at `i`. */
function skipSpace(text: string, i: number): number {
  while (i < text.length && isSpace(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the `[\t ]*` that starts at `i`. */
function skipBlank(text: string, i: number): number {
  for (;;) {
    const c = code(text, i);
    if (c !== 0x20 && c !== 0x09) return i;
    i++;
  }
}

/** `'[^'\n\r]*'` at `i` (a `'`): the end, or -1. */
function singleEnd(text: string, i: number): number {
  return memoized(memo(text, "toml-single"), i + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === APOS) return { done: k + 1 };
    return isCrLf(c) ? { done: -1 } : k + 1;
  });
}

/** `"(?:\\.|[^\\"\r\n])*"` at `i` (a `"`): the end, or -1. */
function doubleEnd(text: string, i: number): number {
  return memoized(memo(text, "toml-double"), i + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === QUOTE) return { done: k + 1 };
    if (c === BACKSLASH)
      return k + 1 < text.length && isDot(text.charCodeAt(k + 1)) ? k + 2 : { done: -1 };
    return isCrLf(c) ? { done: -1 } : k + 1;
  });
}

/** `"""(?:\\[\s\S]|[^\\])*?"""` at `i` (a `"""`): the end, or -1. */
function tripleDoubleEnd(text: string, i: number): number {
  return memoized(memo(text, "toml-triple-double"), i + 3, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === QUOTE && text.startsWith('"""', k)) return { done: k + 3 };
    if (c === BACKSLASH) return k + 1 < text.length ? k + 2 : { done: -1 };
    return k + 1;
  });
}

/** `[\w-]` */
const isKeyChar = (c: number) => c === 0x2d || isWord(c);

/** KEY at `k`: the end, or -1. */
function keyEnd(text: string, k: number): number {
  const c = code(text, k);
  if (c === APOS) return singleEnd(text, k);
  if (c === QUOTE) return doubleEnd(text, k);
  if (c < 0 || !isKeyChar(c)) return -1;
  let e = k + 1;
  while (e < text.length && isKeyChar(text.charCodeAt(e))) e++;
  return e;
}

/** `KEY(?:\s*\.\s*KEY)*` at `k` (where a KEY matches): the end of the longest chain. */
function chainEnd(text: string, k: number): number {
  return memoized(memo(text, "toml-chain"), k, (j) => {
    const e = keyEnd(text, j);
    const dot = skipSpace(text, e);
    if (code(text, dot) === 0x2e) {
      const next = skipSpace(text, dot + 1);
      if (keyEnd(text, next) >= 0) return next;
    }
    return { done: e };
  });
}

/** The chain at `k` if the character after it (and `\s*`) is `close`: its end, or -1. */
function chainBefore(text: string, k: number, close: number): number {
  if (keyEnd(text, k) < 0) return -1;
  const e = chainEnd(text, k);
  return code(text, skipSpace(text, e)) === close ? e : -1;
}

/** `#.*` */
const comment: Matcher = (text, from) => {
  const i = nextOccurrence(text, "#", from);
  return i < 0 ? null : { index: i, length: nextLineEnd(text, i + 1) - i };
};

/** The first line start (`^` with `m`) at `p` or after, or -1. */
function lineStartFrom(text: string, p: number): number {
  if (isLineStart(text, p)) return p;
  const end = nextLineEnd(text, p);
  return end < text.length ? end + 1 : -1;
}

/** `(^[\t ]*\[\s*(?:\[\s*)?)CHAIN(?=\s*\])` (m flag) */
const table: Matcher = (text, from) => {
  for (let p = lineStartFrom(text, from); p >= 0; p = lineStartFrom(text, p + 1)) {
    const q = skipBlank(text, p);
    if (code(text, q) !== 0x5b) continue;
    let k = skipSpace(text, q + 1);
    if (code(text, k) === 0x5b) k = skipSpace(text, k + 1);
    const e = chainBefore(text, k, 0x5d);
    if (e >= 0) return { index: k, length: e - k };
    if (p >= text.length) break;
  }
  return null;
};

/** `(^[\t ]*|[{,]\s*)CHAIN(?=\s*=)` (m flag) */
const key: Matcher = (text, from) => {
  for (let p = from; p <= text.length; p++) {
    if (isLineStart(text, p)) {
      const k = skipBlank(text, p);
      const e = chainBefore(text, k, 0x3d);
      if (e >= 0) return { index: k, length: e - k };
    }
    const c = code(text, p);
    if (c === 0x7b || c === 0x2c) {
      const k = skipSpace(text, p + 1);
      const e = chainBefore(text, k, 0x3d);
      if (e >= 0) return { index: k, length: e - k };
    }
  }
  return null;
};

/** The next `"` or `'` at `from` or after, or -1. */
function nextQuote(text: string, from: number): number {
  const d = nextOccurrence(text, '"', from);
  const s = nextOccurrence(text, "'", from);
  return d < 0 ? s : s < 0 ? d : Math.min(d, s);
}

/** `"""(?:\\[\s\S]|[^\\])*?"""|'''[\s\S]*?'''|'[^'\n\r]*'|"(?:\\.|[^\\"\r\n])*"` */
const string: Matcher = (text, from) => {
  for (let q = nextQuote(text, from); q >= 0; q = nextQuote(text, q + 1)) {
    let end: number;
    if (text.charCodeAt(q) === QUOTE) {
      end = text.startsWith('"""', q) ? tripleDoubleEnd(text, q) : -1;
      if (end < 0) end = doubleEnd(text, q);
    } else {
      if (text.startsWith("'''", q)) {
        const close = nextOccurrence(text, "'''", q + 3);
        end = close < 0 ? -1 : close + 3;
      } else end = -1;
      if (end < 0) end = singleEnd(text, q);
    }
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** Whether `n` digits start at `i`. */
function digits(text: string, i: number, n: number): boolean {
  if (i + n > text.length) return false;
  for (let k = i; k < i + n; k++) if (!isDigit(text.charCodeAt(k))) return false;
  return true;
}

/** The end of the `\d*` that starts at `i`. */
function skipDigits(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `\d{2}:\d{2}:\d{2}` at `i`: the end, or -1. */
function time(text: string, i: number): number {
  return digits(text, i, 2) &&
    code(text, i + 2) === 0x3a &&
    digits(text, i + 3, 2) &&
    code(text, i + 5) === 0x3a &&
    digits(text, i + 6, 2)
    ? i + 8
    : -1;
}

/** `(?:\.\d+)?` at `i`: the end of the fraction, or -1 without one. */
function fraction(text: string, i: number): number {
  return code(text, i) === 0x2e && isDigit(code(text, i + 1)) ? skipDigits(text, i + 2) : -1;
}

/** `(?:Z|[+-]\d{2}:\d{2})` at `i` (i flag): the end, or -1. */
function zone(text: string, i: number): number {
  const c = code(text, i);
  if (c === 0x5a || c === 0x7a) return i + 1;
  if (
    (c === 0x2b || c === 0x2d) &&
    digits(text, i + 1, 2) &&
    code(text, i + 3) === 0x3a &&
    digits(text, i + 4, 2)
  )
    return i + 6;
  return -1;
}

/**
 * `\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?\b` (i flag) at
 * `s`: the end, or -1. A shorter fraction is followed by a digit (no zone, no `\b`), so the
 * fraction is all of it or none; without it, the `.` after the seconds is a `\b`.
 */
function dateTime(text: string, s: number): number {
  if (
    !digits(text, s, 4) ||
    code(text, s + 4) !== 0x2d ||
    !digits(text, s + 5, 2) ||
    code(text, s + 7) !== 0x2d ||
    !digits(text, s + 8, 2)
  )
    return -1;
  const date = s + 10;
  const t = code(text, date);
  const seconds = t === 0x54 || t === 0x74 || (t >= 0 && isSpace(t)) ? time(text, date + 1) : -1;
  if (seconds >= 0) {
    const f = fraction(text, seconds);
    for (const end of f >= 0 ? [f, seconds] : [seconds]) {
      const z = zone(text, end);
      if (z >= 0 && isBoundary(text, z)) return z;
      if (isBoundary(text, end)) return end;
    }
  }
  return isBoundary(text, date) ? date : -1;
}

/** `\d{2}:\d{2}:\d{2}(?:\.\d+)?\b` at `s`: the end, or -1. */
function localTime(text: string, s: number): number {
  const seconds = time(text, s);
  if (seconds < 0) return -1;
  const f = fraction(text, seconds);
  if (f >= 0 && isBoundary(text, f)) return f;
  return isBoundary(text, seconds) ? seconds : -1;
}

/** `\b` + `core` at the start of a run of word characters that starts with a digit. */
function atDigitRuns(core: (text: string, s: number) => number): Matcher {
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      const c = text.charCodeAt(i);
      if (!isWord(c)) continue;
      if (isDigit(c) && !isWord(at(text, i - 1))) {
        const end = core(text, i);
        if (end >= 0) return { index: i, length: end - i };
      }
      // past the word: no `\b` inside it
      while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
    }
    return null;
  };
}

/** `\d+(?:_\d+)*` at `i` (a digit): the end. */
function digitGroups(text: string, i: number): number {
  let e = skipDigits(text, i);
  while (code(text, e) === 0x5f && isDigit(code(text, e + 1))) e = skipDigits(text, e + 1);
  return e;
}

/**
 * `\d+(?:_\d+)*(?:\.\d+(?:_\d+)*)?(?:[eE][+-]?\d+(?:_\d+)*)?\b` at `i` (a digit): the end, or -1.
 * Each part is all of it or none (a shorter one is followed by a word character); without the
 * fraction, the `.` after the integer is a `\b`.
 */
function decimal(text: string, i: number): number {
  const integer = digitGroups(text, i);
  const point = code(text, integer) === 0x2e && isDigit(code(text, integer + 1));
  const ends = point ? [digitGroups(text, integer + 1), integer] : [integer];
  for (const end of ends) {
    const e = code(text, end);
    if (e === 0x65 || e === 0x45) {
      let k = end + 1;
      const sign = code(text, k);
      if ((sign === 0x2b || sign === 0x2d) && isDigit(code(text, k + 1))) k++;
      if (isDigit(code(text, k))) {
        const x = digitGroups(text, k);
        if (!isWord(at(text, x))) return x;
      }
    }
    if (!isWord(at(text, end))) return end;
  }
  return -1;
}

const isHexClass = (c: number) =>
  isDigit(c) || (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
const isOctal = (c: number) => c >= 0x30 && c <= 0x37;
const isBinary = (c: number) => c === 0x30 || c === 0x31;

/** `0(?:x…|o…|b…)\b` at `i` (a `0`): the end, or -1. */
function based(text: string, i: number): number {
  const b = code(text, i + 1);
  const ok = b === 0x78 ? isHexClass : b === 0x6f ? isOctal : b === 0x62 ? isBinary : undefined;
  if (!ok || !ok(code(text, i + 2))) return -1;
  let e = i + 3;
  for (;;) {
    while (ok(code(text, e))) e++;
    if (code(text, e) === 0x5f && ok(code(text, e + 1))) e += 2;
    else break;
  }
  return isWord(at(text, e)) ? -1 : e;
}

/** `(?:inf|nan)\b` at `i`: the end, or -1. */
function special(text: string, i: number): number {
  return (text.startsWith("inf", i) || text.startsWith("nan", i)) && !isWord(at(text, i + 3))
    ? i + 3
    : -1;
}

/**
 * `(?:\b0(?:x…|o…|b…))\b|[-+]?\b\d+…\b|[-+]?\b(?:inf|nan)\b`: at a sign, the signed alternatives
 * (the `\b` after a sign always holds); at the start of a word, all three without a sign.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x2b || c === 0x2d) {
      const d = code(text, s + 1);
      const end = isDigit(d) ? decimal(text, s + 1) : -1;
      if (end >= 0) return { index: s, length: end - s };
      const sp = special(text, s + 1);
      if (sp >= 0) return { index: s, length: sp - s };
      continue;
    }
    if (!isWord(c)) continue;
    if (!isWord(at(text, s - 1))) {
      let end = c === 0x30 ? based(text, s) : -1;
      if (end < 0 && isDigit(c)) end = decimal(text, s);
      if (end < 0) end = special(text, s);
      if (end >= 0) return { index: s, length: end - s };
    }
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

export const toml: Grammar = {
  comment: { match: comment, greedy: true },
  table: { match: table, greedy: true, alias: "class-name" },
  key: { match: key, greedy: true, alias: "property" },
  string: { match: string, greedy: true },
  date: [
    { match: atDigitRuns(dateTime), alias: "number" },
    { match: atDigitRuns(localTime), alias: "number" },
  ],
  number: { match: number },
  boolean: { match: words(["false", "true"]) },
  punctuation: { match: oneOf(".,=[]{}") },
};

export const definition: LanguageDefinition = { prism: "toml", grammar: toml };
