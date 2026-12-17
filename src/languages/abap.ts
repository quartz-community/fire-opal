// ABAP as Obsidian has it: prism-abap.js (no other component changes it, no hook). Token types in
// Obsidian's order; none of them is greedy, so each runs on the text between the tokens found so
// far (`^` and the lookarounds stop at that fragment's edges).
import {
  at,
  isBoundary,
  isDigit,
  isLineStart,
  isLineTerminator,
  isSpace,
  isWord,
} from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { ABAP_KEYWORDS } from "./abap-keywords";

const BACKSLASH = 0x5c;
const LF = 0x0a;
const CR = 0x0d;

/** An end found on the text a fragment is part of, mapped to the fragment (-1 past its end). */
function inFragment(e: number, offset: number, length: number): number {
  return e >= 0 && e <= offset + length ? e - offset : -1;
}

/** `^\*.*` (m flag): a `*` at a line start, to the end of the line. */
const comment: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "*", from); q >= 0; q = nextOccurrence(text, "*", q + 1)) {
    if (isLineStart(text, q)) return { index: q, length: nextLineEnd(text, q) - q };
  }
  return null;
};

/**
 * `(?:\\.|(?!Q)[^\\\r\n])*Q` from `k` (after the opening quote `Q`): the end, or -1. The units
 * have no choices (a backslash is only an escape's start), so the first `Q` they reach closes
 * the string; CR, LF or the end fail it, as does a backslash before a line terminator (U+2028
 * too: `.`) or the end. U+2028 and U+2029 are string characters. Where the body from a position
 * ends doesn't depend on where the string started: memoized, one memo per quote kind, on the text
 * this one is a fragment of (a matched string leaves a new fragment, Prism scans the next
 * failing quote's line again).
 */
function quotedEnd(text: string, k: number, quote: number): number {
  const [root, offset] = located(text);
  const name = quote === 0x27 ? "abap-string-quote" : "abap-string-backtick";
  const e = memoized(memo(root, name), k + offset, (i) => {
    if (i >= root.length) return { done: -1 };
    const c = root.charCodeAt(i);
    if (c === quote) return { done: i + 1 };
    if (c === BACKSLASH) {
      if (i + 1 >= root.length || isLineTerminator(root.charCodeAt(i + 1))) return { done: -1 };
      return i + 2;
    }
    return c === LF || c === CR ? { done: -1 } : i + 1;
  });
  return inFragment(e, offset, text.length);
}

/** `(`|')(?:\\.|(?!\1)[^\\\r\n])*\1`: the first quote that starts a closed string. */
const string: Matcher = (text, from) => {
  let a = nextOccurrence(text, "'", from);
  let b = nextOccurrence(text, "`", from);
  while (a >= 0 || b >= 0) {
    if (b < 0 || (a >= 0 && a < b)) {
      const end = quotedEnd(text, a + 1, 0x27);
      if (end >= 0) return { index: a, length: end - a };
      a = nextOccurrence(text, "'", a + 1);
    } else {
      const end = quotedEnd(text, b + 1, 0x60);
      if (end >= 0) return { index: b, length: end - b };
      b = nextOccurrence(text, "`", b + 1);
    }
  }
  return null;
};

/**
 * `(?:\\.|[^\\|{\r\n])*(?=[|{])` from `k`: the position of the `|` or `{` that ends it, or -1.
 * No unit starts with `|` or `{`, so giving units back never puts one next: the loop's own end
 * decides. Memoized like the strings, on the text this one is a fragment of.
 */
function templateEnd(text: string, k: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "abap-template"), k + offset, (i) => {
    if (i >= root.length) return { done: -1 };
    const c = root.charCodeAt(i);
    if (c === 0x7c || c === 0x7b) return { done: i };
    if (c === BACKSLASH) {
      if (i + 1 >= root.length || isLineTerminator(root.charCodeAt(i + 1))) return { done: -1 };
      return i + 2;
    }
    return c === LF || c === CR ? { done: -1 } : i + 1;
  });
  // the lookahead's `|` or `{` has to be inside the fragment
  return e >= 0 && e < offset + text.length ? e - offset : -1;
}

