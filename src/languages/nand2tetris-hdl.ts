// Nand2Tetris HDL as Obsidian has it: prism-nand2tetris-hdl.js (no other component changes it, no
// hook). Token types in Obsidian's order: `comment` (`\/\/.*|\/\*[\s\S]*?(?:\*\/|$)`), `keyword`
// (`\b(?:BUILTIN|CHIP|CLOCKED|IN|OUT|PARTS)\b`), `boolean` (`\b(?:false|true)\b`), `function`
// (`\b[A-Za-z][A-Za-z0-9]*(?=\()`), `number` (`\b\d+\b`), `operator` (`=|\.\.`), `punctuation`
// (`[{}[\];(),:]`). No pattern is greedy, has a lookbehind, flags or an `inside` grammar, so
// there are no rematches: each pattern runs on the fragments the earlier ones left (`\b`, `$`
// and `(?=\()` stop at a fragment's edge).
//
// Every matcher is one left-to-right pass that stops at its first match: as nothing is greedy,
// Prism searches each fragment once per pattern, and so do we (linear in the text).
import { at, isDigit, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { nextBlockClose, nextLineEnd } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const SLASH = 0x2f;
const STAR = 0x2a;
const DOT = 0x2e;
const EQUALS = 0x3d;
const OPEN = 0x28;

/**
 * `\/\/.*|\/\*[\s\S]*?(?:\*\/|$)`: the first `/` followed by `/` (to the line end) or `*`. The
 * lazy body stops at the first `*\/` after the `/*` (its `*` can't be the opening's), or, without
 * one, at the end of the fragment (`$` without the `m` flag).
 */
const comment: Matcher = (text, from) => {
  for (let s = text.indexOf("/", from); s >= 0; s = text.indexOf("/", s + 1)) {
    const c = at(text, s + 1);
    if (c === SLASH) return { index: s, length: nextLineEnd(text, s + 2) - s };
    if (c === STAR) {
      const close = nextBlockClose(text, s + 2);
      return { index: s, length: (close < 0 ? text.length : close + 2) - s };
    }
  }
  return null;
};

/** Whether `c` is `[A-Za-z]`. */
function isLetter(c: number): boolean {
  return (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
}

/** Whether `c` is `[A-Za-z0-9]`. */
function isAlnum(c: number): boolean {
  return isLetter(c) || isDigit(c);
}

/**
 * `\b[A-Za-z][A-Za-z0-9]*(?=\()`: a word run that starts with a letter (only a run's start has a
 * `\b` before a word character), whose letters and digits are followed by `(`. Giving characters
 * back leaves a letter or digit next, never `(`; a `_` ends the alphanumeric run without a `(`.
 */
const fn: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    let e = i + 1;
    if (isLetter(c) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      while (e < n && isAlnum(text.charCodeAt(e))) e++;
      if (at(text, e) === OPEN) return { index: i, length: e - i };
    }
    // past the word run: no position inside it has a `\b`
    while (e < n && isWord(text.charCodeAt(e))) e++;
    i = e - 1;
  }
  return null;
};

/**
 * `\b\d+\b`: a word run (from its start) of digits only. Giving digits back leaves a digit next
 * (no `\b`).
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    let e = i + 1;
    if (isDigit(c) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      while (e < n && isDigit(text.charCodeAt(e))) e++;
      if (!isWord(at(text, e))) return { index: i, length: e - i };
    }
    while (e < n && isWord(text.charCodeAt(e))) e++;
    i = e - 1;
  }
  return null;
};

/** `=|\.\.`: at each start `=`, then `..`. */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === EQUALS) return { index: i, length: 1 };
    if (c === DOT && at(text, i + 1) === DOT) return { index: i, length: 2 };
  }
  return null;
};

export const nand2tetrisHdl: Grammar = {
  comment: { match: comment },
  keyword: { match: words(["BUILTIN", "CHIP", "CLOCKED", "IN", "OUT", "PARTS"]) },
  boolean: { match: words(["false", "true"]) },
  function: { match: fn },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("{}[];(),:") },
};

export const definition: LanguageDefinition = { prism: "nand2tetris-hdl", grammar: nand2tetrisHdl };
