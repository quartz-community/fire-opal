// Erlang as Obsidian has it: prism-erlang.js (no other component changes it, no hook). Token
// types in Obsidian's order. Only `string` is greedy, so a rematch retries only `comment`.
import { at, isBoundary, isDigit, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const QUOTE = 0x22; // "
const APOSTROPHE = 0x27; // '
const CR = 0x0d;
const LF = 0x0a;
const AT = 0x40; // @
const OPEN_PAREN = 0x28;
const LT = 0x3c; // <
const GT = 0x3e; // >
const EQUALS = 0x3d;

/** `[a-z]` (no i flag) */
const isLower = (c: number) => c >= 0x61 && c <= 0x7a;
/** `[A-Z_]` */
const isUpperOrUnderscore = (c: number) => (c >= 0x41 && c <= 0x5a) || c === 0x5f;
/** `[\w@]` */
const isWordOrAt = (c: number) => c === AT || isWord(c);
/** `[a-z0-9]` with the i flag (without u: ASCII only) */
const isAlnum = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || (c >= 0x30 && c <= 0x39);

/** The end of the `[\w@]*` that starts at `i`. */
function wordOrAtEnd(text: string, i: number): number {
  while (i < text.length && isWordOrAt(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the `\d*` that starts at `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * Where `(?:\\.|[^\\Q\r\n])*` from `k` stops at a `Q` (its position), or -1 (a CR or LF, a
 * backslash before a line terminator, U+2028 included, or the end). Units have no choices and
 * none starts with `Q`, so giving units back can't put a `Q` next: the first `Q` the units reach
 * closes the quote. Where it stops doesn't depend on where the scan started: memoized, on the
 * text this one is a fragment of (`quoted-function` and `quoted-atom` aren't greedy and run on
 * fragments), one memo per quote kind.
 */
function quoteClose(text: string, k: number, quote: number, name: string): number {
  const [root, offset] = located(text);
  const stop = memoized(memo(root, name), k + offset, (p) => {
    if (p >= root.length) return { done: -1 };
    const c = root.charCodeAt(p);
    if (c === quote) return { done: p };
    if (c === BACKSLASH) {
      if (p + 1 >= root.length || isLineTerminator(root.charCodeAt(p + 1))) return { done: -1 };
      return p + 2;
    }
    return c === CR || c === LF ? { done: -1 } : p + 1;
  });
  // a stop past the fragment's end: in the fragment the scan reaches its end first
  return stop >= 0 && stop < offset + text.length ? stop - offset : -1;
}

/** `%.+` */
const comment: Matcher = (text, from) => {
  for (let s = text.indexOf("%", from); s >= 0; s = text.indexOf("%", s + 1)) {
    if (s + 1 < text.length && !isLineTerminator(text.charCodeAt(s + 1)))
      return { index: s, length: nextLineEnd(text, s + 1) - s };
  }
  return null;
};

/** `"(?:\\.|[^\\"\r\n])*"` (greedy: found by lookup) */
const string: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, '"', from); s >= 0; s = nextOccurrence(text, '"', s + 1)) {
    const close = quoteClose(text, s + 1, QUOTE, "erlang-double");
    if (close >= 0) return { index: s, length: close + 1 - s };
  }
  return null;
};

/** `'(?:\\.|[^\\'\r\n])+'`, then `follows(end)` */
function quoted(follows: (text: string, end: number) => boolean): Matcher {
  return (text, from) => {
    for (let s = text.indexOf("'", from); s >= 0; s = text.indexOf("'", s + 1)) {
      const close = quoteClose(text, s + 1, APOSTROPHE, "erlang-single");
      // `+`: at least one unit
      if (close > s + 1 && follows(text, close + 1)) return { index: s, length: close + 1 - s };
    }
    return null;
  };
}

/** `\b(?:a|b|…)\b` at `s`, a word start: the length of the first word of `list` there, or 0. */
function wordFrom(text: string, s: number, list: readonly string[]): number {
  for (const w of list)
    if (text.startsWith(w, s) && isBoundary(text, s + w.length)) return w.length;
  return 0;
}

