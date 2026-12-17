// GN (Generate Ninja) as Obsidian has it: prism-gn.js. Token types in Obsidian's order. A string's
// `${…}` interpolation holds an expression that is GN again.
import { at, isBoundary, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const QUOTE = 0x22;
const DOLLAR = 0x24;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const OPEN_PAREN = 0x28;
const UNDERSCORE = 0x5f;

/** `[a-zA-Z]` */
const isLetter = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
/** `[a-fA-F0-9]` */
const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

/** The end of the `\w*` that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

// ------------------------------------------------------------------------------------- comment

/** `#.*` (greedy) */
const comment: Matcher = (text, from) => {
  const s = nextOccurrence(text, "#", from);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 1) - s };
};

// -------------------------------------------------------------------------------------- strings

/**
 * `(?:[^\r\n"\\]|\\.)*"` from `i` (after the opening quote): the end, or -1. One way through (a
 * backslash is only in the second alternative), so backtracking finds nothing else: a backslash
 * before a line terminator or the end, a `\r` or `\n`, or the end, and there is no string. The
 * end doesn't depend on where the scan started: memoized.
 */
function stringEnd(text: string, i: number): number {
  // most strings are short: scanned directly; a long one goes on memoized from where it got to
  let k = i;
  for (const stop = Math.min(text.length, i + 32); k < stop;) {
    const c = text.charCodeAt(k);
    if (c === BACKSLASH) {
      const n = at(text, k + 1);
      if (n < 0 || isLineTerminator(n)) return -1;
      k += 2;
    } else if (c === QUOTE) return k + 1;
    else if (c === 0x0a || c === 0x0d) return -1;
    else k++;
  }
  return memoized(memo(text, "gn-string"), k, stringStep(text));
}

/** One step of {@link stringEnd}'s scan. */
const stringStep =
  (text: string) =>
  (k: number): number | { done: number } => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === BACKSLASH) {
      const n = at(text, k + 1);
      return n < 0 || isLineTerminator(n) ? { done: -1 } : k + 2;
    }
    if (c === QUOTE) return { done: k + 1 };
    if (c === 0x0a || c === 0x0d) return { done: -1 };
    // a run of plain characters is one step
    let j = k + 1;
    while (j < text.length) {
      const d = text.charCodeAt(j);
      if (d === BACKSLASH || d === QUOTE || d === 0x0a || d === 0x0d) break;
      j++;
    }
    return j;
  };

/**
 * `(^|[^\\"])"(?:[^\r\n"\\]|\\.)*"` (greedy, lookbehind): a quote at the start of the text, or
 * after a character that is neither a backslash nor a quote, which has to be at `from` or later.
 * Each quote has one possible start, in the quotes' order.
 */
const stringLiteral: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    if (q > 0) {
      if (q - 1 < from) continue;
      const c = text.charCodeAt(q - 1);
      if (c === BACKSLASH || c === QUOTE) continue;
    }
    const end = stringEnd(text, q + 1);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/**
 * `((?:^|[^\\])(?:\\{2})*)\$(?:\{[\s\S]*?\}|[a-zA-Z_]\w*|0x[a-fA-F0-9]{2})` (lookbehind; not
 * greedy, so `^` is the fragment's start). The group is a character that isn't a backslash (or
 * the start) and an even run of backslashes: for a `$` after a run of backslashes (the whole run:
 * a shorter one leaves a backslash before the `$`), the run has to be even, and the match starts
 * at the character before it (or at 0 when the run reaches the start), at `from` or later. Those
 * starts are in the `$`s' order. The braces end at the first `}`; without one, the other two
 * alternatives can't start with `{`.
 */
const interpolation: Matcher = (text, from) => {
  // the first `}` after the last `${` tried (-1: none after it, nor after any later one)
  let close = -2;
  for (let p = nextOccurrence(text, "$", from); p >= 0; p = nextOccurrence(text, "$", p + 1)) {
    let r = p;
    while (r > 0 && text.charCodeAt(r - 1) === BACKSLASH) r--;
    if ((p - r) % 2 !== 0) continue;
    if ((r === 0 ? 0 : r - 1) < from) continue;
    const c = at(text, p + 1);
    if (c === OPEN_BRACE) {
      if (close !== -1 && close < p + 2) close = nextOccurrence(text, "}", p + 2);
      if (close >= 0) return { index: p, length: close + 1 - p };
    } else if (isLetter(c) || c === UNDERSCORE) {
      return { index: p, length: wordEnd(text, p + 2) - p };
    } else if (
      c === 0x30 &&
      at(text, p + 2) === 0x78 &&
      isHex(at(text, p + 3)) &&
      isHex(at(text, p + 4))
    ) {
      return { index: p, length: 5 };
    }
  }
  return null;
};

