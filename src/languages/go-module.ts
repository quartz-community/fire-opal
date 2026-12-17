// go.mod files as Obsidian has them: prism-go-module.js (alias `go-mod`; no other component
// changes it, no hook). Token types in Obsidian's order. Only `comment` is greedy, and it is the
// first pattern, so nothing is ever rematched.
//
// Every quantifier here is followed by something its own class can't give back into (digits
// before a `.`, blanks before a letter, `[-+.\w]*` before a lookahead that rejects all of them),
// so each regex's first try at a start is its only possible match: each matcher takes the runs
// whole and checks what follows.
import { at, isDigit, isLineStart, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { literal, oneOf } from "../core/match";
import { nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** `[()[\],]` */
const isPunctuation = (c: number) =>
  c === 0x28 || c === 0x29 || c === 0x5b || c === 0x5d || c === 0x2c;

/** `[\s()[\],]`: what may come before and after a version. */
const isSeparator = (c: number) => isSpace(c) || isPunctuation(c);

/** The end of the `\d*` that starts at `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `\d+` at `i`: its end, or -1. */
function digits(text: string, i: number): number {
  const e = digitsEnd(text, i);
  return e > i ? e : -1;
}

/** `\.\d+` at `i`: its end, or -1. */
function dotDigits(text: string, i: number): number {
  return at(text, i) === 0x2e ? digits(text, i + 1) : -1;
}

/** `//.*` */
const comment: Matcher = (text, from) => {
  const s = nextOccurrence(text, "//", from);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 2) - s };
};

/**
 * `v\d+\.\d+\.\d+(?:[+-][-+.\w]*)?(?![^\s()[\],])` at `q`: its end, or -1. Giving back digits
 * or `[-+.\w]` leaves one of them next, which the lookahead (or the `.`) rejects.
 */
function versionEnd(text: string, q: number): number {
  let e = digits(text, q + 1);
  if (e >= 0) e = dotDigits(text, e);
  if (e >= 0) e = dotDigits(text, e);
  if (e < 0) return -1;
  const c = at(text, e);
  if (c === 0x2b || c === 0x2d) {
    for (e++; e < text.length; e++) {
      const d = text.charCodeAt(e);
      if (!(isWord(d) || d === 0x2b || d === 0x2d || d === 0x2e)) break;
    }
  }
  return e >= text.length || isSeparator(text.charCodeAt(e)) ? e : -1;
}

/**
 * `(^|[\s()[\],])v…` (no `m`: `^` is the start of the text). Each `v` has one possible start
 * (the character before it, or the text's start), so the `v`s in order give the starts in order.
 */
const version: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "v", from); q >= 0; q = nextOccurrence(text, "v", q + 1)) {
    if (q === 0 ? from !== 0 : q - 1 < from || !isSeparator(text.charCodeAt(q - 1))) continue;
    const e = versionEnd(text, q);
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

/**
 * `((?:^|\s)go\s+)\d+(?:\.\d+){1,2}` (no `m`): from each `go` at the text's start or after a
 * `\s` (its lookbehind start, in order), the spaces whole, then the number (a third part when
 * there is one).
 */
const goVersion: Matcher = (text, from) => {
  for (let g = nextOccurrence(text, "go", from); g >= 0; g = nextOccurrence(text, "go", g + 1)) {
    if (g === 0 ? from !== 0 : g - 1 < from || !isSpace(text.charCodeAt(g - 1))) continue;
    let s = g + 2;
    while (s < text.length && isSpace(text.charCodeAt(s))) s++;
    if (s === g + 2) continue;
    let e = digits(text, s);
    if (e >= 0) e = dotDigits(text, e);
    if (e < 0) continue;
    const third = dotDigits(text, e);
    if (third >= 0) e = third;
    return { index: s, length: e - s };
  }
  return null;
};

const KEYWORDS = ["exclude", "go", "module", "replace", "require", "retract"];

/** The first line start (`^` with `m`) at `p` or after, or -1. */
function lineStartFrom(text: string, p: number): number {
  if (isLineStart(text, p)) return p;
  const end = nextLineEnd(text, p);
  return end < text.length ? end + 1 : -1;
}

/** `^([ \t]*)(?:exclude|go|module|replace|require|retract)\b` (m flag) */
const keyword: Matcher = (text, from) => {
  for (let p = lineStartFrom(text, from); p >= 0;) {
    let q = p;
    while (q < text.length && (text.charCodeAt(q) === 0x20 || text.charCodeAt(q) === 0x09)) q++;
    for (const w of KEYWORDS) {
      if (text.startsWith(w, q) && !isWord(at(text, q + w.length)))
        return { index: q, length: w.length };
    }
    const end = nextLineEnd(text, q);
    if (end >= text.length) return null;
    p = end + 1;
  }
  return null;
};

export const goModule: Grammar = {
  comment: { match: comment, greedy: true },
  version: { match: version, alias: "number" },
  "go-version": { match: goVersion, alias: "number" },
  keyword: { match: keyword },
  operator: { match: literal("=>") },
  punctuation: { match: oneOf("()[],") },
};

export const definition: LanguageDefinition = { prism: "go-module", grammar: goModule };
