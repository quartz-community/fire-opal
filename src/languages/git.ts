// Git as Obsidian has it: prism-git.js (no other component changes it, no hook). Git's output and
// commit messages (diff lines, `commit` headers, `$ git …` command lines), not a programming
// language. Token types in Obsidian's order. No pattern is greedy, so there are no rematches:
// every pattern runs once over each fragment (the text between tokens).
//
// Every outer pattern but `string` is anchored with `^` and the `m` flag: its candidates are line
// starts (after `\n`, `\r`, U+2028 or U+2029, or the fragment's start). `.*` runs to the next of
// those four line terminators, and `$` (with `m`) holds exactly there or at the fragment's end.
//
// The line patterns are found through their first characters (`#`, `-`/`–`, `+`, `$ git `, `@@`,
// `commit `), looked up in the text index (`nextOccurrence`): an occurrence that isn't at a line
// start, or a line that doesn't fit, sends the search on to the next line, so each search visits
// each line at most once. `string` scans the body after a quote; the scan's end doesn't depend on
// where it started (per quote kind), so it is memoized on the whole text (a failed scan from a
// quote runs to the line's end, and the next quote's scan would run there again).
import { isLineStart, isLineTerminator, isSpace, isWord, lineEnd } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const LF = 0x0a;
const CR = 0x0d;
const AT = 0x40;
const BACKSLASH = 0x5c;
const DASH = 0x2d;

/**
 * The leftmost line start at `from` or later that begins with one of `needles` and where
 * `at(text, p)` gives a match end (-1: no match on that line). `^` holds at `from` only at a line
 * start, so a search from inside a line starts at the next one.
 */
function atLineStarts(needles: string[], at: (text: string, p: number) => number): Matcher {
  return (text, from) => {
    const n = text.length;
    if (!isLineStart(text, from)) from = nextLineEnd(text, from) + 1;
    // the next occurrence of each needle at `from` or later (refreshed when passed)
    const next = needles.map(() => -2);
    while (from < n) {
      let o = -1;
      for (let k = 0; k < needles.length; k++) {
        if (next[k]! !== -1 && next[k]! < from) next[k] = nextOccurrence(text, needles[k]!, from);
        const c = next[k]!;
        if (c >= 0 && (o < 0 || c < o)) o = c;
      }
      if (o < 0) return null;
      if (isLineStart(text, o)) {
        const end = at(text, o);
        if (end >= 0) return { index: o, length: end - o };
      }
      from = nextLineEnd(text, o) + 1;
    }
    return null;
  };
}

/** `.*` from just after a first character: to the line's end. */
const restOfLine =
  (skip: number) =>
  (text: string, p: number): number =>
    lineEnd(text, p + skip);

/** `^#.*` (m flag) */
const comment = atLineStarts(["#"], restOfLine(1));

/** `^[-–].*` (m flag): a hyphen-minus or an en dash (U+2013). */
const deleted = atLineStarts(["-", "–"], restOfLine(1));

/** `^\+.*` (m flag) */
const inserted = atLineStarts(["+"], restOfLine(1));

/**
 * `^.*\$ git .*$` (m flag): a line that holds `$ git ` anywhere, whole (the first `.*` gives back
 * to the line's last `$ git `, the second runs to the line's end: the same line either way).
 */
const command: Matcher = (text, from) => {
  const n = text.length;
  if (!isLineStart(text, from)) from = nextLineEnd(text, from) + 1;
  if (from >= n) return null;
  const o = nextOccurrence(text, "$ git ", from);
  if (o < 0) return null;
  // `from` is a line start, so the occurrence's line starts there or later
  let start = o;
  while (start > from && !isLineTerminator(text.charCodeAt(start - 1))) start--;
  return { index: start, length: lineEnd(text, o + 6) - start };
};

/** `^@@.*@@$` (m flag): the line has to end with `@@` after its first two characters. */
const coord = atLineStarts(["@@"], (text, p) => {
  const e = lineEnd(text, p + 2);
  return e >= p + 4 && text.charCodeAt(e - 1) === AT && text.charCodeAt(e - 2) === AT ? e : -1;
});

/** `^commit \w{40}$` (m flag): exactly 40 word characters, then the line's end. */
const commitSha1 = atLineStarts(["commit "], (text, p) => {
  const e = p + 47;
  if (e > text.length) return -1;
  for (let i = p + 7; i < e; i++) if (!isWord(text.charCodeAt(i))) return -1;
  return e === text.length || isLineTerminator(text.charCodeAt(e)) ? e : -1;
});

/**
 * The end of a string's body from `k` (just after the opening `quote`) in `root`, after its
 * closing quote, or -1: `(?:\\.|(?!\1)[^\\\r\n])*\1`. No backtracking changes this: a quote that
 * `\\.` takes can't close the string (the iteration before it would have to end on the
 * backslash, which only `\\.` takes), so the first quote the loop stops at is the end.
 */
function stringEnd(root: string, k: number, quote: number, name: string): number {
  const n = root.length;
  return memoized(memo(root, name), k, (i) => {
    if (i >= n) return { done: -1 };
    const c = root.charCodeAt(i);
    if (c === quote) return { done: i + 1 };
    if (c === BACKSLASH) {
      // `\\.`: a backslash before a line terminator or the end matches neither alternative
      return i + 1 < n && !isLineTerminator(root.charCodeAt(i + 1)) ? i + 2 : { done: -1 };
    }
    return c === LF || c === CR ? { done: -1 } : i + 1;
  });
}

/**
 * `("|')(?:\\.|(?!\1)[^\\\r\n])*\1`: the leftmost quote whose string closes. The body is scanned
 * on the text the fragment is part of (memoized there, one memo per quote kind) and mapped back:
 * an end inside the fragment stands, an end past it is no match (the fragment's scan would run
 * off its end).
 */
const string: Matcher = (text, from) => {
  const [root, offset] = located(text);
  let dq = -2;
  let sq = -2;
  for (;;) {
    if (dq !== -1 && dq < from) dq = nextOccurrence(text, '"', from);
    if (sq !== -1 && sq < from) sq = nextOccurrence(text, "'", from);
    const q = dq < 0 ? sq : sq < 0 ? dq : Math.min(dq, sq);
    if (q < 0) return null;
    const double = q === dq;
    const end = stringEnd(root, q + 1 + offset, double ? 0x22 : 0x27, double ? "git-dq" : "git-sq");
    if (end >= 0 && end - offset <= text.length) return { index: q, length: end - offset - q };
    from = q + 1;
  }
};

/** `\s--?\w+`: a space, one or two dashes (two only if a word follows), a word. */
const parameter: Matcher = (text, from) => {
  const n = text.length;
  for (let o = nextOccurrence(text, "-", from + 1); o >= 0; o = nextOccurrence(text, "-", o + 1)) {
    if (!isSpace(text.charCodeAt(o - 1))) continue;
    let w = o + 1;
    if (w < n && text.charCodeAt(w) === DASH && w + 1 < n && isWord(text.charCodeAt(w + 1))) w++;
    if (w >= n || !isWord(text.charCodeAt(w))) continue;
    let e = w + 1;
    while (e < n && isWord(text.charCodeAt(e))) e++;
    return { index: o - 1, length: e - o + 1 };
  }
  return null;
};

export const git: Grammar = {
  comment: { match: comment },
  deleted: { match: deleted },
  inserted: { match: inserted },
  string: { match: string },
  command: { match: command, inside: { parameter: { match: parameter } } },
  coord: { match: coord },
  "commit-sha1": { match: commitSha1 },
};

export const definition: LanguageDefinition = { prism: "git", grammar: git };
