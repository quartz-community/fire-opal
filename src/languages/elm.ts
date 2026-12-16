// Elm as Obsidian has it: prism-elm.js (no other component changes it, no hook). Token types in
// Obsidian's order. `char` and both `string` patterns are greedy.
import {
  at,
  isDigit,
  isLineStart,
  isLineTerminator,
  isSpace,
  isWord,
  skipSpace,
} from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const DOT = 0x2e;
const QUOTE = 0x27; // '
const DQUOTE = 0x22;
const BACKSLASH = 0x5c;
const LF = 0x0a;
const CR = 0x0d;

const isUpper = (c: number) => c >= 0x41 && c <= 0x5a;
/** `[a-z]` (no `i` flag: ASCII lower case only, no `_`) */
const isLower = (c: number) => c >= 0x61 && c <= 0x7a;
/** `[0-9a-fA-F]` (and `[0-9a-f]` with `i`: ASCII folding gives the same set) */
const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

/** The end of the `\w*` run that starts at `i`. */
function wordsEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the `\d*` that starts at `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** The end of a run of `ok` characters from `i` (at least one), or -1. */
function runOf(text: string, i: number, ok: (c: number) => boolean): number {
  let e = i;
  while (e < text.length && ok(text.charCodeAt(e))) e++;
  return e > i ? e : -1;
}

/**
 * `--.*|\{-[\s\S]*?-\}`: a line comment from `--` to the line's end, or a block comment closed by
 * the first `-}` after its `{-` (`{-}` is none, `{--}` is one). Leftmost: the earlier of the two
 * starts. An unclosed `{-` has no `-}` after it, and neither has any later one, so only the
 * first `{-` can start a block comment.
 */
const comment: Matcher = (text, from) => {
  const dash = nextOccurrence(text, "--", from);
  const brace = nextOccurrence(text, "{-", from);
  if (brace >= 0 && (dash < 0 || brace < dash)) {
    const close = nextOccurrence(text, "-}", brace + 2);
    if (close >= 0) return { index: brace, length: close + 2 - brace };
  }
  if (dash >= 0) return { index: dash, length: nextLineEnd(text, dash + 2) - dash };
  return null;
};

/**
 * The escape after the `\` at `i - 1` in a char literal, followed by its closing `'`: the end
 * (after the `'`), or -1. `[abfnrtv\\']`, `\d+`, `x[0-9a-fA-F]+`, `u\{[0-9a-fA-F]+\}`: they start
 * differently, and a shorter run is followed by a digit, not the `'`, so there are no choices.
 */
function charEscapeEnd(text: string, i: number): number {
  const closes = (e: number) => (e >= 0 && at(text, e) === QUOTE ? e + 1 : -1);
  const c = at(text, i);
  if (c < 0) return -1;
  if ("abfnrtv\\'".includes(text[i]!)) return closes(i + 1);
  if (isDigit(c)) return closes(digitsEnd(text, i + 1));
  if (c === 0x78) return closes(runOf(text, i + 1, isHex));
  if (c === 0x75 && at(text, i + 1) === 0x7b) {
    const e = runOf(text, i + 2, isHex);
    return e >= 0 && at(text, e) === 0x7d ? closes(e + 1) : -1;
  }
  return -1;
}

/** `'(?:[^\\'\r\n]|\\(?:ESCAPE))'` (greedy): U+2028 and U+2029 are fine as the character. */
const char: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "'", from); q >= 0; q = nextOccurrence(text, "'", q + 1)) {
    const c = at(text, q + 1);
    if (c < 0) return null;
    if (c === BACKSLASH) {
      const end = charEscapeEnd(text, q + 2);
      if (end >= 0) return { index: q, length: end - q };
    } else if (c !== QUOTE && c !== LF && c !== CR && at(text, q + 2) === QUOTE)
      return { index: q, length: 3 };
  }
  return null;
};

/**
 * `"""[\s\S]*?"""` (greedy): the first `"""`, closed by the next `"""` after it. Without one,
 * no later `"""` has one either.
 */
const multilineString: Matcher = (text, from) => {
  const q = nextOccurrence(text, '"""', from);
  if (q < 0) return null;
  const close = nextOccurrence(text, '"""', q + 3);
  return close < 0 ? null : { index: q, length: close + 3 - q };
};

/**
 * `"(?:[^\\"\r\n]|\\.)*"` at `q` (a `"`): the end, or -1. `\` is in neither class of the first
 * unit, so the scan has no choices: where it ends from a position doesn't depend on where the
 * string started. It fails at `\r`, `\n` or a `\` before a line terminator (`.`: also U+2028 and
 * U+2029, which are fine unescaped). Memoized, on the text this one is a fragment of.
 */
