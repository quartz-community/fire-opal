// Agda as Obsidian has it: prism-agda.js (no other component changes it, no hook). Token types
// in Obsidian's order: comment, string, punctuation, class-name, function, operator, keyword.
// Only `string` is greedy.
import { at, isLineTerminator, isSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/**
 * `\{-[\s\S]*?(?:-\}|$)|--.*` (no `m`): the leftmost `{-` or `--`. A `{-` runs to the first
 * `-}` after it (`{-}` is not closed by its own `-`), or to the end of the text (`$` without
 * `m`): it always matches. A `--` runs to the end of its line.
 */
const comment: Matcher = (text, from) => {
  const brace = nextOccurrence(text, "{-", from);
  const dash = nextOccurrence(text, "--", from);
  if (brace >= 0 && (dash < 0 || brace < dash)) {
    const close = nextOccurrence(text, "-}", brace + 2);
    return { index: brace, length: (close < 0 ? text.length : close + 2) - brace };
  }
  if (dash < 0) return null;
  return { index: dash, length: nextLineEnd(text, dash + 2) - dash };
};

/**
 * The body of `"(?:\\(?:\r\n|[\s\S])|[^\\\r\n"])*"` from `k` (after the opening quote, or after
 * any whole escape): the position after the closing quote, or -1. A backslash takes `\r\n` or
 * any one character; a bare `\r` or `\n` ends the string unclosed (U+2028 and U+2029 don't).
 * Backtracking changes nothing: a `"` can only end the loop where it isn't escaped.
 */
function stringBodyStep(text: string): (k: number) => number | { done: number } {
  return (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === 0x22) return { done: k + 1 };
    if (c === 0x0a || c === 0x0d) return { done: -1 };
    if (c === 0x5c) {
      if (k + 1 >= text.length) return { done: -1 };
      return text.charCodeAt(k + 1) === 0x0d && at(text, k + 2) === 0x0a ? k + 3 : k + 2;
    }
    return k + 1;
  };
}

/** `"(?:\\(?:\r\n|[\s\S])|[^\\\r\n"])*"` (greedy): from each quote in order. */
const string: Matcher = (text, from) => {
  const handle = memo(text, "agda-string");
  const step = stringBodyStep(text);
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    const end = memoized(handle, q + 1, step);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** The ASCII characters of `[(){}⦃⦄.;@]`. */
const PUNCTUATION = new Uint8Array(128);
for (const ch of "(){}.;@") PUNCTUATION[ch.charCodeAt(0)] = 1;

/** `[(){}⦃⦄.;@]` */
const punctuation: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 128 ? PUNCTUATION[c] : c === 0x2983 || c === 0x2984) return { index: i, length: 1 };
  }
  return null;
};

/**
 * `((?:data|record) +)\S+` (lookbehind): `data` or `record` (no `\b`: `metadata  x` counts) at
 * `from` or later, one or more U+0020 spaces, and the run of non-whitespace after them (another
 * kind of whitespace after the spaces fails: ` +` giving one back leaves `\S+` at a space).
 */
const className: Matcher = (text, from) => {
  // by lookup (with the space they need): a word that doesn't occur costs no scan
  let d = nextOccurrence(text, "data ", from);
  let r = nextOccurrence(text, "record ", from);
  while (d >= 0 || r >= 0) {
    const useData = d >= 0 && (r < 0 || d < r);
    let p = (useData ? d + 4 : r + 6) + 1;
    while (at(text, p) === 0x20) p++;
    if (p < text.length && !isSpace(text.charCodeAt(p))) {
      let e = p + 1;
      while (e < text.length && !isSpace(text.charCodeAt(e))) e++;
      return { index: p, length: e - p };
    }
    if (useData) d = nextOccurrence(text, "data ", d + 1);
    else r = nextOccurrence(text, "record ", r + 1);
  }
  return null;
};

/**
 * `(^[ \t]*)(?!\s)[^:\r\n]+(?=:)` (`m`, lookbehind): at a line start at `from` or later (after
 * `\n`, `\r`, U+2028 or U+2029), spaces and tabs, then a non-whitespace character and the rest
 * up to a `:` before any `\r` or `\n` (U+2028 doesn't stop it). The token ends at that `:`. A
 * line start that fails because no `:` ends its run makes every line start inside that run fail
 * too (they end at the same place): the search continues after it.
 */
