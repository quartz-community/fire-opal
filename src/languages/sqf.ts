// SQF (Arma's scripting language) as Obsidian has it: prism-sqf.js, which extends clike (no other
// component changes it). Token types in Obsidian's order (`scripts/dump-grammar.ts sqf 3`):
// clike's comments, `macro` (greedy, inserted before `string`, with `directive` and the same
// comment patterns inside), SQF's `string` (greedy), `keyword`, `boolean`, `function` (2,196
// words), `number`, `operator`, clike's `punctuation`, `magic-variable` and `constant`. clike's
// `class-name` is deleted. Every word pattern has the `i` flag without `u`: ASCII case folding,
// and a word is looked up whole (lower case) in a set, never scanned against the alternation.
import { at, isDigit, isLineStart, isWord } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { memo, memoized, nextOccurrence } from "../core/textindex";
import { clikeMatchers } from "./clike";
import type { LanguageDefinition } from "./definition";
import { SQF_FUNCTIONS, SQF_KEYWORDS, SQF_MAGIC_VARIABLES } from "./sqf-words";

const BACKSLASH = 0x5c;
const QUOTE = 0x22;

/** `[a-z]` with the `i` flag (ASCII only without `u`). */
function isLetter(c: number): boolean {
  const l = c | 0x20;
  return l >= 0x61 && l <= 0x7a;
}

/** `[\da-f]` with the `i` flag. */
function isHex(c: number): boolean {
  const l = c | 0x20;
  return isDigit(c) || (l >= 0x61 && l <= 0x66);
}

/** The end of the `\w*` run from `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the `\d*` run from `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** The first position from `from` on that may start a `\b`-led word match (past a word cut by `from`). */
function firstWordFrom(text: string, from: number): number {
  return from > 0 && isWord(at(text, from - 1)) ? wordEnd(text, from) : from;
}

// ---------------------------------------------------------------------------------------- macro

/**
 * `(?:[^\r\n\\]|\\(?:\r\n|[\s\S]))*` from `k`: its end. A backslash takes the next character
 * (\r\n as one), a backslash at the end of the text is left out; \r and \n end it, U+2028 and
 * U+2029 don't. No choices, nothing after it: where it ends doesn't depend on where it started.
 */
function macroBodyEnd(text: string, k: number): number {
  return memoized(memo(text, "sqf-macro-body"), k, (i) => {
    const n = text.length;
    for (; i < n; i++) {
      const c = text.charCodeAt(i);
      if (c === 0x0a || c === 0x0d) return { done: i };
      if (c === BACKSLASH) {
        if (i + 1 >= n) return { done: i };
        return i + (text.startsWith("\r\n", i + 1) ? 3 : 2);
      }
    }
    return { done: n };
  });
}

/**
 * `(^[ \t]*)#[a-z](?:[^\r\n\\]|\\(?:\r\n|[\s\S]))*` (greedy, `im`): a `#` and a letter with only
 * spaces and tabs between it and the start of its line, which has to be at `from` or later (`^`
 * with `m` reads the character before, also at `from`). `[ \t]*` gives back nothing a `#` could
 * use, so a `#` decides alone; `#`s in order give the matches in order.
 */
const macro: Matcher = (text, from) => {
  for (let h = nextOccurrence(text, "#", from); h >= 0; h = nextOccurrence(text, "#", h + 1)) {
    if (!isLetter(at(text, h + 1))) continue;
    let r = h;
    while (r > from) {
      const c = text.charCodeAt(r - 1);
      if (c !== 0x20 && c !== 0x09) break;
      r--;
    }
    if (!isLineStart(text, r)) continue;
    return { index: h, length: macroBodyEnd(text, h + 2) - h };
  }
  return null;
};

/** `#[a-z]+\b` (`i`): a `#` and letters with no word character after them. */
const directive: Matcher = (text, from) => {
  for (let h = text.indexOf("#", from); h >= 0; h = text.indexOf("#", h + 1)) {
    let e = h + 1;
    while (e < text.length && isLetter(text.charCodeAt(e))) e++;
    if (e > h + 1 && !isWord(at(text, e))) return { index: h, length: e - h };
  }
  return null;
};

// -------------------------------------------------------------------------------------- strings

