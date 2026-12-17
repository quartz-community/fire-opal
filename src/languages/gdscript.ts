// GDScript (Godot) as Obsidian has it: prism-gdscript.js (no other component changes it, no
// hook). Token types in Obsidian's order. Only `string` is greedy; the rest run on the text
// between tokens.
import { at, isBoundary, isDigit, isLineStart, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** `\w*` at `i`: the end. */
function wordsEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `[ \t]*` at `i`: the end. */
function blanksEnd(text: string, i: number): number {
  for (;;) {
    const c = at(text, i);
    if (c !== 0x20 && c !== 0x09) return i;
    i++;
  }
}

const isBlank = (c: number) => c === 0x20 || c === 0x09;
const isQuote = (c: number) => c === 0x22 || c === 0x27;
/** `[a-zA-Z_]` */
const isNameStart = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;
/** `[\d_]` */
const isDigitOr_ = (c: number) => isDigit(c) || c === 0x5f;

/** `#.*` */
const comment: Matcher = (text, from) => {
  const s = nextOccurrence(text, "#", from);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 1) - s };
};

/**
 * `(?:(?!Q)[^\n\\]|\\[\s\S])*Q` from `k`: the position of the closing quote `q`, or -1. Only LF
 * ends the body (CR and U+2028 are ordinary characters); a backslash takes any next character.
 * The loop can't give back to an earlier `Q` (an item never starts with one), so the first
 * unescaped quote decides. Where a scan ends doesn't depend on where it started: memoized per quote.
 */
function lineClose(text: string, k: number, q: number): number {
  const n = text.length;
  return memoized(memo(text, q === 0x22 ? "gdscript-dq" : "gdscript-sq"), k, (i) => {
    if (i >= n) return { done: -1 };
    const c = text.charCodeAt(i);
    if (c === 0x5c) return i + 1 >= n ? { done: -1 } : i + 2;
    if (c === q) return { done: i };
    if (c === 0x0a) return { done: -1 };
    return i + 1;
  });
}

/** `(?:[^\\]|\\[\s\S])*?"""` from `k`: the end, or -1 (memoized). */
function tripleClose(text: string, k: number): number {
  const n = text.length;
  return memoized(memo(text, "gdscript-triple"), k, (i) => {
    if (i >= n) return { done: -1 };
    const c = text.charCodeAt(i);
    if (c === 0x22 && text.startsWith('"""', i)) return { done: i + 3 };
    if (c === 0x5c) return i + 1 >= n ? { done: -1 } : i + 2;
    return i + 1;
  });
}

/** `("|')(?:…)*\1(?!"|')|"""(?:…)*?"""` at the quote `p`: the end, or -1. */
function stringBodyEnd(text: string, p: number): number {
  const q = text.charCodeAt(p);
  const close = lineClose(text, p + 1, q);
  if (close >= 0 && !isQuote(at(text, close + 1))) return close + 1;
  if (q === 0x22 && text.startsWith('"""', p)) return tripleClose(text, p + 3);
  return -1;
}

/**
 * `@?(?:…)` (greedy): every match has its quote at its start or after an `@`, so the search jumps
 * from quote to quote (by lookup); an `@` before the quote (at `from` or later) belongs to it.
 */
const string: Matcher = (text, from) => {
  let dq = -2;
  let sq = -2;
  for (let s = from; s < text.length;) {
    if (dq < s && dq !== -1) dq = nextOccurrence(text, '"', s);
    if (sq < s && sq !== -1) sq = nextOccurrence(text, "'", s);
    const q = dq < 0 ? sq : sq < 0 ? dq : Math.min(dq, sq);
    if (q < 0) return null;
    const end = stringBodyEnd(text, q);
    if (end >= 0) {
      const start = q > from && text.charCodeAt(q - 1) === 0x40 ? q - 1 : q;
      return { index: start, length: end - start };
    }
    s = q + 1;
  }
  return null;
};

/** `[a-zA-Z_]\w*` at `k`, as the match after a lookbehind. */
function nameAt(text: string, k: number): Match | null {
  return isNameStart(at(text, k)) ? { index: k, length: wordsEnd(text, k + 1) - k } : null;
}

