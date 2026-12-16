// OCaml as Obsidian has it: prism-ocaml.js (no other component changes it, no hook). Token types
// in Obsidian's order. `comment`, `char` and both `string` patterns are greedy.
import { at, isBoundary, isDigit, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { words } from "../core/match";
import {
  INDEX_MIN_LENGTH,
  indexOf,
  located,
  memo,
  memoized,
  nextOccurrence,
  type TextIndex,
} from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const QUOTE = 0x27; // '
const DQUOTE = 0x22;
const BACKSLASH = 0x5c;
const DOT = 0x2e;
const CR = 0x0d;
const LF = 0x0a;

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** `[0-9a-f]` with the `i` flag */
function isHex(c: number): boolean {
  const l = lower(c);
  return isDigit(c) || (l >= 0x61 && l <= 0x66);
}

/** The end of the run of characters `ok` accepts from `i`. */
function runOf(text: string, i: number, ok: (c: number) => boolean): number {
  while (i < text.length && ok(text.charCodeAt(i))) i++;
  return i;
}

/** `\(\*[\s\S]*?\*\)`: a `(*` closed by the first `*)` after it (`(*)` is no comment). */
const comment: Matcher = (text, from) => {
  const q = nextOccurrence(text, "(*", from);
  if (q < 0) return null;
  // no `*)` after the first `(*`: none after any later one either
  const close = nextOccurrence(text, "*)", q + 2);
  return close < 0 ? null : { index: q, length: close + 2 - q };
};

/**
 * `'(?:[^\\\r\n']|\\(?:.|[ox]?[0-9a-f]{1,3}))'` (i flag) at `q` (a `'`): the end, or -1. After a
 * `\`, `.` (one character, not a line terminator) is tried first; then `[ox]?` and up to three hex
 * digits, of which only the longest run can be followed by the `'` (a shorter one leaves a hex
 * digit where the `'` is needed).
 */
function charEnd(text: string, q: number): number {
  const c = at(text, q + 1);
  if (c < 0) return -1;
  if (c !== BACKSLASH) {
    if (c === CR || c === LF || c === QUOTE) return -1;
    return at(text, q + 2) === QUOTE ? q + 3 : -1;
  }
  const d = at(text, q + 2);
  if (d < 0) return -1;
  if (!isLineTerminator(d) && at(text, q + 3) === QUOTE) return q + 4;
  const hex = (k: number): number => {
    let e = k;
    while (e < k + 3 && e < text.length && isHex(text.charCodeAt(e))) e++;
    return e > k && at(text, e) === QUOTE ? e + 1 : -1;
  };
  const l = lower(d);
  if (l === 0x6f || l === 0x78) {
    const e = hex(q + 3);
    if (e >= 0) return e;
  }
  return hex(q + 2);
}

const char: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "'", from); q >= 0; q = nextOccurrence(text, "'", q + 1)) {
    const end = charEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/**
 * `"(?:\\(?:[\s\S]|\r\n)|[^\\\r\n"])*"` at `q` (a `"`): the end, or -1. A `\` takes the character
 * after it (a `\r\n` after it as one: the `\r` alone leaves a `\n` no unit takes). The scan stops
 * at an unescaped `\r` or `\n` (U+2028 and U+2029 are fine) and has no choices, so where it ends
 * from a position doesn't depend on where the string started: memoized, on the text this one is a
 * fragment of.
 */
function stringEnd(text: string, q: number): number {
  const [root, offset] = located(text);
  const n = root.length;
  const e = memoized(memo(root, "ocaml-string"), q + 1 + offset, (k) => {
    if (k >= n) return { done: -1 };
    const c = root.charCodeAt(k);
    if (c === DQUOTE) return { done: k + 1 };
    if (c === CR || c === LF) return { done: -1 };
    if (c !== BACKSLASH) return k + 1;
    if (k + 1 >= n) return { done: -1 };
    return root.charCodeAt(k + 1) === CR && at(root, k + 2) === LF ? k + 3 : k + 2;
  });
  return e >= 0 && e <= offset + text.length ? e - offset : -1;
}

const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    const end = stringEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** `[a-z_]` (no `i` flag) */
function isIdChar(c: number): boolean {
  return (c >= 0x61 && c <= 0x7a) || c === 0x5f;
}

/**
 * Every closer `|id}` of a long text, by id, positions ascending: one pass. A `|` starts at most
 * one closer, the one whose id is the whole run of `[a-z_]` after it (`}` is no id character), so
 * the runs don't overlap. A table per id instead (`nextOccurrence` of `|id}`) would scan the text
 * once for each distinct id: unclosed `{aaa|{baa|{caa|…` would be quadratic.
 */
const closerTables = new WeakMap<TextIndex, Map<string, number[]>>();

function closers(root: string, index: TextIndex): Map<string, number[]> {
  let table = closerTables.get(index);
  if (!table) {
    table = new Map();
    for (let p = nextOccurrence(root, "|", 0); p >= 0; p = nextOccurrence(root, "|", p + 1)) {
      const e = runOf(root, p + 1, isIdChar);
      if (at(root, e) !== 0x7d) continue;
      const id = root.slice(p + 1, e);
      const list = table.get(id);
      if (list) list.push(p);
      else table.set(id, [p]);
    }
    closerTables.set(index, table);
  }
  return table;
}

/** `text.indexOf("|" + id + "}", from)`, by lookup in the closer table for a long text. */
function nextCloser(text: string, id: string, from: number): number {
  const [root, offset] = located(text);
  const index = text.length < INDEX_MIN_LENGTH ? undefined : indexOf(root);
  if (!index) return text.indexOf("|" + id + "}", from);
  const list = closers(root, index).get(id);
  if (!list) return -1;
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid]! < from + offset) lo = mid + 1;
    else hi = mid;
  }
  if (lo === list.length) return -1;
  const i = list[lo]!;
  return i + id.length + 2 > offset + text.length ? -1 : i - offset;
}

