// VHDL as Obsidian has it: prism-vhdl.js (no other component changes it, no hook). Token types
// in Obsidian's order. No pattern is greedy and none has an `inside` grammar, so there are no
// rematches: every matcher runs once over each fragment between the tokens found so far.
import { at, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { located, memo, memoized, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const QUOTE = 0x22;
const APOSTROPHE = 0x27;
const BACKSLASH = 0x5c;

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** `[\da-f]` (i flag) */
const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/** `[01uxzwlh-]` (i flag): a `std_logic` value. */
function isLogic(c: number): boolean {
  if (c === 0x30 || c === 0x31 || c === 0x2d) return true;
  const l = lower(c);
  return l === 0x75 || l === 0x78 || l === 0x7a || l === 0x77 || l === 0x6c || l === 0x68;
}

/** The end of the `\w*` run at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `/--.+/`: a `--` with at least one character before the line terminator. */
const comment: Matcher = (text, from) => {
  for (let s = text.indexOf("--", from); s >= 0; s = text.indexOf("--", s + 1)) {
    if (s + 2 >= text.length || isLineTerminator(text.charCodeAt(s + 2))) continue;
    let e = s + 3;
    while (e < text.length && !isLineTerminator(text.charCodeAt(e))) e++;
    return { index: s, length: e - s };
  }
  return null;
};

/** `"[\da-f_]+"` (`hex`) or `"[01uxzwlh-]+"` at the quote `q`: the end, or -1. */
function vectorEnd(text: string, q: number, digit: (c: number) => boolean): number {
  let k = q + 1;
  while (k < text.length && digit(text.charCodeAt(k))) k++;
  return k > q + 1 && at(text, k) === QUOTE ? k + 1 : -1;
}

const isBitStringDigit = (c: number) => isHex(c) || c === 0x5f;

/**
 * `\b[oxb]"[\da-f_]+"|"[01uxzwlh-]+"` (i flag): a match starts at a quote or at the letter
 * before one, so the quotes in order give the starts in order (the letter before a quote first).
 */
const vector: Matcher = (text, from) => {
  for (let q = text.indexOf('"', from); q >= 0; q = text.indexOf('"', q + 1)) {
    // `\b[oxb]"`: the letter at q - 1 is a word character, so `\b` needs a non-word before it
    const p = q - 1;
    if (p >= from) {
      const l = lower(text.charCodeAt(p));
      if ((l === 0x6f || l === 0x78 || l === 0x62) && !isWord(at(text, p - 1))) {
        const end = vectorEnd(text, q, isBitStringDigit);
        if (end >= 0) return { index: p, length: end - p };
      }
    }
    const end = vectorEnd(text, q, isLogic);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/**
 * `"\S+?"(?=\()`: the lazy loop stops at the first `"(` it reaches (two characters on at the
 * least), and fails at a white space character or the end. A white space character between a
 * quote and the next `"(` fails every quote before it too, so the search goes on after it: each
 * character is looked at once.
 */
const quotedFunction: Matcher = (text, from) => {
  let call = -2; // the first `"(` at or after the last lookup's start (-1: none), -2: none yet
  for (let q = text.indexOf('"', from); q >= 0;) {
    if (call === -2 || (call >= 0 && call < q + 2)) call = nextOccurrence(text, '"(', q + 2);
    if (call < 0) return null;
    let k = q + 1;
    while (k < call && !isSpace(text.charCodeAt(k))) k++;
    if (k === call) return { index: q, length: call + 1 - q };
    q = text.indexOf('"', k + 1);
  }
  return null;
};

/**
 * `"(?:[^\\"\r\n]|\\(?:\r\n|[\s\S]))*"` at the quote `q`: the end, or -1. A backslash takes the
 * next character (or `\r\n`), so the first unescaped `"` closes it; an unescaped CR or LF, or the
 * end, fails it (U+2028 and U+2029 are string characters). Memoized, on the text this one is a
 * fragment of: where the body from a position ends doesn't depend on where it started.
 */
function stringEnd(text: string, q: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "vhdl-string"), q + 1 + offset, (k) => {
    if (k >= root.length) return { done: -1 };
    const c = root.charCodeAt(k);
    if (c === QUOTE) return { done: k + 1 };
    if (c === BACKSLASH) {
      if (k + 1 >= root.length) return { done: -1 };
      return root.charCodeAt(k + 1) === 0x0d && at(root, k + 2) === 0x0a ? k + 3 : k + 2;
    }
    return c === 0x0a || c === 0x0d ? { done: -1 } : k + 1;
  });
  return e >= 0 && e <= offset + text.length ? e - offset : -1;
}

const string: Matcher = (text, from) => {
  for (let q = text.indexOf('"', from); q >= 0; q = text.indexOf('"', q + 1)) {
    const end = stringEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** `\b'\w+`: a `'` between two word characters, and the word after it. */
const attribute: Matcher = (text, from) => {
  for (let q = text.indexOf("'", from); q >= 0; q = text.indexOf("'", q + 1)) {
    if (isWord(at(text, q - 1)) && isWord(at(text, q + 1)))
      return { index: q, length: wordEnd(text, q + 1) - q };
  }
  return null;
};

type ByFirst = Array<string[] | undefined>;

function byFirstLetter(list: readonly string[]): ByFirst {
  const byFirst: ByFirst = [];
  for (const w of list) (byFirst[w.charCodeAt(0)] ??= []).push(w);
  return byFirst;
}

/**
 * The length of the first of the words (lower case, in the regex's order) at `i` that ends at a
 * `\b`, ignoring ASCII case, or 0. The caller has checked the `\b` before `i`.
 */
function wordAtI(byFirst: ByFirst, text: string, i: number): number {
  const candidates = byFirst[lower(text.charCodeAt(i))];
  if (!candidates) return 0;
  const n = text.length;
  for (const w of candidates) {
    const end = i + w.length;
    if (end > n || isWord(at(text, end))) continue;
    let k = 1;
    while (k < w.length && lower(text.charCodeAt(i + k)) === w.charCodeAt(k)) k++;
    if (k === w.length) return w.length;
  }
  return 0;
}

/** `\b(?:a|b|…)\b` (i flag): the first of `list` (lower case, in order) at a word boundary. */
function wordsI(list: readonly string[]): Matcher {
  const byFirst = byFirstLetter(list);
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      if (!isWord(text.charCodeAt(i))) continue;
      if (!isWord(at(text, i - 1))) {
        const length = wordAtI(byFirst, text, i);
        if (length) return { index: i, length };
      }
      // past the word (no boundary inside it)
      while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
    }
    return null;
  };
}

const KEYWORDS = [
  "access",
  "after",
  "alias",
  "all",
  "architecture",
  "array",
  "assert",
  "attribute",
  "begin",
  "block",
  "body",
  "buffer",
  "bus",
  "case",
  "component",
  "configuration",
  "constant",
  "disconnect",
  "downto",
  "else",
  "elsif",
  "end",
  "entity",
  "exit",
  "file",
  "for",
  "function",
  "generate",
  "generic",
  "group",
  "guarded",
  "if",
  "impure",
  "in",
  "inertial",
  "inout",
  "is",
  "label",
  "library",
  "linkage",
  "literal",
  "loop",
  "map",
  "new",
  "next",
  "null",
  "of",
  "on",
  "open",
  "others",
  "out",
  "package",
  "port",
  "postponed",
  "private",
  "procedure",
  "process",
  "pure",
  "range",
  "record",
  "register",
  "reject",
  "report",
  "return",
  "select",
  "severity",
  "shared",
  "signal",
  "subtype",
  "then",
  "to",
  "transport",
  "type",
  "unaffected",
  "units",
  "until",
  "use",
  "variable",
  "view",
  "wait",
  "when",
  "while",
  "with",
];

/** `\w+(?=\()`: a word run (from `from` on, so possibly a word's tail) followed by `(`. */
const fn: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    const e = wordEnd(text, s + 1);
    if (at(text, e) === 0x28) return { index: s, length: e - s };
    s = e;
  }
  return null;
};

