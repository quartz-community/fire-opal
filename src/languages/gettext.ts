// gettext (PO files) as Obsidian has it: prism-gettext.js (no other component changes it, no
// hook). Token types in Obsidian's order. The comments and the string are greedy; `keyword`,
// `number` and `punctuation` run on the text between them.
//
// - Comments are `#X.*` for a second character X (` `, `.`, `:`, `,`, `|`, then any): each runs
//   to the next line terminator (`.` excludes `\n`, `\r`, U+2028, U+2029).
// - The string `(^|[^\\])"(?:[^"\\]|\\.)*"` spans lines (`[^"\\]` takes line breaks), but an
//   escape can't take one (`\\.`): a backslash before a line terminator (or at the end) ends the
//   attempt with no match, as giving iterations back never leaves a `"` to close on.
import { at, isBoundary, isDigit, isLineStart, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const QUOTE = 0x22;
const BACKSLASH = 0x5c;

/** `<start>.*`: the leftmost `start`, to the end of its line. */
function lineFrom(start: string): Matcher {
  return (text, from) => {
    const q = nextOccurrence(text, start, from);
    if (q < 0) return null;
    return { index: q, length: nextLineEnd(text, q + start.length) - q };
  };
}

/**
 * `(?:[^"\\]|\\.)*"` from `k`: the end after the closing quote, or -1 (a backslash before a line
 * terminator or at the end, or no closing quote). The outcome from an iteration's start doesn't
 * depend on where the string started: memoized.
 */
function stringBodyEnd(text: string, k: number): number {
  return memoized(memo(text, "gettext-string"), k, (i) => {
    // to the next quote or backslash
    while (i < text.length) {
      const c = text.charCodeAt(i);
      if (c === QUOTE || c === BACKSLASH) break;
      i++;
    }
    if (i >= text.length) return { done: -1 };
    if (text.charCodeAt(i) === QUOTE) return { done: i + 1 };
    const n = at(text, i + 1);
    if (n < 0 || isLineTerminator(n)) return { done: -1 };
    return i + 2;
  });
}

/**
 * `(^|[^\\])"(?:[^"\\]|\\.)*"` (lookbehind): from quote to quote. The lookbehind character must
 * be at `from` or later (or `^`: the start of the text, only when `from` is 0).
 */
const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    if (q === 0 ? from !== 0 : q - 1 < from || text.charCodeAt(q - 1) === BACKSLASH) continue;
    const end = stringBodyEnd(text, q + 1);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

const KEYWORDS = ["ctxt", "id", "id_plural", "str"];

/** `^msg(?:ctxt|id|id_plural|str)\b` (m flag): the alternatives in order, each then `\b`. */
const keyword: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "msg", from); q >= 0; q = nextOccurrence(text, "msg", q + 1)) {
    if (!isLineStart(text, q)) continue;
    for (const k of KEYWORDS) {
      if (text.startsWith(k, q + 3) && isBoundary(text, q + 3 + k.length))
        return { index: q, length: 3 + k.length };
    }
  }
  return null;
};

/**
 * `\b\d+\b`: a run of word characters that starts at a `\b` is a number if it is all digits;
 * no other position in a run is a `\b`.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    let e = s;
    let digits = true;
    while (e < n && isWord(text.charCodeAt(e))) {
      if (!isDigit(text.charCodeAt(e))) digits = false;
      e++;
    }
    // `s` is a `\b` unless the run started before `from`
    if (digits && isBoundary(text, s)) return { index: s, length: e - s };
    s = e;
  }
  return null;
};

export const gettext: Grammar = {
  comment: [
    { match: lineFrom("# "), greedy: true, alias: "translator-comment" },
    { match: lineFrom("#."), greedy: true, alias: "extracted-comment" },
    { match: lineFrom("#:"), greedy: true, alias: "reference-comment" },
    { match: lineFrom("#,"), greedy: true, alias: "flag-comment" },
    { match: lineFrom("#|"), greedy: true, alias: "previously-untranslated-comment" },
    { match: lineFrom("#"), greedy: true },
  ],
  string: { match: string, greedy: true },
  keyword: { match: keyword },
  number: { match: number },
  punctuation: { match: oneOf("[]") },
};

export const definition: LanguageDefinition = { prism: "gettext", grammar: gettext };