/**
 * `\{([a-z_]*)\|[\s\S]*?\|\1\}`: a quoted string, `{id|` closed by the first `|id}` after it. The
 * id is the whole run of `[a-z_]` (a shorter one leaves a letter where the `|` is needed).
 */
const quotedString: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "{", from); q >= 0; q = nextOccurrence(text, "{", q + 1)) {
    const bar = runOf(text, q + 1, isIdChar);
    if (at(text, bar) !== 0x7c) continue;
    const close = nextCloser(text, text.slice(q + 1, bar), bar + 1);
    // the close is `|`, the id, `}`: as long as `{id|`
    if (close >= 0) return { index: q, length: close + (bar - q + 1) - q };
  }
  return null;
};

/** `\b(?:0b[01][01_]*|0o[0-7][0-7_]*)\b` (i flag) */
const binaryOctal: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (text.charCodeAt(s) !== 0x30 || isWord(at(text, s - 1))) continue;
    const l = lower(at(text, s + 1));
    const ok =
      l === 0x62
        ? (c: number) => c === 0x30 || c === 0x31
        : l === 0x6f
          ? (c: number) => c >= 0x30 && c <= 0x37
          : undefined;
    if (!ok || !ok(at(text, s + 2))) continue;
    const e = runOf(text, s + 3, (c) => ok(c) || c === 0x5f);
    if (!isWord(at(text, e))) return { index: s, length: e - s };
  }
  return null;
};

/**
 * The end of a number from `s` (a digit or hex digit already checked): `[D_]*` then
 * `(?:\.[D_]*)?(?:E[+-]?\d[\d_]*)?(?!\w)`. When the lookahead fails after the full match, the
 * regex backtracks to the number without its fraction (the `.` then is no word character); every
 * other choice leaves a word character after it. -1 for no match.
 */
function numberEnd(text: string, i: number, digit: (c: number) => boolean, exp: number): number {
  const ok = (c: number) => digit(c) || c === 0x5f;
  const e1 = runOf(text, i, ok);
  let e = e1;
  if (at(text, e) === DOT) e = runOf(text, e + 1, ok);
  if (lower(at(text, e)) === exp) {
    let k = e + 1;
    const sign = at(text, k);
    if (sign === 0x2b || sign === 0x2d) k++;
    if (isDigit(at(text, k))) e = runOf(text, k + 1, (c) => isDigit(c) || c === 0x5f);
  }
  if (!isWord(at(text, e))) return e;
  return e > e1 && at(text, e1) === DOT ? e1 : -1;
}

/** `\b0x[a-f0-9][a-f0-9_]*(?:\.[a-f0-9_]*)?(?:p[+-]?\d[\d_]*)?(?!\w)` (i flag) */
const hexNumber: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (text.charCodeAt(s) !== 0x30 || isWord(at(text, s - 1))) continue;
    if (lower(at(text, s + 1)) !== 0x78 || !isHex(at(text, s + 2))) continue;
    const e = numberEnd(text, s + 3, isHex, 0x70);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

/** `\b\d[\d_]*(?:\.[\d_]*)?(?:e[+-]?\d[\d_]*)?(?!\w)` (i flag) */
const decimalNumber: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isDigit(text.charCodeAt(s)) || isWord(at(text, s - 1))) continue;
    const e = numberEnd(text, s + 1, isDigit, 0x65);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