/** `([|}])(?:\\.|[^\\|{\r\n])*(?=[|{])` (lookbehind): may be empty (`||`). */
const stringTemplate: Matcher = (text, from) => {
  let a = nextOccurrence(text, "|", from);
  let b = nextOccurrence(text, "}", from);
  while (a >= 0 || b >= 0) {
    const p = b < 0 || (a >= 0 && a < b) ? a : b;
    const end = templateEnd(text, p + 1);
    if (end >= 0) return { index: p + 1, length: end - p - 1 };
    if (p === a) a = nextOccurrence(text, "|", a + 1);
    else b = nextOccurrence(text, "}", b + 1);
  }
  return null;
};

/**
 * `(^|\s)".*` (m flag, lookbehind): a `"` at a line start (which may be `from` itself: `^` reads
 * the character before) or after a whitespace character at `from` or later, to the end of the
 * line.
 */
const eolComment: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    if (isLineStart(text, q) || (q > from && isSpace(text.charCodeAt(q - 1))))
      return { index: q, length: nextLineEnd(text, q) - q };
  }
  return null;
};

/** `[\w-]` */
function isWordOrDash(c: number): boolean {
  return isWord(c) || c === 0x2d;
}

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

interface Keyword {
  word: string;
  /** Its place in the regex's order. */
  order: number;
}

/**
 * The keywords made of `[\w-]` only, by first character and length, in order. Such a keyword
 * matches only as the whole `[\w-]` run it starts (`(?![\w-])`), so the first equal to the run
 * is the only one that can.
 */
const RUNS: Array<Array<Keyword[] | undefined> | undefined> = [];
/** The others (`*-INPUT`, `?TO`, `DD/MM/YY`, …), in order, by first character. */
const SPECIAL: Array<Keyword[] | undefined> = [];
ABAP_KEYWORDS.forEach((word, order) => {
  const c = word.charCodeAt(0);
  if ([...word].every((ch) => isWordOrDash(ch.charCodeAt(0)))) {
    const byLength = (RUNS[c] ??= []);
    (byLength[word.length] ??= []).push({ word, order });
  } else (SPECIAL[c] ??= []).push({ word, order });
});

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

/** ASCII characters: 1 for a keyword's lookbehind (`\s`, `.`), 2 for `[\w-]`, 0 for others. */
const KIND = new Uint8Array(128);
for (let c = 0; c < 128; c++) KIND[c] = c === 0x2e || isSpace(c) ? 1 : isWordOrDash(c) ? 2 : 0;

/** The end of the `[\w-]` run at `i`. */
function runEnd(text: string, i: number): number {
  for (; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 128 || KIND[c] !== 2) break;
  }
  return i;
}

/**
 * The length of the keyword at `i` (`(?:…)(?![\w-])`, i flag), or 0: the first alternative, in
 * the regex's order, that is there and not followed by `[\w-]`. `e` is the end of the `[\w-]`
 * run at `i`.
 */
function keywordAt(text: string, i: number, e: number): number {
  if (i >= text.length) return 0;
  const c = lower(text.charCodeAt(i));
  let best: Keyword | undefined;
  if (e > i) {
    const candidates = RUNS[c]?.[e - i];
    if (candidates) {
      for (const k of candidates) {
        if (startsWithI(text, k.word, i)) {
          best = k;
          break;
        }
      }
    }
  }
  const special = SPECIAL[c];
  if (special) {
    for (const k of special) {
      if (best && k.order > best.order) break;
      if (startsWithI(text, k.word, i) && !isWordOrDash(at(text, i + k.word.length))) {
        best = k;
        break;
      }
    }
  }
  return best ? best.word.length : 0;
}

