// Prolog as Obsidian has it: prism-prolog.js (no other component changes it, no hook). Token
// types in Obsidian's order. `comment` and `string` are greedy, so a rematch retries both.
import { at, isDigit, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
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
const QUOTE = 0x22; // "
const APOSTROPHE = 0x27; // '
const CR = 0x0d;
const LF = 0x0a;
const OPEN_PAREN = 0x28;
const SLASH = 0x2f;
const DOT = 0x2e;

/** `[a-z]` (no i flag) */
const isLower = (c: number) => c >= 0x61 && c <= 0x7a;

/**
 * `\/\*[\s\S]*?\*\/|%.*` (greedy: found by lookup). At one start only one alternative can
 * apply. A `/*` without a close has none after it either (a later one's close would be its).
 */
const comment: Matcher = (text, from) => {
  const percent = nextOccurrence(text, "%", from);
  const open = nextOccurrence(text, "/*", from);
  if (open >= 0 && (percent < 0 || open < percent)) {
    const close = nextBlockClose(text, open + 2);
    if (close >= 0) return { index: open, length: close + 2 - open };
  }
  if (percent >= 0) return { index: percent, length: nextLineEnd(text, percent + 1) - percent };
  return null;
};

/**
 * Where `(?:QQ|\\(?:\r\n|[\s\S])|(?!Q)[^\\\r\n])*Q(?!Q)` from `k` closes (the position after the
 * closing quote), or -1. The loop stops only at a lone `Q` (one not followed by `Q`), a CR or LF,
 * a backslash at the end, or the end; a lone `Q` closes. Backtracking can't close elsewhere: the
 * units it gives back start with `QQ` (a `Q` followed by `Q`), a backslash or another character,
 * and `\` + CR LF taken as `\` + CR leaves an LF, which stops the loop again. Where it stops
 * doesn't depend on where the scan started: memoized on the text, one memo per quote kind.
 */
function quoteClose(text: string, k: number, quote: number, name: string): number {
  const [root, offset] = located(text);
  const end = memoized(memo(root, name), k + offset, (p) => {
    if (p >= root.length) return { done: -1 };
    const c = root.charCodeAt(p);
    if (c === quote) {
      if (p + 1 < root.length && root.charCodeAt(p + 1) === quote) return p + 2;
      return { done: p + 1 };
    }
    if (c === BACKSLASH) {
      if (p + 1 >= root.length) return { done: -1 };
      if (root.charCodeAt(p + 1) === CR && at(root, p + 2) === LF) return p + 3;
      return p + 2;
    }
    return c === CR || c === LF ? { done: -1 } : p + 1;
  });
  // an end past the fragment's: in the fragment the scan reaches its end first
  return end >= 0 && end <= offset + text.length ? end - offset : -1;
}

/** `(["'])(?:\1\1|\\(?:\r\n|[\s\S])|(?!\1)[^\\\r\n])*\1(?!\1)` (greedy: found by lookup) */
const string: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "'", from);
  while (dq >= 0 || sq >= 0) {
    if (dq >= 0 && (sq < 0 || dq < sq)) {
      const end = quoteClose(text, dq + 1, QUOTE, "prolog-double");
      if (end >= 0) return { index: dq, length: end - dq };
      dq = nextOccurrence(text, '"', dq + 1);
    } else {
      const end = quoteClose(text, sq + 1, APOSTROPHE, "prolog-single");
      if (end >= 0) return { index: sq, length: end - sq };
      sq = nextOccurrence(text, "'", sq + 1);
    }
  }
  return null;
};

/** The end of the `\w*` (or `\d*`) run that starts at `i`. */
function runEnd(text: string, i: number, is: (c: number) => boolean): number {
  while (i < text.length && is(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `\b[a-z]\w*(?:(?=\()|\/\d+)`: a `\b` before a word character is only at a run's start, and
 * `\w*` given back leaves a word character next (no `(` or `/`), so only the run's end counts.
 */
const fn: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const e = runEnd(text, s + 1, isWord);
    if (isLower(c) && !isWord(at(text, s - 1))) {
      const n = at(text, e);
      if (n === OPEN_PAREN) return { index: s, length: e - s };
      if (n === SLASH && isDigit(at(text, e + 1)))
        return { index: s, length: runEnd(text, e + 2, isDigit) - s };
    }
    s = e - 1;
  }
  return null;
};

/** `\b\d+(?:\.\d*)?`: a `\b` before a digit is only at a run's start. */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (isDigit(c) && !isWord(at(text, s - 1))) {
      let e = runEnd(text, s + 1, isDigit);
      if (at(text, e) === DOT) e = runEnd(text, e + 1, isDigit);
      return { index: s, length: e - s };
    }
    s = runEnd(text, s + 1, isWord) - 1;
  }
  return null;
};

const SYMBOLS = ":\\=><-?*@/;+^|!$.";
const SYMBOL = new Uint8Array(128);
for (const ch of SYMBOLS) SYMBOL[ch.charCodeAt(0)] = 1;
const isSymbol = (c: number) => c < 128 && SYMBOL[c] === 1;
const WORD_OPERATORS = ["is", "mod", "not", "xor"];

/**
 * `[:\\=><\-?*@\/;+^|!$.]+|\b(?:is|mod|not|xor)\b`: at each start the symbols (no word
 * character among them) or a word operator at a run's start.
 */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (isSymbol(c)) return { index: s, length: runEnd(text, s + 1, isSymbol) - s };
    if (!isWord(c)) continue;
    const e = runEnd(text, s + 1, isWord);
    if (!isWord(at(text, s - 1))) {
      // the run is the word: `\b` on both sides
      for (const w of WORD_OPERATORS)
        if (e - s === w.length && text.startsWith(w, s)) return { index: s, length: w.length };
    }
    s = e - 1;
  }
  return null;
};

export const prolog: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true },
  // `\b(?:fx|fy|xf[xy]?|yfx?)\b`
  builtin: { match: words(["fx", "fy", "xfx", "xfy", "xf", "yfx", "yf"]) },
  function: { match: fn },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("(){}[],") },
};

export const definition: LanguageDefinition = { prism: "prolog", grammar: prolog };
