// AutoHotkey as Obsidian has it: prism-autohotkey.js (no other component changes it, no hook).
// Token types in Obsidian's order. Only the block comment is greedy, so the only rematches are
// of the two comment patterns, after a block comment swallows line comments.
import { at, isDigit, isLineStart, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { nextLineEnd, nextOccurrence } from "../core/textindex";
import {
  AHK_BUILTINS,
  AHK_COMMANDS,
  AHK_CONSTANTS,
  AHK_KEYWORDS,
  AHK_SYMBOLS,
} from "./autohotkey-words";
import type { LanguageDefinition } from "./definition";

const TAB = 0x09;
const LF = 0x0a;
const CR = 0x0d;
const SPACE = 0x20;
const DQUOTE = 0x22;
const PERCENT = 0x25;
const STAR = 0x2a;
const SLASH = 0x2f;
const COLON = 0x3a;

const isBlank = (c: number) => c === SPACE || c === TAB;

/**
 * `comment[0]`: `(^|\s);.*` (no `m`: `^` is the start of the text only). A `;` at the start of
 * the text (when the search starts there), or after a `\s` at `from` or later; then to the line
 * terminator (all four) or the end.
 */
const lineComment: Matcher = (text, from) => {
  for (let q = text.indexOf(";", from); q >= 0; q = text.indexOf(";", q + 1)) {
    if (q === 0 ? from !== 0 : q - 1 < from || !isSpace(text.charCodeAt(q - 1))) continue;
    return { index: q, length: nextLineEnd(text, q + 1) - q };
  }
  return null;
};

/**
 * Whether a block comment's body stops at the `\r` or `\n` at `k`: `[ \t]*\*\/` follows it.
 * Returns the end of that closing line part, or -1.
 */
function closingAt(text: string, k: number): number {
  let i = k + 1;
  while (i < text.length && isBlank(text.charCodeAt(i))) i++;
  return at(text, i) === STAR && at(text, i + 1) === SLASH ? i + 2 : -1;
}

/**
 * The end of a block comment whose body starts at `b`:
 * `(?:[\r\n](?![ \t]*\*\/)|[^\r\n])*(?:[\r\n][ \t]*\*\/)?`. The loop takes every character up
 * to a `\r` or `\n` that a line starting with `[ \t]*\*\/` follows (U+2028 and U+2029 are
 * ordinary characters here); the optional group then takes that line break and the `*\/`. A `*\/`
 * anywhere else doesn't end the comment: without such a line it runs to the end of the text.
 * Nothing after the loop can fail, so the regex never gives anything back.
 *
 * Not memoized: a body is scanned only for the match it gives, and matches don't overlap. A `/*`
 * at a line start is never inside a token when this pattern runs (line comments end at a line
 * terminator, all four, and a block comment's start is found before any later one), and a
 * rematch after a block comment swallows line comments retries only `comment[0]`. A memo cost
 * more than the scan: a comment running over 256k characters of short lines took 20 ms with one
 * (a lookup and a recorded position per line), 3 ms without (Prism: 0.7 ms).
 */
function blockCommentEnd(text: string, b: number): number {
  for (let k = b; k < text.length; k++) {
    const c = text.charCodeAt(k);
    if (c === LF || c === CR) {
      const close = closingAt(text, k);
      if (close >= 0) return close;
    }
  }
  return text.length;
}

/**
 * `comment[1]` (greedy, `m`): `(^[\t ]*)\/\*` + body. A `/*` that only tabs and spaces separate
 * from a line start (all four line terminators, or the start of the text), which is at `from` or
 * later. `[\t ]*` takes every blank, so the `/*` is the line's first other character; the line
 * starts give the matches in order. `/*` by lookup: the pattern is searched again after every
 * match.
 */
const blockComment: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "/*", from); q >= 0; q = nextOccurrence(text, "/*", q + 1)) {
    let l = q;
    while (l > from && isBlank(text.charCodeAt(l - 1))) l--;
    if (l < from || !isLineStart(text, l)) continue;
    return { index: q, length: blockCommentEnd(text, q + 2) - q };
  }
  return null;
};

/** `[^\s,`":]` */
function isLabelChar(c: number): boolean {
  return !isSpace(c) && c !== 0x2c && c !== 0x60 && c !== DQUOTE && c !== COLON;
}

/**
 * `tag` (`m`): `^([ \t]*)[^\s,`":]+(?=:[ \t]*$)`. From a line start at `from` or later: the
 * blanks (all of them: a name character is never a blank), the name (all of it: it can't contain
 * the `:` that has to follow), a `:`, blanks and the end of the line (a line terminator, any of
 * the four, or the end of the text). One candidate per line.
 */