/** `(\s|\.|^)(?:KEYWORDS)(?![\w-])` (i flag, no m: `^` is the fragment's start only). */
const keyword: Matcher = (text, from) => {
  for (let p = from; p < text.length; p++) {
    const c = text.charCodeAt(p);
    const kind = c < 128 ? KIND[c] : isSpace(c) ? 1 : 0;
    // `^`: no keyword starts with a space or `.`, so it is tried only before another character
    const i = kind === 1 ? p + 1 : p === 0 ? 0 : -1;
    if (i >= 0) {
      const e = runEnd(text, i);
      const length = keywordAt(text, i, e);
      if (length) return { index: i, length };
      // the run holds no lookbehind character
      if (e > p + 1) p = e - 1;
    } else if (kind === 2) p = runEnd(text, p) - 1;
  }
  return null;
};

/** `\b\d+\b`: a digit run with no word character on either side. */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    let e = s + 1;
    while (e < text.length && isWord(text.charCodeAt(e))) e++;
    if (isDigit(c) && isBoundary(text, s)) {
      let d = s + 1;
      while (d < e && isDigit(text.charCodeAt(d))) d++;
      if (d === e) return { index: s, length: e - s };
    }
    s = e - 1;
  }
  return null;
};

/** The length of `\*\*?|<[=>]?|>=?|\?=|[-+\/=]` at `s` (its longest choice), or 0. */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  switch (c) {
    case 0x2a: // *
      return n === 0x2a ? 2 : 1;
    case 0x3c: // <
      return n === 0x3d || n === 0x3e ? 2 : 1;
    case 0x3e: // >
      return n === 0x3d ? 2 : 1;
    case 0x3f: // ?
      return n === 0x3d ? 2 : 0;
    case 0x2d: // -
    case 0x2b: // +
    case 0x2f: // /
    case 0x3d: // =
      return 1;
    default:
      return 0;
  }
}

/**
 * `(\s)(?:\*\*?|<[=>]?|>=?|\?=|[-+\/=])(?=\s)` (lookbehind). Giving back the optional second
 * character leaves that character (no space) next, so only the longest choice can match.
 */
const operator: Matcher = (text, from) => {
  for (let s = from + 1; s < text.length; s++) {
    const length = operatorLength(text, s);
    if (length && isSpace(text.charCodeAt(s - 1)) && isSpace(at(text, s + length)))
      return { index: s, length };
  }
  return null;
};

/** `(\s)&&?(?=\s)` (lookbehind) */
const stringOperator: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "&", from + 1); s >= 0; s = nextOccurrence(text, "&", s + 1)) {
    if (!isSpace(text.charCodeAt(s - 1))) continue;
    const length = at(text, s + 1) === 0x26 ? 2 : 1;
    if (isSpace(at(text, s + length))) return { index: s, length };
  }
  return null;
};

/**
 * `(\w)(?:->?|=>|[~|{}])(?=\w)` (lookbehind). `->` given back leaves `>` next (no `\w`), so a
 * `-` before `>` matches only as `->`.
 */
const tokenOperator: Matcher = (text, from) => {
  for (let s = from + 1; s < text.length; s++) {
    const c = text.charCodeAt(s);
    let length = 0;
    if (c === 0x2d) length = at(text, s + 1) === 0x3e ? 2 : 1;
    else if (c === 0x3d) length = at(text, s + 1) === 0x3e ? 2 : 0;
    else if (c === 0x7e || c === 0x7c || c === 0x7b || c === 0x7d) length = 1;
    if (length && isWord(text.charCodeAt(s - 1)) && isWord(at(text, s + length)))
      return { index: s, length };
  }
  return null;
};

export const abap: Grammar = {
  comment: { match: comment },
  string: { match: string },
  "string-template": { match: stringTemplate, alias: "string" },
  "eol-comment": { match: eolComment, alias: "comment" },
  keyword: { match: keyword },
  number: { match: number },
  operator: { match: operator },
  "string-operator": { match: stringOperator, alias: "keyword" },
  "token-operator": [
    { match: tokenOperator, alias: "punctuation" },
    { match: oneOf("|{}"), alias: "punctuation" },
  ],
  punctuation: { match: oneOf(",.:()") },
};

export const definition: LanguageDefinition = { prism: "abap", grammar: abap };