const fn: Matcher = (text, from) => {
  let line = from;
  if (!(line === 0 || isLineTerminator(text.charCodeAt(line - 1)))) {
    line = nextLineEnd(text, from) + 1;
  }
  while (line <= text.length) {
    let p = line;
    while (p < text.length && (text.charCodeAt(p) === 0x20 || text.charCodeAt(p) === 0x09)) p++;
    let next = -1;
    if (p < text.length) {
      const c = text.charCodeAt(p);
      if (!isSpace(c) && c !== 0x3a) {
        let q = p + 1;
        for (; q < text.length; q++) {
          const d = text.charCodeAt(q);
          if (d === 0x3a || d === 0x0a || d === 0x0d) break;
        }
        if (q < text.length && text.charCodeAt(q) === 0x3a) return { index: p, length: q - p };
        // every line start before q fails alike
        next = q;
      }
    }
    if (next < 0) next = p;
    if (next >= text.length) return null;
    const c = text.charCodeAt(next);
    line = (c === 0x0a || c === 0x0d ? next : nextLineEnd(text, next)) + 1;
  }
  return null;
};

/** The ASCII characters an operator starts with: `[=|:\\?_]` and the `-` of `->`. */
const OPERATOR = new Uint8Array(128);
for (const ch of "=|:\\?_-") OPERATOR[ch.charCodeAt(0)] = 1;

/** `[=|:∀→λ\\?_]|->` at `i`: the end, or -1. */
function operatorEnd(text: string, i: number): number {
  if (i >= text.length) return -1;
  const c = text.charCodeAt(i);
  if (c === 0x2d) return at(text, i + 1) === 0x3e ? i + 2 : -1;
  return (c < 128 ? OPERATOR[c] : c === 0x2200 || c === 0x2192 || c === 0x03bb) ? i + 1 : -1;
}

/**
 * `(^\s*|\s)(?:[=|:∀→λ\\?_]|->)(?=\s)` (lookbehind, no `m`): at the start of the text, all of its
 * leading whitespace (giving some back leaves the operator at a space); elsewhere one whitespace
 * character before the operator, at `from` or later. Whitespace must follow it. Searched by the
 * operator's character (rarer than whitespace): the lookbehind starts one before it, so the
 * operators in order give the matches in order.
 */
const operator: Matcher = (text, from) => {
  if (from === 0) {
    let p = 0;
    while (p < text.length && isSpace(text.charCodeAt(p))) p++;
    const e = operatorEnd(text, p);
    if (e >= 0 && isSpace(at(text, e))) return { index: p, length: e - p };
  }
  for (let i = from + 1; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 128 ? !OPERATOR[c] : c !== 0x2200 && c !== 0x2192 && c !== 0x03bb) continue;
    if (!isSpace(text.charCodeAt(i - 1))) continue;
    const e = operatorEnd(text, i);
    if (e >= 0 && isSpace(at(text, e))) return { index: i, length: e - i };
  }
  return null;
};

const keyword = words([
  "Set",
  "abstract",
  "constructor",
  "data",
  "eta-equality",
  "field",
  "forall",
  "hiding",
  "import",
  "in",
  "inductive",
  "infix",
  "infixl",
  "infixr",
  "instance",
  "let",
  "macro",
  "module",
  "mutual",
  "no-eta-equality",
  "open",
  "overlap",
  "pattern",
  "postulate",
  "primitive",
  "private",
  "public",
  "quote",
  "quoteContext",
  "quoteGoal",
  "quoteTerm",
  "record",
  "renaming",
  "rewrite",
  "syntax",
  "tactic",
  "unquote",
  "unquoteDecl",
  "unquoteDef",
  "using",
  "variable",
  "where",
  "with",
]);

export const agda: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  punctuation: { match: punctuation },
  "class-name": { match: className },
  function: { match: fn },
  operator: { match: operator },
  keyword: { match: keyword },
};

export const definition: LanguageDefinition = { prism: "agda", grammar: agda };