/** `\b(?:a|b|…)\b`: the first word of `list` (in order) at each word start. */
function words(list: readonly string[]): Matcher {
  return (text, from) => {
    for (let s = from; s < text.length; s++) {
      if (!isWord(text.charCodeAt(s))) continue;
      if (!isWord(at(text, s - 1))) {
        const n = wordFrom(text, s, list);
        if (n > 0) return { index: s, length: n };
      }
      while (s + 1 < text.length && isWord(text.charCodeAt(s + 1))) s++;
    }
    return null;
  };
}

/** `\$\\?.` */
const character: Matcher = (text, from) => {
  for (let s = text.indexOf("$", from); s >= 0; s = text.indexOf("$", s + 1)) {
    const c = at(text, s + 1);
    if (c < 0 || isLineTerminator(c)) continue;
    // `\\?` gives the backslash back when no `.` follows it
    if (c === BACKSLASH) {
      const d = at(text, s + 2);
      return { index: s, length: d < 0 || isLineTerminator(d) ? 2 : 3 };
    }
    return { index: s, length: 2 };
  }
  return null;
};

/** `\b\d+#[a-z0-9]+` (i flag) */
const radix: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isDigit(text.charCodeAt(s))) continue;
    const e = digitsEnd(text, s);
    if (!isWord(at(text, s - 1)) && at(text, e) === 0x23 && isAlnum(at(text, e + 1))) {
      let k = e + 2;
      while (k < text.length && isAlnum(text.charCodeAt(k))) k++;
      return { index: s, length: k - s };
    }
    // no other start in the digits has a `\b`
    s = e - 1;
  }
  return null;
};

/** `(?:e[+-]?\d+)?` (i flag) at `i`: its end. */
function exponentEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c !== 0x65 && c !== 0x45) return i;
  let k = i + 1;
  const sign = at(text, k);
  if (sign === 0x2b || sign === 0x2d) k++;
  const e = digitsEnd(text, k);
  return e > k ? e : i;
}

/** `(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:e[+-]?\d+)?` (i flag) */
const decimal: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (isDigit(c)) {
      if (isWord(at(text, s - 1))) continue;
      let e = digitsEnd(text, s);
      if (at(text, e) === 0x2e) e = digitsEnd(text, e + 1);
      return { index: s, length: exponentEnd(text, e) - s };
    }
    // `\B` before a `.`: no word character before it
    if (c === 0x2e && !isWord(at(text, s - 1)) && isDigit(at(text, s + 1))) {
      return { index: s, length: exponentEnd(text, digitsEnd(text, s + 1)) - s };
    }
  }
  return null;
};

/**
 * `\b[a-z][\w@]*`, then `follows(end)`. Every start in a `[\w@]` run ends where the run does
 * (giving characters back leaves a word character or `@` next, never `(`), so each run is
 * checked once: its starts are its first character and those after an `@` (`\b` before a
 * lowercase letter: no word character before it).
 */
function lowerName(follows: (text: string, end: number) => boolean): Matcher {
  return (text, from) => {
    for (let s = from; s < text.length; s++) {
      if (!isWordOrAt(text.charCodeAt(s))) continue;
      const e = wordOrAtEnd(text, s);
      if (follows(text, e)) {
        for (let t = s; t < e; t++) {
          if (isLower(text.charCodeAt(t)) && !isWord(at(text, t - 1)))
            return { index: t, length: e - t };
        }
      }
      s = e - 1;
    }
    return null;
  };
}

/** `(?:\b|\?)[A-Z_][\w@]*` at `q`: the end, or -1. */
function variableAt(text: string, q: number): number {
  const c = at(text, q);
  if (isUpperOrUnderscore(c) && isBoundary(text, q)) return wordOrAtEnd(text, q + 1);
  if (c === 0x3f && isUpperOrUnderscore(at(text, q + 1))) return wordOrAtEnd(text, q + 2);
  return -1;
}

