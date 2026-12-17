// Q (kdb+) as Obsidian has it: prism-q.js (no other component changes it, no hook, nothing
// inside). Token types in Obsidian's order.
import { at, isDigit, isLineStart, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const TAB = 0x09;
const LF = 0x0a;
const CR = 0x0d;
const SPACE = 0x20;
const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const SLASH = 0x2f;
const COLON = 0x3a;
const DOT = 0x2e;

const isCrLf = (c: number) => c === LF || c === CR;

/** `[\t ]*` from `i`: the end. */
function tabsAndSpaces(text: string, i: number): number {
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (c !== TAB && c !== SPACE) break;
    i++;
  }
  return i;
}

/** A scan's end on the text a fragment is part of, mapped back: past the fragment, no match. */
function inFragment(e: number, offset: number, length: number): number {
  return e >= 0 && e <= offset + length ? e - offset : -1;
}

/**
 * `"(?:\\.|[^"\\\r\n])*"` at `q` (a `"`): the end, or -1. Units have no choices (a backslash
 * only starts `\\.`), and no unit boundary but the last has a `"`, so giving units back never
 * puts a `"` next: the first `"` the units reach closes it. CR, LF, and a backslash before a line
 * terminator (U+2028 too: `.`) or the end fail it; U+2028 alone is part of the body. Where the
 * body from a position ends doesn't depend on where the string started: memoized, on the text
 * this one is a fragment of (the pattern isn't greedy, so each match cuts a new fragment).
 */
function stringEnd(text: string, q: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "q-string"), q + 1 + offset, (k) => {
    if (k >= root.length) return { done: -1 };
    const c = root.charCodeAt(k);
    if (c === QUOTE) return { done: k + 1 };
    if (c === BACKSLASH) {
      if (k + 1 >= root.length || isLineTerminator(root.charCodeAt(k + 1))) return { done: -1 };
      return k + 2;
    }
    return isCrLf(c) ? { done: -1 } : k + 1;
  });
  return inFragment(e, offset, text.length);
}

const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    const end = stringEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** `([\t )\]}])\/.*` (greedy): a `/` after a tab, a space or a closing bracket, to the line's end. */
const slashComment: Matcher = (text, from) => {
  // the lookbehind character is at `from` or later, so the `/` at `from + 1` or later
  for (let q = nextOccurrence(text, "/", from + 1); q >= 0; q = nextOccurrence(text, "/", q + 1)) {
    const b = text.charCodeAt(q - 1);
    if (b === TAB || b === SPACE || b === 0x29 || b === 0x5d || b === 0x7d)
      return { index: q, length: nextLineEnd(text, q + 1) - q };
  }
  return null;
};

/** The first of two substrings at or after `from`, or -1. */
function nextOf(text: string, a: string, b: string, from: number): number {
  const i = nextOccurrence(text, a, from);
  const j = nextOccurrence(text, b, from);
  return i < 0 ? j : j < 0 ? i : Math.min(i, j);
}

/**
 * The lazy loop of a multi-line comment from the line start `k`:
 * `(?:.*(?:\r?\n|\r(?!\n)))*?(?:\\(?=[\t ]*(?:\r?\n|\r))|$)`, the end or -1. Before each line,
 * a `\` followed by tabs and spaces and a CR or LF ends it (after the `\`), and so does the end of
 * the text (`$` without `m`). A line has to end in CR or LF (`\r\n` taken whole: `\r(?!\n)`):
 * a last line without one, or a U+2028 / U+2029 in a line (`.*` stops there, and no CR or LF
 * follows), fails the comment. So: the first closing `\` (a `\` after a CR or LF: a CR before an
 * LF ends no line, but then an LF follows it, not a `\`), unless a U+2028 or U+2029 comes first
 * (-1); without either, the end of the text if it ends in a line break. Found by lookup; the
 * result from a line start doesn't depend on where the comment started, so a scan past `\` lines
 * that don't close it (`\l x`) is memoized.
 */
