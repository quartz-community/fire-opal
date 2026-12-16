// Smalltalk as Obsidian has it: prism-smalltalk.js (no other component changes it, no hook).
// Token types in Obsidian's order. `comment`, `char` and `string` are greedy.
import { at, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { literal, oneOf, words } from "../core/match";
import { memo, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const OPEN_BRACKET = 0x5b; // [
const BAR = 0x7c; // |
const COLON = 0x3a;
const MINUS = 0x2d;
const DOT = 0x2e;

/** `[\da-z]` with the `i` flag (no `u`: only ASCII letters fold). */
function isAlnum(c: number): boolean {
  return (c >= 0x30 && c <= 0x39) || (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
}

/** `[\dA-Z]` (no `i` flag). */
function isDigitOrUpper(c: number): boolean {
  return (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a);
}

function runEnd(text: string, i: number, accepts: (c: number) => boolean): number {
  while (i < text.length && accepts(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `Q(?:QQ|[^Q])*Q` at the quote `i`: the end, or -1. The loop takes doubled quotes and anything
 * but the quote; the first quote that isn't doubled closes. Without one, the regex gives the
 * last doubled quote back and closes on its first half (none: no match).
 *
 * The scan from a position doesn't depend on where it started, so long scans are remembered
 * (from the 65th step on, per quote kind): the closing quote's end, or, without one, the last
 * doubled quote found (stored as -(position + 2)). Positions are recorded and read only from
 * the 65th step on, so both the recording scan and the reader came to the position `k` through
 * the doubled quote at `k - 2`: a stored last doubled quote is that one or a later one, and the
 * reader takes it as it is.
 */
function quotedEnd(text: string, i: number, q: string, name: string): number {
  const handle = memo(text, name);
  const qc = q.charCodeAt(0);
  let m: Map<number, number> | undefined;
  let path: number[] | undefined;
  let k = i + 1;
  let steps = 0;
  let close = -1;
  let lastDoubled = -1;
  for (;;) {
    if (++steps > 64) {
      if (steps === 65) m = handle();
      if (m) {
        const v = m.get(k);
        if (v !== undefined) {
          if (v >= 0) close = v;
          else lastDoubled = -v - 2;
          break;
        }
        (path ??= []).push(k);
      }
    }
    // a quote right at `k` (a chain of doubled quotes) needs no lookup
    const p = text.charCodeAt(k) === qc ? k : nextOccurrence(text, q, k);
    if (p < 0) break;
    if (text.charCodeAt(p + 1) === qc) {
      lastDoubled = p;
      k = p + 2;
    } else {
      close = p + 1;
      break;
    }
  }
  if (m && path) {
    const v = close >= 0 ? close : -(lastDoubled + 2);
    for (const p of path) m.set(p, v);
  }
  return close >= 0 ? close : lastDoubled >= 0 ? lastDoubled + 1 : -1;
}

/** `Q(?:QQ|[^Q])*Q`: leftmost. A quote that fails has no quote after it, so the search ends. */
function quoted(q: string, name: string): Matcher {
  return (text, from) => {
    for (let s = nextOccurrence(text, q, from); s >= 0; s = nextOccurrence(text, q, s + 1)) {
      const end = quotedEnd(text, s, q, name);
      if (end >= 0) return { index: s, length: end - s };
    }
    return null;
  };
}

/** `\$.`: a `$` and any character but a line terminator. */
const char: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "$", from); s >= 0; s = nextOccurrence(text, "$", s + 1)) {
    if (s + 1 < text.length && !isLineTerminator(text.charCodeAt(s + 1)))
      return { index: s, length: 2 };
  }
  return null;
};

const SYMBOL_OPERATORS = "+/\\*~<>=@%|&?!";

/** `#[\da-z]+|#(?:-|([+\/\\*~<>=@%|&?!])\1?)|#(?=\()` (i flag) */
const symbol: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "#", from); s >= 0; s = nextOccurrence(text, "#", s + 1)) {
    const c = at(text, s + 1);
    if (c < 0) return null;
    if (isAlnum(c)) return { index: s, length: runEnd(text, s + 2, isAlnum) - s };
    if (c === MINUS) return { index: s, length: 2 };
    if (SYMBOL_OPERATORS.includes(text[s + 1]!))
      return { index: s, length: text[s + 2] === text[s + 1] ? 3 : 2 };
    if (c === 0x28) return { index: s, length: 1 };
  }
  return null;
};

/**
 * `(\[\s*):[^\[|]*\|` (lookbehind): after a `[` (at `from` or later) and spaces, a `:`, then
 * anything but `[` and `|` up to a `|`. The run stops at the first `[` or `|`; a `[` fails this
 * start (the next one to try is that `[`).
 */
