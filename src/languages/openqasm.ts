// OpenQASM as Obsidian has it: prism-openqasm.js (no other component changes it, no hook). Token
// types in Obsidian's order. Only `string` is greedy.
import { at, isDigit, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** An ASCII letter in lower case (`/i` folds ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** `\/\*[\s\S]*?\*\/|\/\/.*`: a block comment (it needs its `*\/`) or a line comment. */
const comment: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "/", from); q >= 0; q = nextOccurrence(text, "/", q + 1)) {
    const n = at(text, q + 1);
    if (n === 0x2a) {
      const close = nextBlockClose(text, q + 2);
      if (close >= 0) return { index: q, length: close + 2 - q };
    } else if (n === 0x2f) {
      return { index: q, length: nextLineEnd(text, q + 2) - q };
    }
  }
  return null;
};

/** The first of `\r`, `\n`, `\t` at or after `from`, or the end of the text. */
function stringStop(text: string, from: number): number {
  let stop = text.length;
  for (const c of ["\n", "\r", "\t"]) {
    const i = nextOccurrence(text, c, from);
    if (i >= 0 && i < stop) stop = i;
  }
  return stop;
}

/**
 * `"[^"\r\n\t]*"|'[^'\r\n\t]*'` (greedy): a quote closed by the same quote before a `\r`, `\n`
 * or `\t` (U+2028 and U+2029 don't end it).
 */
const string: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "'", from);
  while (dq >= 0 || sq >= 0) {
    const double = sq < 0 || (dq >= 0 && dq < sq);
    const q = double ? dq : sq;
    const close = nextOccurrence(text, double ? '"' : "'", q + 1);
    if (close >= 0 && close < stringStop(text, q + 1)) return { index: q, length: close + 1 - q };
    // the closing quote, if any, may open a string of its own
    if (double) dq = close;
    else sq = close;
  }
  return null;
};

/**
 * `\b(?:WORDS)\b|EXTRA`: at a word's start the first of `list` (in order) that ends at a `\b`;
 * at any other character `extra`, which returns the length of a match there, or 0.
 */
function wordsOr(
  list: readonly string[],
  extra: (text: string, i: number) => number,
  follows: (text: string, end: number) => boolean = () => true,
): Matcher {
  const byFirst: Array<string[] | undefined> = [];
  for (const w of list) (byFirst[w.charCodeAt(0)] ??= []).push(w);
  return (text, from): Match | null => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      const c = text.charCodeAt(i);
      if (!isWord(c)) {
        const length = extra(text, i);
        if (length) return { index: i, length };
        continue;
      }
      const candidates = byFirst[c];
      if (candidates && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
        for (const w of candidates) {
          const end = i + w.length;
          if (text.startsWith(w, i) && !isWord(at(text, end)) && follows(text, end))
            return { index: i, length: w.length };
        }
      }
      // past the word (a word character after it is no word start either)
      while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
    }
    return null;
  };
}

const none = () => 0;

/** `#pragma\b` */
const pragma = (text: string, i: number) =>
  text.charCodeAt(i) === 0x23 && text.startsWith("pragma", i + 1) && !isWord(at(text, i + 7))
    ? 7
    : 0;

const keyword = wordsOr(
  [
    "CX",
    "OPENQASM",
    "U",
    "barrier",
    "boxas",
    "boxto",
    "break",
    "const",
    "continue",
    "ctrl",
    "def",
    "defcal",
    "defcalgrammar",
    "delay",
    "else",
    "end",
    "for",
    "gate",
    "gphase",
    "if",
    "in",
    "include",
    "inv",
    "kernel",
    "lengthof",
    "let",
    "measure",
    "pow",
    "reset",
    "return",
    "rotary",
    "stretchinf",
    "while",
  ],
  pragma,
);

const className = wordsOr(
  [
    "angle",
    "bit",
    "bool",
    "creg",
    "fixed",
    "float",
    "int",
    "length",
    "qreg",
    "qubit",
    "stretch",
    "uint",
  ],
  none,
);

/** `\b(?:cos|…|tan)\b(?=\s*\()` */
const fn = wordsOr(
  ["cos", "exp", "ln", "popcount", "rotl", "rotr", "sin", "sqrt", "tan"],
  none,
  (text, end) => {
    let k = end;
    while (k < text.length && isSpace(text.charCodeAt(k))) k++;
    return at(text, k) === 0x28;
  },
);