function blockEnd(text: string, k: number): number {
  // past the first separator, no `\` line matters (and from any line start the walk reaches,
  // the first separator is the same one)
  const separator = nextOf(text, "\u2028", "\u2029", k);
  // a walk over `\` lines that don't close: remembered after a few, so that every later comment
  // start (each line of an unclosed comment can be one) finds the result at once
  const handle = memo(text, "q-block");
  let m: Map<number, number> | undefined;
  let path: number[] | undefined;
  let steps = 0;
  let close: number;
  for (;;) {
    if (++steps > BLOCK_MEMO_AFTER) {
      if (steps === BLOCK_MEMO_AFTER + 1) m = handle();
      if (m) {
        const known = m.get(k);
        if (known !== undefined) {
          close = known;
          break;
        }
        (path ??= []).push(k);
      }
    }
    const n = nextOf(text, "\n\\", "\r\\", k - 1);
    if (separator >= 0 && (n < 0 || separator < n)) {
      close = -1;
      break;
    }
    if (n < 0) {
      close = -2;
      break;
    }
    k = n + 2;
    const j = tabsAndSpaces(text, k);
    if (j < text.length && isCrLf(text.charCodeAt(j))) {
      close = k;
      break;
    }
  }
  if (m && path) for (const p of path) m.set(p, close);
  if (close !== -2) return close;
  return isCrLf(text.charCodeAt(text.length - 1)) ? text.length : -1;
}

/** `\` lines a multi-line comment's scan passes before it records its way (see `blockEnd`). */
const BLOCK_MEMO_AFTER = 4;

/**
 * The rest of `(^|\r?\n|\r)\/[\t ]*(?:(?:\r?\n|\r)…|\S.*)` after the `/` at `q`: the end, or -1.
 * `[\t ]*` giving back leaves a tab or space next, which neither alternative takes. After `\r\n`,
 * taking only the `\r` makes the loop's first line the empty one before the `\n`: the same end.
 */
function slashLineEnd(text: string, q: number): number {
  const p = tabsAndSpaces(text, q + 1);
  if (p >= text.length) return -1;
  const c = text.charCodeAt(p);
  if (isCrLf(c)) return blockEnd(text, c === CR && at(text, p + 1) === LF ? p + 2 : p + 1);
  if (isSpace(c)) return -1;
  return nextLineEnd(text, p + 1);
}

/**
 * `(^|\r?\n|\r)\/…` (greedy, no `m`): a `/` at the start of the text or after a CR or LF (one
 * at `from` or later), with a comment to the line's end or a multi-line comment.
 */
const lineComment: Matcher = (text, from) => {
  if (from === 0 && text.charCodeAt(0) === SLASH) {
    const end = slashLineEnd(text, 0);
    if (end >= 0) return { index: 0, length: end };
  }
  const next = (k: number) => {
    const a = nextOccurrence(text, "\n/", k);
    const b = nextOccurrence(text, "\r/", k);
    return a < 0 ? b : b < 0 ? a : Math.min(a, b);
  };
  for (let n = next(from); n >= 0; n = next(n + 1)) {
    const end = slashLineEnd(text, n + 1);
    if (end >= 0) return { index: n + 1, length: end - n - 1 };
  }
  return null;
};

/** `^\\[\t ]*(?:\r?\n|\r)[\s\S]+` (greedy, `m`): a `\` alone on its line comments to the end. */
const backslashComment: Matcher = (text, from) => {
  for (let i = nextOccurrence(text, "\\", from); i >= 0; i = nextOccurrence(text, "\\", i + 1)) {
    if (!isLineStart(text, i)) continue;
    const p = tabsAndSpaces(text, i + 1);
    // `\r\n` at the end: the `\r` alone, and the `\n` is the `[\s\S]+`
    if (p + 1 < text.length && isCrLf(text.charCodeAt(p)))
      return { index: i, length: text.length - i };
  }
  return null;
};

/** `^#!.+` (greedy, `m`) */
const shebang: Matcher = (text, from) => {
  for (let i = nextOccurrence(text, "#!", from); i >= 0; i = nextOccurrence(text, "#!", i + 1)) {
    if (!isLineStart(text, i)) continue;
    const e = nextLineEnd(text, i + 2);
    if (e > i + 2) return { index: i, length: e - i };
  }
  return null;
};

/** `` `(?::\S+|[\w.]*) ``: every backtick is one. */
const symbol: Matcher = (text, from) => {
  const s = nextOccurrence(text, "`", from);
  if (s < 0) return null;
  let e = s + 1;
  if (at(text, e) === COLON && e + 1 < text.length && !isSpace(text.charCodeAt(e + 1))) {
    e += 2;
    while (e < text.length && !isSpace(text.charCodeAt(e))) e++;
    return { index: s, length: e - s };
  }
  while (e < text.length) {
    const c = text.charCodeAt(e);
    if (!isWord(c) && c !== DOT) break;
    e++;
  }
  return { index: s, length: e - s };
};

const d = (text: string, i: number) => isDigit(at(text, i));
const in_ = (text: string, i: number, set: string) => i < text.length && set.includes(text[i]!);