/** `[ \t]*\w+[ \t]*:[ \t]*[a-zA-Z_]\w*` at `k` (each quantifier's longest run is the only choice). */
function typedName(text: string, k: number): Match | null {
  const w = blanksEnd(text, k);
  const e = wordsEnd(text, w);
  if (e === w) return null;
  const colon = blanksEnd(text, e);
  if (at(text, colon) !== 0x3a) return null;
  return nameAt(text, blanksEnd(text, colon + 1));
}

/**
 * `(^(?:class|class_name|extends)[ \t]+|^export\([ \t]*|\bas[ \t]+|(?:\b(?:const|var)[ \t]|[,(])
 * [ \t]*\w+[ \t]*:[ \t]*|->[ \t]*)[a-zA-Z_]\w*` (m flag, lookbehind). Alternatives at one start
 * differ in their first characters, and within a word only its start can begin one (`^`, `\b`).
 */
const className: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (isWord(c)) {
      if (s === 0 || !isWord(text.charCodeAt(s - 1))) {
        if (isLineStart(text, s)) {
          for (const kw of ["class", "class_name", "extends"]) {
            if (text.startsWith(kw, s) && isBlank(at(text, s + kw.length))) {
              const m = nameAt(text, blanksEnd(text, s + kw.length));
              if (m) return m;
            }
          }
          if (text.startsWith("export(", s)) {
            const m = nameAt(text, blanksEnd(text, s + 7));
            if (m) return m;
          }
        }
        if (c === 0x61 && text.startsWith("as", s) && isBlank(at(text, s + 2))) {
          const m = nameAt(text, blanksEnd(text, s + 2));
          if (m) return m;
        }
        for (const kw of ["const", "var"]) {
          if (text.startsWith(kw, s) && isBlank(at(text, s + kw.length))) {
            const m = typedName(text, s + kw.length + 1);
            if (m) return m;
          }
        }
      }
      s = wordsEnd(text, s) - 1;
    } else if (c === 0x2c || c === 0x28) {
      const m = typedName(text, s + 1);
      if (m) return m;
    } else if (c === 0x2d && at(text, s + 1) === 0x3e) {
      const m = nameAt(text, blanksEnd(text, s + 2));
      if (m) return m;
    }
  }
  return null;
};

/** `\b[a-z_]\w*(?=[ \t]*\()` (i flag, no u: ASCII letters only); only whole words can match. */
const func: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const e = wordsEnd(text, s);
    if (isNameStart(c) && isBoundary(text, s) && at(text, blanksEnd(text, e)) === 0x28)
      return { index: s, length: e - s };
    s = e - 1;
  }
  return null;
};

/** `\$\w+` */
const variable: Matcher = (text, from) => {
  for (let s = text.indexOf("$", from); s >= 0; s = text.indexOf("$", s + 1)) {
    const e = wordsEnd(text, s + 1);
    if (e > s + 1) return { index: s, length: e - s };
  }
  return null;
};

/** `[\d_]*` at `i`: the end. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigitOr_(text.charCodeAt(i))) i++;
  return i;
}

/** `e[+-]?[\d_]+` then `\b` at `p`: the end, or -1 (a shorter run leaves no `\b`). */
function exponentEnd(text: string, p: number): number {
  if (at(text, p) !== 0x65) return -1;
  const sign = at(text, p + 1);
  const d = sign === 0x2b || sign === 0x2d ? p + 2 : p + 1;
  const x = digitsEnd(text, d);
  return x > d && !isWord(at(text, x)) ? x : -1;
}

/**
 * `\b0b[01_]+\b|\b0x[\da-fA-F_]+\b|(?:\b\d[\d_]*(?:\.[\d_]*)?|\B\.[\d_]+)(?:e[+-]?[\d_]+)?\b`
 * at `s`: the end, or -1. Backtracking decides: a shorter integer part leaves no `\b` (a word
 * character follows), so only the longest counts; with a fraction, the longest fraction (with,
 * then without an exponent), then the empty one (`1.` before a digit always has its `\b`).
 */
