// Icon as Obsidian has it: prism-icon.js (no other component changes it, no hook). Token types in
// Obsidian's order.
import { at, isBoundary, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import type { LanguageDefinition } from "./definition";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";

const QUOTE = 0x22;
const APOSTROPHE = 0x27;
const BACKSLASH = 0x5c;
const UNDERSCORE = 0x5f;
const CR = 0x0d;
const LF = 0x0a;

/** `#.*` */
const comment: Matcher = (text, from) => {
  const s = nextOccurrence(text, "#", from);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 1) - s };
};

/**
 * The end of a string whose quote `q` is at `i`, or -1:
 * `Q(?:(?!Q)[^\\\r\n_]|\\.|_(?!Q)(?:\r\n|[\s\S]))*Q`. Each alternative starts with a different
 * character, so the loop is deterministic, and giving back iterations leaves a `\`, a `_` or a
 * character other than `Q` before the closing quote: the first character the loop can't take
 * decides. `_` is Icon's line continuation: it takes the next character (or `\r\n`), any but `Q`.
 * Where the body from a position ends doesn't depend on where the string started: memoized,
 * one memo per quote.
 */
function stringEnd(text: string, i: number, q: number): number {
  return memoized(memo(text, q === QUOTE ? "icon-string-dq" : "icon-string-sq"), i + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === q) return { done: k + 1 };
    if (c === CR || c === LF) return { done: -1 };
    if (c === BACKSLASH) {
      // `\\.`: any character but a line terminator
      if (k + 1 >= text.length || isLineTerminator(text.charCodeAt(k + 1))) return { done: -1 };
      return k + 2;
    }
    if (c === UNDERSCORE) {
      // `_(?!Q)(?:\r\n|[\s\S])`
      if (k + 1 >= text.length) return { done: -1 };
      const n = text.charCodeAt(k + 1);
      if (n === q) return { done: -1 };
      return n === CR && at(text, k + 2) === LF ? k + 3 : k + 2;
    }
    return k + 1;
  });
}

/** `(["'])…\1` (greedy): the leftmost quote whose string closes. */
const string: Matcher = (text, from) => {
  let d = nextOccurrence(text, '"', from);
  let s = nextOccurrence(text, "'", from);
  while (d >= 0 || s >= 0) {
    if (d >= 0 && (s < 0 || d < s)) {
      const end = stringEnd(text, d, QUOTE);
      if (end >= 0) return { index: d, length: end - d };
      d = nextOccurrence(text, '"', d + 1);
    } else {
      const end = stringEnd(text, s, APOSTROPHE);
      if (end >= 0) return { index: s, length: end - s };
      s = nextOccurrence(text, "'", s + 1);
    }
  }
  return null;
};

/** `[a-z\d]` (i flag, no `u`: ASCII letters only) */
const isAlnum = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);

function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `\b(?:\d+r[a-z\d]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)\b` at a digit `s` with `\b` before it: the
 * end, or -1. The regex's choices, in its backtracking order: a radix literal; then the decimal
 * with its fraction and exponent, without the exponent, without either (giving back digits only
 * ever leaves a digit next, where `\b` fails).
 */
function numberAt(text: string, s: number): number {
  const d = digitsEnd(text, s);
  // \d+r[a-z\d]+\b (i flag)
  const r = at(text, d);
  if (r === 0x72 || r === 0x52) {
    let e = d + 1;
    while (e < text.length && isAlnum(text.charCodeAt(e))) e++;
    if (e > d + 1 && isBoundary(text, e)) return e;
  }
  // (?:\.\d+)?
  let b = d;
  if (at(text, d) === 0x2e && isDigit(at(text, d + 1))) b = digitsEnd(text, d + 1);
  // (?:e[+-]?\d+)? after the fraction (or the digits)
  const e = at(text, b);
  if (e === 0x65 || e === 0x45) {
    let k = b + 1;
    const sign = at(text, k);
    if (sign === 0x2b || sign === 0x2d) k++;
    if (isDigit(at(text, k))) {
      const x = digitsEnd(text, k);
      if (isBoundary(text, x)) return x;
    }
  }
  if (isBoundary(text, b)) return b;
  // without the fraction: `\b` right after the digits (a `.` follows them, so it holds)
  if (b > d && isBoundary(text, d)) return d;
  return -1;
}

/** `\b(?:…)\b|\.\d+\b` (i flag) */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (isDigit(c)) {
      if (!isBoundary(text, s)) continue;
      const end = numberAt(text, s);
      if (end >= 0) return { index: s, length: end - s };
    } else if (c === 0x2e && isDigit(at(text, s + 1))) {
      const end = digitsEnd(text, s + 1);
      if (isBoundary(text, end)) return { index: s, length: end - s };
    }
  }
  return null;
};

const BUILTIN_KEYWORDS = new Set([
  "allocated",
  "ascii",
  "clock",
  "collections",
  "cset",
  "current",
  "date",
  "dateline",
  "digits",
  "dump",
  "e",
  "error",
  "errornumber",
  "errortext",
  "errorvalue",
  "errout",
  "fail",
  "features",
  "file",
  "host",
  "input",
  "lcase",
  "letters",
  "level",
  "line",
  "main",
  "null",
  "output",
  "phi",
  "pi",
  "pos",
  "progname",
  "random",
  "regions",
  "source",
  "storage",
  "subject",
  "time",
  "trace",
  "ucase",
  "version",
]);

