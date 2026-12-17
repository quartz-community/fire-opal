// NSIS as Obsidian has it: prism-nsis.js (no component changes it). Token types in Obsidian's
// order.
import {
  at,
  isBoundary,
  isDigit,
  isLineStart,
  isLineTerminator,
  isWord,
  lineEnd,
} from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, nextBlockClose, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { NSIS_DIRECTIVES, NSIS_KEYWORDS, NSIS_PROPERTIES } from "./nsis-words";

// the last line end a line comment found: the text, where its scan started and the end
let lastText = "";
let lastFrom = 0;
let lastEnd = -1;

/**
 * The end of the `.*` from `i`: by a scan, remembered for the next comment in the same stretch (a
 * rematch cascade, `"#"#"#…` on one line, finds the comment after each string again, each time
 * from a little further on).
 */
function commentLineEnd(text: string, i: number): number {
  if (i >= lastFrom && i <= lastEnd && text === lastText) return lastEnd;
  lastText = text;
  lastFrom = i;
  lastEnd = lineEnd(text, i);
  return lastEnd;
}

/**
 * `(^|[^\\])(?:\/\*[\s\S]*?\*\/|[#;].*)` (greedy): a block comment (it needs its `*\/`) or a line
 * comment, after the start of the text or a character other than a backslash.
 */
const comment: Matcher = (text, from) => {
  // the next of each opener, by lookup (each moved on only once it has been tried)
  let block = nextOccurrence(text, "/*", from);
  let hash = nextOccurrence(text, "#", from);
  let semi = nextOccurrence(text, ";", from);
  for (;;) {
    let q = block;
    if (hash >= 0 && (q < 0 || hash < q)) q = hash;
    if (semi >= 0 && (q < 0 || semi < q)) q = semi;
    if (q < 0) return null;
    // the lookbehind: `^` (the start of the text only) or one character from `from` on
    if (q === 0 ? from === 0 : q - 1 >= from && text.charCodeAt(q - 1) !== 0x5c) {
      if (q !== block) return { index: q, length: commentLineEnd(text, q + 1) - q };
      const close = nextBlockClose(text, q + 2);
      if (close >= 0) return { index: q, length: close + 2 - q };
    }
    if (q === block) block = nextOccurrence(text, "/*", q + 1);
    else if (q === hash) hash = nextOccurrence(text, "#", q + 1);
    else semi = nextOccurrence(text, ";", q + 1);
  }
};

/**
 * The end of `(?:\\.|(?!Q)[^\\\r\n])*Q` from `k` (inside a string opened with `Q`), or -1. The
 * loop's path is unique (a backslash is only ever taken with the character after it), so there
 * is nothing to backtrack into, and its end doesn't depend on where the string opened.
 *
 * Remembered for long scans (from the 65th step on), at checkpoints only: the positions `k` with
 * `k % 32` 0 or 1 (a path steps by 1 or 2, so it passes one of each pair). Two scans whose paths
 * meet share a checkpoint within 32 characters; recording every position would cost a map entry
 * per character of every long string.
 */
function stringBodyEnd(text: string, k: number, q: number): number {
  let m: Map<number, number> | undefined;
  let path: number[] | undefined;
  let result = -1;
  let asked = false;
  for (let steps = 0; ; steps++) {
    if (steps >= 64 && (k & 31) <= 1) {
      if (!asked) {
        asked = true;
        m = memo(text, q === 0x22 ? "nsis-string-dq" : "nsis-string-sq")();
      }
      if (m) {
        const known = m.get(k);
        if (known !== undefined) {
          result = known;
          break;
        }
        (path ??= []).push(k);
      }
    }
    if (k >= text.length) break;
    const c = text.charCodeAt(k);
    if (c === q) {
      result = k + 1;
      break;
    }
    if (c === 0x5c) {
      // `\\.`: any character but a line terminator
      if (k + 1 >= text.length || isLineTerminator(text.charCodeAt(k + 1))) break;
      k += 2;
    } else if (c === 0x0a || c === 0x0d)
      break; // `[^\\\r\n]` (U+2028 and U+2029 are fine)
    else k++;
  }
  if (m && path) for (const p of path) m.set(p, result);
  return result;
}

/** `("|')(?:\\.|(?!\1)[^\\\r\n])*\1` (greedy) */
const string: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "'", from);
  for (;;) {
    const s = dq < 0 ? sq : sq < 0 || dq < sq ? dq : sq;
    if (s < 0) return null;
    const end = stringBodyEnd(text, s + 1, text.charCodeAt(s));
    if (end >= 0) return { index: s, length: end - s };
    if (s === dq) dq = nextOccurrence(text, '"', s + 1);
    else sq = nextOccurrence(text, "'", s + 1);
  }
};

