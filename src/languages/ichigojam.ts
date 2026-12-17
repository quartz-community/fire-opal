// IchigoJam BASIC as Obsidian has it: prism-ichigojam.js (no other component changes it, no hook).
// Token types in Obsidian's order: `comment`, `string` (greedy), `number`, `keyword`, `function`,
// `label`, `operator`, `punctuation`. `string` is BASIC's regex exactly (its matcher is reused);
// the rest differ from BASIC's.
import { at, isDigit, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { nextOccurrence } from "../core/textindex";
import { lower, startsWithI, string, wordsDollar } from "./basic";
import type { LanguageDefinition } from "./definition";

const APOSTROPHE = 0x27;
const HASH = 0x23;
const BACKTICK = 0x60;
const DOT = 0x2e;

/** The end of `[^\n\r]*` at `from` (U+2028 and U+2029 are part of it): by lookup. */
function crlfEnd(text: string, from: number): number {
  const lf = nextOccurrence(text, "\n", from);
  const cr = nextOccurrence(text, "\r", from);
  if (lf < 0) return cr < 0 ? text.length : cr;
  return cr < 0 || lf < cr ? lf : cr;
}

/**
 * `(?:\B'|REM)(?:[^\n\r]*)` (i flag): a `'` with no word character before it, or `REM` anywhere
 * (no `\b` on either side: `PREMIUM` holds a comment), then the rest of the line up to `\n` or
 * `\r` (only those two).
 */
export const comment: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === APOSTROPHE) {
      if (isWord(at(text, s - 1))) continue;
    } else if (lower(c) !== 0x72 || !startsWithI(text, "rem", s)) continue;
    return { index: s, length: crlfEnd(text, s + 1) - s };
  }
  return null;
};

/** `[0-9A-F]` (i flag) */
function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
}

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

/**
 * `\B#[0-9A-F]+|\B`[01]+|(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:E[+-]?\d+)?` (i flag): the exponent belongs
 * to the decimal alternatives only. `#`, `` ` `` and `.` are no word characters, so their `\B`
 * means no word character before them.
 */
export const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (isDigit(c)) {
      if (isWord(at(text, s - 1))) continue;
      let e = s + 1;
      while (isDigit(at(text, e))) e++;
      if (at(text, e) === DOT) {
        e++;
        while (isDigit(at(text, e))) e++;
      }
      return { index: s, length: exponentEnd(text, e) - s };
    }
    if (c === HASH) {
      if (isWord(at(text, s - 1)) || !isHex(at(text, s + 1))) continue;
      let e = s + 2;
      while (isHex(at(text, e))) e++;
      return { index: s, length: e - s };
    }
    if (c === BACKTICK) {
      const d = at(text, s + 1);
      if (isWord(at(text, s - 1)) || (d !== 0x30 && d !== 0x31)) continue;
      let e = s + 2;
      for (let b = at(text, e); b === 0x30 || b === 0x31; b = at(text, e)) e++;
      return { index: s, length: e - s };
    }
    if (c === DOT && !isWord(at(text, s - 1)) && isDigit(at(text, s + 1))) {
      let e = s + 2;
      while (isDigit(at(text, e))) e++;
      return { index: s, length: exponentEnd(text, e) - s };
    }
  }
  return null;
};

/** The keyword regex's alternatives (lower case), in its order. */
const KEYWORDS: readonly string[] = [
  "beep",
  "bps",
  "case",
  "clear",
  "clk",
  "clo",
  "clp",
  "cls",
  "clt",
  "clv",
  "cont",
  "copy",
  "else",
  "end",
  "file",
  "files",
  "for",
  "gosub",
  "goto",
  "gsb",
  "if",
  "input",
  "kbd",
  "led",
  "let",
  "list",
  "load",
  "locate",
  "lrun",
  "new",
  "next",
  "out",
  "play",
  "poke",
  "print",
  "pwm",
  "rem",
  "renum",
  "reset",
  "return",
  "right",
  "rtn",
  "run",
  "save",
  "scroll",
  "sleep",
  "srnd",
  "step",
  "stop",
  "sub",
  "tempo",
  "then",
  "to",
  "uart",
  "video",
  "wait",
];

/** The function regex's alternatives (lower case), in its order. */
const FUNCTIONS: readonly string[] = [
  "abs",
  "ana",
  "asc",
  "bin",
  "btn",
  "dec",
  "end",
  "free",
  "help",
  "hex",
  "i2cr",
  "i2cw",
  "in",
  "inkey",
  "len",
  "line",
  "peek",
  "rnd",
  "scr",
  "sound",
  "str",
  "tick",
  "usr",
  "ver",
  "vpeek",
  "zer",
];

/** `(?:\B@\S+)`: an `@` with no word character before it, and the non-spaces after it. */
export const label: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "@", from); q >= 0; q = nextOccurrence(text, "@", q + 1)) {
    if (isWord(at(text, q - 1))) continue;
    let e = q + 1;
    while (e < text.length && !isSpace(text.charCodeAt(e))) e++;
    if (e > q + 1) return { index: q, length: e - q };
  }
  return null;
};

const WORD_OPERATORS = ["and", "not", "or"];

/** `<[=>]?|>=?|\|\||&&|[+\-*\/=|&^~!]|\b(?:AND|NOT|OR)\b` (i flag) */
export const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    switch (c) {
      case 0x3c: {
        const d = at(text, s + 1);
        return { index: s, length: d === 0x3d || d === 0x3e ? 2 : 1 };
      }
      case 0x3e:
        return { index: s, length: at(text, s + 1) === 0x3d ? 2 : 1 };
      case 0x7c: // |
      case 0x26: // &
        return { index: s, length: at(text, s + 1) === c ? 2 : 1 };
      case 0x2b:
      case 0x2d:
      case 0x2a:
      case 0x2f:
      case 0x3d:
      case 0x5e:
      case 0x7e:
      case 0x21:
        return { index: s, length: 1 };
    }
    if (!isWord(c)) continue;
    if (!isWord(at(text, s - 1))) {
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

export const ichigojam: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  number: { match: number },
  keyword: { match: wordsDollar(KEYWORDS) },
  function: { match: wordsDollar(FUNCTIONS) },
  label: { match: label },
  operator: { match: operator },
  punctuation: { match: oneOf("[,;:()]") },
};

export const definition: LanguageDefinition = { prism: "ichigojam", grammar: ichigojam };