/**
 * `&(?:allocated|…|version)\b`: every alternative is letters, so `\b` after one holds only where
 * the word after the `&` ends. The match is the `&` and that whole word, if it is listed.
 */
const builtinKeyword: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "&", from); s >= 0; s = nextOccurrence(text, "&", s + 1)) {
    let e = s + 1;
    while (e < text.length && isWord(text.charCodeAt(e))) e++;
    if (e > s + 1 && BUILTIN_KEYWORDS.has(text.slice(s + 1, e))) return { index: s, length: e - s };
  }
  return null;
};

/** `\$\w+` */
const directive: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "$", from); s >= 0; s = nextOccurrence(text, "$", s + 1)) {
    let e = s + 1;
    while (e < text.length && isWord(text.charCodeAt(e))) e++;
    if (e > s + 1) return { index: s, length: e - s };
  }
  return null;
};

const keyword = words([
  "break",
  "by",
  "case",
  "create",
  "default",
  "do",
  "else",
  "end",
  "every",
  "fail",
  "global",
  "if",
  "initial",
  "invocable",
  "link",
  "local",
  "next",
  "not",
  "of",
  "procedure",
  "record",
  "repeat",
  "return",
  "static",
  "suspend",
  "then",
  "to",
  "until",
  "while",
]);

/**
 * `\b(?!\d)\w+(?=\s*[({]|\s*!\s*\[)`: a whole word (giving back characters leaves a word
 * character next, which the lookahead rejects) not starting with a digit.
 */
const fn: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    const start = s;
    while (s < n && isWord(text.charCodeAt(s))) s++;
    // `\b` at a word character: only at the word's start (`from` may be inside a word)
    if (isDigit(text.charCodeAt(start)) || !isBoundary(text, start)) {
      // the rest of this word has no `\b` before a word character either
      s--;
      continue;
    }
    let k = s;
    while (k < n && isSpace(text.charCodeAt(k))) k++;
    const c = at(text, k);
    if (c === 0x28 || c === 0x7b) return { index: start, length: s - start };
    if (c === 0x21) {
      k++;
      while (k < n && isSpace(text.charCodeAt(k))) k++;
      if (at(text, k) === 0x5b) return { index: start, length: s - start };
    }
    s--;
  }
  return null;
};

const OPERATOR_START = new Uint8Array(128);
for (const ch of "+-:/?@^%&=~*|<>!.\\") OPERATOR_START[ch.charCodeAt(0)] = 1;

/**
 * The operator at `s`, its length or 0, the alternatives in the regex's order (each quantifier
 * greedy, and nothing after them that could fail):
 * `[+-]:(?!=)|(?:[\/?@^%&]|\+\+?|--?|==?=?|~==?=?|\*\*?|\|\|\|?|<(?:->?|<?=?)|>>?=?)(?::=)?|
 * :(?:=:?)?|[!.\\|~]`
 */
function operatorLength(text: string, s: number): number {
  const c = text[s]!;
  const n = text[s + 1];
  if ((c === "+" || c === "-") && n === ":" && text[s + 2] !== "=") return 2;
  let g = 0;
  switch (c) {
    case "/":
    case "?":
    case "@":
    case "^":
    case "%":
    case "&":
      g = 1;
      break;
    case "+":
    case "-":
    case "*":
      g = n === c ? 2 : 1;
      break;
    case "=":
      g = n === "=" ? (text[s + 2] === "=" ? 3 : 2) : 1;
      break;
    case "~":
      if (n === "=") g = text[s + 2] === "=" ? (text[s + 3] === "=" ? 4 : 3) : 2;
      break;
    case "|":
      if (n === "|") g = text[s + 2] === "|" ? 3 : 2;
      break;
    case "<":
      if (n === "-") g = text[s + 2] === ">" ? 3 : 2;
      else if (n === "<") g = text[s + 2] === "=" ? 3 : 2;
      else g = n === "=" ? 2 : 1;
      break;
    case ">":
      if (n === ">") g = text[s + 2] === "=" ? 3 : 2;
      else g = n === "=" ? 2 : 1;
      break;
  }
  if (g) return text.startsWith(":=", s + g) ? g + 2 : g;
  if (c === ":") return n === "=" ? (text[s + 2] === ":" ? 3 : 2) : 1;
  return c === "!" || c === "." || c === "\\" || c === "|" || c === "~" ? 1 : 0;
}

const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c >= 128 || !OPERATOR_START[c]) continue;
    const length = operatorLength(text, s);
    if (length) return { index: s, length };
  }
  return null;
};

export const icon: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  number: { match: number },
  "builtin-keyword": { match: builtinKeyword, alias: "variable" },
  directive: { match: directive, alias: "builtin" },
  keyword: { match: keyword },
  function: { match: fn },
  operator: { match: operator },
  punctuation: { match: oneOf("[](){},;") },
};

export const definition: LanguageDefinition = { prism: "icon", grammar: icon };
