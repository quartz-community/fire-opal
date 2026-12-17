// Visual Studio solution files as Obsidian has them: prism-solution-file.js (no other component
// changes it, no hook). Token types in Obsidian's order.
import {
  at,
  lineEnd,
  isDigit,
  isLineStart,
  isLineTerminator,
  isSpace,
  isWord,
} from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { literal, oneOf } from "../core/match";
import type { LanguageDefinition } from "./definition";
import { nextLineEnd, nextOccurrence } from "../core/textindex";

const isTab = (c: number) => c === 0x20 || c === 0x09;
const isUpper = (c: number) => c >= 0x41 && c <= 0x5a;
/** `[\da-f]` (i flag, no `u`: ASCII only) */
const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

/** The end of the `[ \t]*` that starts at `i`. */
function skipTabs(text: string, i: number): number {
  while (i < text.length && isTab(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the `\w*` that starts at `i`. */
function wordsEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** The first line start (`^`, m flag) at `i` or later, or -1. */
function lineStartFrom(text: string, i: number): number {
  if (isLineStart(text, i)) return i;
  const e = lineEnd(text, i);
  return e < text.length ? e + 1 : -1;
}

/** `#.*` */
const comment: Matcher = (text, from) => {
  const s = nextOccurrence(text, "#", from);
  if (s < 0) return null;
  // a short line by scanning it (no table of line ends for one comment); a long one by lookup
  // (a string that swallows the comment has the rest of the line matched again)
  const limit = Math.min(text.length, s + 256);
  let e = s + 1;
  while (e < limit && !isLineTerminator(text.charCodeAt(e))) e++;
  if (e === limit && e < text.length) e = nextLineEnd(text, e);
  return { index: s, length: e - s };
};

/** `"[^"\r\n]*"|'[^'\r\n]*'`: a quote, the next one of its kind, no `\r` or `\n` between. */
const string: Matcher = (text, from) => {
  let d = nextOccurrence(text, '"', from);
  let s = nextOccurrence(text, "'", from);
  while (d >= 0 || s >= 0) {
    const double = s < 0 || (d >= 0 && d < s);
    const q = double ? d : s;
    const close = nextOccurrence(text, double ? '"' : "'", q + 1);
    if (close < 0) {
      // no closing quote of this kind: no string of this kind from here on
      if (double) d = -1;
      else s = -1;
      continue;
    }
    const lf = nextOccurrence(text, "\n", q + 1);
    const cr = nextOccurrence(text, "\r", q + 1);
    if ((lf < 0 || lf > close) && (cr < 0 || cr > close))
      return { index: q, length: close + 1 - q };
    // this quote opens nothing; the closing one may open the next
    if (double) d = close;
    else s = close;
  }
  return null;
};

/** `(?=[ \t]*$)` (m flag) at `i` */
function lineEndsAfterTabs(text: string, i: number): boolean {
  const k = skipTabs(text, i);
  return k >= text.length || isLineTerminator(text.charCodeAt(k));
}

/** `.*(?:\r\n?|\n)` at `i`: the position after the line break, or -1. */
function nextLine(text: string, i: number): number {
  const e = lineEnd(text, i);
  if (e >= text.length) return -1;
  const c = text.charCodeAt(e);
  if (c === 0x0a) return e + 1;
  if (c !== 0x0d) return -1; // U+2028, U+2029: `.*` stops there, no `\r` or `\n`
  return at(text, e + 1) === 0x0a ? e + 2 : e + 1;
}

/**
 * `(?=.*(?:\r\n?|\n)(?:\1[ \t].*(?:\r\n?|\n))*\1End\2(?=[ \t]*$))` after the name ending at
 * `w`: the lines indented deeper than `\1`, then `\1End<name>`. Every line of the loop starts
 * with `\1[ \t]`, which `\1End` can't, so the loop takes all it can and never gives back.
 */
function blockCloses(text: string, indentStart: number, s: number, w: number): boolean {
  let k = nextLine(text, w);
  const n = s - indentStart;
  const sameIndent = (p: number) => {
    if (p + n > text.length) return false;
    for (let j = 0; j < n; j++)
      if (text.charCodeAt(p + j) !== text.charCodeAt(indentStart + j)) return false;
    return true;
  };
  while (k >= 0) {
    if (!sameIndent(k)) return false;
    const c = at(text, k + n);
    if (isTab(c)) {
      k = nextLine(text, k + n + 1);
      continue;
    }
    // `\1End\2`
    const e = k + n;
    if (!text.startsWith("End", e)) return false;
    const len = w - s;
    for (let j = 0; j < len; j++)
      if (text.charCodeAt(e + 3 + j) !== text.charCodeAt(s + j)) return false;
    return lineEndsAfterTabs(text, e + 3 + len);
  }
  return false;
}

/**
 * `^([ \t]*)(?:([A-Z]\w*)\b(?=…End\2…)|End[A-Z]\w*(?=[ \t]*$))` (m flag, lookbehind): a name
 * whose block closes with `End<name>` at the same indentation, or such an `End<name>`.
 */
const object: Matcher = (text, from) => {
  for (let l = lineStartFrom(text, from); l >= 0; l = lineStartFrom(text, l + 1)) {
    const s = skipTabs(text, l);
    if (!isUpper(at(text, s))) continue;
    // `[A-Z]\w*\b`: the whole word (a shorter one has no \b after it)
    const w = wordsEnd(text, s + 1);
    if (blockCloses(text, l, s, w)) return { index: s, length: w - s };
    if (text.startsWith("End", s) && isUpper(at(text, s + 3)) && lineEndsAfterTabs(text, w))
      return { index: s, length: w - s };
    if (l >= text.length) break;
  }
  return null;
};

/** Whether `c` is in `[\r\n"#=()]`. */
const isPropertyStop = (c: number) =>
  c === 0x0a || c === 0x0d || c === 0x22 || c === 0x23 || c === 0x3d || c === 0x28 || c === 0x29;

/**
 * `^([ \t]*)(?!\s)[^\r\n"#=()]*[^\s"#=()](?=\s*=)` (m flag, lookbehind). The run of
 * `[^\r\n"#=()]` ends at a stop `E` (it crosses U+2028 and U+2029, so later line starts share
 * it); its last non-space character is the only one that can have `\s*=` after it.
 */
const property: Matcher = (text, from) => {
  for (let l = lineStartFrom(text, from); l >= 0;) {
    const s = skipTabs(text, l);
    if (s >= text.length) return null;
    const c = text.charCodeAt(s);
    if (isSpace(c) || isPropertyStop(c)) {
      l = lineStartFrom(text, s + 1);
      continue;
    }
    let e = s;
    let last = s;
    for (; e < text.length; e++) {
      const d = text.charCodeAt(e);
      if (isPropertyStop(d)) break;
      if (!isSpace(d)) last = e;
    }
    let k = last + 1;
    while (k < text.length && isSpace(text.charCodeAt(k))) k++;
    if (at(text, k) === 0x3d) return { index: s, length: last + 1 - s };
    // every line start before `e` has the same run and fails alike; `e` is no start either
    if (e >= text.length) return null;
    l = lineStartFrom(text, e + 1);
  }
  return null;
};

const GUID_GROUPS = [8, 4, 4, 4, 12];

/** `\{[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\}` (i flag) */
const guid: Matcher = (text, from) => {
  for (let s = text.indexOf("{", from); s >= 0; s = text.indexOf("{", s + 1)) {
    let k = s + 1;
    let ok = true;
    for (const n of GUID_GROUPS) {
      if (k !== s + 1) {
        if (at(text, k) !== 0x2d) {
          ok = false;
          break;
        }
        k++;
      }
      for (let j = 0; j < n; j++, k++) {
        if (!isHex(at(text, k))) {
          ok = false;
          break;
        }
      }
      if (!ok) break;
    }
    if (ok && at(text, k) === 0x7d) return { index: s, length: k + 1 - s };
  }
  return null;
};

/** The end of the `\d+` that starts at `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `\b\d+(?:\.\d+)*\b`: the longest run of `.digits` groups that ends at a `\b` (backtracking
 * drops groups from the end; a shorter digit run has no `\b` after it).
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c < 0x30 || c > 0x39) continue;
    // `\b` before a digit: no word character before it
    if (s === 0 || !isWord(text.charCodeAt(s - 1))) {
      let e = digitsEnd(text, s + 1);
      let best = isWord(at(text, e)) ? -1 : e;
      while (at(text, e) === 0x2e && isDigit(at(text, e + 1))) {
        e = digitsEnd(text, e + 2);
        if (!isWord(at(text, e))) best = e;
      }
      if (best >= 0) return { index: s, length: best - s };
    }
    // past the word: no later digit inside it has a \b before it
    s = wordsEnd(text, s + 1) - 1;
  }
  return null;
};

/** `\b(?:FALSE|TRUE)\b` */
const boolean: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c !== 0x46 && c !== 0x54) continue;
    if (s > 0 && isWord(text.charCodeAt(s - 1))) continue;
    const w = c === 0x46 ? "FALSE" : "TRUE";
    if (text.startsWith(w, s) && !isWord(at(text, s + w.length)))
      return { index: s, length: w.length };
  }
  return null;
};

const guidPattern = {
  match: guid,
  alias: "constant",
  inside: { punctuation: { match: oneOf("{}") } },
};

export const solutionFile: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true, inside: { guid: guidPattern } },
  object: { match: object, greedy: true, alias: "keyword" },
  property: { match: property, inside: { guid: guidPattern } },
  guid: guidPattern,
  number: { match: number },
  boolean: { match: boolean },
  operator: { match: literal("=") },
  punctuation: { match: oneOf("(),") },
};

export const definition: LanguageDefinition = { prism: "solution-file", grammar: solutionFile };
