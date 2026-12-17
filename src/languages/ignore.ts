// .gitignore / .hgignore / .npmignore as Obsidian has them: prism-ignore.js (no other component
// changes it, no hook). Token types in Obsidian's order: `comment`, `entry` (alias `string`, with
// `operator`, `regex` and `punctuation` inside). No pattern is greedy, so there are no rematches;
// no pattern has a flag but `comment` (`m`).
//
// An entry never holds a line terminator (`\S` and `.` take none), so every inner grammar runs on
// one line's text.
import { isLineStart, isSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const SPACE = 0x20;
const BACKSLASH = 0x5c;
const BANG = 0x21;
const STAR = 0x2a;
const QUESTION = 0x3f;
const OPEN = 0x5b;
const CLOSE = 0x5d;

/**
 * `^#.*` (m flag): a `#` at a line start (the start of the fragment, or after `\n`, `\r`,
 * U+2028, U+2029), to the line's end. The `#`s in order give the matches in order; after one that
 * isn't at a line start, the search goes on at the next line (no `#` before it is at one).
 */
const comment: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "#", from); q >= 0;) {
    const end = nextLineEnd(text, q + 1);
    if (isLineStart(text, q)) return { index: q, length: end - q };
    if (end >= text.length) return null;
    q = nextOccurrence(text, "#", end + 1);
  }
  return null;
};

/**
 * `\S(?:.*(?:(?:\\ )|\S))?`: the first non-space `s` from `from` on; then `.*` runs to the line's
 * end `e` and gives back until, at `j`, `\\ ` (tried first) or `\S` holds. Every `\` is a `\S`, so
 * the `j` it stops at is the last non-space in `(s, e)`: the match ends after it, or one further
 * when it is a `\` followed by a space (` ` only: the escaped space ends the entry). No such `j`:
 * the group is skipped and the entry is the one character.
 */
const entry: Matcher = (text, from) => {
  const n = text.length;
  let s = from;
  while (s < n && isSpace(text.charCodeAt(s))) s++;
  if (s >= n) return null;
  const e = nextLineEnd(text, s + 1);
  let j = e - 1;
  while (j > s && isSpace(text.charCodeAt(j))) j--;
  if (j === s) return { index: s, length: 1 };
  const end = text.charCodeAt(j) === BACKSLASH && text.charCodeAt(j + 1) === SPACE ? j + 2 : j + 1;
  return { index: s, length: end - s };
};

/**
 * `^!|\*\*?|\?` (no `m`: `^` only at the fragment's start): `!` at 0 when searching from 0, else
 * the first `*` (with a second `*` if one follows) or `?`.
 */
const operator: Matcher = (text, from) => {
  if (from === 0 && text.charCodeAt(0) === BANG) return { index: 0, length: 1 };
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === QUESTION) return { index: i, length: 1 };
    if (c === STAR) return { index: i, length: text.charCodeAt(i + 1) === STAR ? 2 : 1 };
  }
  return null;
};

/**
 * `(^|[^\\])\[[^\[\]]*\]`, the lookbehind group left out: a `[` at `b` whose lookbehind starts at
 * `from` or later (`^`: `b` is 0; `[^\\]`: the character before `b`, any but `\`, line
 * terminators included), then no brackets up to a `]`. The class can't give back a `]`, so the
 * body ends at the first bracket after `b`: a `]` closes it, a `[` (or the end) fails it, and
 * that `[` is the next candidate. Candidates in order give lookbehind starts in order.
 */
const regex: Matcher = (text, from) => {
  const n = text.length;
  for (let b = text.indexOf("[", from); b >= 0;) {
    const ok = b === 0 || (b - 1 >= from && text.charCodeAt(b - 1) !== BACKSLASH);
    let k = b + 1;
    while (k < n) {
      const c = text.charCodeAt(k);
      if (c === OPEN || c === CLOSE) break;
      k++;
    }
    if (k >= n) return null;
    if (ok && text.charCodeAt(k) === CLOSE) return { index: b, length: k + 1 - b };
    b = text.charCodeAt(k) === OPEN ? k : text.indexOf("[", k + 1);
  }
  return null;
};

export const entryInside: Grammar = {
  operator: { match: operator },
  regex: { match: regex },
  punctuation: { match: oneOf("/") },
};

export const ignore: Grammar = {
  comment: { match: comment },
  entry: { match: entry, alias: "string", inside: entryInside },
};

export const definition: LanguageDefinition = { prism: "ignore", grammar: ignore };