/** `(?:e[-+]?\d+)?` at `i` (i flag): its end (`i` without an exponent). */
function exponentEnd(text: string, i: number): number {
  if (lower(at(text, i)) !== 0x65) return i;
  let k = i + 1;
  const c = at(text, k);
  if (c === 0x2b || c === 0x2d) k++;
  if (!isDigit(at(text, k))) return i;
  while (isDigit(at(text, k))) k++;
  return k;
}

const isBasedDigit = (c: number) => isHex(c) || c === 0x5f || c === 0x2e;

/** `\b(?:\d+#[\da-f_.]+#|\d[\d_.]*)(?:e[-+]?\d+)?` at the digit `s` (after a non-word): the end. */
function decimalEnd(text: string, s: number): number {
  let k = s + 1;
  while (isDigit(at(text, k))) k++;
  if (at(text, k) === 0x23) {
    let e = k + 1;
    while (e < text.length && isBasedDigit(text.charCodeAt(e))) e++;
    if (e > k + 1 && at(text, e) === 0x23) return exponentEnd(text, e + 1);
  }
  k = s + 1;
  for (;;) {
    const c = at(text, k);
    if (isDigit(c) || c === 0x5f || c === 0x2e) k++;
    else break;
  }
  return exponentEnd(text, k);
}

/** `'[01uxzwlh-]'|\b(?:\d+#[\da-f_.]+#|\d[\d_.]*)(?:e[-+]?\d+)?` (i flag) */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === APOSTROPHE) {
      if (isLogic(at(text, s + 1)) && at(text, s + 2) === APOSTROPHE)
        return { index: s, length: 3 };
    } else if (isDigit(c) && !isWord(at(text, s - 1))) {
      return { index: s, length: decimalEnd(text, s) - s };
    }
  }
  return null;
};

const WORD_OPERATORS = byFirstLetter([
  "abs",
  "and",
  "mod",
  "nand",
  "nor",
  "not",
  "or",
  "rem",
  "rol",
  "ror",
  "sla",
  "sll",
  "sra",
  "srl",
  "xnor",
  "xor",
]);

/** `[<>]=?|:=|[-+*\/&=]|\b(?:abs|…|xor)\b` (i flag) */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x3c || c === 0x3e) return { index: s, length: at(text, s + 1) === 0x3d ? 2 : 1 };
    if (c === 0x3a) {
      if (at(text, s + 1) === 0x3d) return { index: s, length: 2 };
      continue;
    }
    if (c === 0x2d || c === 0x2b || c === 0x2a || c === 0x2f || c === 0x26 || c === 0x3d)
      return { index: s, length: 1 };
    if (isWord(c)) {
      if (!isWord(at(text, s - 1))) {
        const length = wordAtI(WORD_OPERATORS, text, s);
        if (length) return { index: s, length };
      }
      while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
    }
  }
  return null;
};

export const vhdl: Grammar = {
  comment: { match: comment },
  "vhdl-vectors": { match: vector, alias: "number" },
  "quoted-function": { match: quotedFunction, alias: "function" },
  string: { match: string },
  attribute: { match: attribute, alias: "attr-name" },
  keyword: { match: wordsI(KEYWORDS) },
  boolean: { match: wordsI(["false", "true"]) },
  function: { match: fn },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("{}[];(),.:") },
};

export const definition: LanguageDefinition = { prism: "vhdl", grammar: vhdl };
