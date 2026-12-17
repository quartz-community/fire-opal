// LLVM IR as Obsidian has it: prism-llvm.js (no other component changes it, no hook). Token
// types in Obsidian's order. Only `string` is greedy, so the only rematches retry `comment`.
//
// Names (`variable`, `label`) are runs of units, each a character of `[-$.\w]` or an escape
// `\\[a-f\d]{2}` (the `i` flag without `u`: ASCII hex digits of either case). No unit starts with
// `:` or a prefix character, and the two kinds of unit can't overlap (`\` isn't in the class), so
// the greedy `+` takes the longest run and giving units back never helps what follows.
import { at, isBoundary, isDigit, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const COLON = 0x3a;
const DOT = 0x2e;

/** `[\dA-Fa-f]` (and `[a-f\d]` with the `i` flag, which folds ASCII only) */
const isHex = (c: number) =>
  (c >= 0x30 && c <= 0x39) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

/** `[-$.\w]` */
const isNameChar = (c: number) => c === 0x2d || c === 0x24 || c === DOT || isWord(c);

/** The length of the unit `(?:[-$.\w]|\\[a-f\d]{2})` at `i` (i flag), or 0. */
function unitAt(text: string, i: number): number {
  const c = at(text, i);
  if (c < 0) return 0;
  if (isNameChar(c)) return 1;
  if (c === BACKSLASH && isHex(at(text, i + 1)) && isHex(at(text, i + 2))) return 3;
  return 0;
}

/** The end of the longest run of units that starts at `i` (`i` if there is none). */
function unitsEnd(text: string, i: number): number {
  for (;;) {
    const n = unitAt(text, i);
    if (n === 0) return i;
    i += n;
  }
}

/** The end of the `\d*` that starts at `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `;.*` */
const comment: Matcher = (text, from) => {
  const s = nextOccurrence(text, ";", from);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 1) - s };
};

/** `"[^"]*"` (greedy) */
const string: Matcher = (text, from) => {
  const s = nextOccurrence(text, '"', from);
  if (s < 0) return null;
  const e = nextOccurrence(text, '"', s + 1);
  return e < 0 ? null : { index: s, length: e + 1 - s };
};

/** `[%@!#]` */
const isPrefix = (c: number) => c === 0x25 || c === 0x40 || c === 0x21 || c === 0x23;

/** `[%@!#](?:(?!\d)(?:[-$.\w]|\\[a-f\d]{2})+|\d+)` (i flag) */
const variable: Matcher = (text, from) => {
  for (let s = from; s < text.length - 1; s++) {
    if (!isPrefix(text.charCodeAt(s))) continue;
    const c = text.charCodeAt(s + 1);
    // a digit: the first alternative's lookahead fails, the second takes the digits
    const end = isDigit(c) ? digitsEnd(text, s + 1) : unitsEnd(text, s + 1);
    if (end > s + 1) return { index: s, length: end - s };
  }
  return null;
};

/** `(?!\d)(?:[-$.\w]|\\[a-f\d]{2})+:` (i flag) */
const label: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (isDigit(text.charCodeAt(s)) || unitAt(text, s) === 0) continue;
    // every later start inside this run (past its digits) ends where it does
    const e = unitsEnd(text, s);
    if (at(text, e) === COLON) return { index: s, length: e + 1 - s };
    s = e;
  }
  return null;
};

/** The end of the word (`\w+`) that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/**
 * A whole word at a word start whose text `accept` takes: `\b(?:…)\b` where every alternative is
 * word characters only (the match is the whole word or nothing).
 */
function wholeWord(accept: (text: string, s: number, e: number) => boolean): Matcher {
  return (text, from) => {
    for (let s = from; s < text.length; s++) {
      if (!isWord(text.charCodeAt(s))) continue;
      const e = wordEnd(text, s);
      if ((s === 0 || !isWord(text.charCodeAt(s - 1))) && accept(text, s, e))
        return { index: s, length: e - s };
      s = e;
    }
    return null;
  };
}

const TYPES = new Set([
  "double",
  "float",
  "fp128",
  "half",
  "label",
  "metadata",
  "ppc_fp128",
  "token",
  "void",
  "x86_fp80",
  "x86_mmx",
]);