/**
 * `(^|[^@])(?:\b|\?)[A-Z_][\w@]*` (lookbehind): candidates by where the token starts, ascending
 * (the lookbehind's position comes with it: 0 for a token at 0 or 1, the character before
 * otherwise, inside the search).
 */
const variable: Matcher = (text, from) => {
  for (let q = from === 0 ? 0 : from + 1; q < text.length; q++) {
    const c = text.charCodeAt(q);
    if (!isUpperOrUnderscore(c) && c !== 0x3f) continue;
    if (q > 0 && text.charCodeAt(q - 1) === AT) continue;
    const end = variableAt(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

const OPERATOR_WORDS = [
  "and",
  "andalso",
  "band",
  "bnot",
  "bor",
  "bsl",
  "bsr",
  "bxor",
  "div",
  "not",
  "or",
  "orelse",
  "rem",
  "xor",
];

/** `[=\/<>:]=|=[:\/]=|\+\+?|--?|[=*\/!]|\b(?:and|…|xor)\b` */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    const n = at(text, s + 1);
    switch (c) {
      case EQUALS:
        if (n === EQUALS) return { index: s, length: 2 };
        if ((n === 0x3a || n === 0x2f) && at(text, s + 2) === EQUALS)
          return { index: s, length: 3 };
        return { index: s, length: 1 };
      case 0x2f: // /
        return { index: s, length: n === EQUALS ? 2 : 1 };
      case LT:
      case GT:
      case 0x3a: // :
        if (n === EQUALS) return { index: s, length: 2 };
        continue;
      case 0x2b: // +
      case 0x2d: // -
        return { index: s, length: n === c ? 2 : 1 };
      case 0x2a: // *
      case 0x21: // !
        return { index: s, length: 1 };
    }
    if (!isWord(c)) continue;
    if (!isWord(at(text, s - 1))) {
      const len = wordFrom(text, s, OPERATOR_WORDS);
      if (len > 0) return { index: s, length: len };
    }
    while (s + 1 < text.length && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

/** `(^|[^X])X(?!X)` (lookbehind) for `<` or `>` */
function single(x: string): Matcher {
  const xc = x.charCodeAt(0);
  return (text, from) => {
    // the lookbehind character is at `from` or later; at 0 `^` stands in for it
    for (let q = text.indexOf(x, from === 0 ? 0 : from + 1); q >= 0; q = text.indexOf(x, q + 1)) {
      if (q > 0 && text.charCodeAt(q - 1) === xc) continue;
      if (at(text, q + 1) !== xc) return { index: q, length: 1 };
    }
    return null;
  };
}

const PUNCTUATION = new Uint8Array(128);
for (const ch of "()[]{}:;,.#|") PUNCTUATION[ch.charCodeAt(0)] = 1;

/** `[()[\]{}:;,.#|]|<<|>>` */
const punctuation: Matcher = (text, from): Match | null => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c < 128 && PUNCTUATION[c]) return { index: s, length: 1 };
    if ((c === LT || c === GT) && at(text, s + 1) === c) return { index: s, length: 2 };
  }
  return null;
};

export const erlang: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  // `'(?:\\.|[^\\'\r\n])+'(?=\()`
  "quoted-function": {
    match: quoted((text, end) => at(text, end) === OPEN_PAREN),
    alias: "function",
  },
  "quoted-atom": { match: quoted(() => true), alias: "atom" },
  boolean: { match: words(["false", "true"]) },
  keyword: {
    match: words([
      "after",
      "begin",
      "case",
      "catch",
      "end",
      "fun",
      "if",
      "of",
      "receive",
      "try",
      "when",
    ]),
  },
  number: [{ match: character }, { match: radix }, { match: decimal }],
  // `\b[a-z][\w@]*(?=\()`
  function: { match: lowerName((text, end) => at(text, end) === OPEN_PAREN) },
  variable: { match: variable },
  operator: [{ match: operator }, { match: single("<") }, { match: single(">") }],
  // `\b[a-z][\w@]*`
  atom: { match: lowerName(() => true) },
  punctuation: { match: punctuation },
};

export const definition: LanguageDefinition = { prism: "erlang", grammar: erlang };