/** The `datetime` alternatives at `s` (a digit): the end, or -1. */
function datetimeAt(text: string, s: number): number {
  const n = text.charCodeAt(s + 1);
  if (text.charCodeAt(s) === 0x30) {
    if (n === 0x4e && in_(text, s + 2, "mdzuvt")) return s + 3; // 0N
    if (n === 0x57 && in_(text, s + 2, "dtz")) return s + 3; // 0W
  }
  // \d{4}\.\d\d(?:m|\.\d\d(?:T(?:\d\d(?::\d\d(?::\d\d(?:[.:]\d\d\d)?)?)?)?)?[dz]?)
  if (d(text, s + 1) && d(text, s + 2) && d(text, s + 3) && at(text, s + 4) === DOT) {
    if (d(text, s + 5) && d(text, s + 6)) {
      let e = s + 7;
      if (at(text, e) === 0x6d) return e + 1;
      if (at(text, e) === DOT && d(text, e + 1) && d(text, e + 2)) {
        e += 3;
        if (at(text, e) === 0x54) {
          e++;
          if (d(text, e) && d(text, e + 1)) {
            e += 2;
            if (at(text, e) === COLON && d(text, e + 1) && d(text, e + 2)) {
              e += 3;
              if (at(text, e) === COLON && d(text, e + 1) && d(text, e + 2)) {
                e += 3;
                if (in_(text, e, ".:") && d(text, e + 1) && d(text, e + 2) && d(text, e + 3))
                  e += 4;
              }
            }
          }
        }
        return in_(text, e, "dz") ? e + 1 : e;
      }
    }
    return -1;
  }
  // \d\d:\d\d(?::\d\d(?:[.:]\d\d\d)?)?[uvt]?
  if (d(text, s + 1) && at(text, s + 2) === COLON && d(text, s + 3) && d(text, s + 4)) {
    let e = s + 5;
    if (at(text, e) === COLON && d(text, e + 1) && d(text, e + 2)) {
      e += 3;
      if (in_(text, e, ".:") && d(text, e + 1) && d(text, e + 2) && d(text, e + 3)) e += 4;
    }
    return in_(text, e, "uvt") ? e + 1 : e;
  }
  return -1;
}

/** `datetime` (no `\b`: it can start inside a word or a run of digits). */
const datetime: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isDigit(c)) continue;
    // every alternative has a digit second, but `0N` and `0W`
    const n = text.charCodeAt(s + 1);
    if (!isDigit(n) && !(c === 0x30 && (n === 0x4e || n === 0x57))) continue;
    const e = datetimeAt(text, s);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

const isHex = (c: number) => isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);

/** `number`'s alternatives at `s` (a digit at a `\b`, not `0:` or `1:`): the end. */
function numberAt(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  if (c === 0x30) {
    if (n === 0x4e) return in_(text, s + 2, "hje") ? s + 3 : s + 2; // 0N[hje]?
    if (n === 0x57) return in_(text, s + 2, "hj") ? s + 3 : s + 2; // 0W[hj]?
    if (n === 0x77 || n === 0x6e) return s + 2; // 0[wn]
    if (n === 0x78 && isHex(at(text, s + 2))) {
      let e = s + 3;
      while (e < text.length && isHex(text.charCodeAt(e))) e++;
      return e;
    }
  }
  // \d+(?:\.\d*)?(?:e[+-]?\d+)?[hjfeb]?
  let e = s + 1;
  while (d(text, e)) e++;
  if (at(text, e) === DOT) {
    e++;
    while (d(text, e)) e++;
  }
  if (at(text, e) === 0x65) {
    let k = e + 1;
    const sign = at(text, k);
    if (sign === 0x2b || sign === 0x2d) k++;
    if (d(text, k)) {
      while (d(text, k)) k++;
      e = k;
    }
  }
  return in_(text, e, "hjfeb") ? e + 1 : e;
}

/** `\b(?![01]:)(?:0N[hje]?|…|\d+…)`: every alternative starts with a digit. */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    // a word: only its start can be a `\b`
    if (
      isDigit(c) &&
      !isWord(at(text, s - 1)) &&
      !((c === 0x30 || c === 0x31) && at(text, s + 1) === COLON)
    )
      return { index: s, length: numberAt(text, s) - s };
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

