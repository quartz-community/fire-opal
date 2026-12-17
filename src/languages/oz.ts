// Oz as Obsidian has it: prism-oz.js (no other component changes it, no hook). Token types in
// Obsidian's order. `comment`, `string` and `atom` are greedy; the rest run on fragments.
import { at, isBoundary, isDigit, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import {
  located,
  memo,
  memoized,
  nextBlockClose,
  nextLineEnd,
  nextOccurrence,
} from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const BACKTICK = 0x60;
const OPEN_PAREN = 0x28;
const COLON = 0x3a;
const EQUALS = 0x3d;
const LT = 0x3c;
const GT = 0x3e;
const BANG = 0x21;
const AMP = 0x26;
const DOT = 0x2e;
const TILDE = 0x7e;
const SPACE = 0x20;
const TAB = 0x09;

/** `[a-z]` (no i flag) */
const isLower = (c: number) => c >= 0x61 && c <= 0x7a;
/** `[A-Z]` (no i flag) */
const isUpper = (c: number) => c >= 0x41 && c <= 0x5a;
/** `[A-Za-z\d]` */
const isAlnum = (c: number) => isLower(c) || isUpper(c) || isDigit(c);
/** `[\da-f]` with the i flag (without u: ASCII only) */
const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

/** The end of the `[A-Za-z\d]*` that starts at `i`. */
function alnumEnd(text: string, i: number): number {
  while (i < text.length && isAlnum(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the `\d*` that starts at `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the `\w*` that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `\/\*[\s\S]*?\*\/|%.*` (greedy: found by lookup). A `/*` needs its `*\/`; without one, no
 * later `/*` has one either, and the first `%` (`%.*` always matches) decides.
 */
const comment: Matcher = (text, from) => {
  const slash = nextOccurrence(text, "/*", from);
  const percent = nextOccurrence(text, "%", from);
  if (slash >= 0 && (percent < 0 || slash < percent)) {
    const close = nextBlockClose(text, slash + 2);
    if (close >= 0) return { index: slash, length: close + 2 - slash };
  }
  if (percent >= 0) return { index: percent, length: nextLineEnd(text, percent + 1) - percent };
  return null;
};

/**
 * Where `(?:[^Q\\]|\\[\s\S])*Q` from `k` ends (after the closing `Q`), or -1 (a backslash at the
 * end, or no closing `Q`). No unit starts with `Q`, so the first `Q` at a unit boundary closes,
 * and giving units back can't put another one next. The result doesn't depend on where the scan
 * started: memoized on the whole text, one memo per quote kind.
 */
function quoteEnd(text: string, k: number, quote: number, name: string): number {
  const [root, offset] = located(text);
  const end = memoized(memo(root, name), k + offset, (p) => {
    if (p >= root.length) return { done: -1 };
    const c = root.charCodeAt(p);
    if (c === quote) return { done: p + 1 };
    if (c === BACKSLASH) return p + 1 >= root.length ? { done: -1 } : p + 2;
    return p + 1;
  });
  // an end past the fragment's end: in the fragment the scan reaches its end first
  return end >= 0 && end <= offset + text.length ? end - offset : -1;
}

/** `Q(?:[^Q\\]|\\[\s\S])*Q` (greedy: found by lookup) */
function quoted(q: string, name: string): Matcher {
  const quote = q.charCodeAt(0);
  return (text, from) => {
    for (let s = nextOccurrence(text, q, from); s >= 0; s = nextOccurrence(text, q, s + 1)) {
      const end = quoteEnd(text, s + 1, quote, name);
      if (end >= 0) return { index: s, length: end - s };
    }
    return null;
  };
}

const KEYWORDS = [
  "_",
  "at",
  "attr",
  "case",
  "catch",
  "choice",
  "class",
  "cond",
  "declare",
  "define",
  "dis",
  // `else(?:case|if)?`
  "elsecase",
  "elseif",
  "else",
  "end",
  "export",
  "fail",
  "false",
  "feat",
  "finally",
  "from",
  "fun",
  "functor",
  "if",
  "import",
  "in",
  "local",
  "lock",
  "meth",
  "nil",
  "not",
  "of",
  "or",
  "prepare",
  "proc",
  "prop",
  "raise",
  "require",
  "self",
  "skip",
  "then",
  "thread",
  "true",
  "try",
  "unit",
];

const OPERATOR_WORDS = ["andthen", "div", "mod", "orelse"];

/** `\b(?:a|b|…)\b` at `s`, a word start: the length of the first word of `list` there, or 0. */
function wordFrom(text: string, s: number, list: readonly string[]): number {
  for (const w of list)
    if (text.startsWith(w, s) && isBoundary(text, s + w.length)) return w.length;
  return 0;
}

/** `\$|\[\]|\b(?:_|at|…|unit)\b` */
const keyword: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x24) return { index: s, length: 1 };
    if (c === 0x5b && at(text, s + 1) === 0x5d) return { index: s, length: 2 };
    if (!isWord(c)) continue;
    if (!isWord(at(text, s - 1))) {
      const n = wordFrom(text, s, KEYWORDS);
      if (n > 0) return { index: s, length: n };
    }
    // no other start in the word has a `\b`
    s = wordEnd(text, s) - 1;
  }
  return null;
};

/**
 * `\b[a-z][A-Za-z\d]*(?=\()`: giving letters back leaves a letter or digit next, never `(`, so
 * only the whole run counts, and starts inside it have no `\b`.
 */
const lowerFunction: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (isLower(c) && !isWord(at(text, s - 1))) {
      const e = alnumEnd(text, s + 1);
      if (at(text, e) === OPEN_PAREN) return { index: s, length: e - s };
      s = e - 1;
      continue;
    }
    s = wordEnd(text, s) - 1;
  }
  return null;
};