/** ASCII classes: 1 a word character, 2 a digit (also a word character), 3 a `.`. */
const CLASS = new Uint8Array(128);
for (let c = 0; c < 128; c++) CLASS[c] = isDigit(c) ? 2 : isWord(c) ? 1 : c === 0x2e ? 3 : 0;
const classOf = (c: number) => (c < 128 ? CLASS[c]! : 0);

/** The end of the `\w` run at `i`. */
function wordEnd(text: string, i: number): number {
  for (; i < text.length; i++) {
    const k = classOf(text.charCodeAt(i));
    if (k !== 1 && k !== 2) return i;
  }
  return i;
}

/** `[\t ]*` at `i`: the end. */
function blanksEnd(text: string, i: number): number {
  for (;;) {
    const c = at(text, i);
    if (c !== 0x20 && c !== 0x09) return i;
    i++;
  }
}

/**
 * `(^[\t ]*)` + `core` (m flag): at the start of each line from `from` on, after its tabs and
 * spaces. `core(text, i)` returns the end of a match at `i`, or -1.
 */
function atLineStart(core: (text: string, i: number) => number): Matcher {
  return (text, from) => {
    // the next of each line terminator in a long text (-1: none, -2: not looked for yet)
    let n = -2;
    let r = -2;
    let ls = -2;
    let ps = -2;
    for (let l = from; ; l++) {
      if (isLineStart(text, l)) {
        const i = blanksEnd(text, l);
        const end = core(text, i);
        if (end >= 0) return { index: i, length: end - i };
      }
      // the next line starts past the next line terminator: in a short text by scanning, in a
      // long one each kind found natively, and looked for again only once passed
      if (text.length < 256) {
        l = lineEnd(text, l);
        if (l >= text.length) return null;
        continue;
      }
      if (n !== -1 && n < l) n = text.indexOf("\n", l);
      if (r !== -1 && r < l) r = text.indexOf("\r", l);
      if (ls !== -1 && ls < l) ls = text.indexOf("\u2028", l);
      if (ps !== -1 && ps < l) ps = text.indexOf("\u2029", l);
      l = text.length;
      if (n >= 0) l = n;
      if (r >= 0 && r < l) l = r;
      if (ls >= 0 && ls < l) l = ls;
      if (ps >= 0 && ps < l) l = ps;
      if (l >= text.length) return null;
    }
  };
}

const KEYWORDS = new Set(NSIS_KEYWORDS);

/**
 * `(^[\t ]*)(?:Abort|…|ns(?:Dialogs|Exec))\b` (m flag). Every alternative is word characters only
 * and the `\b` after it needs a non-word character next, so a match is the whole word run, and it
 * is one of the expanded words.
 */
const keyword = atLineStart((text, i) => {
  const end = wordEnd(text, i);
  return end > i && KEYWORDS.has(text.slice(i, end)) ? end : -1;
});

const DIRECTIVES = new Set(NSIS_DIRECTIVES);

/**
 * `(^[\t ]*)!(?:addincludedir|…|warning)\b` (i and m flags): a `!` and a whole word run that is
 * one of the directives, ignoring ASCII case (`i` without `u` folds only ASCII letters).
 */
/**
 * `(^[\t ]*)!(?:addincludedir|…|warning)\b` (i and m flags): a `!` after a line start and tabs
 * and spaces only, and a whole word run that is one of the directives, ignoring ASCII case (`i`
 * without `u` folds only ASCII letters). Found from each `!` (rare), looking back over the blanks
 * for the line start; on one line only the first `!` can have one, so the order is the regex's.
 */
const important: Matcher = (text, from) => {
  for (let p = text.indexOf("!", from); p >= 0; p = text.indexOf("!", p + 1)) {
    let l = p;
    while (l > from && (text.charCodeAt(l - 1) === 0x20 || text.charCodeAt(l - 1) === 0x09)) l--;
    if (!isLineStart(text, l)) continue;
    const end = wordEnd(text, p + 1);
    if (end === p + 1) continue;
    let w = "";
    for (let k = p + 1; k < end; k++) {
      const c = text.charCodeAt(k);
      w += String.fromCharCode(c >= 0x41 && c <= 0x5a ? c + 0x20 : c);
    }
    if (DIRECTIVES.has(w)) return { index: p, length: end - p };
  }
  return null;
};

// the properties by first character and length
const PROPERTIES_BY = new Map<number, string[]>();
for (const w of NSIS_PROPERTIES) {
  const key = w.charCodeAt(0) * 64 + w.length;
  PROPERTIES_BY.set(key, [...(PROPERTIES_BY.get(key) ?? []), w]);
}

/**
 * `\b(?:ARCHIVE|…|user)\b`: as for the keywords, a match is a whole word run (all the words are
 * word characters only), one of the expanded words.
 */
