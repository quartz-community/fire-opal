// Prolog as Obsidian has it: prism-prolog.js (no other component changes it, no hook). Token
// types in Obsidian's order. `comment` and `string` are greedy, so a rematch retries both: their
// tokens are made in one pass instead (`tokenizeProlog`), and the engine does the rest.
import { at, isDigit, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { Token, type TokenStream } from "../core/token";
import { tokenizeFrom } from "../core/tokenize";
import {
  enterTokenize,
  leaveTokenize,
  located,
  memo,
  memoized,
  nextBlockClose,
  nextLineEnd,
  nextOccurrence,
} from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const QUOTE = 0x22; // "
const APOSTROPHE = 0x27; // '
const CR = 0x0d;
const LF = 0x0a;
const OPEN_PAREN = 0x28;
const SLASH = 0x2f;
const DOT = 0x2e;

/** `[a-z]` (no i flag) */
const isLower = (c: number) => c >= 0x61 && c <= 0x7a;

/**
 * `\/\*[\s\S]*?\*\/|%.*` (greedy: found by lookup). At one start only one alternative can
 * apply. A `/*` without a close has none after it either (a later one's close would be its).
 */
const comment: Matcher = (text, from) => {
  const percent = nextOccurrence(text, "%", from);
  const open = nextOccurrence(text, "/*", from);
  if (open >= 0 && (percent < 0 || open < percent)) {
    const close = nextBlockClose(text, open + 2);
    if (close >= 0) return { index: open, length: close + 2 - open };
  }
  if (percent >= 0) return { index: percent, length: nextLineEnd(text, percent + 1) - percent };
  return null;
};

/**
 * Where `(?:QQ|\\(?:\r\n|[\s\S])|(?!Q)[^\\\r\n])*Q(?!Q)` from `k` closes (the position after the
 * closing quote), or -1. The loop stops only at a lone `Q` (one not followed by `Q`), a CR or LF,
 * a backslash at the end, or the end; a lone `Q` closes. Backtracking can't close elsewhere: the
 * units it gives back start with `QQ` (a `Q` followed by `Q`), a backslash or another character,
 * and `\` + CR LF taken as `\` + CR leaves an LF, which stops the loop again. Where it stops
 * doesn't depend on where the scan started: memoized on the text, one memo per quote kind.
 */
function quoteClose(text: string, k: number, quote: number, name: string): number {
  const [root, offset] = located(text);
  const end = memoized(memo(root, name), k + offset, (p) => {
    if (p >= root.length) return { done: -1 };
    const c = root.charCodeAt(p);
    if (c === quote) {
      if (p + 1 < root.length && root.charCodeAt(p + 1) === quote) return p + 2;
      return { done: p + 1 };
    }
    if (c === BACKSLASH) {
      if (p + 1 >= root.length) return { done: -1 };
      if (root.charCodeAt(p + 1) === CR && at(root, p + 2) === LF) return p + 3;
      return p + 2;
    }
    return c === CR || c === LF ? { done: -1 } : p + 1;
  });
  // an end past the fragment's: in the fragment the scan reaches its end first
  return end >= 0 && end <= offset + text.length ? end - offset : -1;
}

/** `(["'])(?:\1\1|\\(?:\r\n|[\s\S])|(?!\1)[^\\\r\n])*\1(?!\1)` (greedy: found by lookup) */
const string: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "'", from);
  while (dq >= 0 || sq >= 0) {
    if (dq >= 0 && (sq < 0 || dq < sq)) {
      const end = quoteClose(text, dq + 1, QUOTE, "prolog-double");
      if (end >= 0) return { index: dq, length: end - dq };
      dq = nextOccurrence(text, '"', dq + 1);
    } else {
      const end = quoteClose(text, sq + 1, APOSTROPHE, "prolog-single");
      if (end >= 0) return { index: sq, length: end - sq };
      sq = nextOccurrence(text, "'", sq + 1);
    }
  }
  return null;
};

