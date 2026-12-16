// R as Obsidian has it: prism-r.js (no other component changes it, no hook). Token types in
// Obsidian's order. Only `string` is greedy; no pattern has an inside grammar.
import { at, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const DQ = 0x22;
const PERCENT = 0x25;
const DOT = 0x2e;
const BACKSLASH = 0x5c;
const CR = 0x0d;
const LF = 0x0a;

/** `#.*` */
const comment: Matcher = (text, from) => {
  const q = nextOccurrence(text, "#", from);
  return q < 0 ? null : { index: q, length: nextLineEnd(text, q + 1) - q };
};

/** `quotedEnd`'s steps before it uses the memo. */
const QUOTED_DIRECT = 32;
/** `quotedStep`'s result for a scan that ends at `d` (-1 for a failure): `DONE - d`, negative. */
const DONE = -2;

/**
 * One step of `(?:\\.|(?!\1)[^\\\r\n])*\1` from `k`: the next position, or `DONE - end` (end -1:
 * no match). The loop never takes the quote (`\\.` takes an escaped one with its backslash, and
 * giving that back leaves a backslash where the quote is needed), so the scan never backtracks.
 * A backslash before a line terminator (`.` doesn't take it) or at the end stops the loop on the
 * backslash, where no quote is: no match. U+2028 and U+2029 are no `\r\n`: the body takes them.
 */
function quotedStep(text: string, k: number, q: number): number {
  if (k >= text.length) return DONE + 1;
  const c = text.charCodeAt(k);
  if (c === q) return DONE - (k + 1);
  if (c === CR || c === LF) return DONE + 1;
  if (c !== BACKSLASH) return k + 1;
  if (k + 1 >= text.length || isLineTerminator(text.charCodeAt(k + 1))) return DONE + 1;
  return k + 2;
}

/**
 * The end of the string whose opening quote `q` is at `i`, or -1. Where the scan from a position
 * ends doesn't depend on where it started: memoized, one memo per quote.
 */
function quotedEnd(text: string, i: number, q: number): number {
  let k = i + 1;
  for (let steps = 0; steps < QUOTED_DIRECT; steps++) {
    k = quotedStep(text, k, q);
    if (k < 0) return DONE - k;
  }
  return memoized(memo(text, q === DQ ? "r-string-dq" : "r-string-sq"), k, (p) => {
    const next = quotedStep(text, p, q);
    return next < 0 ? { done: DONE - next } : next;
  });
}

/** Characters `nextChar` looks at before it looks the character up. */
const NEAR = 64;

/** `text.indexOf(ch, from)`: the next few characters directly, then by lookup. */
function nextChar(text: string, ch: string, from: number): number {
  const code = ch.charCodeAt(0);
  const near = Math.min(text.length, from + NEAR);
  for (let k = from; k < near; k++) if (text.charCodeAt(k) === code) return k;
  return near < text.length ? nextOccurrence(text, ch, near) : -1;
}

/** `(['"])(?:\\.|(?!\1)[^\\\r\n])*\1` (greedy, so quotes are looked up) */
const string: Matcher = (text, from) => {
  let dq = nextChar(text, '"', from);
  let sq = nextChar(text, "'", from);
  for (;;) {
    let s: number;
    if (dq < 0) {
      if (sq < 0) return null;
      s = sq;
    } else s = sq >= 0 && sq < dq ? sq : dq;
    const q = text.charCodeAt(s);
    const end = quotedEnd(text, s, q);
    if (end >= 0) return { index: s, length: end - s };
    if (q === DQ) dq = nextChar(text, '"', s + 1);
    else sq = nextChar(text, "'", s + 1);
  }
};

/**
 * `%[^%\s]*%`: from a `%`, the run of other non-space characters must end on a `%` (giving
 * characters back leaves no `%`). A failed start ends at a space or the end, before the next `%`.
 */
const percentOperator: Matcher = (text, from) => {
  for (let s = text.indexOf("%", from); s >= 0; s = text.indexOf("%", s + 1)) {
    let k = s + 1;
    while (k < text.length) {
      const c = text.charCodeAt(k);
      if (c === PERCENT) return { index: s, length: k + 1 - s };
      if (isSpace(c)) break;
      k++;
    }
    if (k >= text.length) return null;
  }
  return null;
};

const boolean = words(["FALSE", "TRUE"]);

/** `\.\.(?:\.|\d+)` */
const ellipsis: Matcher = (text, from) => {
  for (let s = text.indexOf("..", from); s >= 0; s = text.indexOf("..", s + 1)) {
    const c = at(text, s + 2);
    if (c === DOT) return { index: s, length: 3 };
    if (c >= 0 && isDigit(c)) return { index: s, length: digitsEnd(text, s + 3) - s };
  }
  return null;
};

function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `[\dA-Fa-f]` */
function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
}