/**
 * `"(?:(?:"")?[^"])*"(?!")` after the opening quote, from `k`: the string's end, or -1. The loop
 * has no real choices: at a non-quote only `[^"]` applies; at a quote, `""` + a non-quote (the
 * loop) and `"(?!")` (the end) exclude each other, and `"""` (or `""` at the end) fails both.
 * Line breaks are fine. Where the body from a position ends doesn't depend on where the string
 * started: memoized.
 */
function doubleQuotedEnd(text: string, k: number): number {
  return memoized(memo(text, "sqf-dq"), k, (i) => {
    const q = nextOccurrence(text, '"', i);
    if (q < 0) return { done: -1 };
    if (at(text, q + 1) !== QUOTE) return { done: q + 1 };
    const after = at(text, q + 2);
    return after >= 0 && after !== QUOTE ? q + 3 : { done: -1 };
  });
}

/**
 * `"(?:(?:"")?[^"])*"(?!")|'(?:[^'])*'` (greedy): a double-quoted string (quotes doubled inside)
 * or a single-quoted one (no escapes, to the next apostrophe). The first quote that starts one.
 */
const string: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "'", from);
  while (dq >= 0 || sq >= 0) {
    if (sq < 0 || (dq >= 0 && dq < sq)) {
      const end = doubleQuotedEnd(text, dq + 1);
      if (end >= 0) return { index: dq, length: end - dq };
      dq = nextOccurrence(text, '"', dq + 1);
    } else {
      const close = nextOccurrence(text, "'", sq + 1);
      // without a closing apostrophe no later one has one either
      if (close < 0) sq = -1;
      else return { index: sq, length: close + 1 - sq };
    }
  }
  return null;
};

// ---------------------------------------------------------------------------------------- words

/**
 * `\b(?:w1|w2|…)\b` (`i`) for words of word characters only (`list` in lower case): a match is a
 * whole word (a run of `\w`, ASCII, with no word character on either side) in the list.
 */
function wordSet(list: readonly string[]): Matcher {
  const set = new Set(list);
  let min = Infinity;
  let max = 0;
  for (const w of list) {
    min = Math.min(min, w.length);
    max = Math.max(max, w.length);
  }
  return (text, from) => {
    const n = text.length;
    let i = firstWordFrom(text, from);
    while (i < n) {
      if (!isWord(text.charCodeAt(i))) {
        i++;
        continue;
      }
      const e = wordEnd(text, i + 1);
      const length = e - i;
      if (length >= min && length <= max && set.has(text.slice(i, e).toLowerCase()))
        return { index: i, length };
      i = e;
    }
    return null;
  };
}

/**
 * `\bDIK(?:_[a-z\d]+)+\b` (`i`): everything is a word character, so the whole word: `DIK`, then
 * `_`-led groups of letters and digits (no `__`, no `_` at the end).
 */
const constant: Matcher = (text, from) => {
  const n = text.length;
  let i = firstWordFrom(text, from);
  while (i < n) {
    if (!isWord(text.charCodeAt(i))) {
      i++;
      continue;
    }
    const e = wordEnd(text, i + 1);
    if (
      e - i >= 5 &&
      (text.charCodeAt(i) | 0x20) === 0x64 &&
      (text.charCodeAt(i + 1) | 0x20) === 0x69 &&
      (text.charCodeAt(i + 2) | 0x20) === 0x6b &&
      text.charCodeAt(i + 3) === 0x5f &&
      text.charCodeAt(e - 1) !== 0x5f &&
      !text.slice(i + 3, e).includes("__")
    )
      return { index: i, length: e - i };
    i = e;
  }
  return null;
};

// -------------------------------------------------------------------------------------- numbers

/**
 * `(?:e[+-]?\d+)?\b` (`i`) after a digit at `k - 1`: where the number ends, or -1. An exponent
 * followed by a word character gives itself back, and then the `e` is no `\b`.
 */
function numberTail(text: string, k: number): number {
  if ((at(text, k) | 0x20) === 0x65) {
    let x = k + 1;
    const s = at(text, x);
    if (s === 0x2b || s === 0x2d) x++;
    if (isDigit(at(text, x))) {
      x = digitsEnd(text, x + 1);
      if (!isWord(at(text, x))) return x;
    }
  }
  return isWord(at(text, k)) ? -1 : k;
}

