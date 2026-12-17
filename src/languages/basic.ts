// BASIC as Obsidian has it: prism-basic.js (VB.NET extends it). Token types in Obsidian's order.
import { at, isBoundary, isDigit, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
export function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case. */
export function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

/**
 * `(?:!|REM\b).+` (i flag): a `!`, or `REM` (no `\b` before it) with a `\b` after, then at least
 * one character of the line.
 */
export const comment: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    let body: number;
    if (c === 0x21) body = s + 1;
    else if (lower(c) === 0x72 && startsWithI(text, "rem", s) && !isWord(at(text, s + 3)))
      body = s + 3;
    else continue;
    if (body < n && !isLineTerminator(text.charCodeAt(body)))
      return { index: s, length: nextLineEnd(text, body) - s };
  }
  return null;
};

/** `^REM` (i flag): only at the start of the text (no `m` flag). */
const commentKeyword: Matcher = (text, from) =>
  from === 0 && startsWithI(text, "rem", 0) ? { index: 0, length: 3 } : null;

/** `[!#$%&'()*,\/:;<=>?^\w +\-.]`: a string's character (no `"`, `@`, `[`, `\`, `]`, tab, …). */
const STRING_CHAR = new Uint8Array(128);
for (const ch of "!#$%&'()*,/:;<=>?^ +-.") STRING_CHAR[ch.charCodeAt(0)] = 1;
for (let c = 0; c < 128; c++) if (isWord(c)) STRING_CHAR[c] = 1;

/**
 * The end of `"(?:""|[…])*"` at the quote `i`, or -1. The loop takes doubled quotes and the
 * class's characters; where it stops on anything but a single `"`, the regex gives iterations
 * back down to the last doubled quote and closes on its first half (none: no match).
 */
export function stringEnd(text: string, i: number): number {
  // Where the scan from a position ends doesn't depend on where the string started, so long
  // scans are remembered (from the 65th step on): a closing quote's end, or, without one, the
  // last doubled quote found (stored as -(position + 2); -1 for none; one before the position
  // it is read at isn't on that reader's way, and it keeps its own).
  const n = text.length;
  let m: Map<number, number> | undefined;
  let path: number[] | undefined;
  let k = i + 1;
  let steps = 0;
  let close = -1;
  let lastDoubled = -1;
  for (;;) {
    if (++steps > 64) {
      if (steps === 65) m = memo(text, "basic-string")();
      // only at two neighbouring positions in every 32: a scan steps 1 or 2, so it can't pass
      // both, and the memo stays small for one long string
      if (m && (k & 31) < 2) {
        const v = m.get(k);
        if (v !== undefined) {
          if (v >= 0) close = v;
          else if (-v - 2 >= k) lastDoubled = -v - 2;
          break;
        }
        (path ??= []).push(k);
      }
    }
    if (k >= n) break;
    const c = text.charCodeAt(k);
    if (c === 0x22) {
      if (k + 1 < n && text.charCodeAt(k + 1) === 0x22) {
        lastDoubled = k;
        k += 2;
      } else {
        close = k + 1;
        break;
      }
    } else if (c < 128 && STRING_CHAR[c]) k++;
    else break;
  }
  if (m && path) {
    const v = close >= 0 ? close : lastDoubled >= 0 ? -(lastDoubled + 2) : -1;
    for (const p of path) m.set(p, v);
  }
  return close >= 0 ? close : lastDoubled >= 0 ? lastDoubled + 1 : -1;
}

/** `"(?:""|[!#$%&'()*,\/:;<=>?^\w +\-.])*"` (greedy) */
export const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    const end = stringEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** The end of `(?:E[+-]?\d+)?` (i flag) at `e`. */
function exponentEnd(text: string, e: number): number {
  if (lower(at(text, e)) !== 0x65) return e;
  let k = e + 1;
  const c = at(text, k);
  if (c === 0x2b || c === 0x2d) k++;
  if (!isDigit(at(text, k))) return e;
  while (isDigit(at(text, k))) k++;
  return k;
}

/** `(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:E[+-]?\d+)?` (i flag) */
export const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (isDigit(c)) {
      if (isWord(at(text, s - 1))) continue;
      let e = s + 1;
      while (isDigit(at(text, e))) e++;
      if (at(text, e) === 0x2e) {
        e++;
        while (isDigit(at(text, e))) e++;
      }
      return { index: s, length: exponentEnd(text, e) - s };
    }
    // \B before a `.`: no word character before it
    if (c === 0x2e && !isWord(at(text, s - 1)) && isDigit(at(text, s + 1))) {
      let e = s + 2;
      while (isDigit(at(text, e))) e++;
      return { index: s, length: exponentEnd(text, e) - s };
    }
  }
  return null;
};

/**
 * `\b(?:A|B|…)(?:\$|\b)` (i flag) for `alternatives` (lower case, in the regex's order, an
 * optional group spelled out as its choices followed by the bare word): the first that is
 * followed by a `$` (taken) or a `\b`.
 */
export function wordsDollar(alternatives: readonly string[]): Matcher {
  // the alternatives by first letter (lower case), in order
  const byFirst: Array<string[] | undefined> = [];
  for (const w of alternatives) (byFirst[w.charCodeAt(0)] ??= []).push(w);
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      const c = text.charCodeAt(i);
      if (!isWord(c)) continue;
      // a word: only its start can be a boundary
      const candidates = byFirst[lower(c)];
      if (candidates && !isWord(at(text, i - 1))) {
        for (const w of candidates) {
          if (!startsWithI(text, w, i)) continue;
          const e = i + w.length;
          if (at(text, e) === 0x24) return { index: i, length: w.length + 1 };
          if (!isWord(at(text, e))) return { index: i, length: w.length };
        }
      }
      // past the word (the character after it is no word start either)
      while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
    }
    return null;
  };
}

