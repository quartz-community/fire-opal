// Vim script as Obsidian has it: prism-vim.js (no other component changes it, no hook). Token
// types in Obsidian's order. No pattern is greedy, so there are no rematches: every matcher runs
// on the text between the tokens found so far.
import { at, isDigit, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { VIM_BUILTINS, VIM_KEYWORDS } from "./vim-words";

const DQUOTE = 0x22;
const SQUOTE = 0x27;
const BACKSLASH = 0x5c;
const LF = 0x0a;
const CR = 0x0d;

/**
 * `"(?:[^"\\\r\n]|\\.)*"` at `q` (a `"`): the end, or -1. Each unit is one character or a
 * backslash and the character after it, so the body parses one way only; giving units back puts
 * no `"` next (a `"` inside is the second half of `\"`): the first unescaped `"` closes it. A CR
 * or LF fails it, as does a backslash before a line terminator (U+2028 and U+2029 too: `.`) or the
 * end. U+2028 and U+2029 are body characters.
 *
 * Where the body from a position ends doesn't depend on where the string started, so the scan is
 * memoized, and on the text this one is a fragment of: every string found leaves a new fragment,
 * and a quote that opens no string would scan the rest of the line again from each (`\"'`
 * repeated: each `'\"'` is a string, and the `"` before it fails only at the end of the line).
 * The scan in the whole text takes the fragment's steps as long as they stay inside it, so an end
 * inside the fragment is its end, and an end after it, or a failure, is a failure there (a
 * backslash as the fragment's last character fails it, and steps past its end in the whole text).
 */
function doubleQuotedEnd(text: string, q: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "vim-double-quoted"), q + 1 + offset, (k) => {
    if (k >= root.length) return { done: -1 };
    const c = root.charCodeAt(k);
    if (c === DQUOTE) return { done: k + 1 };
    if (c === BACKSLASH) {
      if (k + 1 >= root.length || isLineTerminator(root.charCodeAt(k + 1))) return { done: -1 };
      return k + 2;
    }
    return c === LF || c === CR ? { done: -1 } : k + 1;
  });
  return e >= 0 && e <= offset + text.length ? e - offset : -1;
}

/**
 * `'(?:[^'\r\n]|'')*'` at `q` (a `'`): the end, or -1. The loop takes `''` pairs; it stops at a
 * `'` that isn't doubled (which closes the string), or at CR, LF or the end of the text, where
 * the regex gives the last pair back and closes on its first half (`'a''` is `'a'`). Without a
 * pair there it fails, and then no `'` follows on the line (U+2028 isn't a line end here).
 */
function singleQuotedEnd(text: string, q: number): number {
  let lastPair = -1;
  let k = q + 1;
  while (k < text.length) {
    const c = text.charCodeAt(k);
    if (c === SQUOTE) {
      if (at(text, k + 1) !== SQUOTE) return k + 1;
      lastPair = k;
      k += 2;
    } else if (c === LF || c === CR) break;
    else k++;
  }
  return lastPair >= 0 ? lastPair + 1 : -1;
}

/**
 * `string`: the first quote (either kind) that starts a closed string. Quotes by lookup: each
 * string found leaves a new fragment, and searching it for a quote that isn't there (no `'` in a
 * text of `"a"`s) would scan to its end again.
 */
const string: Matcher = (text, from) => {
  let d = nextOccurrence(text, '"', from);
  let s = nextOccurrence(text, "'", from);
  while (d >= 0 || s >= 0) {
    if (d >= 0 && (s < 0 || d < s)) {
      const end = doubleQuotedEnd(text, d);
      if (end >= 0) return { index: d, length: end - d };
      d = nextOccurrence(text, '"', d + 1);
    } else {
      const end = singleQuotedEnd(text, s);
      if (end >= 0) return { index: s, length: end - s };
      s = nextOccurrence(text, "'", s + 1);
    }
  }
  return null;
};

/** `comment`: `".*`, from the first `"` to the line terminator (U+2028 too) or the end. */
const comment: Matcher = (text, from) => {
  const q = text.indexOf('"', from);
  return q < 0 ? null : { index: q, length: nextLineEnd(text, q + 1) - q };
};

/** Whether `\b` holds before a word character at `i`: no word character before it. */
function wordStart(text: string, i: number): boolean {
  return i === 0 || !isWord(text.charCodeAt(i - 1));
}