const tag: Matcher = (text, from) => {
  const n = text.length;
  let l = from;
  if (!isLineStart(text, l)) {
    l = nextLineEnd(text, from);
    if (l >= n) return null;
    l++;
  }
  for (;;) {
    let s = l;
    while (s < n && isBlank(text.charCodeAt(s))) s++;
    let e = s;
    while (e < n && isLabelChar(text.charCodeAt(e))) e++;
    if (e > s && at(text, e) === COLON) {
      let k = e + 1;
      while (k < n && isBlank(text.charCodeAt(k))) k++;
      if (k >= n || isLineTerminator(text.charCodeAt(k))) return { index: s, length: e - s };
    }
    // the next line
    const end = isLineTerminator(at(text, e)) ? e : nextLineEnd(text, e);
    if (end >= n) return null;
    l = end + 1;
  }
};

/**
 * `string`: `"(?:[^"\n\r]|"")*"`. The loop takes `""` pairs; a `"` that isn't doubled closes
 * the string. At `\r`, `\n` or the end, the regex gives back the last pair and closes on its first
 * half (`"a""` is `"a"`); without a pair it fails, and then there is no `"` up to that point
 * (U+2028 and U+2029 are string characters).
 */
const string: Matcher = (text, from) => {
  const n = text.length;
  for (let q = text.indexOf('"', from); q >= 0; q = text.indexOf('"', q + 1)) {
    let lastPair = -1;
    let k = q + 1;
    for (;;) {
      if (k >= n) break;
      const c = text.charCodeAt(k);
      if (c === DQUOTE) {
        if (at(text, k + 1) !== DQUOTE) return { index: q, length: k + 1 - q };
        lastPair = k;
        k += 2;
      } else if (c === LF || c === CR) break;
      else k++;
    }
    if (lastPair >= 0) return { index: q, length: lastPair + 1 - q };
    q = k; // no `"` before `k`
  }
  return null;
};

/** `variable`: `%\w+%`: a `%`, a whole word, a `%`. */
const variable: Matcher = (text, from) => {
  const n = text.length;
  for (let q = text.indexOf("%", from); q >= 0; q = text.indexOf("%", q + 1)) {
    let e = q + 1;
    while (e < n && isWord(text.charCodeAt(e))) e++;
    if (e > q + 1 && at(text, e) === PERCENT) return { index: q, length: e + 1 - q };
    q = e - 1;
  }
  return null;
};

/** `[\dA-Fa-f]` */
function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
}

/** `(?:[Ee]-?\d+)?` at `e`: its end. */
function exponentEnd(text: string, e: number): number {
  const c = at(text, e);
  if (c !== 0x45 && c !== 0x65) return e;
  let k = e + 1;
  if (at(text, k) === 0x2d) k++;
  if (!isDigit(at(text, k))) return e;
  while (k < text.length && isDigit(text.charCodeAt(k))) k++;
  return k;
}

/**
 * `number`: `\b0x[\dA-Fa-f]+\b|(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:[Ee]-?\d+)?` (case-sensitive: `0x`
 * only). A digit with no word character before it starts one (hex if `0x`, every hex digit and a
 * non-word character after them; else digits, `.` and digits, an exponent); so does a `.` with no
 * word character before it and a digit after it. A digit inside a word never starts one.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (isWord(c)) {
      if (isDigit(c) && !isWord(at(text, s - 1))) {
        if (c === 0x30 && at(text, s + 1) === 0x78) {
          let e = s + 2;
          while (e < n && isHex(text.charCodeAt(e))) e++;
          if (e > s + 2 && !isWord(at(text, e))) return { index: s, length: e - s };
        }
        let e = s + 1;
        while (e < n && isDigit(text.charCodeAt(e))) e++;
        if (at(text, e) === 0x2e) {
          e++;
          while (e < n && isDigit(text.charCodeAt(e))) e++;
        }
        return { index: s, length: exponentEnd(text, e) - s };
      }
      // inside a word: skip it
      while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
      continue;
    }
    if (c === 0x2e && !isWord(at(text, s - 1)) && isDigit(at(text, s + 1))) {
      let e = s + 2;
      while (e < n && isDigit(text.charCodeAt(e))) e++;
      return { index: s, length: exponentEnd(text, e) - s };
    }
  }
  return null;
};

/** Whether `text` has `word` at `s` with no word character on either side. */
function wholeWordAt(text: string, s: number, word: string): boolean {
  return text.startsWith(word, s) && !isWord(at(text, s - 1)) && !isWord(at(text, s + word.length));
}

