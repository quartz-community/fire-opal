// APL as Obsidian has it: prism-apl.js (no other component changes it, no hook, nothing inside).
// Token types in Obsidian's order.
import { at, isDigit, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const HIGH_MINUS = 0xaf; // ¯
const INFINITY = 0x221e; // ∞

/** `[A-Za-z]` (and `[A-Z]` with the `i` flag: without `u`, only ASCII letters fold). */
const isLetter = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);

/** `\d+` from `i`: the end (`i` when there is no digit). */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `(?:⍝|#[! ]).*$` (m flag): `.*` runs to the line terminator, where `$` holds. */
const comment: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x235d || (c === 0x23 && (at(text, s + 1) === 0x21 || at(text, s + 1) === 0x20)))
      return { index: s, length: nextLineEnd(text, s + 1) - s };
  }
  return null;
};

/** The next `\r` or `\n` from `i` (what the string's `[^'\r\n]` stops at), or the end. */
function crOrLf(text: string, i: number): number {
  const lf = nextOccurrence(text, "\n", i);
  const cr = nextOccurrence(text, "\r", i);
  const end = lf < 0 ? cr : cr < 0 ? lf : Math.min(lf, cr);
  return end < 0 ? text.length : end;
}

/** Bodies read character by character, up to this many characters after the opening quote. */
const SHORT_BODY = 64;

/**
 * `'(?:[^'\r\n]|'')*'` at the quote `s`: the end, or -1. The loop takes `''` pairs; it stops at
 * a single quote (the close) or at `\r`, `\n` or the end, where it gives the last pair back and
 * that pair's first quote closes (with no pair: no match).
 */
function stringEnd(text: string, s: number): number {
  // a short body: read it (cheaper than the lookups); a long one: by lookup, so that a string
  // searched for again from every fragment before it costs no scan of its body
  const limit = Math.min(text.length, s + SHORT_BODY);
  let pair = -1;
  for (let i = s + 1; i < limit; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x27) {
      if (at(text, i + 1) !== 0x27) return i + 1;
      pair = i++;
    } else if (c === 0x0a || c === 0x0d) return pair < 0 ? -1 : pair + 1;
  }
  if (limit === text.length) return pair < 0 ? -1 : pair + 1;
  const stop = crOrLf(text, s + 1);
  let lastPair = -1;
  for (let q = nextOccurrence(text, "'", s + 1); q >= 0 && q < stop;) {
    if (at(text, q + 1) !== 0x27) return q + 1;
    lastPair = q;
    q = nextOccurrence(text, "'", q + 2);
  }
  return lastPair < 0 ? -1 : lastPair + 1;
}

/** The string pattern (greedy): from one quote to the next. */
const string: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "'", from); s >= 0;) {
    const end = stringEnd(text, s);
    if (end >= 0) return { index: s, length: end - s };
    // no quote up to the line's end: the next start is past it
    s = nextOccurrence(text, "'", s + 1);
  }
  return null;
};

/** `(?:e[+¯]?\d+)?` (i flag) from `i`: the end. */
function exponentEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c !== 0x65 && c !== 0x45) return i;
  let k = i + 1;
  const sign = at(text, k);
  if (sign === 0x2b || sign === HIGH_MINUS) k++;
  const e = digitsEnd(text, k);
  return e > k ? e : i;
}

/**
 * `\d*\.?\b\d+(?:e[+¯]?\d+)?` at `p`: the end, or -1. `\d*` gives back digit by digit; the `\b`
 * before `\d+` holds after a dot, or at `p` itself after a non-word character, never inside the
 * run. So: the run, a dot and digits; or else the run alone, at a boundary.
 */
function decimalEnd(text: string, p: number): number {
  const run = digitsEnd(text, p);
  if (at(text, run) === 0x2e && isDigit(at(text, run + 1)))
    return exponentEnd(text, digitsEnd(text, run + 1));
  if (run > p && !isWord(at(text, p - 1))) return exponentEnd(text, run);
  return -1;
}

/** `(?:\d*\.?\b\d+(?:e[+¯]?\d+)?|¯|∞)` at `p`: the end, or -1. */
function realEnd(text: string, p: number): number {
  const d = decimalEnd(text, p);
  if (d >= 0) return d;
  const c = at(text, p);
  return c === HIGH_MINUS || c === INFINITY ? p + 1 : -1;
}