/** `\b(?:double|…|i[1-9]\d*|…|x86_mmx)\b` */
const type = wholeWord((text, s, e) => {
  if (text.charCodeAt(s) === 0x69 /* i */ && e - s >= 2) {
    const d = text.charCodeAt(s + 1);
    if (d >= 0x31 && d <= 0x39 && digitsEnd(text, s + 2) === e) return true;
  }
  return TYPES.has(text.slice(s, e));
});

/** `[a-z_]` */
const isLowerStart = (c: number) => (c >= 0x61 && c <= 0x7a) || c === 0x5f;

/** `\b[a-z_][a-z_0-9]*\b` */
const keyword = wholeWord((text, s, e) => {
  if (!isLowerStart(text.charCodeAt(s))) return false;
  for (let i = s + 1; i < e; i++) {
    const c = text.charCodeAt(i);
    if (!isLowerStart(c) && !isDigit(c)) return false;
  }
  return true;
});

/** `[eE][+-]?\d+` at `i`: its end, or -1. */
function exponentEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c !== 0x65 && c !== 0x45) return -1;
  let k = i + 1;
  const sign = at(text, k);
  if (sign === 0x2b || sign === 0x2d) k++;
  return isDigit(at(text, k)) ? digitsEnd(text, k) : -1;
}

/** `\b` after a digit: no word character at `i`. */
const endsWord = (text: string, i: number) => !isWord(at(text, i));

/** `\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b` at `p` (a digit): its end, or -1. */
function decimalEnd(text: string, p: number): number {
  const d = digitsEnd(text, p);
  if (at(text, d) === DOT && isDigit(at(text, d + 1))) {
    const f = digitsEnd(text, d + 1);
    const x = exponentEnd(text, f);
    if (x >= 0 && endsWord(text, x)) return x;
    if (endsWord(text, f)) return f;
    // the fraction skipped: `.` is no word character
    return d;
  }
  const x = exponentEnd(text, d);
  if (x >= 0 && endsWord(text, x)) return x;
  return endsWord(text, d) ? d : -1;
}

/** `[\dA-Fa-f]{n}` at `i` then `\b`: the end, or -1. */
function hexDigitsEnd(text: string, i: number, n: number): number {
  for (let k = 0; k < n; k++) if (!isHex(at(text, i + k))) return -1;
  return endsWord(text, i + n) ? i + n : -1;
}

/** `\b0x[\dA-Fa-f]+\b|\b0xK[…]{20}\b|\b0x[ML][…]{32}\b|\b0xH[…]{4}\b` at `s` (a `0x`): the end, or -1. */
function hexEnd(text: string, s: number): number {
  let h = s + 2;
  while (isHex(at(text, h))) h++;
  if (h > s + 2 && endsWord(text, h)) return h;
  const kind = at(text, s + 2);
  if (kind === 0x4b /* K */) return hexDigitsEnd(text, s + 3, 20);
  if (kind === 0x4d /* M */ || kind === 0x4c /* L */) return hexDigitsEnd(text, s + 3, 32);
  if (kind === 0x48 /* H */) return hexDigitsEnd(text, s + 3, 4);
  return -1;
}

/** `[+-]?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b|\b0x[\dA-Fa-f]+\b|…|\b0xH[\dA-Fa-f]{4}\b` */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x2b || c === 0x2d) {
      // `[+-]` then `\b`: a digit after it
      if (isDigit(at(text, s + 1))) {
        const end = decimalEnd(text, s + 1);
        if (end >= 0) return { index: s, length: end - s };
      }
      continue;
    }
    if (!isWord(c)) continue;
    if (isDigit(c) && isBoundary(text, s)) {
      const end = decimalEnd(text, s);
      if (end >= 0) return { index: s, length: end - s };
      if (c === 0x30 && at(text, s + 1) === 0x78 /* x */) {
        const h = hexEnd(text, s);
        if (h >= 0) return { index: s, length: h - s };
      }
    }
    // inside a word: no `\b`; a sign can't be in it
    s = wordEnd(text, s) - 1;
  }
  return null;
};

export const llvm: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  boolean: { match: words(["false", "true"]) },
  variable: { match: variable },
  label: { match: label },
  type: { match: type, alias: "class-name" },
  keyword: { match: keyword },
  number: { match: number },
  punctuation: { match: oneOf("{}[];(),.!*=<>") },
};

export const definition: LanguageDefinition = { prism: "llvm", grammar: llvm };
