// OpenCL as Obsidian has it: prism-opencl.js (`Prism.languages.extend('c', …)`: `keyword` and
// `number` replaced, `boolean` and `constant-opencl-kernel` added at the end, then
// `builtin-type` inserted before `class-name`). The copy of C is made after prism-c.js and
// prism-cilkc.js ran (so it has `parallel-keyword`), before prism-opencl.js inserts its host API
// into C (so it has none of it: `type-opencl-host` and the rest are C's and C++'s only). The
// effective grammar is `scripts/dump-grammar.ts opencl 3`. Token types in Obsidian's order.
//
// `extend` clones C deeply, and the clone of C's macro has its expression tokenized as the clone:
// a macro's expression is OpenCL (`#define T float4` has a `float4` keyword). C's matchers are
// reused (`cMatchers`); the word lists are in `opencl-words.ts` (generated from the regexes).
import { at, isDigit, isWord } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { words } from "../core/match";
import { cMatchers as c } from "./c";
import type { LanguageDefinition } from "./definition";
import { OPENCL_BUILTIN_TYPES, OPENCL_KERNEL_CONSTANTS, OPENCL_KEYWORDS } from "./opencl-words";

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
 * alternative the regex finds it by). One pass from word to word, a set lookup per word. A word
 * that reaches back before `from` has no `\b` at `from`.
 */
function wholeWords(list: readonly string[]): Matcher {
  const set = new Set(list);
  let longest = 0;
  let shortest = Infinity;
  for (const w of list) {
    longest = Math.max(longest, w.length);
    shortest = Math.min(shortest, w.length);
  }
  return (text, from) => {
    const n = text.length;
    for (let s = from; s < n; s++) {
      if (!isWord(text.charCodeAt(s))) continue;
      const e = wordEnd(text, s + 1);
      if ((s === 0 || !isWord(text.charCodeAt(s - 1))) && e - s <= longest && e - s >= shortest) {
        if (set.has(text.slice(s, e))) return { index: s, length: e - s };
      }
      s = e;
    }
    return null;
  };
}

// -------------------------------------------------------------------------------------- numbers

/** `[\da-f]` with the `i` flag. */
function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
}

function hexEnd(text: string, i: number): number {
  while (isHex(at(text, i))) i++;
  return i;
}

function digitsEnd(text: string, i: number): number {
  while (isDigit(at(text, i))) i++;
  return i;
}

/** `(?:x[+-]?\d+)?` (`i`) at `i` for the exponent letter `x` (lower case): its end. */
function exponentEnd(text: string, i: number, letter: number): number {
  if ((at(text, i) | 0x20) !== letter) return i;
  let k = i + 1;
  const sign = at(text, k);
  if (sign === 0x2b || sign === 0x2d) k++;
  if (!isDigit(at(text, k))) return i;
  return digitsEnd(text, k + 1);
}

/** `[fuhl]{0,4}` (`i`, ASCII folding only) at `i`: its end. */
function suffixEnd(text: string, i: number): number {
  for (let k = 0; k < 4; k++) {
    const c = at(text, i) | 0x20;
    if (c !== 0x66 && c !== 0x75 && c !== 0x68 && c !== 0x6c) break;
    i++;
  }
  return i;
}

/** A number at the word start `s` (a digit): hex if it is one, else decimal (`0x` alone is `0`). */
function numberAt(text: string, s: number): Match {
  if (text.charCodeAt(s) === 0x30 && (at(text, s + 1) | 0x20) === 0x78) {
    let k = s + 2;
    let hex = false;
    if (isHex(at(text, k))) {
      k = hexEnd(text, k + 1);
      if (at(text, k) === DOT) k = hexEnd(text, k + 1);
      hex = true;
    } else if (at(text, k) === DOT && isHex(at(text, k + 1))) {
      k = hexEnd(text, k + 2);
      hex = true;
    }
    if (hex) return { index: s, length: suffixEnd(text, exponentEnd(text, k, 0x70)) - s };
  }
  let k = digitsEnd(text, s + 1);
  if (at(text, k) === DOT) k = digitsEnd(text, k + 1);
  return { index: s, length: suffixEnd(text, exponentEnd(text, k, 0x65)) - s };
}

/**
 * `(?:\b0x(?:[\da-f]+(?:\.[\da-f]*)?|\.[\da-f]+)(?:p[+-]?\d+)?|(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:e[+-]?\d+)?)[fuhl]{0,4}`
 * (`i`): C's number with `h` (half) among the suffixes. A digit at a word start always matches
 * (the decimal alternative needs only `\d+`); a `.` matches with a digit after it and no word
 * character before it (`\B`). Everything after is optional and nothing follows, so the greedy
 * path is the one taken. No `\b` after: `0x1g` is `0x1`, `0xg` is `0`, `1.5hx` is `1.5h`.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const ch = text.charCodeAt(i);
    if (isWord(ch)) {
      if (isDigit(ch) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) return numberAt(text, i);
      // past the word: no `\b` inside it, and its end is no `.`
      i = wordEnd(text, i + 1) - 1;
      continue;
    }
    if (ch === DOT && isDigit(at(text, i + 1)) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      const k = exponentEnd(text, digitsEnd(text, i + 2), 0x65);
      return { index: i, length: suffixEnd(text, k) - i };
    }
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

/** OpenCL's own matchers (the rest are C's). */
export const openclMatchers = {
  builtinType: wholeWords(OPENCL_BUILTIN_TYPES),
  keyword: wholeWords(OPENCL_KEYWORDS),
  number,
  boolean: words(["false", "true"]),
  constantKernel: wholeWords(OPENCL_KERNEL_CONSTANTS),
};

const o = openclMatchers;

// the comment, char and string patterns are the same objects inside macros, as in Prism
const commentPattern: Pattern = { match: c.comment, greedy: true };
const charPattern: Pattern = { match: c.char, greedy: true };
const stringPattern: Pattern = { match: c.string, greedy: true };
const expressionPattern: Pattern = { match: c.expression };

export const opencl: Grammar = {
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
  "builtin-type": { match: o.builtinType, alias: "keyword" },
  "class-name": { match: c.className },
  keyword: { match: o.keyword },
  constant: { match: c.constant },
  "parallel-keyword": { match: c.parallelKeyword, alias: "keyword" },
  function: { match: c.function },
  number: { match: o.number },
  operator: { match: c.operator },
  punctuation: { match: c.punctuation },
  boolean: { match: o.boolean },
  "constant-opencl-kernel": { match: o.constantKernel, alias: "constant" },
};

// a macro's expression is OpenCL again (the clone of C refers to the clone)
expressionPattern.inside = opencl;

export const definition: LanguageDefinition = { prism: "opencl", grammar: opencl };
