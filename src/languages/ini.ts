// INI as Obsidian has it: prism-ini.js (no other component changes it, no hook). Token types in
// Obsidian's order. None of the patterns is greedy, so there are no rematches.
//
// The patterns use three hand-written classes, none of them `\s`: blanks `[ \f\t\v]` (no U+00A0,
// no line breaks), `[\n\r]` (U+2028 and U+2029 are ordinary characters there, but `^` with the
// `m` flag holds after them), and the rest. Where a `[ \f\t\v]*` is followed by a class without
// blanks, giving blanks back never helps, so each blank run is taken whole; a run of "words"
// separated by blanks (`X+(?:[ \f\t\v]+X+)*`) ends at the last word before the first character
// that is neither a blank nor X, as a shorter end leaves an X or a blank run before what follows.
import { isLineStart, isLineTerminator } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { literal, oneOf } from "../core/match";
import { nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const EQUALS = 0x3d;
const OPEN = 0x5b; // [
const CLOSE = 0x5d; // ]

/** `[ \f\t\v]` */
const isBlank = (c: number) => c === 0x20 || c === 0x09 || c === 0x0b || c === 0x0c;

/** `[\n\r]` */
const isCrLf = (c: number) => c === 0x0a || c === 0x0d;

/** The end of the `[ \f\t\v]*` that starts at `i`. */
function skipBlank(text: string, i: number): number {
  while (i < text.length && isBlank(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the `[^\n\r]*` that starts at `i`. */
function crLfEnd(text: string, i: number): number {
  while (i < text.length && !isCrLf(text.charCodeAt(i))) i++;
  return i;
}

/** The first line start (`^` with `m`) at `p` or after, or -1. */
function lineStartFrom(text: string, p: number): number {
  if (isLineStart(text, p)) return p;
  const end = nextLineEnd(text, p);
  return end < text.length ? end + 1 : -1;
}

/**
 * Whether `(^[ \f\t\v]*)` ends at `q` with its line start at `from` or later: the blanks before
 * `q` lead back to a line start (none of them is a line terminator, so there is no other).
 */
function afterLineStart(text: string, from: number, q: number): boolean {
  let p = q;
  while (p > from && isBlank(text.charCodeAt(p - 1))) p--;
  return isLineStart(text, p);
}

/**
 * The leftmost of `(^[ \f\t\v]*)` + `start` + `rest`, where `start` is one of `firsts` (single
 * characters, none a blank): its candidates are those characters, in order, each checked
 * backwards. `rest(text, q)` gives the end of the match that starts at `q`.
 */
function atLineStart(firsts: string[], rest: (text: string, q: number) => number): Matcher {
  return (text, from) => {
    const next = firsts.map((f) => nextOccurrence(text, f, from));
    for (;;) {
      let k = -1;
      for (let j = 0; j < next.length; j++)
        if (next[j]! >= 0 && (k < 0 || next[j]! < next[k]!)) k = j;
      if (k < 0) return null;
      const q = next[k]!;
      if (afterLineStart(text, from, q)) return { index: q, length: rest(text, q) - q };
      next[k] = nextOccurrence(text, firsts[k]!, q + 1);
    }
  };
}

/** `(^[ \f\t\v]*)[#;][^\n\r]*` (m flag) */
const comment = atLineStart(["#", ";"], (text, q) => crLfEnd(text, q + 1));

/** `(^[ \f\t\v]*)\[[^\n\r\]]*\]?` (m flag) */
const section = atLineStart(["["], (text, q) => {
  let i = q + 1;
  for (; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === CLOSE) return i + 1;
    if (isCrLf(c)) break;
  }
  return i;
});

/**
 * `(^\[[ \f\t\v]*)[^ \f\t\v\]]+(?:[ \f\t\v]+[^ \f\t\v\]]+)*` (no `m`: only at the start of the
 * text). The words end before the first `]`; line breaks are word characters here.
 */
const sectionName: Matcher = (text, from) => {
  if (from !== 0 || text.charCodeAt(0) !== OPEN) return null;
  const q = skipBlank(text, 1);
  let last = -1;
  for (let i = q; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === CLOSE) break;
    if (!isBlank(c)) last = i;
  }
  return last < 0 ? null : { index: q, length: last + 1 - q };
};

/**
 * `(^[ \f\t\v]*)[^ \f\n\r\t\v=]+(?:[ \f\t\v]+[^ \f\n\r\t\v=]+)*(?=[ \f\t\v]*=)` (m flag). From a
 * line start, the words run to the first `\n`, `\r` or `=`; a key if that is `=`. Line starts
 * after U+2028 or U+2029 inside that run reach the same stop, so they are skipped with it.
 */
const key: Matcher = (text, from) => {
  const n = text.length;
  for (let p = lineStartFrom(text, from); p >= 0;) {
    const q = skipBlank(text, p);
    let last = -1;
    let i = q;
    for (; i < n; i++) {
      const c = text.charCodeAt(i);
      if (c === EQUALS || isCrLf(c)) break;
      if (!isBlank(c)) last = i;
    }
    if (i < n && text.charCodeAt(i) === EQUALS && last >= 0)
      return { index: q, length: last + 1 - q };
    if (i >= n) return null;
    p = lineStartFrom(text, i + 1);
  }
  return null;
};

/** `(=[ \f\t\v]*)[^ \f\n\r\t\v]+(?:[ \f\t\v]+[^ \f\n\r\t\v]+)*` */
const value: Matcher = (text, from) => {
  const n = text.length;
  for (let e = nextOccurrence(text, "=", from); e >= 0;) {
    const q = skipBlank(text, e + 1);
    if (q < n && !isCrLf(text.charCodeAt(q))) {
      let last = q;
      for (let i = q + 1; i < n; i++) {
        const c = text.charCodeAt(i);
        if (isCrLf(c)) break;
        if (!isBlank(c)) last = i;
      }
      return { index: q, length: last + 1 - q };
    }
    e = nextOccurrence(text, "=", q);
  }
  return null;
};

/**
 * `(^("|')).+(?=\1$)` (no `m`): a value in quotes, without them. `.+` runs to the first line
 * terminator; giving back, it stops before the last character if that is the quote and nothing
 * before it ends a line.
 */
const innerValue: Matcher = (text, from) => {
  const n = text.length;
  if (from !== 0 || n < 3) return null;
  const quote = text.charCodeAt(0);
  if ((quote !== 0x22 && quote !== 0x27) || text.charCodeAt(n - 1) !== quote) return null;
  for (let i = 1; i < n - 1; i++) if (isLineTerminator(text.charCodeAt(i))) return null;
  return { index: 1, length: n - 2 };
};

export const ini: Grammar = {
  comment: { match: comment },
  section: {
    match: section,
    inside: {
      "section-name": { match: sectionName, alias: "selector" },
      punctuation: { match: oneOf("[]") },
    },
  },
  key: { match: key, alias: "attr-name" },
  value: {
    match: value,
    alias: "attr-value",
    inside: { "inner-value": { match: innerValue } },
  },
  punctuation: { match: literal("=") },
};

export const definition: LanguageDefinition = { prism: "ini", grammar: ini };