/** The keywords, each `x?` as the word with and without it. */
const KEYWORDS = (
  "abs acos aj0 aj all and any asc asin asof atan attr avgs avg binr bin by ceiling cols cor cos " +
  "count cov cross csv cut delete deltas desc dev differ distinct div do dsave ej enlist eval " +
  "except exec exit exp fby fills first fkeys flip floor from get getenv group gtime hclose " +
  "hcount hdel hopen hsym iasc identity idesc if ij in insert inter inv keys key last like list " +
  "ljf lj load log lower lsq ltime ltrim mavg maxs max mcount md5 mdev med meta mins min mmax " +
  "mmin mmu mod msum neg next not null or over parse peach pj plist prds prd prev prior rand " +
  "rank ratios raze read0 read1 reciprocal reval reverse rload rotate rsave rtrim save scan scov " +
  "sdev select set setenv show signum sin sqrt ssr ss string sublist sums sum sv svar system " +
  "tables tan til trim txf type uj ungroup union update upper upsert value var views view vs " +
  "wavg where while within wj1 wj wsum ww xasc xbar xcols xcol xdesc xexp xgroup xkey xlog " +
  "xprev xrank"
).split(" ");

/** `\b(?:abs|…|xrank)\b`: a keyword is a whole word (two that both match are the same word). */
const KEYWORD_SET = new Set(KEYWORDS);
const LONGEST_KEYWORD = Math.max(...KEYWORDS.map((k) => k.length));

/** `\\\w+\b|\b(?:abs|…)\b`: `\w+` stops before a non-word character, where `\b` holds. */
const keyword: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === BACKSLASH) {
      if (s + 1 < n && isWord(text.charCodeAt(s + 1))) {
        let e = s + 2;
        while (e < n && isWord(text.charCodeAt(e))) e++;
        return { index: s, length: e - s };
      }
      continue;
    }
    if (!isWord(c)) continue;
    // a word: only its start can be a `\b`, and a keyword is all of it
    let e = s + 1;
    while (e < n && isWord(text.charCodeAt(e))) e++;
    if (e - s <= LONGEST_KEYWORD && !isWord(at(text, s - 1)) && KEYWORD_SET.has(text.slice(s, e)))
      return { index: s, length: e - s };
    s = e - 1;
  }
  return null;
};

/** `['\/\\]:?|\beach\b` */
const adverb: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x27 || c === SLASH || c === BACKSLASH)
      return { index: s, length: at(text, s + 1) === COLON ? 2 : 1 };
    if (!isWord(c)) continue;
    if (
      c === 0x65 &&
      !isWord(at(text, s - 1)) &&
      text.startsWith("each", s) &&
      !isWord(at(text, s + 4))
    )
      return { index: s, length: 4 };
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

/** `[:+\-*%,!?~=|$&#@^]` */
const VERB_CHARS = new Uint8Array(128);
for (const ch of ":+-*%,!?~=|$&#@^") VERB_CHARS[ch.charCodeAt(0)] = 1;

/** `(?:\B\.\B|\b[01]:|<[=>]?|>=?|[:+\-*%,!?~=|$&#@^]):?|\b_\b:?` at `s`: the end, or -1. */
function verbAt(text: string, s: number): number {
  const c = text.charCodeAt(s);
  let e = -1;
  if (c === DOT) {
    if (!isWord(at(text, s - 1)) && !isWord(at(text, s + 1))) e = s + 1;
  } else if (c === 0x30 || c === 0x31) {
    if (!isWord(at(text, s - 1)) && at(text, s + 1) === COLON) e = s + 2;
  } else if (c === 0x3c) {
    const n = at(text, s + 1);
    e = n === 0x3d || n === 0x3e ? s + 2 : s + 1;
  } else if (c === 0x3e) {
    e = at(text, s + 1) === 0x3d ? s + 2 : s + 1;
  } else if (c < 128 && VERB_CHARS[c]) {
    e = s + 1;
  } else if (c === 0x5f) {
    if (!isWord(at(text, s - 1)) && !isWord(at(text, s + 1))) e = s + 1;
  }
  if (e < 0) return -1;
  return at(text, e) === COLON ? e + 1 : e;
}

const verb: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const e = verbAt(text, s);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

export const q: Grammar = {
  string: { match: string },
  comment: [
    { match: slashComment, greedy: true },
    { match: lineComment, greedy: true },
    { match: backslashComment, greedy: true },
    { match: shebang, greedy: true },
  ],
  symbol: { match: symbol },
  datetime: { match: datetime, alias: "number" },
  number: { match: number },
  keyword: { match: keyword },
  adverb: { match: adverb, alias: "function" },
  verb: { match: verb, alias: "operator" },
  punctuation: { match: oneOf("(){}[];.") },
};

export const definition: LanguageDefinition = { prism: "q", grammar: q };