/**
 * `(?:[EePp][+-]?\d+)?[iL]?` at `i`: the end. Nothing after it can fail, so each part is taken
 * whole when it matches (an exponent letter needs a digit, after the sign if there is one).
 */
function suffixEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c === 0x45 || c === 0x65 || c === 0x50 || c === 0x70) {
    let k = i + 1;
    const sign = at(text, k);
    if (sign === 0x2b || sign === 0x2d) k++;
    const d = digitsEnd(text, k);
    if (d > k) i = d;
  }
  const t = at(text, i);
  return t === 0x69 || t === 0x4c ? i + 1 : i;
}

/** `(?:\.\d*)?` at `i`: the end. */
function fractionEnd(text: string, i: number): number {
  return at(text, i) === DOT ? digitsEnd(text, i + 1) : i;
}

/**
 * `(?:\b0x[\dA-Fa-f]+(?:\.\d*)?|\b\d+(?:\.\d*)?|\B\.\d+)(?:[EePp][+-]?\d+)?[iL]?`: no lookahead
 * at the end, so the first alternative that matches at a start decides, each part greedy.
 * A digit needs a `\b` (no word character before); a `.` needs a `\B` (none either).
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (isWord(c)) {
      if (isDigit(c) && !isWord(at(text, s - 1))) {
        let e = s + 2;
        if (c === 0x30 && at(text, s + 1) === 0x78 && e < n && isHex(text.charCodeAt(e))) {
          while (e < n && isHex(text.charCodeAt(e))) e++;
        } else e = digitsEnd(text, s + 1);
        return { index: s, length: suffixEnd(text, fractionEnd(text, e)) - s };
      }
      // no `\b` before a word character inside a word
      while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
    } else if (c === DOT && !isWord(at(text, s - 1)) && isDigit(at(text, s + 1))) {
      return { index: s, length: suffixEnd(text, digitsEnd(text, s + 1)) - s };
    }
  }
  return null;
};

const keyword = words([
  "NA",
  "NA_character_",
  "NA_complex_",
  "NA_integer_",
  "NA_real_",
  "NULL",
  "break",
  "else",
  "for",
  "function",
  "if",
  "in",
  "next",
  "repeat",
  "while",
]);

/** `->?>?|<(?:=|<?-)?|[>=!]=?|::?|&&?|\|\|?|[+*\/^$@~]` */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text[s]!;
    const next = text[s + 1];
    switch (c) {
      case "-": {
        let e = s + 1;
        if (text[e] === ">") e++;
        if (text[e] === ">") e++;
        return { index: s, length: e - s };
      }
      case "<":
        if (next === "=" || next === "-") return { index: s, length: 2 };
        if (next === "<" && text[s + 2] === "-") return { index: s, length: 3 };
        return { index: s, length: 1 };
      case ">":
      case "=":
      case "!":
        return { index: s, length: next === "=" ? 2 : 1 };
      case ":":
      case "&":
      case "|":
        return { index: s, length: next === c ? 2 : 1 };
      case "+":
      case "*":
      case "/":
      case "^":
      case "$":
      case "@":
      case "~":
        return { index: s, length: 1 };
    }
  }
  return null;
};

export const r: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  "percent-operator": { match: percentOperator, alias: "operator" },
  boolean: { match: boolean },
  ellipsis: { match: ellipsis },
  number: [{ match: words(["Inf", "NaN"]) }, { match: number }],
  keyword: { match: keyword },
  operator: { match: operator },
  punctuation: { match: oneOf("(){}[],;") },
};

export const definition: LanguageDefinition = { prism: "r", grammar: r };
