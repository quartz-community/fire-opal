// EditorConfig as Obsidian has it: prism-editorconfig.js (no other component changes it, no
// hook). Token types in Obsidian's order. None of the patterns is greedy, so there are no
// rematches: each pattern runs once on each fragment, left to right.
//
// Two hand-written classes besides `.` and `\s`: blanks `[ \t]` (no \v, \f or U+00A0) in the
// lookbehinds, and `[^\s=]` in `key`. `^` has the `m` flag in `section` and `key`: it holds at
// the start of the text and after each of `\n`, `\r`, U+2028 and U+2029 (`isLineStart`).
import { isLineStart, isLineTerminator, isSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const EQUALS = 0x3d;
const OPEN = 0x5b; // [
const CLOSE = 0x5d; // ]
const STAR = 0x2a;
const DOT = 0x2e;

/** `[ \t]` */
const isBlank = (c: number) => c === 0x20 || c === 0x09;

/** The end of the `[ \t]*` that starts at `i`. */
function skipBlank(text: string, i: number): number {
  while (i < text.length && isBlank(text.charCodeAt(i))) i++;
  return i;
}

/** The first line start (`^` with `m`) at `p` or after, or -1. */
function lineStartFrom(text: string, p: number): number {
  if (p > text.length) return -1;
  if (isLineStart(text, p)) return p;
  const end = nextLineEnd(text, p);
  return end < text.length ? end + 1 : -1;
}

/** `[;#].*`: the first `;` or `#`, to the end of its line. */
const comment: Matcher = (text, from) => {
  const a = nextOccurrence(text, ";", from);
  const b = nextOccurrence(text, "#", from);
  const q = a < 0 ? b : b < 0 ? a : Math.min(a, b);
  if (q < 0) return null;
  return { index: q, length: nextLineEnd(text, q + 1) - q };
};

/**
 * `(^[ \t]*)\[.+\]` (m flag). A `[` is a candidate when only blanks lie between it and a line
 * start at `from` or later (giving blanks back never helps: `[` is no blank). `.+` runs to the
 * line end and gives back to the last `]` with at least one character before it; without one
 * this `[` fails, and so does every other `[` on its line (none follows only blanks). One pass
 * from `from`: the pattern isn't greedy, so each fragment is searched once, and a pass costs
 * less than looking up each `[` and each line end (`\n[` repeated: 4x faster).
 */
const section: Matcher = (text, from) => {
  const n = text.length;
  // only blanks since a line start at `from` or later
  let lead = isLineStart(text, from);
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === OPEN && lead) {
      let last = -1;
      let j = i + 1;
      for (; j < n; j++) {
        const d = text.charCodeAt(j);
        if (isLineTerminator(d)) break;
        if (d === CLOSE) last = j;
      }
      if (last >= i + 2) return { index: i, length: last + 1 - i };
      // the rest of this line has no candidate: go on from its end
      i = j - 1;
      lead = false;
    } else if (isLineTerminator(c)) lead = true;
    else if (!isBlank(c)) lead = false;
  }
  return null;
};

/**
 * `(^[ \t]*)[^\s=]+(?=[ \t]*=)` (m flag). From a line start: blanks, the longest run of `[^\s=]`
 * (a shorter one leaves a `[^\s=]` before the lookahead, which is neither blank nor `=`), blanks,
 * then `=`. Giving blanks back to the run never helps (a blank is `\s`). No line start lies
 * between a line start and where its attempt stops (the run and the blanks hold no line
 * terminator), so the next one to try is after the next line terminator.
 */
const key: Matcher = (text, from) => {
  const n = text.length;
  for (let p = lineStartFrom(text, from); p >= 0;) {
    const q = skipBlank(text, p);
    let r = q;
    for (; r < n; r++) {
      const c = text.charCodeAt(r);
      if (c === EQUALS || isSpace(c)) break;
    }
    const s = skipBlank(text, r);
    if (r > q && s < n && text.charCodeAt(s) === EQUALS) return { index: q, length: r - q };
    if (s >= n) return null;
    p = lineStartFrom(text, s + 1);
  }
  return null;
};

/** `=.*` */
const value: Matcher = (text, from) => {
  const q = nextOccurrence(text, "=", from);
  if (q < 0) return null;
  return { index: q, length: nextLineEnd(text, q + 1) - q };
};

/** `^=` (no `m`): only at the start of the text, so only with `from` 0. */
const valuePunctuation: Matcher = (text, from) =>
  from === 0 && text.charCodeAt(0) === EQUALS ? { index: 0, length: 1 } : null;

/** `[\[\]{},!?.*]` */
const ESCAPABLE = new Set("[]{},!?.*".split("").map((c) => c.charCodeAt(0)));

/** `\\\\[\[\]{},!?.*]`: two backslashes and one of the special characters. */
const regex: Matcher = (text, from) => {
  for (let i = text.indexOf("\\\\", from); i >= 0; i = text.indexOf("\\\\", i + 1)) {
    if (i + 2 < text.length && ESCAPABLE.has(text.charCodeAt(i + 2)))
      return { index: i, length: 3 };
  }
  return null;
};

/** `[!?]|\.\.|\*{1,2}`: at each position the alternatives in order, `*{1,2}` greedy. */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x21 || c === 0x3f) return { index: i, length: 1 };
    if (c === DOT && i + 1 < n && text.charCodeAt(i + 1) === DOT) return { index: i, length: 2 };
    if (c === STAR)
      return { index: i, length: i + 1 < n && text.charCodeAt(i + 1) === STAR ? 2 : 1 };
  }
  return null;
};

export const editorconfig: Grammar = {
  comment: { match: comment },
  section: {
    match: section,
    alias: "selector",
    inside: {
      regex: { match: regex },
      operator: { match: operator },
      punctuation: { match: oneOf("[]{},") },
    },
  },
  key: { match: key, alias: "attr-name" },
  value: {
    match: value,
    alias: "attr-value",
    inside: { punctuation: { match: valuePunctuation } },
  },
};

export const definition: LanguageDefinition = { prism: "editorconfig", grammar: editorconfig };