/** `\B` + `sigil` + `\w+` (`` `\w+ `` without the `\B` for the variant's backtick) */
function sigilWord(sigil: string, needsB: boolean): Matcher {
  return (text, from) => {
    for (let q = text.indexOf(sigil, from); q >= 0; q = text.indexOf(sigil, q + 1)) {
      // the sigil is no word character: `\B` before it needs none before it
      if (needsB && isWord(at(text, q - 1))) continue;
      const e = runOf(text, q + 1, isWord);
      if (e > q + 1) return { index: q, length: e - q };
    }
    return null;
  };
}

const KEYWORDS = [
  "as",
  "assert",
  "begin",
  "class",
  "constraint",
  "do",
  "done",
  "downto",
  "else",
  "end",
  "exception",
  "external",
  "for",
  "fun",
  "function",
  "functor",
  "if",
  "in",
  "include",
  "inherit",
  "initializer",
  "lazy",
  "let",
  "match",
  "method",
  "module",
  "mutable",
  "new",
  "nonrec",
  "object",
  "of",
  "open",
  "private",
  "rec",
  "sig",
  "struct",
  "then",
  "to",
  "try",
  "type",
  "val",
  "value",
  "virtual",
  "when",
  "where",
  "while",
  "with",
];

/** `\[[<>|]|[>|]\]|\{<|>\}` */
const operatorLikePunctuation: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    const n = text[i + 1];
    if (c === "[" ? n === "<" || n === ">" || n === "|" : c === "{" ? n === "<" : false)
      return { index: i, length: 2 };
    if ((c === ">" || c === "|") && n === "]") return { index: i, length: 2 };
    if (c === ">" && n === "}") return { index: i, length: 2 };
  }
  return null;
};

/** `[=<>@^|&+\-*\/$%!?~]` */
const OPERATOR_START = new Uint8Array(128);
for (const ch of "=<>@^|&+-*/$%!?~") OPERATOR_START[ch.charCodeAt(0)] = 1;
/** `[!$%&*+\-.\/:<=>?@^|~]` */
const OPERATOR_PART = new Uint8Array(128);
for (const ch of "!$%&*+-./:<=>?@^|~") OPERATOR_PART[ch.charCodeAt(0)] = 1;

const WORD_OPERATORS = ["and", "asr", "land", "lor", "lsl", "lsr", "lxor", "mod", "or"];

/**
 * `\.[.~]|:[=>]|[=<>@^|&+\-*\/$%!?~][!$%&*+\-.\/:<=>?@^|~]*|\b(?:and|asr|land|lor|lsl|lsr|lxor|mod|or)\b`
 */
const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 128 && OPERATOR_START[c]) {
      const e = runOf(text, i + 1, (d) => d < 128 && OPERATOR_PART[d] === 1);
      return { index: i, length: e - i };
    }
    if (c === DOT) {
      const n = at(text, i + 1);
      if (n === DOT || n === 0x7e) return { index: i, length: 2 };
    } else if (c === 0x3a) {
      const n = at(text, i + 1);
      if (n === 0x3d || n === 0x3e) return { index: i, length: 2 };
    } else if (isWord(c)) {
      if (!isWord(at(text, i - 1))) {
        for (const w of WORD_OPERATORS) {
          if (text.startsWith(w, i) && isBoundary(text, i + w.length))
            return { index: i, length: w.length };
        }
      }
      // past the word: no boundary inside it
      i = runOf(text, i + 1, isWord) - 1;
    }
  }
  return null;
};

/** `;;|::|[(){}\[\].,:;#]|\b_\b` */
const punctuation: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text[i]!;
    if ("(){}[].,:;#".includes(c)) {
      const n = text[i + 1];
      return { index: i, length: (c === ";" && n === ";") || (c === ":" && n === ":") ? 2 : 1 };
    }
    if (c === "_" && !isWord(at(text, i - 1)) && !isWord(at(text, i + 1)))
      return { index: i, length: 1 };
  }
  return null;
};

export const ocaml: Grammar = {
  comment: { match: comment, greedy: true },
  char: { match: char, greedy: true },
  string: [
    { match: string, greedy: true },
    { match: quotedString, greedy: true },
  ],
  number: [{ match: binaryOctal }, { match: hexNumber }, { match: decimalNumber }],
  directive: { match: sigilWord("#", true), alias: "property" },
  label: { match: sigilWord("~", true), alias: "property" },
  "type-variable": { match: sigilWord("'", true), alias: "function" },
  variant: { match: sigilWord("`", false), alias: "symbol" },
  keyword: { match: words(KEYWORDS) },
  boolean: { match: words(["false", "true"]) },
  "operator-like-punctuation": { match: operatorLikePunctuation, alias: "punctuation" },
  operator: { match: operator },
  punctuation: { match: punctuation },
};

export const definition: LanguageDefinition = { prism: "ocaml", grammar: ocaml };