/**
 * The keyword regex's alternatives (lower case), in its order, an optional group spelled out as
 * its choices followed by the bare word (`CALL(?: ABSOLUTE)?`: `call absolute`, `call`).
 */
export const KEYWORDS: readonly string[] = [
  "as",
  "beep",
  "bload",
  "bsave",
  "call absolute",
  "call",
  "case",
  "chain",
  "chdir",
  "clear",
  "close",
  "cls",
  "com",
  "common",
  "const",
  "data",
  "declare",
  "def fn",
  "def seg",
  "defdbl",
  "defint",
  "deflng",
  "defsng",
  "defstr",
  "dim",
  "do",
  "double",
  "else",
  "elseif",
  "end",
  "environ",
  "erase",
  "error",
  "exit",
  "field",
  "files",
  "for",
  "function",
  "get",
  "gosub",
  "goto",
  "if",
  "input",
  "integer",
  "ioctl",
  "key",
  "kill",
  "line input",
  "locate",
  "lock",
  "long",
  "loop",
  "lset",
  "mkdir",
  "name",
  "next",
  "off",
  "on com",
  "on error",
  "on key",
  "on timer",
  "on",
  "open",
  "option base",
  "out",
  "poke",
  "put",
  "read",
  "redim",
  "rem",
  "restore",
  "resume",
  "return",
  "rmdir",
  "rset",
  "run",
  "select case",
  "shared",
  "shell",
  "single",
  "sleep",
  "static",
  "step",
  "stop",
  "string",
  "sub",
  "swap",
  "system",
  "then",
  "timer",
  "to",
  "troff",
  "tron",
  "type",
  "unlock",
  "until",
  "using",
  "view print",
  "wait",
  "wend",
  "while",
  "write",
];

/** The function regex's alternatives (lower case), in its order. */
export const FUNCTIONS: readonly string[] = [
  "abs",
  "access",
  "acos",
  "angle",
  "area",
  "arithmetic",
  "array",
  "asin",
  "ask",
  "at",
  "atn",
  "base",
  "begin",
  "break",
  "cause",
  "ceil",
  "chr",
  "clip",
  "collate",
  "color",
  "con",
  "cos",
  "cosh",
  "cot",
  "csc",
  "date",
  "datum",
  "debug",
  "decimal",
  "def",
  "deg",
  "degrees",
  "delete",
  "det",
  "device",
  "display",
  "dot",
  "elapsed",
  "eps",
  "erasable",
  "exline",
  "exp",
  "external",
  "extype",
  "filetype",
  "fixed",
  "fp",
  "go",
  "graph",
  "handler",
  "idn",
  "image",
  "in",
  "int",
  "internal",
  "ip",
  "is",
  "keyed",
  "lbound",
  "lcase",
  "left",
  "len",
  "length",
  "let",
  "line",
  "lines",
  "log",
  "log10",
  "log2",
  "ltrim",
  "margin",
  "mat",
  "max",
  "maxnum",
  "mid",
  "min",
  "missing",
  "mod",
  "native",
  "nul",
  "numeric",
  "of",
  "option",
  "ord",
  "organization",
  "outin",
  "output",
  "pi",
  "point",
  "pointer",
  "points",
  "pos",
  "print",
  "program",
  "prompt",
  "rad",
  "radians",
  "randomize",
  "record",
  "recsize",
  "rectype",
  "relative",
  "remainder",
  "repeat",
  "rest",
  "retry",
  "rewrite",
  "right",
  "rnd",
  "round",
  "rtrim",
  "same",
  "sec",
  "select",
  "sequential",
  "set",
  "setter",
  "sgn",
  "sin",
  "sinh",
  "size",
  "skip",
  "sqr",
  "standard",
  "status",
  "str",
  "stream",
  "style",
  "tab",
  "tan",
  "tanh",
  "template",
  "text",
  "there",
  "time",
  "timeout",
  "trace",
  "transform",
  "truncate",
  "ubound",
  "ucase",
  "use",
  "val",
  "variable",
  "viewport",
  "when",
  "window",
  "with",
  "zer",
  "zonewidth",
];

const WORD_OPERATORS = ["and", "eqv", "imp", "not", "or", "xor"];

/** `<[=>]?|>=?|[+\-*\/^=&]|\b(?:AND|EQV|IMP|NOT|OR|XOR)\b` (i flag) */
export const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x3c) {
      const d = at(text, s + 1);
      return { index: s, length: d === 0x3d || d === 0x3e ? 2 : 1 };
    }
    if (c === 0x3e) return { index: s, length: at(text, s + 1) === 0x3d ? 2 : 1 };
    if (
      c === 0x2b ||
      c === 0x2d ||
      c === 0x2a ||
      c === 0x2f ||
      c === 0x5e ||
      c === 0x3d ||
      c === 0x26
    )
      return { index: s, length: 1 };
    if (!isWord(c)) continue;
    if (isBoundary(text, s)) {
      for (const w of WORD_OPERATORS) {
        if (startsWithI(text, w, s) && !isWord(at(text, s + w.length)))
          return { index: s, length: w.length };
      }
    }
    // past the word (no operator starts inside it)
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

export const keyword = wordsDollar(KEYWORDS);
export const fn = wordsDollar(FUNCTIONS);
export const punctuation = oneOf(",;:()");

export const basic: Grammar = {
  comment: { match: comment, inside: { keyword: { match: commentKeyword } } },
  string: { match: string, greedy: true },
  number: { match: number },
  keyword: { match: keyword },
  function: { match: fn },
  operator: { match: operator },
  punctuation: { match: punctuation },
};

export const definition: LanguageDefinition = { prism: "basic", grammar: basic };