/** `^\$0x[\s\S]{2}$` */
const interpolationNumber: Matcher = (text, from) =>
  from === 0 && text.length === 5 && text.startsWith("$0x") ? { index: 0, length: 5 } : null;

/** `^\$\w+$` */
const interpolationVariable: Matcher = (text, from) =>
  from === 0 && text.length >= 2 && at(text, 0) === DOLLAR && wordEnd(text, 1) === text.length
    ? { index: 0, length: text.length }
    : null;

/** `^\$\{|\}$`: `${` at the start, or else a `}` that ends the text. */
const interpolationPunctuation: Matcher = (text, from) => {
  if (from === 0 && text.startsWith("${")) return { index: 0, length: 2 };
  const last = text.length - 1;
  return last >= from && text.charCodeAt(last) === CLOSE_BRACE ? { index: last, length: 1 } : null;
};

/** `[\s\S]+` */
const rest: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

// ---------------------------------------------------------------------------------------- words

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

/** `(?=\s*\()` at `i` */
const parenFollows = (text: string, i: number) => {
  let k = i;
  while (k < text.length && isSpace(text.charCodeAt(k))) k++;
  return at(text, k) === OPEN_PAREN;
};

const BUILTINS = [
  "assert",
  "defined",
  "foreach",
  "import",
  "pool",
  "print",
  "template",
  "tool",
  "toolchain",
];

/**
 * `\b(?:assert|…|tool|toolchain)(?=\s*\()` (i flag): at a word's start, the first name (in the
 * regex's order) followed by `\s*(`. A name that ends inside the word leaves a word character
 * before the lookahead, so the name is the whole word: its length and the `(` are checked first.
 */
const builtinFunction: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const e = wordEnd(text, s);
    const n = e - s;
    if (n >= 4 && n <= 9 && isLetter(c) && isBoundary(text, s) && parenFollows(text, e)) {
      for (const b of BUILTINS) {
        if (b.length === n && startsWithI(text, b, s)) return { index: s, length: n };
      }
    }
    s = e - 1;
  }
  return null;
};

/**
 * `\b[a-z_]\w*(?=\s*\()` (i flag): a whole word (giving characters back leaves a word character
 * before the lookahead) that starts with a letter or `_`, followed by `\s*(`.
 */
const fn: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const e = wordEnd(text, s);
    if ((isLetter(c) || c === UNDERSCORE) && isBoundary(text, s) && parenFollows(text, e))
      return { index: s, length: e - s };
    s = e - 1;
  }
  return null;
};

/**
 * `-?\b\d+\b`: a `-` (the `\b` after it holds before a digit) or a digit at a word's start, then
 * digits up to a non-word character (fewer digits leave no `\b`).
 */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x2d) {
      if (isDigit(at(text, s + 1))) {
        const e = wordEnd(text, s + 1);
        let d = s + 1;
        while (d < e && isDigit(text.charCodeAt(d))) d++;
        if (d === e) return { index: s, length: e - s };
      }
    } else if (isWord(c)) {
      const e = wordEnd(text, s);
      if (isDigit(c) && isBoundary(text, s)) {
        let d = s;
        while (d < e && isDigit(text.charCodeAt(d))) d++;
        if (d === e) return { index: s, length: e - s };
      }
      s = e - 1;
    }
  }
  return null;
};

/** `[-+!=<>]=?|&&|\|\|` */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x2d || c === 0x2b || c === 0x21 || c === 0x3d || c === 0x3c || c === 0x3e)
      return { index: s, length: at(text, s + 1) === 0x3d ? 2 : 1 };
    if ((c === 0x26 || c === 0x7c) && at(text, s + 1) === c) return { index: s, length: 2 };
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

const expression: { match: Matcher; inside?: Grammar } = { match: rest };

export const gn: Grammar = {
  comment: { match: comment, greedy: true },
  "string-literal": {
    match: stringLiteral,
    greedy: true,
    inside: {
      interpolation: {
        match: interpolation,
        inside: {
          number: { match: interpolationNumber },
          variable: { match: interpolationVariable },
          "interpolation-punctuation": { match: interpolationPunctuation, alias: "punctuation" },
          expression,
        },
      },
      string: { match: rest },
    },
  },
  keyword: { match: words(["else", "if"]) },
  boolean: { match: words(["false", "true"]) },
  "builtin-function": { match: builtinFunction, alias: "keyword" },
  function: { match: fn },
  constant: {
    match: words([
      "current_cpu",
      "current_os",
      "current_toolchain",
      "default_toolchain",
      "host_cpu",
      "host_os",
      "root_build_dir",
      "root_gen_dir",
      "root_out_dir",
      "target_cpu",
      "target_gen_dir",
      "target_os",
      "target_out_dir",
    ]),
  },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("(){}[],.") },
};

expression.inside = gn;

export const definition: LanguageDefinition = { prism: "gn", grammar: gn };