const blockArguments: Matcher = (text, from) => {
  for (let p = text.indexOf("[", from); p >= 0; p = text.indexOf("[", p + 1)) {
    let k = p + 1;
    while (k < text.length && isSpace(text.charCodeAt(k))) k++;
    if (at(text, k) !== COLON) continue;
    let e = k + 1;
    while (e < text.length) {
      const c = text.charCodeAt(e);
      if (c === OPEN_BRACKET || c === BAR) break;
      e++;
    }
    if (at(text, e) === BAR) return { index: k, length: e + 1 - k };
    if (e >= text.length) return null;
    p = e - 1;
  }
  return null;
};

/** `\|[^|]+\|`: a `|`, at least one other character, a `|`. */
const temporaryVariables: Matcher = (text, from) => {
  let p = nextOccurrence(text, "|", from);
  while (p >= 0) {
    const q = nextOccurrence(text, "|", p + 1);
    if (q < 0) return null;
    if (q > p + 1) return { index: p, length: q + 1 - p };
    p = q;
  }
  return null;
};

/** `:[\da-z]+` (i flag) */
const colonVariable: Matcher = (text, from) => {
  for (let s = text.indexOf(":", from); s >= 0; s = text.indexOf(":", s + 1)) {
    if (isAlnum(at(text, s + 1))) return { index: s, length: runEnd(text, s + 2, isAlnum) - s };
  }
  return null;
};

/** `[\da-z]+` (i flag) */
const variable: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (isAlnum(text.charCodeAt(s))) return { index: s, length: runEnd(text, s + 1, isAlnum) - s };
  }
  return null;
};

/** `(?:\.[\dA-Z]+)?(?:e-?\d+)?` at `i`: the end (`decimal`: `\d` in place of `[\dA-Z]`). */
function fractionExponentEnd(text: string, i: number, fraction: (c: number) => boolean): number {
  if (at(text, i) === DOT && fraction(at(text, i + 1))) i = runEnd(text, i + 2, fraction);
  if (at(text, i) === 0x65) {
    // `-?` takes the `-` when a digit follows it; without one, `\d+` can't start at the `-`
    if (at(text, i + 1) === MINUS && isDigit(at(text, i + 2))) return runEnd(text, i + 3, isDigit);
    if (isDigit(at(text, i + 1))) return runEnd(text, i + 2, isDigit);
  }
  return i;
}

/**
 * `\d+r-?[\dA-Z]+(?:\.[\dA-Z]+)?(?:e-?\d+)?` (no `i`: `r` and `e` lower case, letters upper
 * case). No `\b`: a digit run from `from` on (the rest of a run inside it all end alike).
 */
const radixNumber: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isDigit(text.charCodeAt(s))) continue;
    const e = runEnd(text, s + 1, isDigit);
    if (at(text, e) === 0x72) {
      let k = e + 1;
      if (at(text, k) === MINUS) k++;
      if (isDigitOrUpper(at(text, k))) {
        const end = fractionExponentEnd(text, runEnd(text, k + 1, isDigitOrUpper), isDigitOrUpper);
        return { index: s, length: end - s };
      }
    }
    s = e - 1;
  }
  return null;
};

/** `\b\d+(?:\.\d+)?(?:e-?\d+)?` */
const decimalNumber: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isDigit(text.charCodeAt(s)) || isWord(at(text, s - 1))) continue;
    const end = fractionExponentEnd(text, runEnd(text, s + 1, isDigit), isDigit);
    return { index: s, length: end - s };
  }
  return null;
};

const SINGLE_OPERATORS = "!^+-*&|,@";

/** `[<=]=?|:=|~[~=]|\/\/?|\\\\|>[>=]?|[!^+\-*&|,@]` at `s`: the length, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text[s]!;
  const n = text[s + 1];
  switch (c) {
    case "<":
    case "=":
      return n === "=" ? 2 : 1;
    case ":":
      return n === "=" ? 2 : 0;
    case "~":
      return n === "~" || n === "=" ? 2 : 0;
    case "/":
      return n === "/" ? 2 : 1;
    case "\\":
      return n === "\\" ? 2 : 0;
    case ">":
      return n === ">" || n === "=" ? 2 : 1;
  }
  return SINGLE_OPERATORS.includes(c) ? 1 : 0;
}

const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const length = operatorLength(text, s);
    if (length) return { index: s, length };
  }
  return null;
};

const bar = literal("|");

export const smalltalk: Grammar = {
  comment: { match: quoted('"', "smalltalk-comment"), greedy: true },
  char: { match: char, greedy: true },
  string: { match: quoted("'", "smalltalk-string"), greedy: true },
  symbol: { match: symbol },
  "block-arguments": {
    match: blockArguments,
    inside: { variable: { match: colonVariable }, punctuation: { match: bar } },
  },
  "temporary-variables": {
    match: temporaryVariables,
    inside: { variable: { match: variable }, punctuation: { match: bar } },
  },
  keyword: { match: words(["new", "nil", "self", "super"]) },
  boolean: { match: words(["false", "true"]) },
  number: [{ match: radixNumber }, { match: decimalNumber }],
  operator: { match: operator },
  punctuation: { match: oneOf(".;:?[](){}") },
};

export const definition: LanguageDefinition = { prism: "smalltalk", grammar: smalltalk };
