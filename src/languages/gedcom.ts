// GEDCOM as Obsidian has it: prism-gedcom.js (no other component changes it, no hook). Token
// types in Obsidian's order. No pattern is greedy, so there are no rematches: each runs on the
// fragments between the tokens found before it.
//
// Three of the four patterns are anchored to a line start (`^` with the `m` flag) and share the
// head `[\t ]*\d+ +(?:@\w P*@ +)?`, where P is the pointer class
// `[\w!"$%&'()*+,\-./:;<=>?[\\\]^`{|}~\x80-\xfe #]`: every printable ASCII character but `@`,
// plus U+0080 to U+00FE. None of the head's quantifiers can give anything back that the next
// item accepts (`[\t ]*` before a digit, `\d+` before a space, ` +` before `@` or `\w`, `P*`
// before `@`, which P lacks), so each line start has at most one way to match, found left to
// right. P has no line terminator, so every scan stays inside its line.
import { at, isLineStart, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import type { LanguageDefinition } from "./definition";

const AT = 0x40;
const SPACE = 0x20;
const TAB = 0x09;

const isDigit = (c: number) => c >= 0x30 && c <= 0x39;

/** P: `[\w!"$%&'()*+,\-./:;<=>?[\\\]^`{|}~\x80-\xfe #]` */
function isPointerChar(c: number): boolean {
  return (c >= 0x20 && c <= 0x7e && c !== AT) || (c >= 0x80 && c <= 0xfe);
}

/** The end of `@\w P*@` at `s` (where `text` has `@`), or -1. */
function pointerEnd(text: string, s: number): number {
  if (!isWord(at(text, s + 1))) return -1;
  let e = s + 2;
  while (e < text.length && isPointerChar(text.charCodeAt(e))) e++;
  return at(text, e) === AT ? e + 1 : -1;
}

/** The end of the run of `c` from `i`. */
function run(text: string, i: number, c: number): number {
  while (i < text.length && text.charCodeAt(i) === c) i++;
  return i;
}

/** The end of `[\t ]*` from `i`. */
function blanks(text: string, i: number): number {
  for (;;) {
    const c = at(text, i);
    if (c !== SPACE && c !== TAB) return i;
    i++;
  }
}

/**
 * After `[\t ]*\d+ +(?:@\w P*@ +)?` from the line start `p`: where the `\w+` that follows
 * starts, or -1. With `@` after the spaces the group has to match (skipping it leaves `@` for
 * `\w+`); without, the group can't.
 */
function head(text: string, p: number): number {
  let i = blanks(text, p);
  if (!isDigit(at(text, i))) return -1;
  i++;
  while (isDigit(at(text, i))) i++;
  if (at(text, i) !== SPACE) return -1;
  i = run(text, i, SPACE);
  if (at(text, i) !== AT) return i;
  const e = pointerEnd(text, i);
  if (e < 0 || at(text, e) !== SPACE) return -1;
  return run(text, e, SPACE);
}

/** The end of `\w+` from `i` (`i` if none). */
function word(text: string, i: number): number {
  while (isWord(at(text, i))) i++;
  return i;
}

/**
 * Tries `at(p)` at each line start `p` from `from` on (`^` with the `m` flag); the first match
 * wins. The lookbehind starts at `p`, so at `from` or later.
 */
function lineStarts(text: string, from: number, tryAt: (p: number) => Match | null): Match | null {
  let p = from;
  if (!isLineStart(text, p)) {
    while (p < text.length && !isLineTerminator(text.charCodeAt(p))) p++;
    p++;
  }
  while (p <= text.length) {
    const m = tryAt(p);
    if (m) return m;
    while (p < text.length && !isLineTerminator(text.charCodeAt(p))) p++;
    p++;
  }
  return null;
}

/** `(^[\t ]*\d+ +(?:@\w P*@ +)?\w+ ).+` (m flag) */
const lineValue: Matcher = (text, from) =>
  lineStarts(text, from, (p) => {
    const c = head(text, p);
    if (c < 0) return null;
    const w = word(text, c);
    if (w === c || at(text, w) !== SPACE) return null;
    const v = w + 1;
    let e = v;
    while (e < text.length && !isLineTerminator(text.charCodeAt(e))) e++;
    return e > v ? { index: v, length: e - v } : null;
  });

/** `(^[\t ]*\d+ +(?:@\w P*@ +)?)\w+` (m flag) */
const record: Matcher = (text, from) =>
  lineStarts(text, from, (p) => {
    const c = head(text, p);
    if (c < 0) return null;
    const w = word(text, c);
    return w > c ? { index: c, length: w - c } : null;
  });

/** `(^[\t ]*)\d+` (m flag) */
const level: Matcher = (text, from) =>
  lineStarts(text, from, (p) => {
    const d = blanks(text, p);
    if (!isDigit(at(text, d))) return null;
    let e = d + 1;
    while (isDigit(at(text, e))) e++;
    return { index: d, length: e - d };
  });

/** `@\w P*@`. A failed `@` leaves no `@` before the end of its scan (P has none). */
const pointer: Matcher = (text, from) => {
  for (let s = text.indexOf("@", from); s >= 0; s = text.indexOf("@", s + 1)) {
    const e = pointerEnd(text, s);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

/** `^@\w P*@$` (no flags): the whole text. */
const wholePointer: Matcher = (text, from) =>
  from === 0 && at(text, 0) === AT && pointerEnd(text, 0) === text.length && text.length > 0
    ? { index: 0, length: text.length }
    : null;

export const gedcom: Grammar = {
  "line-value": {
    match: lineValue,
    inside: { pointer: { match: wholePointer, alias: "variable" } },
  },
  record: { match: record, alias: "tag" },
  level: { match: level, alias: "number" },
  pointer: { match: pointer, alias: "variable" },
};

export const definition: LanguageDefinition = { prism: "gedcom", grammar: gedcom };