/**
 * `(?:\$|\b0x)[\da-f]+\b|(?:\B\.\d+|\b\d+(?:\.\d+)?)(?:e[+-]?\d+)?\b` (`i`). A hex run is all word
 * characters, so it ends at a non-word character or not at all. `1.5x`: the fraction (and the
 * exponent) give themselves back, and `1` ends at the `.`.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x24) {
      // `$`
      const e = wordEnd(text, i + 1);
      let k = i + 1;
      while (k < e && isHex(text.charCodeAt(k))) k++;
      if (k > i + 1 && k === e) return { index: i, length: k - i };
      continue;
    }
    if (c === 0x2e) {
      // `\B\.\d+`
      if (isDigit(at(text, i + 1)) && !isWord(at(text, i - 1))) {
        const end = numberTail(text, digitsEnd(text, i + 2));
        if (end >= 0) return { index: i, length: end - i };
      }
      continue;
    }
    if (!isWord(c)) continue;
    const s = i;
    i = wordEnd(text, i + 1) - 1;
    if (!isDigit(c) || isWord(at(text, s - 1))) continue;
    if (c === 0x30 && (at(text, s + 1) | 0x20) === 0x78 && isHex(at(text, s + 2))) {
      let k = s + 3;
      while (k < n && isHex(text.charCodeAt(k))) k++;
      if (!isWord(at(text, k))) return { index: s, length: k - s };
    }
    const d1 = digitsEnd(text, s + 1);
    if (at(text, d1) === 0x2e && isDigit(at(text, d1 + 1))) {
      const end = numberTail(text, digitsEnd(text, d1 + 2));
      // without it, `\b` holds before the `.`
      return { index: s, length: (end >= 0 ? end : d1) - s };
    }
    const end = numberTail(text, d1);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

// ------------------------------------------------------------------------------------ operators

const OPERATOR_WORDS = new Set(["and", "mod", "not", "or"]);

/** `##|>>|&&|\|\||[!=<>]=?|[-+*\/%#^]|\b(?:and|mod|not|or)\b` (`i`) */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let i = firstWordFrom(text, from); i < n; i++) {
    const c = text.charCodeAt(i);
    const d = at(text, i + 1);
    switch (c) {
      case 0x23: // #
        return { index: i, length: d === 0x23 ? 2 : 1 };
      case 0x3e: // >
        return { index: i, length: d === 0x3e || d === 0x3d ? 2 : 1 };
      case 0x26: // &
      case 0x7c: // |
        if (d === c) return { index: i, length: 2 };
        continue;
      case 0x21: // !
      case 0x3d: // =
      case 0x3c: // <
        return { index: i, length: d === 0x3d ? 2 : 1 };
      case 0x2d: // -
      case 0x2b: // +
      case 0x2a: // *
      case 0x2f: // /
      case 0x25: // %
      case 0x5e: // ^
        return { index: i, length: 1 };
    }
    if (!isWord(c)) continue;
    const e = wordEnd(text, i + 1);
    if (e - i <= 3 && OPERATOR_WORDS.has(text.slice(i, e).toLowerCase()))
      return { index: i, length: e - i };
    i = e - 1;
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

/** SQF's matchers. */
export const sqfMatchers = {
  macro,
  directive,
  string,
  keyword: wordSet(SQF_KEYWORDS),
  boolean: wordSet(["false", "true"]),
  function: wordSet(SQF_FUNCTIONS),
  number,
  operator,
  magicVariable: wordSet(SQF_MAGIC_VARIABLES),
  constant,
};

const c = clikeMatchers;
const m = sqfMatchers;

// the comment patterns are the same objects inside macros, as in Prism
const comment: Pattern[] = [
  { match: c.blockComment, greedy: true },
  { match: c.lineComment, greedy: true },
];

export const sqf: Grammar = {
  comment,
  macro: {
    match: m.macro,
    greedy: true,
    alias: "property",
    inside: {
      directive: { match: m.directive, alias: "keyword" },
      comment,
    },
  },
  string: { match: m.string, greedy: true },
  keyword: { match: m.keyword },
  boolean: { match: m.boolean },
  function: { match: m.function },
  number: { match: m.number },
  operator: { match: m.operator },
  punctuation: { match: c.punctuation },
  "magic-variable": { match: m.magicVariable, alias: "keyword" },
  constant: { match: m.constant },
};

export const definition: LanguageDefinition = { prism: "sqf", grammar: sqf };
