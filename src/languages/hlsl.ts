// HLSL as Obsidian has it: prism-hlsl.js (`Prism.languages.extend('c', …)`: `class-name`,
// `keyword` and `number` replaced, `boolean` added at the end). The copy of C is made after
// prism-c.js and prism-cilkc.js ran (so it has `parallel-keyword`), before prism-opencl.js
// inserted its host API into C (so it has none of it). The effective grammar is
// `scripts/dump-grammar.ts hlsl 3`. Token types in Obsidian's order.
//
// `extend` clones C deeply, and the clone of C's macro has its expression tokenized as the clone:
// a macro's expression is HLSL. The first `class-name` pattern is C's own pattern object
// (`Prism.languages.c['class-name']`), the second HLSL's resource types. C's matchers are reused
// (`cMatchers`); the word lists are in `hlsl-words.ts`.
import { at, isDigit, isWord } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { words } from "../core/match";
import { cMatchers as c } from "./c";
import type { LanguageDefinition } from "./definition";
import { HLSL_CLASS_NAMES, HLSL_KEYWORDS, HLSL_TYPES } from "./hlsl-words";

const DOT = 0x2e;

/** The end of the run of word characters that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

// ---------------------------------------------------------------------------------------- words

/**
 * `\b(?:…)\b` for a list of words made of word characters only: inside a run of word characters
 * only its start and end are `\b`, so a match is a whole word that is in the list (whichever
 * alternative the regex finds it by). One pass from word to word, a set lookup per word.
 */
function wholeWords(list: readonly string[]): Matcher {
  const set = new Set(list);
  let longest = 0;
  for (const w of list) longest = Math.max(longest, w.length);
  return (text, from) => {
    const n = text.length;
    for (let s = from; s < n; s++) {
      if (!isWord(text.charCodeAt(s))) continue;
      const e = wordEnd(text, s + 1);
      // a word that reaches back before `from` has no `\b` at `from`
      if ((s === 0 || !isWord(text.charCodeAt(s - 1))) && e - s <= longest) {
        if (set.has(text.slice(s, e))) return { index: s, length: e - s };
      }
      s = e;
    }
    return null;
  };
}

// -------------------------------------------------------------------------------------- numbers

function digitsEnd(text: string, i: number): number {
  while (isDigit(at(text, i))) i++;
  return i;
}

/** `[\da-fA-F]` */
function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
}

/** `[fFhHlLuU]` */
function isSuffix(c: number): boolean {
  const l = c | 0x20;
  return l === 0x66 || l === 0x68 || l === 0x6c || l === 0x75;
}

/**
 * `(?:[eE][+-]?\d+)?` at `i`: its end if it is there, else -1. `\d+` takes the whole run of
 * digits (giving one back leaves a digit next, which nothing after it takes and `\b` refuses).
 */
function exponentEnd(text: string, i: number): number {
  if ((at(text, i) | 0x20) !== 0x65) return -1;
  let k = i + 1;
  const sign = at(text, k);
  if (sign === 0x2b || sign === 0x2d) k++;
  return isDigit(at(text, k)) ? digitsEnd(text, k + 1) : -1;
}

/**
 * `[fFhHlLuU]?\b` at `i` and, before it, the optional exponent: the end of the first way that
 * reaches a `\b`, or -1. Backtracking gives back the suffix first, then the exponent.
 */
function tailEnd(text: string, i: number): number {
  const e = exponentEnd(text, i);
  for (const p of e >= 0 ? [e, i] : [i]) {
    if (isSuffix(at(text, p)) && !isWord(at(text, p + 1))) return p + 1;
    // `\b` at `p`: the character before `p` is a digit (word) or a `.` (not)
    if (isWord(text.charCodeAt(p - 1)) !== isWord(at(text, p))) return p;
  }
  return -1;
}

/**
 * `(?:(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:[eE][+-]?\d+)?|\b0x[\da-fA-F]+)[fFhHlLuU]?\b` at the word
 * start `s` (a digit): the end, or -1. The decimal alternative first, with the fraction tried
 * before leaving it out (`1.5x` backs off to `1.`, `1.fx` to `1.`, `1.x` to `1`); then hex. A
 * run of digits is taken whole (giving one back leaves a digit next, which neither the suffix nor
 * `\b` accepts), but for the fraction's `\d*`, which can give back all of them.
 */