function stringEnd(text: string, q: number): number {
  const [root, offset] = located(text);
  const n = root.length;
  const e = memoized(memo(root, "elm-string"), q + 1 + offset, (k) => {
    if (k >= n) return { done: -1 };
    const c = root.charCodeAt(k);
    if (c === DQUOTE) return { done: k + 1 };
    if (c === LF || c === CR) return { done: -1 };
    if (c !== BACKSLASH) return k + 1;
    const d = at(root, k + 1);
    return d < 0 || isLineTerminator(d) ? { done: -1 } : k + 2;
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

/** `[A-Z]\w*(?:\.[A-Z]\w*)*` at `i` (an upper-case letter): the end. */
function moduleNameEnd(text: string, i: number): number {
  let e = wordsEnd(text, i + 1);
  while (at(text, e) === DOT && isUpper(at(text, e + 1))) e = wordsEnd(text, e + 2);
  return e;
}

/**
 * `import\s+Mod(?:\s+as\s+Mod)?(?:\s+exposing\s+)?` at `k`: the end, or -1. Each `\s+` before a
 * letter takes all the spaces; after the module name everything is optional, so the greedy
 * choices stand (the last `\s+` takes every space after `exposing`, line breaks too).
 */
function importEnd(text: string, k: number): number {
  if (!text.startsWith("import", k) || !isSpace(at(text, k + 6))) return -1;
  const j = skipSpace(text, k + 7);
  if (!isUpper(at(text, j))) return -1;
  let e = moduleNameEnd(text, j);
  if (isSpace(at(text, e))) {
    const a = skipSpace(text, e + 1);
    if (text.startsWith("as", a) && isSpace(at(text, a + 2))) {
      const b = skipSpace(text, a + 3);
      if (isUpper(at(text, b))) e = moduleNameEnd(text, b);
    }
  }
  if (isSpace(at(text, e))) {
    const h = skipSpace(text, e + 1);
    if (text.startsWith("exposing", h) && isSpace(at(text, h + 8))) e = skipSpace(text, h + 9);
  }
  return e;
}

/** `(^[\t ]*)import…` (`m`, lookbehind): at a line start at `from` or later. */
const importStatement: Matcher = (text, from) => {
  let p = from;
  if (!isLineStart(text, p)) p = nextLineEnd(text, p) + 1;
  while (p <= text.length) {
    let k = p;
    while (k < text.length && (text.charCodeAt(k) === 0x20 || text.charCodeAt(k) === 0x09)) k++;
    const e = importEnd(text, k);
    if (e >= 0) return { index: k, length: e - k };
    if (p >= text.length) break;
    p = nextLineEnd(text, p) + 1;
  }
  return null;
};

const KEYWORDS = [
  "alias",
  "as",
  "case",
  "else",
  "exposing",
  "if",
  "in",
  "infixl",
  "infixr",
  "let",
  "module",
  "of",
  "then",
  "type",
];

const BUILTINS = [
  "abs",
  "acos",
  "always",
  "asin",
  "atan",
  "atan2",
  "ceiling",
  "clamp",
  "compare",
  "cos",
  "curry",
  "degrees",
  "e",
  "flip",
  "floor",
  "fromPolar",
  "identity",
  "isInfinite",
  "isNaN",
  "logBase",
  "max",
  "min",
  "negate",
  "never",
  "not",
  "pi",
  "radians",
  "rem",
  "round",
  "sin",
  "sqrt",
  "tan",
  "toFloat",
  "toPolar",
  "toString",
  "truncate",
  "turns",
  "uncurry",
  "xor",
];

/** `e[+-]?\d+` (`i`) at `i`: the end, or -1. */
function exponentEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c !== 0x65 && c !== 0x45) return -1;
  let j = i + 1;
  const s = at(text, j);
  if (s === 0x2b || s === 0x2d) j++;
  return isDigit(at(text, j)) ? digitsEnd(text, j + 1) : -1;
}

/**
 * `\b(?:\d+(?:\.\d+)?(?:e[+-]?\d+)?|0x[0-9a-f]+)\b` (`i`) at `s` (a digit after a non-word
 * character): the end, or -1. The closing `\b` backtracks: a shorter digit run is followed by a
 * digit, so only the ends of whole runs can be followed by a non-word character, tried in the
 * regex's order (fraction and exponent, fraction, exponent, neither; then hex).
 */
function numberEnd(text: string, s: number): number {
  const ends = (e: number) => e >= 0 && !isWord(at(text, e));
  const d = digitsEnd(text, s + 1);
  if (at(text, d) === DOT && isDigit(at(text, d + 1))) {
    const f = digitsEnd(text, d + 2);
    const x = exponentEnd(text, f);
    if (ends(x)) return x;
    if (ends(f)) return f;
  }
  const x = exponentEnd(text, d);
  if (ends(x)) return x;
  if (ends(d)) return d;
  if (text.charCodeAt(s) === 0x30) {
    const k = at(text, s + 1);
    if (k === 0x78 || k === 0x58) {
      const e = runOf(text, s + 2, isHex);
      if (ends(e)) return e;
    }
  }
  return -1;
}

const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (isDigit(c) && !isWord(at(text, s - 1))) {
      const end = numberEnd(text, s);
      if (end >= 0) return { index: s, length: end - s };
    }
    // no `\b` inside a word
    s = wordsEnd(text, s + 1) - 1;
  }
  return null;
};