/**
 * `(\{)[A-Z][A-Za-z\d]*\b` (lookbehind): the `{` at `from` or later. Inside the run there is no
 * `\b`, so the whole run must end before a non-word character (an `_` after it fails).
 */
const upperFunction: Matcher = (text, from) => {
  for (let q = text.indexOf("{", from); q >= 0; q = text.indexOf("{", q + 1)) {
    if (!isUpper(at(text, q + 1))) continue;
    const e = alnumEnd(text, q + 2);
    if (!isWord(at(text, e))) return { index: q + 1, length: e - q - 1 };
  }
  return null;
};

/** `(?:e~?\d+)?` (i flag) at `i`, then `\b`: the end, or -1 when no choice ends at a `\b`. */
function exponentThenBoundary(text: string, i: number): number {
  const c = at(text, i);
  if (c === 0x65 || c === 0x45) {
    let k = i + 1;
    if (at(text, k) === TILDE) k++;
    const e = digitsEnd(text, k);
    // shorter digit runs end between digits: no `\b`
    if (e > k && !isWord(at(text, e))) return e;
  }
  return isBoundary(text, i) ? i : -1;
}

/**
 * `\b(?:0[bx][\da-f]+|\d+(?:\.\d*)?(?:e~?\d+)?)\b` (i flag) at `s` (a digit after a non-word
 * character): the end, or -1.
 */
function numeralEnd(text: string, s: number): number {
  const c1 = at(text, s + 1);
  if (text.charCodeAt(s) === 0x30 && (c1 === 0x62 || c1 === 0x42 || c1 === 0x78 || c1 === 0x58)) {
    let e = s + 2;
    while (e < text.length && isHex(text.charCodeAt(e))) e++;
    // inside the run, between word characters, there is no `\b`
    if (e > s + 2 && !isWord(at(text, e))) return e;
  }
  // `\d+` gives digits back only to end between digits, where nothing else fits
  const d = digitsEnd(text, s + 1);
  if (at(text, d) === DOT) {
    const f = digitsEnd(text, d + 1);
    const full = exponentThenBoundary(text, f);
    if (full >= 0) return full;
    // `\d*` given back to nothing: after the `.`, before a digit, is a `\b`
    if (f > d + 1) return d + 1;
  }
  // without the fraction: `\b` before a `.` holds
  return exponentThenBoundary(text, d);
}

/** `&(?:[^\\]|\\(?:\d{3}|.))` at `s` (an `&`): the end, or -1. */
function characterEnd(text: string, s: number): number {
  if (s + 1 >= text.length) return -1;
  if (text.charCodeAt(s + 1) !== BACKSLASH) return s + 2;
  if (isDigit(at(text, s + 2)) && isDigit(at(text, s + 3)) && isDigit(at(text, s + 4)))
    return s + 5;
  const c = at(text, s + 2);
  return c >= 0 && !isLineTerminator(c) ? s + 3 : -1;
}

/** `\b(?:0[bx][\da-f]+|\d+(?:\.\d*)?(?:e~?\d+)?)\b|&(?:[^\\]|\\(?:\d{3}|.))` (i flag) */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === AMP) {
      const e = characterEnd(text, s);
      if (e >= 0) return { index: s, length: e - s };
      continue;
    }
    if (!isWord(c)) continue;
    if (isDigit(c) && !isWord(at(text, s - 1))) {
      const e = numeralEnd(text, s);
      if (e >= 0) return { index: s, length: e - s };
    }
    // no other start in the word has a `\b`
    s = wordEnd(text, s) - 1;
  }
  return null;
};

