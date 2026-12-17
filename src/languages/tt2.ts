// Template Toolkit 2 as Obsidian has it: prism-tt2.js (no other component changes it), built on
// clike (`Prism.languages.extend('clike', …)`) and markup-templating. Under its id the
// markup-templating hooks apply: each `[% … %]` becomes a placeholder, the code is tokenized as
// markup, and each tag is put back as a `tt2` token tokenized with this grammar (see
// markup-templating.ts). Under any other name (tt2 has none) the grammar alone would apply.
// Token types in Obsidian's order (`scripts/dump-grammar.ts tt2 3`): the two string types are
// the only greedy ones; `class-name`, `boolean`, `function` and `number` are clike's (Prism's
// copies are the same), the rest are tt2's own.
import { at, isDigit, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import { clike } from "./clike";
import type { LanguageDefinition } from "./definition";
import { tokenizeTemplating } from "./markup-templating";

const QUOTE = 0x22;
const DOLLAR = 0x24;
const PERCENT = 0x25;
const AMPERSAND = 0x26;
const APOSTROPHE = 0x27;
const MINUS = 0x2d;
const DOT = 0x2e;
const LESS = 0x3c;
const EQUALS = 0x3d;
const GREATER = 0x3e;
const OPEN_BRACKET = 0x5b;
const BACKSLASH = 0x5c;
const CLOSE_BRACKET = 0x5d;
const BAR = 0x7c;
const BANG = 0x21;

/** `[a-z]` with the `i` flag and no `u`: ASCII letters only. */
function isLetter(c: number): boolean {
  return (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
}

/** `\w*` at `i`: the end. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `\d+` (or `\d*`) at `i`: the end. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

// -------------------------------------------------------------------------------------- comment

/**
 * `#.*|\[%#[\s\S]*?%\]` (not greedy). Every `#` starts a match (`.*` takes nothing if it must),
 * so the first `#` at `from` or later, `h`, decides: a `[%#` that starts before it has its `#`
 * at or after `h`, so only `[%` right before `h` (at `from` or later) can start earlier, and it
 * does when a `%]` follows the `#` (the lazy body stops at the first one). Else the line comment
 * at `h`.
 */
const comment: Matcher = (text, from) => {
  const h = nextOccurrence(text, "#", from);
  if (h < 0) return null;
  if (
    h - 2 >= from &&
    text.charCodeAt(h - 2) === OPEN_BRACKET &&
    text.charCodeAt(h - 1) === PERCENT
  ) {
    const close = nextOccurrence(text, "%]", h + 1);
    if (close >= 0) return { index: h - 2, length: close + 2 - (h - 2) };
  }
  return { index: h, length: nextLineEnd(text, h + 1) - h };
};

// -------------------------------------------------------------------------------------- strings

/**
 * `'[^\\']*(?:\\[\s\S][^\\']*)*'` / `"[^\\"]*(?:\\[\s\S][^\\"]*)*"` from the body at `k`: the
 * end after the closing quote, or -1. A backslash takes any next character (line breaks too);
 * there is nothing for giving back to change (a backslash is only taken by `\\[\s\S]`, the quote
 * only by the closing one), so the first unescaped quote closes it, and without one there is no
 * match. The body from a position ends the same wherever the string started: memoized (one memo
 * per quote kind).
 */
function quotedEnd(text: string, k: number, quote: number): number {
  return memoized(memo(text, quote === QUOTE ? "tt2-dq" : "tt2-sq"), k, (i) => {
    if (i >= text.length) return { done: -1 };
    const c = text.charCodeAt(i);
    if (c === quote) return { done: i + 1 };
    if (c === BACKSLASH) return i + 1 >= text.length ? { done: -1 } : i + 2;
    return i + 1;
  });
}

/**
 * The greedy string pattern for `quote`: the first quote (found by lookup) if it closes. If it
 * doesn't, its body reaches the end without an unescaped quote: every later quote is escaped
 * (and the scan goes on after it, as one from that quote would) or is passed by the same scan,
 * so none closes either.
 */
function quoted(quote: number): Matcher {
  const q = String.fromCharCode(quote);
  return (text, from) => {
    const p = nextOccurrence(text, q, from);
    if (p < 0) return null;
    const e = quotedEnd(text, p + 1, quote);
    return e < 0 ? null : { index: p, length: e - p };
  };
}

/**
 * `(?:\.(?:\d+|\$?[a-z]\w*))*` (`i`) at `i`: the end. Nothing has to follow, so each iteration
 * is taken as long as it can be: `\d+` whole, or a letter (after an optional `$`) and its word.
 */
function dottedEnd(text: string, i: number): number {
  for (;;) {
    if (at(text, i) !== DOT) return i;
    const c = at(text, i + 1);
    if (isDigit(c)) i = digitsEnd(text, i + 2);
    else if (isLetter(c)) i = wordEnd(text, i + 2);
    else if (c === DOLLAR && isLetter(at(text, i + 2))) i = wordEnd(text, i + 3);
    else return i;
  }
}

/** `\$(?:[a-z]\w*(?:\.(?:\d+|\$?[a-z]\w*))*)` (`i`): the first `$` with a letter after it. */
const stringVariable: Matcher = (text, from) => {
  for (let p = text.indexOf("$", from); p >= 0; p = text.indexOf("$", p + 1)) {
    if (!isLetter(at(text, p + 1))) continue;
    return { index: p, length: dottedEnd(text, wordEnd(text, p + 2)) - p };
  }
  return null;
};

// ------------------------------------------------------------------------------------ delimiter

/**
 * `^(?:\[%|%%)-?|-?%\]$` (no `m`): `[%` or `%%` (and a `-`) at the start of the text (a new
 * fragment after each token: `^` holds at its start); else the leftmost of `-%]` and `%]` that
 * ends the text. The first alternative at 0 comes before the second at 0.
 */
const delimiter: Matcher = (text, from) => {
  const n = text.length;
  if (from === 0 && n >= 2) {
    const a = text.charCodeAt(0);
    if ((a === OPEN_BRACKET || a === PERCENT) && text.charCodeAt(1) === PERCENT)
      return { index: 0, length: at(text, 2) === MINUS ? 3 : 2 };
  }
  if (n < 2 || text.charCodeAt(n - 1) !== CLOSE_BRACKET || text.charCodeAt(n - 2) !== PERCENT)
    return null;
  if (n - 3 >= from && text.charCodeAt(n - 3) === MINUS) return { index: n - 3, length: 3 };
  return n - 2 >= from ? { index: n - 2, length: 2 } : null;
};

// ------------------------------------------------------------------------------------- operator

/**
 * `=[>=]?|!=?|<=?|>=?|&&|\|\|?|\b(?:and|not|or)\b`: the first position where one alternative
 * holds. The words only at a word start (and with `\b` after them); inside a word nothing.
 */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    const c = text.charCodeAt(p);
    const d = at(text, p + 1);
    switch (c) {
      case EQUALS:
        return { index: p, length: d === GREATER || d === EQUALS ? 2 : 1 };
      case BANG:
      case LESS:
      case GREATER:
        return { index: p, length: d === EQUALS ? 2 : 1 };
      case AMPERSAND:
        if (d === AMPERSAND) return { index: p, length: 2 };
        continue;
      case BAR:
        return { index: p, length: d === BAR ? 2 : 1 };
    }
    if (!isWord(c)) continue;
    const e = wordEnd(text, p + 1);
    if (p === 0 || !isWord(text.charCodeAt(p - 1))) {
      const w = e - p;
      if (
        (w === 3 && (text.startsWith("and", p) || text.startsWith("not", p))) ||
        (w === 2 && text.startsWith("or", p))
      )
        return { index: p, length: w };
    }
    p = e - 1;
  }
  return null;
};