const property: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const k = classOf(text.charCodeAt(i));
    if (k === 0 || k === 3) continue;
    const end = wordEnd(text, i + 1);
    // a word run's start is a `\b` unless it is `from` with a word character before it
    if (end - i < 64 && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      const candidates = PROPERTIES_BY.get(text.charCodeAt(i) * 64 + end - i);
      if (candidates)
        for (const w of candidates)
          if (text.startsWith(w, i)) return { index: i, length: w.length };
    }
    i = end;
  }
  return null;
};

/** `[!\w\.:\^-]` */
const isConstantChar = (c: number) =>
  isWord(c) || c === 0x21 || c === 0x2e || c === 0x3a || c === 0x5e || c === 0x2d;

/** `\$\{[!\w\.:\^-]+\}|\$\([!\w\.:\^-]+\)` */
const constant: Matcher = (text, from) => {
  for (let s = text.indexOf("$", from); s >= 0; s = text.indexOf("$", s + 1)) {
    const open = at(text, s + 1);
    if (open !== 0x7b && open !== 0x28) continue;
    let e = s + 2;
    while (e < text.length && isConstantChar(text.charCodeAt(e))) e++;
    if (e > s + 2 && at(text, e) === (open === 0x7b ? 0x7d : 0x29))
      return { index: s, length: e + 1 - s };
  }
  return null;
};

/** `\$\w[\w\.]*` */
const variable: Matcher = (text, from) => {
  for (let s = text.indexOf("$", from); s >= 0; s = text.indexOf("$", s + 1)) {
    if (!isWord(at(text, s + 1))) continue;
    let e = s + 2;
    while (e < text.length) {
      const c = text.charCodeAt(e);
      if (isWord(c) || c === 0x2e) e++;
      else break;
    }
    return { index: s, length: e - s };
  }
  return null;
};

const isHex = (c: number) => isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);

/** `(?:[Ee]-?\d+)?` at `i`: the end. */
function exponentEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c !== 0x45 && c !== 0x65) return i;
  let k = i + 1;
  if (at(text, k) === 0x2d) k++;
  if (!isDigit(at(text, k))) return i;
  while (isDigit(at(text, k))) k++;
  return k;
}

/** `\b0x[\dA-Fa-f]+\b|(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:[Ee]-?\d+)?` */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    const k = classOf(c);
    if (k === 0) continue;
    if (k !== 3) {
      // only a word's first character can be a `\b` before a digit: past the word
      if (k === 1 || !isBoundary(text, s)) {
        s = wordEnd(text, s + 1) - 1;
        continue;
      }
      if (c === 0x30 && at(text, s + 1) === 0x78) {
        let e = s + 2;
        while (e < text.length && isHex(text.charCodeAt(e))) e++;
        if (e > s + 2 && !isWord(at(text, e))) return { index: s, length: e - s };
      }
      let e = s + 1;
      while (isDigit(at(text, e))) e++;
      if (at(text, e) === 0x2e) {
        e++;
        while (isDigit(at(text, e))) e++;
      }
      return { index: s, length: exponentEnd(text, e) - s };
    }
    // `\B` before a `.`: no word character before it
    if (!isWord(at(text, s - 1)) && isDigit(at(text, s + 1))) {
      let e = s + 2;
      while (isDigit(at(text, e))) e++;
      return { index: s, length: exponentEnd(text, e) - s };
    }
  }
  return null;
};

/** The characters an operator starts with: 1 alone, 2 doubled (`--`), 3 before `=` (`<=`). */
const OPERATOR_START = new Uint8Array(128);
for (const c of "?*/~^%") OPERATOR_START[c.charCodeAt(0)] = 1;
for (const c of "-+&|") OPERATOR_START[c.charCodeAt(0)] = 2;
for (const c of "<>") OPERATOR_START[c.charCodeAt(0)] = 3;
OPERATOR_START[0x3d] = 4; // =

/** `--?|\+\+?|<=?|>=?|==?=?|&&?|\|\|?|[?*\/~^%]` */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    const kind = c < 128 ? OPERATOR_START[c] : 0;
    if (!kind) continue;
    if (kind === 1) return { index: s, length: 1 };
    const n = at(text, s + 1);
    if (kind === 2) return { index: s, length: n === c ? 2 : 1 };
    if (kind === 3) return { index: s, length: n === 0x3d ? 2 : 1 };
    return { index: s, length: n !== 0x3d ? 1 : at(text, s + 2) === 0x3d ? 3 : 2 };
  }
  return null;
};

export const nsis: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true },
  keyword: { match: keyword },
  property: { match: property },
  constant: { match: constant },
  variable: { match: variable },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("{}[];(),.:") },
  important: { match: important },
};

export const definition: LanguageDefinition = { prism: "nsis", grammar: nsis };