/**
 * Where `(?:[^`\\]|\\.)+`` from `k` ends (after the closing backtick), or -1. No unit starts
 * with a backtick, so the first one at a unit boundary closes; a backslash before a line
 * terminator or the end stops the units there (no backtick next: no match). Memoized on the
 * text this fragment is part of (`variable` isn't greedy and runs on fragments).
 */
function variableEnd(text: string, k: number): number {
  const [root, offset] = located(text);
  const end = memoized(memo(root, "oz-variable"), k + offset, (p) => {
    if (p >= root.length) return { done: -1 };
    const c = root.charCodeAt(p);
    if (c === BACKTICK) return { done: p + 1 };
    if (c === BACKSLASH) {
      if (p + 1 >= root.length || isLineTerminator(root.charCodeAt(p + 1))) return { done: -1 };
      return p + 2;
    }
    return p + 1;
  });
  return end >= 0 && end <= offset + text.length ? end - offset : -1;
}

/** `` `(?:[^`\\]|\\.)+` `` */
const variable: Matcher = (text, from) => {
  for (let s = text.indexOf("`", from); s >= 0; s = text.indexOf("`", s + 1)) {
    // `+`: at least one unit
    if (at(text, s + 1) === BACKTICK) continue;
    const end = variableEnd(text, s + 1);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/**
 * `\b\w+(?=[ \t]*:(?![:=]))`: giving characters back leaves a word character or a space or tab
 * next, never `:`, so only the whole run counts, and starts inside it have no `\b`.
 */
const attrName: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    const e = wordEnd(text, s + 1);
    if (!isWord(at(text, s - 1))) {
      let k = e;
      while (k < text.length && (text.charCodeAt(k) === SPACE || text.charCodeAt(k) === TAB)) k++;
      if (at(text, k) === COLON) {
        const n = at(text, k + 1);
        if (n !== COLON && n !== EQUALS) return { index: s, length: e - s };
      }
    }
    s = e - 1;
  }
  return null;
};

const SINGLE_OPERATORS = new Uint8Array(128);
for (const ch of "|#+-*/,~^@") SINGLE_OPERATORS[ch.charCodeAt(0)] = 1;

/**
 * `:(?:=|::?)|<[-:=]?|=(?:=|<?:?)|>=?:?|\\=:?|!!?|[|#+\-*\/,~^@]|\b(?:andthen|div|mod|orelse)\b`
 * at `s`: the length, or 0.
 */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  switch (c) {
    case COLON:
      if (n === EQUALS) return 2;
      if (n === COLON) return at(text, s + 2) === COLON ? 3 : 2;
      return 0;
    case LT:
      return n === 0x2d || n === COLON || n === EQUALS ? 2 : 1;
    case EQUALS: {
      if (n === EQUALS) return 2;
      let k = s + 1;
      if (at(text, k) === LT) k++;
      if (at(text, k) === COLON) k++;
      return k - s;
    }
    case GT: {
      let k = s + 1;
      if (at(text, k) === EQUALS) k++;
      if (at(text, k) === COLON) k++;
      return k - s;
    }
    case BACKSLASH:
      if (n !== EQUALS) return 0;
      return at(text, s + 2) === COLON ? 3 : 2;
    case BANG:
      return n === BANG ? 2 : 1;
  }
  return c < 128 && SINGLE_OPERATORS[c] ? 1 : 0;
}

const operator: Matcher = (text, from): Match | null => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) {
      const n = operatorLength(text, s);
      if (n > 0) return { index: s, length: n };
      continue;
    }
    if (!isWord(at(text, s - 1))) {
      const n = wordFrom(text, s, OPERATOR_WORDS);
      if (n > 0) return { index: s, length: n };
    }
    s = wordEnd(text, s) - 1;
  }
  return null;
};

export const oz: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: quoted('"', "oz-string"), greedy: true },
  atom: { match: quoted("'", "oz-atom"), greedy: true, alias: "builtin" },
  keyword: { match: keyword },
  function: [{ match: lowerFunction }, { match: upperFunction }],
  number: { match: number },
  variable: { match: variable },
  "attr-name": { match: attrName },
  operator: { match: operator },
  punctuation: { match: oneOf("[](){}.:;?") },
};

export const definition: LanguageDefinition = { prism: "oz", grammar: oz };