/** `π|𝜏|ℇ` (no `u` flag: 𝜏 is its two code units) */
const symbolConstant = (text: string, i: number) => {
  const c = text.charCodeAt(i);
  if (c === 0x3c0 || c === 0x2107) return 1;
  return c === 0xd835 && at(text, i + 1) === 0xdf0f ? 2 : 0;
};

/** `\b(?:euler|pi|tau)\b|π|𝜏|ℇ` */
const constant = wordsOr(["euler", "pi", "tau"], symbolConstant);

/** `[^.\w$]`: what may come before a number. */
const beforeNumber = (c: number) => c !== 0x2e && c !== 0x24 && !isWord(c);

/** `µ` (i flag, no `u`: also U+039C and U+03BC, which upper-case alike) */
const isMicro = (c: number) => c === 0xb5 || c === 0x39c || c === 0x3bc;

/** `(?:dt|ns|us|µs|ms|s)?` (i flag) at `i`: its length. */
function unitLength(text: string, i: number): number {
  const c = lower(at(text, i));
  const s = lower(at(text, i + 1)) === 0x73;
  if (c === 0x64 && lower(at(text, i + 1)) === 0x74) return 2;
  if ((c === 0x6e || c === 0x75 || c === 0x6d || isMicro(at(text, i))) && s) return 2;
  return c === 0x73 ? 1 : 0;
}

/** `(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?(?:dt|ns|us|µs|ms|s)?` (i flag) at `i`: the end, or -1. */
function numberEnd(text: string, i: number): number {
  let e = i;
  if (isDigit(at(text, e))) {
    while (isDigit(at(text, e))) e++;
    if (at(text, e) === 0x2e) {
      e++;
      while (isDigit(at(text, e))) e++;
    }
  } else if (at(text, e) === 0x2e && isDigit(at(text, e + 1))) {
    e += 2;
    while (isDigit(at(text, e))) e++;
  } else return -1;
  if (lower(at(text, e)) === 0x65) {
    let k = e + 1;
    const sign = at(text, k);
    if (sign === 0x2b || sign === 0x2d) k++;
    if (isDigit(at(text, k))) {
      while (isDigit(at(text, k))) k++;
      e = k;
    }
  }
  return e + unitLength(text, e);
}

/** `(^|[^.\w$])` + a number (lookbehind; the lookbehind character lies at `from` or later) */
const number: Matcher = (text, from) => {
  for (let q = from; q < text.length; q++) {
    const c = text.charCodeAt(q);
    if (!isDigit(c) && c !== 0x2e) continue;
    if (q === 0 ? from !== 0 : q - 1 < from || !beforeNumber(text.charCodeAt(q - 1))) continue;
    const end = numberEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** `->|>>=?|<<=?|&&|\|\||\+\+|--|[!=<>&|~^+\-*\/%]=?|@` at `i`: the length, or 0. */
function operatorLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const n = at(text, i + 1);
  if (c === 0x40) return 1;
  if (c === 0x2d && n === 0x3e) return 2;
  if ((c === 0x3e || c === 0x3c) && n === c) return at(text, i + 2) === 0x3d ? 3 : 2;
  if ((c === 0x26 || c === 0x7c || c === 0x2b || c === 0x2d) && n === c) return 2;
  // [!=<>&|~^+\-*/%]=?
  switch (c) {
    case 0x21:
    case 0x3d:
    case 0x3c:
    case 0x3e:
    case 0x26:
    case 0x7c:
    case 0x7e:
    case 0x5e:
    case 0x2b:
    case 0x2d:
    case 0x2a:
    case 0x2f:
    case 0x25:
      return n === 0x3d ? 2 : 1;
    default:
      return 0;
  }
}

const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const length = operatorLength(text, i);
    if (length) return { index: i, length };
  }
  return null;
};

export const openqasm: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  keyword: { match: keyword },
  "class-name": { match: className },
  function: { match: fn },
  constant: { match: constant },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("(){}[];,:.") },
};

export const definition: LanguageDefinition = { prism: "openqasm", grammar: openqasm };