/** `(?:(?:\d+(?:\.\d+)?|\.\d+)(?:e[+¯]?\d+)?|¯|∞)` at `p` (the imaginary part's): the end, or -1. */
function imaginaryEnd(text: string, p: number): number {
  const run = digitsEnd(text, p);
  if (run > p) {
    const end =
      at(text, run) === 0x2e && isDigit(at(text, run + 1)) ? digitsEnd(text, run + 1) : run;
    return exponentEnd(text, end);
  }
  if (at(text, p) === 0x2e && isDigit(at(text, p + 1)))
    return exponentEnd(text, digitsEnd(text, p + 1));
  const c = at(text, p);
  return c === HIGH_MINUS || c === INFINITY ? p + 1 : -1;
}

/** `(?:j¯?(?:…))?` (i flag) at `i`: the end. */
function complexEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c !== 0x6a && c !== 0x4a) return i;
  if (at(text, i + 1) === HIGH_MINUS) {
    const e = imaginaryEnd(text, i + 2);
    // without the sign, `¯` itself is the part
    return e >= 0 ? e : i + 2;
  }
  const e = imaginaryEnd(text, i + 1);
  return e >= 0 ? e : i;
}

/** `¯?(?:…)(?:j…)?` at `s`: the end, or -1. */
function numberAt(text: string, s: number): number {
  let end = -1;
  if (text.charCodeAt(s) === HIGH_MINUS) end = realEnd(text, s + 1);
  if (end < 0) end = realEnd(text, s);
  return end < 0 ? -1 : complexEnd(text, end);
}

/** The number pattern: a match can start only at `¯`, `∞`, a digit or a dot. */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === HIGH_MINUS || c === INFINITY || c === 0x2e) {
      const end = numberAt(text, s);
      if (end >= 0) return { index: s, length: end - s };
    } else if (isDigit(c)) {
      const end = numberAt(text, s);
      if (end >= 0) return { index: s, length: end - s };
      // every later digit of the run has a digit before it: no boundary, and the same dot
      s = digitsEnd(text, s) - 1;
    }
  }
  return null;
};

/** `:[A-Z][a-z][A-Za-z]*\b`: the letters can't give back usefully, so the run's end needs `\b`. */
const statement: Matcher = (text, from) => {
  for (let s = text.indexOf(":", from); s >= 0; s = text.indexOf(":", s + 1)) {
    const u = at(text, s + 1);
    if (u < 0x41 || u > 0x5a) continue;
    const l = at(text, s + 2);
    if (l < 0x61 || l > 0x7a) continue;
    let e = s + 3;
    while (e < text.length && isLetter(text.charCodeAt(e))) e++;
    if (!isWord(at(text, e))) return { index: s, length: e - s };
  }
  return null;
};

/** `⎕[A-Z]+` (i flag) */
const systemFunction: Matcher = (text, from) => {
  for (let s = text.indexOf("⎕", from); s >= 0; s = text.indexOf("⎕", s + 1)) {
    let e = s + 1;
    while (e < text.length && isLetter(text.charCodeAt(e))) e++;
    if (e > s + 1) return { index: s, length: e - s };
  }
  return null;
};

export const apl: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  number: { match: number },
  statement: { match: statement },
  "system-function": { match: systemFunction, alias: "function" },
  constant: { match: oneOf("⍬⌾#⎕⍞") },
  function: {
    match: oneOf("-+×÷⌈⌊∣|⍳⍸?*⍟○!⌹<≤=>≥≠≡≢∊⍷∪∩~∨∧⍱⍲⍴,⍪⌽⊖⍉↑↓⊂⊃⊆⊇⌷⍋⍒⊤⊥⍕⍎⊣⊢⍁⍂≈⍯↗¤→"),
  },
  "monadic-operator": { match: oneOf("\\/⌿⍀¨⍨⌶&∥"), alias: "operator" },
  "dyadic-operator": { match: oneOf(".⍣⍠⍤∘⌸@⌺⍥"), alias: "operator" },
  assignment: { match: oneOf("←"), alias: "keyword" },
  punctuation: { match: oneOf("[;]()◇⋄") },
  dfn: { match: oneOf("{}⍺⍵⍶⍹∇⍫:"), alias: "builtin" },
};

export const definition: LanguageDefinition = { prism: "apl", grammar: apl };