/**
 * `function`: `\b\w+(?=\()`. A start needs `\b` before a word character (no word character
 * before it), and `\w+` takes the whole word (a shorter one has a word character next, not
 * `(`): a whole word right before a `(`. Jumps from `(` to `(`.
 */
const fn: Matcher = (text, from) => {
  for (let p = text.indexOf("(", from); p >= 0; p = text.indexOf("(", p + 1)) {
    let s = p;
    while (s > from && isWord(text.charCodeAt(s - 1))) s--;
    if (s === p || !wordStart(text, s)) continue; // no word, or one that starts before `from`
    return { index: s, length: p - s };
  }
  return null;
};

/**
 * `\b(?:w1|w2|…)\b` for a list of words made of word characters only: a match is a whole word
 * (`\b` on both sides of word characters) that is in the list. The first such word.
 */
function wordSet(list: readonly string[]): Matcher {
  const set = new Set(list);
  return (text, from) => {
    const n = text.length;
    let i = from;
    while (i < n) {
      if (!isWord(text.charCodeAt(i))) {
        i++;
        continue;
      }
      let e = i + 1;
      while (e < n && isWord(text.charCodeAt(e))) e++;
      if (wordStart(text, i) && set.has(text.slice(i, e))) return { index: i, length: e - i };
      i = e;
    }
    return null;
  };
}

/** `[\da-f]` with the i flag */
function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
}

/**
 * `number`: `\b(?:0x[\da-f]+|\d+(?:\.\d+)?)\b` (i flag). A start is a digit with no word
 * character before it. `0x` and hex digits, all of them, need a non-word character after;
 * otherwise the digits, with `.` and digits if a non-word character follows those, or else the
 * digits alone if a non-word character follows them (`1.5a` is `1`: the `.` is one).
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isDigit(c)) continue;
    if (!wordStart(text, s)) {
      // inside a word: skip it
      while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
      continue;
    }
    if (c === 0x30 && (at(text, s + 1) | 0x20) === 0x78) {
      let e = s + 2;
      while (e < n && isHex(text.charCodeAt(e))) e++;
      if (e > s + 2 && !isWord(at(text, e))) return { index: s, length: e - s };
    }
    let e = s + 1;
    while (e < n && isDigit(text.charCodeAt(e))) e++;
    if (at(text, e) === 0x2e && isDigit(at(text, e + 1))) {
      let f = e + 2;
      while (f < n && isDigit(text.charCodeAt(f))) f++;
      if (!isWord(at(text, f))) return { index: s, length: f - s };
    }
    if (!isWord(at(text, e))) return { index: s, length: e - s };
    // inside a word: skip it
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

/**
 * The length of `\|\||&&|[-+.]=?|[=!](?:[=~][#?]?)?|[<>]=?[#?]?|[*\/%?]|\b(?:is(?:not)?)\b`
 * at `s`, or 0.
 */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  switch (c) {
    case 0x7c: // |
      return n === 0x7c ? 2 : 0;
    case 0x26: // &
      return n === 0x26 ? 2 : 0;
    case 0x2d: // -
    case 0x2b: // +
    case 0x2e: // .
      return n === 0x3d ? 2 : 1;
    case 0x3d: // =
    case 0x21: {
      // !
      if (n !== 0x3d && n !== 0x7e) return 1;
      const m = at(text, s + 2);
      return m === 0x23 || m === 0x3f ? 3 : 2;
    }
    case 0x3c: // <
    case 0x3e: {
      // >
      let e = s + 1;
      if (n === 0x3d) e++;
      const m = at(text, e);
      return m === 0x23 || m === 0x3f ? e + 1 - s : e - s;
    }
    case 0x2a: // *
    case 0x2f: // /
    case 0x25: // %
    case 0x3f: // ?
      return 1;
    case 0x69: // i
      if (n !== 0x73 || !wordStart(text, s)) return 0;
      if (text.startsWith("not", s + 2) && !isWord(at(text, s + 5))) return 5;
      return isWord(at(text, s + 2)) ? 0 : 2;
  }
  return 0;
}

/** `operator`: the first position where one of the alternatives matches. */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const length = operatorLength(text, s);
    if (length) return { index: s, length };
  }
  return null;
};

export const vim: Grammar = {
  string: { match: string },
  comment: { match: comment },
  function: { match: fn },
  keyword: { match: wordSet(VIM_KEYWORDS) },
  builtin: { match: wordSet(VIM_BUILTINS) },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("{}[](),;:") },
};

export const definition: LanguageDefinition = { prism: "vim", grammar: vim };