// ------------------------------------------------------------------------------------- variable

/**
 * `(?:\s*\.\s*(?:\d+|\$?[a-z]\w*))*\b` (`i`) after a word that ends at `i`: the end. An iteration
 * is spaces, `.`, spaces and digits or a name; the loop takes as many as it can, and an iteration
 * whose digits are followed by a word character has no `\b` after it (giving digits or spaces
 * back can't make one, nor another iteration start), so the loop ends before it, where `\b`
 * holds (a word character before, a space or `.` after).
 */
function chainEnd(text: string, i: number): number {
  for (;;) {
    const dot = skipSpace(text, i);
    if (at(text, dot) !== DOT) return i;
    const s = skipSpace(text, dot + 1);
    const c = at(text, s);
    if (isDigit(c)) {
      const e = digitsEnd(text, s + 1);
      if (isWord(at(text, e))) return i;
      i = e;
    } else if (isLetter(c)) i = wordEnd(text, s + 1);
    else if (c === DOLLAR && isLetter(at(text, s + 1))) i = wordEnd(text, s + 2);
    else return i;
  }
}

/**
 * `\b[a-z]\w*(?:\s*\.\s*(?:\d+|\$?[a-z]\w*))*\b` (`i`): the first word that starts with an ASCII
 * letter (with no word character before it), its whole word (`\b` after it), then the chain.
 */
