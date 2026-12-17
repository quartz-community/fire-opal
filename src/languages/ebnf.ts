// EBNF as Obsidian has it: prism-ebnf.js (no other component changes it, no hook). Token types
// in Obsidian's order: comment, string (greedy), special (greedy, alias class-name), definition
// (lookbehind, alias rule + keyword), rule, punctuation, operator.
//
// `[a-z]` with the `i` flag and no `u` flag folds ASCII only: `A-Z` and `a-z`, nothing else.
// `[^"\r\n]` lets U+2028 and U+2029 through; `\s` in definition's lookahead takes every space and
// line terminator. A word's end (`\w*` taken whole) is always a `\b` and never followed by a
// letter, so neither definition nor rule ever backtracks into a shorter match: the longest run
// of words matches or (definition's lookahead failing there) nothing at that start does.
import { at, isLineStart, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const TAB = 0x09;
const SPACE = 0x20;
const EQUALS = 0x3d;
const LF = 0x0a;
const CR = 0x0d;
const DOUBLE = 0x22;
const SINGLE = 0x27;

/** `[a-z]` (i flag) */
const isLetter = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
/** `[ \t]` */
const isBlank = (c: number) => c === SPACE || c === TAB;

/** `\w*` at `i`: the end. */
function wordsEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `[a-z]\w*(?:[ \t]+[a-z]\w*)*` at `i` (a letter there): the end. An iteration needs a letter
 * after its blanks; without one it is given back whole.
 */
function wordsRunEnd(text: string, i: number): number {
  let end = wordsEnd(text, i + 1);
  for (;;) {
    let j = end;
    while (j < text.length && isBlank(text.charCodeAt(j))) j++;
    if (j === end || !isLetter(at(text, j))) return end;
    end = wordsEnd(text, j + 1);
  }
}

/** `\(\*[\s\S]*?\*\)`: the first `(*` with a `*)` after it (none after the first: none at all). */
const comment: Matcher = (text, from) => {
  const s = nextOccurrence(text, "(*", from);
  if (s < 0) return null;
  const close = nextOccurrence(text, "*)", s + 2);
  return close < 0 ? null : { index: s, length: close + 2 - s };
};

/** Whether a `\r` or `\n` lies in `[from, to)`. */
function breakBetween(text: string, from: number, to: number): boolean {
  if (to - from <= 32) {
    for (let k = from; k < to; k++) {
      const c = text.charCodeAt(k);
      if (c === LF || c === CR) return true;
    }
    return false;
  }
  const lf = nextOccurrence(text, "\n", from);
  if (lf >= 0 && lf < to) return true;
  const cr = nextOccurrence(text, "\r", from);
  return cr >= 0 && cr < to;
}

/**
 * `Q[^Q\r\n]*Q` for a quote character Q: the leftmost match. A quote opens a match if the next
 * quote comes before the next `\r` or `\n` (U+2028 and U+2029 don't end it); if not, the next
 * start is that next quote. Which quote is the first to open one doesn't depend on where the
 * search started, so it is memoized (one memo per quote character): a greedy pattern is searched
 * again after every match and rematch, and a text of quotes that each meet a line break first
 * would otherwise be walked from each search's start.
 */
function quoted(q: string, name: string): Matcher {
  return (text, from) => {
    const first = nextOccurrence(text, q, from);
    if (first < 0) return null;
    const c = nextOccurrence(text, q, first + 1);
    if (c < 0) return null;
    if (!breakBetween(text, first + 1, c)) return { index: first, length: c + 1 - first };
    const start = memoized(memo(text, name), c, (s) => {
      const e = nextOccurrence(text, q, s + 1);
      if (e < 0) return { done: -1 };
      return breakBetween(text, s + 1, e) ? e : { done: s };
    });
    if (start < 0) return null;
    const close = nextOccurrence(text, q, start + 1);
    return { index: start, length: close + 1 - start };
  };
}

const doubleQuoted = quoted('"', "ebnf-double");
const singleQuoted = quoted("'", "ebnf-single");

/**
 * A string at `s` found by a short direct scan: its end, -1 if it doesn't open one, or -2 when
 * the scan was too short to tell.
 */
function shortString(text: string, s: number, q: number): number {
  const limit = Math.min(text.length, s + 64);
  for (let k = s + 1; k < limit; k++) {
    const c = text.charCodeAt(k);
    if (c === q) return k + 1;
    if (c === LF || c === CR) return -1;
  }
  return limit === text.length ? -1 : -2;
}

/**
 * `"[^"\r\n]*"|'[^'\r\n]*'`. A quote a few characters on that opens a short string is found
 * directly (a rematch cascade searches again thousands of times, each a short way); everything
 * else by lookup.
 */
const string: Matcher = (text, from) => {
  const limit = Math.min(text.length, from + 16);
  for (let s = from; s < limit; s++) {
    const c = text.charCodeAt(s);
    if (c === DOUBLE || c === SINGLE) {
      const end = shortString(text, s, c);
      if (end >= 0) return { index: s, length: end - s };
      break;
    }
  }
  const d = doubleQuoted(text, from);
  if (d && d.index === from) return d;
  const s = singleQuoted(text, from);
  if (!s) return d;
  return d && d.index < s.index ? d : s;
};

/** `\?[^?\r\n]*\?` */
const special = quoted("?", "ebnf-special");

/**
 * `^([\t ]*)[a-z]\w*(?:[ \t]+[a-z]\w*)*(?=\s*=)` (i, m flags; lookbehind): at each line start
 * from `from` on (the lookbehind starts at the line start, so it is `from` or later).
 */
const definitionName: Matcher = (text, from) => {
  const n = text.length;
  let ls = from;
  if (!isLineStart(text, ls)) {
    const e = nextLineEnd(text, ls);
    if (e >= n) return null;
    ls = e + 1;
  }
  for (;;) {
    let k = ls;
    while (k < n && isBlank(text.charCodeAt(k))) k++;
    if (isLetter(at(text, k))) {
      const end = wordsRunEnd(text, k);
      if (at(text, skipSpace(text, end)) === EQUALS) return { index: k, length: end - k };
    }
    // the next line start (the words and blanks hold no line terminator)
    const e = nextLineEnd(text, k);
    if (e >= n) return null;
    ls = e + 1;
  }
};

/** `\b[a-z]\w*(?:[ \t]+[a-z]\w*)*\b` (i flag): a run of word characters that starts with a letter. */
const rule: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    // inside a run of word characters there is no `\b`
    if (isLetter(c) && !isWord(at(text, s - 1))) {
      const end = wordsRunEnd(text, s);
      return { index: s, length: end - s };
    }
    s = wordsEnd(text, s + 1) - 1;
  }
  return null;
};

/** `\([:/]|[:/]\)|[.,;()[\]{}]` */
const punctuation: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    switch (text.charCodeAt(s)) {
      case 0x28: // (
        return {
          index: s,
          length: text.charCodeAt(s + 1) === 0x3a || text.charCodeAt(s + 1) === 0x2f ? 2 : 1,
        };
      case 0x3a: // :
      case 0x2f: // /
        if (text.charCodeAt(s + 1) === 0x29) return { index: s, length: 2 };
        break;
      case 0x2e:
      case 0x2c:
      case 0x3b:
      case 0x29:
      case 0x5b:
      case 0x5d:
      case 0x7b:
      case 0x7d:
        return { index: s, length: 1 };
    }
  }
  return null;
};

export const ebnf: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  special: { match: special, greedy: true, alias: "class-name" },
  definition: { match: definitionName, alias: ["rule", "keyword"] },
  rule: { match: rule },
  punctuation: { match: punctuation },
  operator: { match: oneOf("-=|*/!") },
};

export const definition: LanguageDefinition = { prism: "ebnf", grammar: ebnf };