function numberAt(text: string, s: number): number {
  const c = text.charCodeAt(s);
  if (c === 0x2e) {
    // `\B\.`: no word character before
    if (isWord(at(text, s - 1))) return -1;
    const g = digitsEnd(text, s + 1);
    if (g === s + 1) return -1;
    const e = exponentEnd(text, g);
    if (e >= 0) return e;
    return isWord(at(text, g)) ? -1 : g;
  }
  if (c === 0x30) {
    const x = at(text, s + 1);
    if (x === 0x62) {
      let k = s + 2;
      while (k < text.length && (text[k] === "0" || text[k] === "1" || text[k] === "_")) k++;
      if (k > s + 2 && !isWord(at(text, k))) return k;
    } else if (x === 0x78) {
      let k = s + 2;
      for (; k < text.length; k++) {
        const h = text.charCodeAt(k);
        if (!(isDigitOr_(h) || (h >= 0x61 && h <= 0x66) || (h >= 0x41 && h <= 0x46))) break;
      }
      if (k > s + 2 && !isWord(at(text, k))) return k;
    }
  }
  const d = digitsEnd(text, s + 1);
  if (at(text, d) === 0x2e) {
    const f = digitsEnd(text, d + 1);
    const e = exponentEnd(text, f);
    if (e >= 0) return e;
    if (isBoundary(text, f)) return f;
    if (f > d + 1) return d + 1;
  }
  const e = exponentEnd(text, d);
  if (e >= 0) return e;
  return isBoundary(text, d) ? d : -1;
}

/** Leftmost {@link numberAt}: a digit starting a word, or a `.` after no word character. */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (isWord(c)) {
      if (isDigit(c) && !isWord(at(text, s - 1))) {
        const end = numberAt(text, s);
        if (end >= 0) return { index: s, length: end - s };
      }
      s = wordsEnd(text, s) - 1;
    } else if (c === 0x2e) {
      const end = numberAt(text, s);
      if (end >= 0) return { index: s, length: end - s };
    }
  }
  return null;
};

/** `\b[A-Z][A-Z_\d]*\b`: a whole word (a shorter run leaves no `\b`). */
const constant: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const e = wordsEnd(text, s);
    if (c >= 0x41 && c <= 0x5a && isBoundary(text, s)) {
      let k = s + 1;
      for (; k < e; k++) {
        const d = text.charCodeAt(k);
        if (!((d >= 0x41 && d <= 0x5a) || isDigitOr_(d))) break;
      }
      if (k === e) return { index: s, length: e - s };
    }
    s = e - 1;
  }
  return null;
};

/** `->|:=|&&|\|\||<<|>>|[-+*\/%&|!<>=]=?|[~^]` */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text[s]!;
    const d = text[s + 1];
    if (
      (c === "-" && d === ">") ||
      (c === ":" && d === "=") ||
      ((c === "&" || c === "|" || c === "<" || c === ">") && d === c)
    )
      return { index: s, length: 2 };
    if ("-+*/%&|!<>=".includes(c)) return { index: s, length: d === "=" ? 2 : 1 };
    if (c === "~" || c === "^") return { index: s, length: 1 };
  }
  return null;
};

export const gdscript: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  "class-name": { match: className },
  keyword: {
    match: words([
      "and",
      "as",
      "assert",
      "break",
      "breakpoint",
      "class",
      "class_name",
      "const",
      "continue",
      "elif",
      "else",
      "enum",
      "export",
      "extends",
      "for",
      "func",
      "if",
      "in",
      "is",
      "master",
      "mastersync",
      "match",
      "not",
      "null",
      "onready",
      "or",
      "pass",
      "preload",
      "puppet",
      "puppetsync",
      "remote",
      "remotesync",
      "return",
      "self",
      "setget",
      "signal",
      "static",
      "tool",
      "var",
      "while",
      "yield",
    ]),
  },
  function: { match: func },
  variable: { match: variable },
  number: [{ match: number }, { match: words(["INF", "NAN", "PI", "TAU"]) }],
  constant: { match: constant },
  boolean: { match: words(["false", "true"]) },
  operator: { match: operator },
  punctuation: { match: oneOf(".:,;()[]{}") },
};

export const definition: LanguageDefinition = { prism: "gdscript", grammar: gdscript };
