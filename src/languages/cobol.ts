// COBOL as Obsidian has it: prism-cobol.js (no other component changes it, no hook). Token types
// in Obsidian's order. `comment`, `string` and `level` are greedy (searched in the whole text,
// again after every match); the others run on the text between the tokens found so far.
import { at, isDigit, isLineStart, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { COBOL_KEYWORDS } from "./cobol-keywords";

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

/** `[\w-]` */
const isWordOrDash = (c: number) => c === 0x2d || isWord(c);

/** The end of the `\d*` run at `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * Whether a comment starts at the `*` at `q`: `\*>`, or `(^[ \t]*)\*` with the line start at
 * `from` or later (the `[ \t]*` only gives back spaces, which are no `*`).
 */
function commentAt(text: string, q: number, from: number): boolean {
  if (at(text, q + 1) === 0x3e) return true;
  let p = q;
  while (p > from) {
    const c = text.charCodeAt(p - 1);
    if (c !== 0x20 && c !== 0x09) break;
    p--;
  }
  return isLineStart(text, p);
}

/**
 * `\*>.*|(^[ \t]*)\*.*` (m flag): either way the token runs from a `*` to the end of the line.
 * The leftmost match is at the first `*` that starts one: a line start's spaces come before
 * their `*`, and after another `*`.
 */
const comment: Matcher = (text, from) => {
  let q = nextOccurrence(text, "*", from);
  if (q < 0) return null;
  if (!commentAt(text, q, from)) {
    // past the first `*`, the spaces before a `*` start after the one before it, at `from` or
    // later: whether a `*` starts a comment no longer depends on `from`
    q = memoized(memo(text, "cobol-comment"), q + 1, (k) => {
      const s = nextOccurrence(text, "*", k);
      if (s < 0) return { done: -1 };
      return commentAt(text, s, 0) ? { done: s } : s + 1;
    });
    if (q < 0) return null;
  }
  return { index: q, length: nextLineEnd(text, q) - q };
};

/**
 * The end of the string whose quote is at `q`: `"(?:[^\r\n"]|"")*"(?!")` (or with `'`), or -1.
 * The loop takes doubled quotes, and giving any of them back leaves a quote followed by a quote,
 * which `(?!")` refuses: without a single quote before `\r`, `\n` or the end there is no string
 * (U+2028 and U+2029 are string characters).
 */
function stringEnd(text: string, q: number): number {
  const quote = text.charCodeAt(q);
  const name = quote === 0x22 ? "cobol-string-double" : "cobol-string-single";
  // a step runs to the next quote or line break: a step's start follows a quote, so each
  // stretch of text is scanned by one start only
  return memoized(memo(text, name), q + 1, (k) => {
    let j = k;
    for (; j < text.length; j++) {
      const c = text.charCodeAt(j);
      if (c === quote) break;
      if (c === 0x0a || c === 0x0d) return { done: -1 };
    }
    if (j >= text.length) return { done: -1 };
    return at(text, j + 1) === quote ? j + 2 : { done: j + 1 };
  });
}

/** `[xzgn]` (i flag) */
function isPrefix(c: number): boolean {
  const l = lower(c);
  return l === 0x78 || l === 0x7a || l === 0x67 || l === 0x6e;
}

/**
 * `[xzgn]?(?:"…"(?!")|'…'(?!'))` (i flag): the first quote whose string ends, with the letter
 * before it when that is a prefix at `from` or later (the regex tries the prefix first, and
 * without it the match at the letter fails).
 */
const string: Matcher = (text, from) => {
  // the first quote at or after a position whose string ends doesn't depend on `from`
  const q = memoized(memo(text, "cobol-string-next"), from, (k) => {
    const d = nextOccurrence(text, '"', k);
    const s = nextOccurrence(text, "'", k);
    const c = d < 0 ? s : s < 0 ? d : Math.min(d, s);
    if (c < 0) return { done: -1 };
    return stringEnd(text, c) >= 0 ? { done: c } : c + 1;
  });
  if (q < 0) return null;
  const end = stringEnd(text, q);
  const s = q - 1 >= from && isPrefix(text.charCodeAt(q - 1)) ? q - 1 : q;
  return { index: s, length: end - s };
};

/** The start of `\d+\b` after `^[ \t]*` at the line start `p`, or -1. */
function levelAt(text: string, p: number): number {
  let k = p;
  while (k < text.length) {
    const c = text.charCodeAt(k);
    if (c !== 0x20 && c !== 0x09) break;
    k++;
  }
  if (!isDigit(at(text, k))) return -1;
  // a shorter `\d+` ends before a digit: no `\b` there
  return isWord(at(text, digitsEnd(text, k))) ? -1 : k;
}

/**
 * `(^[ \t]*)\d+\b` (m flag): line by line from the first line start at `from` or later. No
 * pattern after it is greedy, so it is never searched again in a rematch: one scan per pass.
 */
const level: Matcher = (text, from) => {
  const n = text.length;
  let p = from;
  for (;;) {
    if (isLineStart(text, p)) {
      const k = levelAt(text, p);
      if (k >= 0) return { index: k, length: digitsEnd(text, k) - k };
    }
    while (p < n && !isLineTerminator(text.charCodeAt(p))) p++;
    if (p >= n) return null;
    p++;
  }
};

/** `[-\w$/,:*+<>]` (i flag: `\w` has both cases already) */
function isPictureChar(c: number): boolean {
  return (
    isWordOrDash(c) ||
    c === 0x24 ||
    c === 0x2f ||
    c === 0x2c ||
    c === 0x3a ||
    c === 0x2a ||
    c === 0x2b ||
    c === 0x3c ||
    c === 0x3e
  );
}

/** `(?:(?:[-\w$/,:*+<>]|\.(?!\s|$))(?:\(\d+\))?)+` at `i`: its end (the longest), or -1. */
function pictureEnd(text: string, i: number): number {
  let k = i;
  for (;;) {
    const c = at(text, k);
    if (c < 0) break;
    if (isPictureChar(c)) k++;
    // `$` without the m flag: the end of the text
    else if (c === 0x2e && k + 1 < text.length && !isSpace(text.charCodeAt(k + 1))) k++;
    else break;
    if (at(text, k) === 0x28 && isDigit(at(text, k + 1))) {
      const d = digitsEnd(text, k + 1);
      if (at(text, d) === 0x29) k = d + 1;
    }
  }
  return k > i ? k : -1;
}

/**
 * `(\bpic(?:ture)?\s+)` + a picture (i flag). `picture` without the spaces doesn't fall back to
 * `pic` (a `t` is no space); the spaces are taken whole (a picture has no space character).
 */
const className: Matcher = (text, from) => {
  for (let s = from; s + 3 < text.length; s++) {
    if (lower(text.charCodeAt(s)) !== 0x70 || isWord(at(text, s - 1))) continue;
    if (!startsWithI(text, "pic", s)) continue;
    let k = s + 3;
    if (startsWithI(text, "ture", k)) k += 4;
    if (!isSpace(at(text, k))) continue;
    while (k < text.length && isSpace(text.charCodeAt(k))) k++;
    const e = pictureEnd(text, k);
    if (e >= 0) return { index: k, length: e - k };
  }
  return null;
};

/**
 * `(^|[^\w-])(?:a|b|…)(?![\w-])` (i flag) for words made of `[\w-]`: a whole run of `[\w-]` that is
 * one of the words, starting at the text's start (with `from` 0) or after a character at `from`
 * or later. `max` is the longest word.
 */
function runOf(list: readonly string[]): Matcher {
  // the words by length and first character (the lower case of `[\w-]` is ASCII)
  const byKey = new Map<number, string[]>();
  for (const w of list) {
    const key = w.length * 128 + w.charCodeAt(0);
    byKey.set(key, [...(byKey.get(key) ?? []), w]);
  }
  return (text, from) => {
    const n = text.length;
    let i = from;
    // a run through `from` would need its lookbehind character before `from`
    if (from > 0) while (i < n && isWordOrDash(text.charCodeAt(i))) i++;
    while (i < n) {
      if (!isWordOrDash(text.charCodeAt(i))) {
        i++;
        continue;
      }
      const a = i;
      while (i < n && isWordOrDash(text.charCodeAt(i))) i++;
      const candidates = byKey.get((i - a) * 128 + lower(text.charCodeAt(a)));
      if (candidates) {
        for (const w of candidates) if (startsWithI(text, w, a)) return { index: a, length: i - a };
      }
    }
    return null;
  };
}

const keyword = runOf(COBOL_KEYWORDS);
const boolean = runOf(["false", "true"]);
const wordOperator = runOf(["-", "and", "equal", "greater", "less", "not", "or", "than"]);

/** `(?![\w-])` at `i` */
const endsAt = (text: string, i: number) => !isWordOrDash(at(text, i));

/** `(?:e[+-]?\d+)?(?![\w-])` after a mantissa ending at `m` (i flag): the end, or -1. */
function exponentTail(text: string, m: number): number {
  if (lower(at(text, m)) === 0x65) {
    let p = m + 1;
    const c = at(text, p);
    if (c === 0x2b || c === 0x2d) p++;
    if (isDigit(at(text, p))) {
      const x = digitsEnd(text, p);
      if (endsAt(text, x)) return x;
    }
    // without the exponent, the `e` follows: a word character
    return -1;
  }
  return endsAt(text, m) ? m : -1;
}

/**
 * `[+-]?(?:(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:e[+-]?\d+)?|zero)(?![\w-])` at `b` (i flag): the end, or
 * -1. Digit runs are taken whole (a shorter one is followed by a digit), so the only choice
 * backtracked is the fraction: `1.5x` is `1`.
 */
function numberEnd(text: string, a: number): number {
  let b = a;
  const s = at(text, b);
  // without the sign the body would start with it: no match
  if (s === 0x2b || s === 0x2d) b++;
  const c = at(text, b);
  if (isDigit(c)) {
    const j = digitsEnd(text, b);
    const f = at(text, j);
    if ((f === 0x2e || f === 0x2c) && isDigit(at(text, j + 1))) {
      const e = exponentTail(text, digitsEnd(text, j + 1));
      if (e >= 0) return e;
    }
    return exponentTail(text, j);
  }
  if (c === 0x2e || c === 0x2c) {
    return isDigit(at(text, b + 1)) ? exponentTail(text, digitsEnd(text, b + 1)) : -1;
  }
  if (lower(c) === 0x7a && startsWithI(text, "zero", b) && endsAt(text, b + 4)) return b + 4;
  return -1;
}

/** `(^|[^\w-])` + a number: its body at the start (with `from` 0) or after a character at `from` or later. */
const number: Matcher = (text, from) => {
  for (let a = from === 0 ? 0 : from + 1; a < text.length; a++) {
    if (a > 0 && isWordOrDash(text.charCodeAt(a - 1))) continue;
    const e = numberEnd(text, a);
    if (e >= 0) return { index: a, length: e - a };
  }
  return null;
};

/** `<>|[<>]=?|[=+*\/&]` */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x3c || c === 0x3e) {
      const n = at(text, s + 1);
      return { index: s, length: (c === 0x3c && n === 0x3e) || n === 0x3d ? 2 : 1 };
    }
    if (c === 0x3d || c === 0x2b || c === 0x2a || c === 0x2f || c === 0x26)
      return { index: s, length: 1 };
  }
  return null;
};

/** `(\()\d+` */
const pictureNumber: Matcher = (text, from) => {
  for (let q = text.indexOf("(", from); q >= 0; q = text.indexOf("(", q + 1)) {
    if (isDigit(at(text, q + 1))) return { index: q + 1, length: digitsEnd(text, q + 1) - q - 1 };
  }
  return null;
};

export const cobol: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true },
  level: { match: level, greedy: true, alias: "number" },
  "class-name": {
    match: className,
    inside: { number: { match: pictureNumber }, punctuation: { match: oneOf("()") } },
  },
  keyword: { match: keyword },
  boolean: { match: boolean },
  number: { match: number },
  operator: [{ match: operator }, { match: wordOperator }],
  punctuation: { match: oneOf(".:,()") },
};

export const definition: LanguageDefinition = { prism: "cobol", grammar: cobol };
