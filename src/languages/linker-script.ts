// Linker scripts (GNU ld) as Obsidian has them: prism-linker-script.js (alias `ld`; no other
// component changes it, no hook). Token types in Obsidian's order.
import { at, isBoundary, isDigit, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import type { LanguageDefinition } from "./definition";
import { oneOf } from "../core/match";
import { nextBlockClose, nextOccurrence } from "../core/textindex";

/** `\w*` at `i`: the end. */
function wordsEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

const isUpper = (c: number) => c >= 0x41 && c <= 0x5a;
const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

/**
 * `(^|\s)\/\*[\s\S]*?(?:$|\*\/)` (greedy, no `m`): `/*` at the start of the text or after a
 * space (at `from` or later), to its first `*\/` or the end of the text.
 */
const comment: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "/*", from); q >= 0; q = nextOccurrence(text, "/*", q + 1)) {
    if (q === 0 ? from !== 0 : q - 1 < from || !isSpace(text.charCodeAt(q - 1))) continue;
    const close = nextBlockClose(text, q + 2);
    return { index: q, length: (close < 0 ? text.length : close + 2) - q };
  }
  return null;
};

/** The first `\r` or `\n` at or after `from`, or -1 (by lookup). */
function nextCrOrLf(text: string, from: number): number {
  const n = nextOccurrence(text, "\n", from);
  const r = nextOccurrence(text, "\r", from);
  return n < 0 ? r : r < 0 ? n : Math.min(n, r);
}

/** `"[^"\r\n]*"` (greedy): U+2028 and U+2029 stay inside. */
const identifier: Matcher = (text, from) => {
  let s = nextOccurrence(text, '"', from);
  while (s >= 0) {
    const close = nextOccurrence(text, '"', s + 1);
    if (close < 0) return null;
    const lineEnd = nextCrOrLf(text, s + 1);
    if (lineEnd < 0 || lineEnd > close) return { index: s, length: close + 1 - s };
    // a line break first: the closing quote may open the next one
    s = close;
  }
  return null;
};

/** `\B\.\B`: a `.` with no word character on either side. */
const locationCounter: Matcher = (text, from) => {
  for (let s = text.indexOf(".", from); s >= 0; s = text.indexOf(".", s + 1)) {
    const b = at(text, s - 1);
    const a = at(text, s + 1);
    if (!(b >= 0 && isWord(b)) && !(a >= 0 && isWord(a))) return { index: s, length: 1 };
  }
  return null;
};

/** `(^|[^\w*])\.\w+\b`: `\w+` takes the whole run, where `\b` always holds. */
const section: Matcher = (text, from) => {
  for (let q = text.indexOf(".", from); q >= 0; q = text.indexOf(".", q + 1)) {
    if (q === 0 ? from !== 0 : q - 1 < from) continue;
    if (q > 0) {
      const b = text.charCodeAt(q - 1);
      if (isWord(b) || b === 0x2a) continue;
    }
    const e = wordsEnd(text, q + 1);
    if (e > q + 1) return { index: q, length: e - q };
  }
  return null;
};

/**
 * `\b[A-Z][A-Z_]*(?=\s*\()`: only a whole word can start at `\b`, and giving back a `[A-Z_]`
 * leaves no space or `(` after it, so a word's whole `[A-Z_]` run or nothing.
 */
const func: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const runEnd = wordsEnd(text, s + 1);
    if (isUpper(c) && isBoundary(text, s)) {
      let e = s + 1;
      while (e < n) {
        const d = text.charCodeAt(e);
        if (isUpper(d) || d === 0x5f) e++;
        else break;
      }
      let k = e;
      while (k < n && isSpace(text.charCodeAt(k))) k++;
      if (k < n && text.charCodeAt(k) === 0x28) return { index: s, length: e - s };
    }
    s = runEnd - 1;
  }
  return null;
};

/** Whether the word `[s, e)` is `(?:0[xX][a-fA-F0-9]+|\d+)[KM]?` whole. */
function isNumberWord(text: string, s: number, e: number): boolean {
  let end = e;
  const last = text.charCodeAt(e - 1);
  const suffix = last === 0x4b || last === 0x4d;
  // hex first: `0x` + hex digits (+ K or M)
  if (
    e - s >= 3 &&
    text.charCodeAt(s) === 0x30 &&
    (text.charCodeAt(s + 1) === 0x78 || text.charCodeAt(s + 1) === 0x58)
  ) {
    let k = s + 2;
    while (k < e && isHex(text.charCodeAt(k))) k++;
    if (k > s + 2 && (k === e || (k === e - 1 && suffix))) return true;
  }
  if (suffix) end = e - 1;
  if (end === s) return false;
  for (let k = s; k < end; k++) if (!isDigit(text.charCodeAt(k))) return false;
  return true;
}

/**
 * `\b(?:0[xX][a-fA-F0-9]+|\d+)[KM]?\b`: everything in it is a word character, so the match is a
 * whole word starting with a digit, or nothing.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const e = wordsEnd(text, s + 1);
    if (isDigit(c) && isBoundary(text, s) && isNumberWord(text, s, e))
      return { index: s, length: e - s };
    s = e - 1;
  }
  return null;
};

/** `>>=?|<<=?|->|\+\+|--|&&|\|\||::|[?:~]|[-+*\/%&|^!=<>]=?` at `i`: the length, or 0. */
function operatorAt(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const d = at(text, i + 1);
  const eq = d === 0x3d ? 1 : 0;
  switch (c) {
    case 0x3e: // >
    case 0x3c: // <
      if (d === c) return at(text, i + 2) === 0x3d ? 3 : 2;
      return 1 + eq;
    case 0x2d: // -
      if (d === 0x3e || d === 0x2d) return 2;
      return 1 + eq;
    case 0x2b: // +
    case 0x26: // &
    case 0x7c: // |
      if (d === c) return 2;
      return 1 + eq;
    case 0x3a: // :
      return d === 0x3a ? 2 : 1;
    case 0x3f: // ?
    case 0x7e: // ~
      return 1;
    case 0x2a: // *
    case 0x2f: // /
    case 0x25: // %
    case 0x5e: // ^
    case 0x21: // !
    case 0x3d: // =
      return 1 + eq;
    default:
      return 0;
  }
}

const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const length = operatorAt(text, i);
    if (length) return { index: i, length };
  }
  return null;
};

export const linkerScript: Grammar = {
  comment: { match: comment, greedy: true },
  identifier: { match: identifier, greedy: true },
  "location-counter": { match: locationCounter, alias: "important" },
  section: { match: section, alias: "keyword" },
  function: { match: func },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("(){},;") },
};

export const definition: LanguageDefinition = { prism: "linker-script", grammar: linkerScript };