/** `[+\-/*=.$<>:&|^?%#@~!]` */
const OPERATOR = new Uint8Array(128);
for (const ch of "+-/*=.$<>:&|^?%#@~!") OPERATOR[ch.charCodeAt(0)] = 1;
const isOperator = (c: number) => c >= 0 && c < 128 && OPERATOR[c] === 1;

/**
 * `\s\.\s|[OP]{2,}|[OP without .]`: a `.` between whitespace (the whitespace included), a run of
 * two operator characters or more (`.` among them), or one operator character that isn't `.`.
 */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (isSpace(c)) {
      if (at(text, s + 1) === DOT && isSpace(at(text, s + 2))) return { index: s, length: 3 };
      continue;
    }
    if (!isOperator(c)) continue;
    let e = s + 1;
    while (e < text.length && isOperator(text.charCodeAt(e))) e++;
    if (e - s >= 2) return { index: s, length: e - s };
    if (c !== DOT) return { index: s, length: 1 };
  }
  return null;
};

/**
 * Where `(?:[A-Z]\w*\.)*` stops from the upper-case letter at `p`: the start of the first part
 * that isn't an upper-case name followed by a `.`. Each part is forced (a shorter `\w*` is
 * followed by a word character, not the `.`), so the chain has no choices.
 */
function chainEnd(text: string, p: number): number {
  let k = p;
  while (isUpper(at(text, k))) {
    const e = wordsEnd(text, k + 1);
    if (at(text, e) !== DOT) break;
    k = e + 1;
  }
  return k;
}

/**
 * `\b(?:[A-Z]\w*\.)*[a-z]\w*\b`: giving back a part of the chain leaves an upper-case letter where
 * `[a-z]` is needed, so only the whole chain can be followed by the name. When it isn't, every
 * later start in the chain (each part's) stops at the same place and fails too, and so does the
 * word there: the search goes on after it.
 */
const hvariable: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n;) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) {
      s++;
      continue;
    }
    if (!isWord(at(text, s - 1))) {
      if (isLower(c)) return { index: s, length: wordsEnd(text, s + 1) - s };
      if (isUpper(c)) {
        const l = chainEnd(text, s);
        if (isLower(at(text, l))) return { index: s, length: wordsEnd(text, l + 1) - s };
        s = Math.max(wordsEnd(text, l), s + 1);
        continue;
      }
    }
    s = wordsEnd(text, s + 1);
  }
  return null;
};

/**
 * `\b(?:[A-Z]\w*\.)*[A-Z]\w*\b`: the whole chain and an upper-case name after it, or, without
 * one, the chain giving its last part back (the match ends before its last `.`).
 */
const constant: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (isUpper(c) && !isWord(at(text, s - 1))) {
      const l = chainEnd(text, s);
      const end = isUpper(at(text, l)) ? wordsEnd(text, l + 1) : l - 1;
      return { index: s, length: end - s };
    }
    s = wordsEnd(text, s + 1) - 1;
  }
  return null;
};

export const elm: Grammar = {
  comment: { match: comment },
  char: { match: char, greedy: true },
  string: [
    { match: multilineString, greedy: true },
    { match: string, greedy: true },
  ],
  "import-statement": {
    match: importStatement,
    inside: { keyword: { match: words(["as", "exposing", "import"]) } },
  },
  keyword: { match: words(KEYWORDS) },
  builtin: { match: words(BUILTINS) },
  number: { match: number },
  operator: { match: operator },
  hvariable: { match: hvariable },
  constant: { match: constant },
  punctuation: { match: oneOf("{}[]|(),.:") },
};

export const definition: LanguageDefinition = { prism: "elm", grammar: elm };
