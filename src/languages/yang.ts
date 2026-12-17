// YANG as Obsidian has it: prism-yang.js (no other component changes it, no hook). Token types
// in Obsidian's order.
import { isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import type { LanguageDefinition } from "./definition";
import { literal, oneOf, words } from "../core/match";
import { memo, memoized, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";

/** `[a-z_]` with the `i` flag (no `u`: ASCII letters only). */
function isNameStart(c: number): boolean {
  return (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;
}

/** `[\w.-]` */
function isNamePart(c: number): boolean {
  return isWord(c) || c === 0x2e || c === 0x2d;
}

/** The end of the `[\w.-]*` that starts at `i`. */
function nameEnd(text: string, i: number): number {
  while (i < text.length && isNamePart(text.charCodeAt(i))) i++;
  return i;
}

/** `\/\*[\s\S]*?\*\/|\/\/.*`: a block comment (it needs its `*\/`) or a line comment. */
const comment: Matcher = (text, from) => {
  const line = nextOccurrence(text, "//", from);
  // the first `/*` (a later one has a `*\/` after it only if this one has): before the first
  // `//`, or the line comment
  const block = nextOccurrence(text, "/*", from);
  if (block >= 0 && (line < 0 || block < line)) {
    const close = nextBlockClose(text, block + 2);
    if (close >= 0) return { index: block, length: close + 2 - block };
  }
  return line < 0 ? null : { index: line, length: nextLineEnd(text, line + 2) - line };
};

/**
 * The scan of `"(?:[^\\"]|\\.)*"` from `k` (after the opening quote): the end of the string
 * (after its closing quote, > 0), or, without one, -(p + 2) for the position `p` where it
 * failed (a backslash before a line terminator or the end, or the end). Every choice is forced
 * (a backslash is only taken with the character after it), so no backtracking gives another
 * result. Quotes and backslashes are found by lookup: a text without backslashes must not cost
 * a scan to its end for every string. One step per escape, memoized: the result from a step's position doesn't depend on where the scan started, and the escaped `"`
 * a later string search starts from lies on an earlier scan's path (`'\"` repeated: each `'…'`
 * token is followed by a search whose `"` scan would otherwise run to the end again).
 */
function doubleQuoted(text: string, k: number): number {
  return memoized(memo(text, "yang-dq"), k, (at) => {
    const quote = nextOccurrence(text, '"', at);
    const backslash = nextOccurrence(text, "\\", at);
    if (backslash < 0 || (quote >= 0 && quote < backslash))
      return { done: quote >= 0 ? quote + 1 : -(text.length + 2) };
    if (backslash + 1 >= text.length || isLineTerminator(text.charCodeAt(backslash + 1)))
      return { done: -(backslash + 2) };
    return backslash + 2;
  });
}

/** `"(?:[^\\"]|\\.)*"|'[^']*'` (greedy) */
const string: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "'", from);
  while (dq >= 0 || sq >= 0) {
    if (dq >= 0 && (sq < 0 || dq < sq)) {
      const r = doubleQuoted(text, dq + 1);
      if (r > 0) return { index: dq, length: r - dq };
      // every `"` up to where it failed is escaped and on its path: they fail alike
      const failed = -r - 2;
      dq = failed >= text.length ? -1 : nextOccurrence(text, '"', failed + 1);
    } else {
      const close = nextOccurrence(text, "'", sq + 1);
      if (close >= 0) return { index: sq, length: close + 1 - sq };
      // no later `'` closes one either
      sq = -1;
    }
  }
  return null;
};

/** `[{};\r\n]` */
function isKeywordLead(c: number): boolean {
  return c === 0x7b || c === 0x7d || c === 0x3b || c === 0x0d || c === 0x0a;
}

/** `(^|[{};\r\n][ \t]*)[a-z_][\w.-]*` (i flag, lookbehind) */
const keyword: Matcher = (text, from) => {
  if (from === 0 && text.length > 0 && isNameStart(text.charCodeAt(0)))
    return { index: 0, length: nameEnd(text, 1) };
  for (let s = from; s < text.length; s++) {
    if (!isKeywordLead(text.charCodeAt(s))) continue;
    // `[ \t]*` gives back nothing a name could start with
    let k = s + 1;
    while (k < text.length) {
      const c = text.charCodeAt(k);
      if (c !== 0x20 && c !== 0x09) break;
      k++;
    }
    if (k < text.length && isNameStart(text.charCodeAt(k)))
      return { index: k, length: nameEnd(text, k + 1) - k };
    // the spaces hold no lead character
    s = k - 1;
  }
  return null;
};

/**
 * `(\s)[a-z_][\w.-]*(?=:)` (i flag, lookbehind). `[\w.-]*` gives back nothing that is a `:`, so
 * a match ends at a `:` and starts where the name run before it starts (a space is no name
 * character): the colons in order give the matches in order.
 */
const namespace: Matcher = (text, from) => {
  for (let c = text.indexOf(":", from + 2); c >= 0; c = text.indexOf(":", c + 1)) {
    let r = c;
    while (r > from + 1 && isNamePart(text.charCodeAt(r - 1))) r--;
    if (r < c && isNameStart(text.charCodeAt(r)) && isSpace(text.charCodeAt(r - 1)))
      return { index: r, length: c - r };
  }
  return null;
};

export const yang: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  keyword: { match: keyword },
  namespace: { match: namespace },
  boolean: { match: words(["false", "true"]) },
  operator: { match: literal("+") },
  punctuation: { match: oneOf("{};:") },
};

export const definition: LanguageDefinition = { prism: "yang", grammar: yang };
