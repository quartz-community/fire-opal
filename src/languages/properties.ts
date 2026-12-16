// Java .properties as Obsidian has it: prism-properties.js (no other component changes it, no
// hook). Token types in Obsidian's order. No pattern is greedy, so there are no rematches.
//
// Every pattern but `punctuation` starts at a line start (`^` with the `m` flag: the start of the
// text, or after `\n`, `\r`, U+2028 or U+2029), takes blanks `[ \t]*`, then a key: units that
// are an escape (`\` and the next character, or `\` and `\r\n`) or a character that is no `\`, no
// `\s`, no `:` and no `=`. A blank isn't a key unit, so the blank run is taken whole; a `\` must
// start an escape, so the units are fixed (only `\` `\r\n` could give back its `\n`, leaving a
// `\n` that neither the key nor what follows it accepts). The key therefore ends at one place,
// the end of its greedy run, and only what follows there decides.
import { isLineStart, isSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const SPACE = 0x20;
const TAB = 0x09;
const BACKSLASH = 0x5c;
const CR = 0x0d;
const LF = 0x0a;
const COLON = 0x3a;
const EQUALS = 0x3d;

/** `[ \t]` */
const isBlank = (c: number) => c === SPACE || c === TAB;

/** `[=:]` */
const isSeparator = (c: number) => c === EQUALS || c === COLON;

/** The end of the `[ \t]*` that starts at `i`. */
function skipBlank(text: string, i: number): number {
  while (i < text.length && isBlank(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the ` *` that starts at `i`. */
function skipSpaces(text: string, i: number): number {
  while (i < text.length && text.charCodeAt(i) === SPACE) i++;
  return i;
}

/** The first line start (`^` with `m`) at `p` or after, or -1. */
function lineStartFrom(text: string, p: number): number {
  if (p > text.length) return -1;
  if (isLineStart(text, p)) return p;
  const end = nextLineEnd(text, p);
  return end < text.length ? end + 1 : -1;
}

/** The end of the escape `\\(?:\r\n|[\s\S])` at `i` (a `\`), or -1 if nothing follows it. */
function escapeEnd(text: string, i: number): number {
  if (i + 1 >= text.length) return -1;
  return text.charCodeAt(i + 1) === CR && text.charCodeAt(i + 2) === LF ? i + 3 : i + 2;
}

/** The end of the greedy `(?:\\(?:\r\n|[\s\S])|[^\\\s:=])*` that starts at `i`. */
function keyEnd(text: string, i: number): number {
  const n = text.length;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c === BACKSLASH) {
      const e = escapeEnd(text, i);
      if (e < 0) return i;
      i = e;
    } else if (isSpace(c) || isSeparator(c)) return i;
    else i++;
  }
  return i;
}

/** The end of the greedy `(?:\\(?:\r\n|[\s\S])|[^\\\r\n])*` that starts at `i`. */
function valueEnd(text: string, i: number): number {
  const n = text.length;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c === BACKSLASH) {
      const e = escapeEnd(text, i);
      if (e < 0) return i;
      i = e;
    } else if (c === CR || c === LF) return i;
    else i++;
  }
  return i;
}

/**
 * Line starts from `from` on, each with `try(p, q, e)` (`q` after the blanks, `e` the end of the
 * key, `e > q`) until it gives a match. A line start that fails is followed by the next one at
 * `e` or after: every line start inside the key comes after an escaped line terminator, so it
 * starts with a key unit and its key ends at the same `e` (or between `\r` and `\n`, where no key
 * starts), and fails alike.
 */
function fromLineStarts(
  text: string,
  from: number,
  attempt: (p: number, q: number, e: number) => ReturnType<Matcher>,
): ReturnType<Matcher> {
  for (let p = lineStartFrom(text, from); p >= 0;) {
    const q = skipBlank(text, p);
    const e = keyEnd(text, q);
    if (e > q) {
      const m = attempt(p, q, e);
      if (m) return m;
    }
    p = lineStartFrom(text, e > p ? e : p + 1);
  }
  return null;
}

/**
 * `^[ \t]*[#!].*$` (m flag), the blanks included. Candidates are the `#` and `!` in order, each
 * checked backwards: blanks back to a line start at `from` or later (blanks are no line
 * terminators, so that line start is the only one). Two candidates have different line starts in
 * the same order, so the first candidate that holds gives the leftmost match.
 */
const comment: Matcher = (text, from) => {
  let hash = nextOccurrence(text, "#", from);
  let bang = nextOccurrence(text, "!", from);
  for (;;) {
    let q: number;
    if (hash < 0 && bang < 0) return null;
    if (bang < 0 || (hash >= 0 && hash < bang)) {
      q = hash;
      hash = nextOccurrence(text, "#", q + 1);
    } else {
      q = bang;
      bang = nextOccurrence(text, "!", q + 1);
    }
    let p = q;
    while (p > from && isBlank(text.charCodeAt(p - 1))) p--;
    if (isLineStart(text, p)) return { index: p, length: nextLineEnd(text, q + 1) - p };
  }
};

/**
 * `(^[ \t]*KEY(?: *[=:] *(?! )| ))(?:\\(?:\r\n|[\s\S])|[^\\\r\n])+` (m flag), the lookbehind
 * group left out. After the key: spaces, `=` or `:`, then all spaces (giving one back leaves a
 * space for `(?! )`), then a value; else (no `=`/`:`, or no value after it) one space and a value
 * right after it. A value needs one unit: no `\r`, `\n`, and no `\` at the end of the text.
 */
const value: Matcher = (text, from) =>
  fromLineStarts(text, from, (_p, _q, e) => {
    const n = text.length;
    const s = skipSpaces(text, e);
    if (s < n && isSeparator(text.charCodeAt(s))) {
      const v = skipSpaces(text, s + 1);
      const end = valueEnd(text, v);
      if (end > v) return { index: v, length: end - v };
    }
    if (s > e) {
      const end = valueEnd(text, e + 1);
      if (end > e + 1) return { index: e + 1, length: end - e - 1 };
    }
    return null;
  });

/**
 * `^[ \t]*KEY(?= *[=:]| )` (m flag), the blanks included: the lookahead holds when the key is
 * followed by a space, `=` or `:`.
 */
const key: Matcher = (text, from) =>
  fromLineStarts(text, from, (p, _q, e) => {
    const c = e < text.length ? text.charCodeAt(e) : -1;
    return c === SPACE || isSeparator(c) ? { index: p, length: e - p } : null;
  });

export const properties: Grammar = {
  comment: { match: comment },
  value: { match: value, alias: "attr-value" },
  key: { match: key, alias: "attr-name" },
  punctuation: { match: oneOf("=:") },
};

export const definition: LanguageDefinition = { prism: "properties", grammar: properties };