/** The length of an `operator` alternative at `s`, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  switch (c) {
    case 0x3f: // ?
      return 1;
    case SLASH: {
      // \/\/?=?
      let k = s + 1;
      if (n === SLASH) k++;
      if (at(text, k) === 0x3d) k++;
      return k - s;
    }
    case COLON:
      return n === 0x3d ? 2 : 0;
    case 0x7c: // |[=|]?
      return n === 0x3d || n === 0x7c ? 2 : 1;
    case 0x26: // &[=&]?
    case 0x2b: // +[=+]?
    case 0x2d: // -[=-]?
    case STAR: // *[=*]?
      return n === 0x3d || n === c ? 2 : 1;
    case 0x3c: // <(?:<=?|>|=)?
      if (n === 0x3c) return at(text, s + 2) === 0x3d ? 3 : 2;
      return n === 0x3e || n === 0x3d ? 2 : 1;
    case 0x3e: {
      // >>?=?
      let k = s + 1;
      if (n === 0x3e) k++;
      if (at(text, k) === 0x3d) k++;
      return k - s;
    }
    case 0x2e: // [.^!=~]=?
    case 0x5e:
    case 0x21:
    case 0x3d:
    case 0x7e:
      return n === 0x3d ? 2 : 1;
    case 0x41: // AND
      return wholeWordAt(text, s, "AND") ? 3 : 0;
    case 0x4e: // NOT
      return wholeWordAt(text, s, "NOT") ? 3 : 0;
    case 0x4f: // OR
      return wholeWordAt(text, s, "OR") ? 2 : 0;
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

/**
 * `\b(?:w1|w2|…)\b` for a list of words made of word characters only, case-sensitive (`list`
 * as it is) or with the `i` flag (`list` in lower case): a match is a whole word (a run of `\w`,
 * ASCII, with no word character on either side) in the list. The first such word.
 */
function wordSet(list: readonly string[], ignoreCase: boolean): Matcher {
  const set = new Set(list);
  let min = Infinity;
  let max = 0;
  for (const w of list) {
    min = Math.min(min, w.length);
    max = Math.max(max, w.length);
  }
  return (text, from) => {
    const n = text.length;
    let i = from;
    // a word that starts before `from` has no `\b` at `from`
    if (i > 0 && isWord(at(text, i - 1))) while (i < n && isWord(text.charCodeAt(i))) i++;
    while (i < n) {
      if (!isWord(text.charCodeAt(i))) {
        i++;
        continue;
      }
      let e = i + 1;
      while (e < n && isWord(text.charCodeAt(e))) e++;
      const length = e - i;
      if (length >= min && length <= max) {
        const w = text.slice(i, e);
        if (set.has(ignoreCase ? w.toLowerCase() : w)) return { index: i, length };
      }
      i = e;
    }
    return null;
  };
}

/** `directive`: `#[a-z]+\b` (i flag, ASCII letters only): a `#`, letters, no word character. */
const directive: Matcher = (text, from) => {
  const n = text.length;
  for (let q = text.indexOf("#", from); q >= 0; q = text.indexOf("#", q + 1)) {
    let e = q + 1;
    while (e < n) {
      const c = text.charCodeAt(e) | 0x20;
      if (c >= 0x61 && c <= 0x7a) e++;
      else break;
    }
    if (e > q + 1 && !isWord(at(text, e))) return { index: q, length: e - q };
  }
  return null;
};

/** The characters `function`'s name excludes: `[(); \t,\n+*\-=?>:\\\/<&%\[\]]`. */
const NOT_NAME = new Uint8Array(128);
for (const ch of "(); \t,\n+*-=?>:\\/<&%[]") NOT_NAME[ch.charCodeAt(0)] = 1;

/**
 * `function`: `[^(); \t,\n+*\-=?>:\\\/<&%\[\]]+(?=\()`. The run from a start takes every name
 * character, and `(` isn't one, so a match is the run of name characters right before a `(`,
 * starting at `from` at the earliest. Jumps from `(` to `(`.
 */
const fn: Matcher = (text, from) => {
  for (let p = text.indexOf("(", from); p >= 0; p = text.indexOf("(", p + 1)) {
    let s = p;
    while (s > from) {
      const c = text.charCodeAt(s - 1);
      if (c < 128 && NOT_NAME[c]) break;
      s--;
    }
    if (s < p) return { index: s, length: p - s };
  }
  return null;
};

export const autohotkey: Grammar = {
  comment: [{ match: lineComment }, { match: blockComment, greedy: true }],
  tag: { match: tag },
  string: { match: string },
  variable: { match: variable },
  number: { match: number },
  operator: { match: operator },
  boolean: { match: wordSet(["false", "true"], false) },
  command: { match: wordSet(AHK_COMMANDS, true), alias: "selector" },
  constant: { match: wordSet(AHK_CONSTANTS, true) },
  builtin: { match: wordSet(AHK_BUILTINS, true) },
  symbol: { match: wordSet(AHK_SYMBOLS, true) },
  directive: { match: directive, alias: "important" },
  keyword: { match: wordSet(AHK_KEYWORDS, true) },
  function: { match: fn },
  punctuation: { match: oneOf("{}[]():,") },
};

export const definition: LanguageDefinition = { prism: "autohotkey", grammar: autohotkey };