/** The end of the `\w*` (or `\d*`) run that starts at `i`. */
function runEnd(text: string, i: number, is: (c: number) => boolean): number {
  while (i < text.length && is(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `\b[a-z]\w*(?:(?=\()|\/\d+)`: a `\b` before a word character is only at a run's start, and
 * `\w*` given back leaves a word character next (no `(` or `/`), so only the run's end counts.
 */
const fn: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const e = runEnd(text, s + 1, isWord);
    if (isLower(c) && !isWord(at(text, s - 1))) {
      const n = at(text, e);
      if (n === OPEN_PAREN) return { index: s, length: e - s };
      if (n === SLASH && isDigit(at(text, e + 1)))
        return { index: s, length: runEnd(text, e + 2, isDigit) - s };
    }
    s = e - 1;
  }
  return null;
};

/** `\b\d+(?:\.\d*)?`: a `\b` before a digit is only at a run's start. */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (isDigit(c) && !isWord(at(text, s - 1))) {
      let e = runEnd(text, s + 1, isDigit);
      if (at(text, e) === DOT) e = runEnd(text, e + 1, isDigit);
      return { index: s, length: e - s };
    }
    s = runEnd(text, s + 1, isWord) - 1;
  }
  return null;
};

const SYMBOLS = ":\\=><-?*@/;+^|!$.";
const SYMBOL = new Uint8Array(128);
for (const ch of SYMBOLS) SYMBOL[ch.charCodeAt(0)] = 1;
const isSymbol = (c: number) => c < 128 && SYMBOL[c] === 1;
const WORD_OPERATORS = ["is", "mod", "not", "xor"];

/**
 * `[:\\=><\-?*@\/;+^|!$.]+|\b(?:is|mod|not|xor)\b`: at each start the symbols (no word
 * character among them) or a word operator at a run's start.
 */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (isSymbol(c)) return { index: s, length: runEnd(text, s + 1, isSymbol) - s };
    if (!isWord(c)) continue;
    const e = runEnd(text, s + 1, isWord);
    if (!isWord(at(text, s - 1))) {
      // the run is the word: `\b` on both sides
      for (const w of WORD_OPERATORS)
        if (e - s === w.length && text.startsWith(w, s)) return { index: s, length: w.length };
    }
    s = e - 1;
  }
  return null;
};

export const prolog: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true },
  // `\b(?:fx|fy|xf[xy]?|yfx?)\b`
  builtin: { match: words(["fx", "fy", "xfx", "xfy", "xf", "yfx", "yf"]) },
  function: { match: fn },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("(){}[],") },
};

/** The token types `greedyPass` produces (the first two of the grammar). */
const GREEDY_TYPES = 2;

/**
 * The tokens of `comment` and `string` (both greedy) in one left-to-right pass: at each position
 * the match that starts first (they never start at the same position). This is what Prism's
 * passes come to. The comment pass takes the leftmost comments; a string the string pass finds
 * in a gap starts before the next comment and swallows the comments it overlaps, after which the
 * rematch takes the leftmost comments again from the string's end (up to the next comment still
 * standing, which is leftmost from there too); a match that starts inside a token is skipped.
 * Neither pattern has a lookbehind or a `^`, and where a match ends doesn't depend on the tokens,
 * so the leftmost match from a position is the same however Prism got there; and every gap is
 * one text node (a swallowing match's `after` takes the text nodes that follow it), so the later
 * types see the same fragments. Prism's rematches make this quadratic where quotes and closed
 * block comments interleave (docs/languages/prolog.md: 64k characters, Prism 3 to 5 s), and the
 * engine with them; here it is linear. A match is searched again only once the position has
 * passed its start (from any position up to its start, the leftmost match is the same).
 */
function greedyPass(text: string): TokenStream {
  const out: TokenStream = [];
  let q = 0;
  let c: Match | null | undefined;
  let s: Match | null | undefined;
  while (q < text.length) {
    if (c !== null && (c === undefined || c.index < q)) c = comment(text, q);
    if (s !== null && (s === undefined || s.index < q)) s = string(text, q);
    const isComment = c && (!s || c.index < s.index);
    const m = isComment ? c : s;
    if (!m) break;
    if (m.index > q) out.push(text.slice(q, m.index));
    const matched = text.slice(m.index, m.index + m.length);
    out.push(new Token(isComment ? "comment" : "string", matched, undefined, matched));
    q = m.index + m.length;
  }
  if (q < text.length || out.length === 0) out.push(text.slice(q));
  return out;
}

/** The greedy pass, then the engine from `builtin` on, in one tokenize (one text index). */
export function tokenizeProlog(text: string): TokenStream {
  enterTokenize();
  try {
    return tokenizeFrom(text, prolog, greedyPass(text), GREEDY_TYPES);
  } finally {
    leaveTokenize();
  }
}

export const definition: LanguageDefinition = {
  prism: "prolog",
  grammar: prolog,
  tokenize: tokenizeProlog,
};