function numberAt(text: string, s: number): number {
  const p0 = digitsEnd(text, s + 1);
  if (at(text, p0) === DOT) {
    const p1 = digitsEnd(text, p0 + 1);
    const end = tailEnd(text, p1);
    if (end >= 0) return end;
    // `\d*` gives its digits back: none is the other way to a `\b` (`1.5x` is `1.`, between the
    // `.` and the digit); one or more leaves a digit before a digit
    if (p1 > p0 + 1) return p0 + 1;
  }
  const end = tailEnd(text, p0);
  if (end >= 0) return end;
  // `\b0x[\da-fA-F]+`: the whole hex run (a shorter one leaves a hex digit, a word character,
  // where the suffix and `\b` would have to be)
  if (p0 === s + 1 && text.charCodeAt(s) === 0x30 && at(text, s + 1) === 0x78) {
    if (!isHex(at(text, s + 2))) return -1;
    let k = s + 3;
    while (isHex(at(text, k))) k++;
    if (isSuffix(at(text, k)) && !isWord(at(text, k + 1))) return k + 1;
    return isWord(at(text, k)) ? -1 : k;
  }
  return -1;
}

/**
 * The number pattern. Starts are a digit at a word start (`\b\d`, or `\b0x`), or a `.` with a
 * digit after it and no word character before it (`\B\.`, the `.` being no word character). A
 * word whose start fails holds no other start (no `\b` inside it), and the `.` after it has a
 * word character before it.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const ch = text.charCodeAt(i);
    if (isWord(ch)) {
      if (isDigit(ch) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
        const end = numberAt(text, i);
        if (end >= 0) return { index: i, length: end - i };
      }
      i = wordEnd(text, i + 1) - 1;
      continue;
    }
    if (ch === DOT && isDigit(at(text, i + 1)) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      const end = tailEnd(text, digitsEnd(text, i + 2));
      if (end >= 0) return { index: i, length: end - i };
    }
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

/** HLSL's own matchers (the rest are C's). */
export const hlslMatchers = {
  className: wholeWords(HLSL_CLASS_NAMES),
  keyword: wholeWords(HLSL_KEYWORDS),
  type: wholeWords(HLSL_TYPES),
  number,
  boolean: words(["false", "true"]),
};

const h = hlslMatchers;

// the comment, char and string patterns are the same objects inside macros, as in Prism
const commentPattern: Pattern = { match: c.comment, greedy: true };
const charPattern: Pattern = { match: c.char, greedy: true };
const stringPattern: Pattern = { match: c.string, greedy: true };
const expressionPattern: Pattern = { match: c.expression };

export const hlsl: Grammar = {
  comment: commentPattern,
  char: charPattern,
  macro: {
    match: c.macro,
    greedy: true,
    alias: "property",
    inside: {
      string: [{ match: c.includePath }, stringPattern],
      char: charPattern,
      comment: commentPattern,
      "macro-name": [{ match: c.macroName }, { match: c.macroFunctionName, alias: "function" }],
      directive: { match: c.directive, alias: "keyword" },
      "directive-hash": { match: c.directiveHash },
      punctuation: { match: c.macroPunctuation },
      expression: expressionPattern,
    },
  },
  string: stringPattern,
  "class-name": [{ match: c.className }, { match: h.className }],
  keyword: [{ match: h.keyword }, { match: h.type }],
  constant: { match: c.constant },
  "parallel-keyword": { match: c.parallelKeyword, alias: "keyword" },
  function: { match: c.function },
  number: { match: h.number },
  operator: { match: c.operator },
  punctuation: { match: c.punctuation },
  boolean: { match: h.boolean },
};

// a macro's expression is HLSL again (the clone of C refers to the clone)
expressionPattern.inside = hlsl;

export const definition: LanguageDefinition = { prism: "hlsl", grammar: hlsl };