const variable: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    const c = text.charCodeAt(p);
    if (!isWord(c)) continue;
    const e = wordEnd(text, p + 1);
    if (isLetter(c) && (p === 0 || !isWord(text.charCodeAt(p - 1))))
      return { index: p, length: chainEnd(text, e) - p };
    p = e - 1;
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

const KEYWORDS = [
  "BLOCK",
  "CALL",
  "CASE",
  "CATCH",
  "CLEAR",
  "DEBUG",
  "DEFAULT",
  "ELSE",
  "ELSIF",
  "END",
  "FILTER",
  "FINAL",
  "FOREACH",
  "GET",
  "IF",
  "IN",
  "INCLUDE",
  "INSERT",
  "LAST",
  "MACRO",
  "META",
  "NEXT",
  "PERL",
  "PROCESS",
  "RAWPERL",
  "RETURN",
  "SET",
  "STOP",
  "SWITCH",
  "TAGS",
  "THROW",
  "TRY",
  "UNLESS",
  "USE",
  "WHILE",
  "WRAPPER",
];

export const tt2: Grammar = {
  comment: { match: comment },
  "single-quoted-string": { match: quoted(APOSTROPHE), greedy: true, alias: "string" },
  "double-quoted-string": {
    match: quoted(QUOTE),
    greedy: true,
    alias: "string",
    inside: { variable: { match: stringVariable } },
  },
  "class-name": clike["class-name"],
  delimiter: { match: delimiter, alias: "punctuation" },
  keyword: { match: words(KEYWORDS) },
  boolean: clike["boolean"],
  function: clike["function"],
  operator: { match: operator },
  variable: { match: variable },
  number: clike["number"],
  punctuation: { match: oneOf("[]{},()") },
};

/**
 * The before-tokenize hook's pattern `\[%[\s\S]+?%\]` (`g`): the first `[%` from `from` on and
 * the first `%]` after at least one character. If that `[%` has no `%]` after it, no later one
 * has: no match.
 */
export function tt2Tags(): Matcher {
  return (code, from): Match | null => {
    const s = code.indexOf("[%", from);
    if (s < 0) return null;
    const close = code.indexOf("%]", s + 3);
    return close < 0 ? null : { index: s, length: close + 2 - s };
  };
}

export const definition: LanguageDefinition = {
  prism: "tt2",
  grammar: tt2,
  tokenize: (text, name) => tokenizeTemplating(text, name, "tt2", tt2, tt2Tags),
};
