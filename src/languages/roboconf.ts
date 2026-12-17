// Roboconf as Obsidian has it: prism-roboconf.js (no other component changes it, no hook). Token
// types in Obsidian's order. None of the patterns is greedy, so there are no rematches: each
// pattern runs on each fragment the earlier ones left, from its start.
//
// Hand-written classes besides `\w`, `\s` and `.`: blanks `[ \t]` (no \v, \f or U+00A0), names
// `[\w-]` (`component`, the keyword's lookahead) and `[\w.-]` (`property`), and `[^,;]` (`value`,
// which crosses line breaks). `^` in `keyword` has no `m` flag: it holds only at the fragment's
// start, so only with `from` 0.
import { isBoundary, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const HYPHEN = 0x2d;
const DOT = 0x2e;
const COLON = 0x3a;
const OPEN = 0x7b; // {
const COMMA = 0x2c;
const SEMICOLON = 0x3b;

/** `[ \t]` */
const isBlank = (c: number) => c === 0x20 || c === 0x09;
/** `[\w-]` */
const isName = (c: number) => isWord(c) || c === HYPHEN;
/** `[\w.-]` */
const isPropertyName = (c: number) => isWord(c) || c === HYPHEN || c === DOT;

/** The end of the `[ \t]*` that starts at `i`. */
function skipBlank(text: string, i: number): number {
  while (i < text.length && isBlank(text.charCodeAt(i))) i++;
  return i;
}

/** `#.*`: the first `#`, to the end of its line. */
const comment: Matcher = (text, from) => {
  const q = nextOccurrence(text, "#", from);
  if (q < 0) return null;
  return { index: q, length: nextLineEnd(text, q + 1) - q };
};

/**
 * `(?=[ \t]+[\w-]+[ \t]*\{)` at `p`. Giving characters back never helps: a blank given back by
 * `[ \t]+` is no `[\w-]`, and a `[\w-]` given back by `[\w-]+` is neither a blank nor `{`.
 */
function blockFollows(text: string, p: number): boolean {
  const q = skipBlank(text, p);
  if (q === p) return false;
  let r = q;
  while (r < text.length && isName(text.charCodeAt(r))) r++;
  if (r === q) return false;
  const s = skipBlank(text, r);
  return s < text.length && text.charCodeAt(s) === OPEN;
}

/**
 * `(?:external|import)\b|(?:facet|instance of)(?=[ \t]+[\w-]+[ \t]*\{)` at `k`: the keyword's
 * length, or -1. The alternatives start with different letters, so at most one can match.
 */
function keywordAt(text: string, k: number): number {
  switch (text.charCodeAt(k)) {
    case 0x65: // e
      return text.startsWith("external", k) && isBoundary(text, k + 8) ? 8 : -1;
    case 0x69: // i
      if (text.startsWith("import", k) && isBoundary(text, k + 6)) return 6;
      return text.startsWith("instance of", k) && blockFollows(text, k + 11) ? 11 : -1;
    case 0x66: // f
      return text.startsWith("facet", k) && blockFollows(text, k + 5) ? 5 : -1;
    default:
      return -1;
  }
}

/**
 * `(^|\s)(?:…)`, lookbehind. The regex's start `i` goes from `from` on: at 0 (and only with
 * `from` 0: no `m` flag) `^` is tried first, the keyword at 0, then `\s` at 0 and the keyword at
 * 1; at any other start the keyword follows a `\s` at `i`.
 */
const keyword: Matcher = (text, from) => {
  const n = text.length;
  if (from === 0) {
    const len = keywordAt(text, 0);
    if (len >= 0) return { index: 0, length: len };
  }
  for (let i = from; i < n - 1; i++) {
    if (!isSpace(text.charCodeAt(i))) continue;
    const len = keywordAt(text, i + 1);
    if (len >= 0) return { index: i + 1, length: len };
  }
  return null;
};

/**
 * `[run]+(?=[ \t]*X)`: the leftmost start of a run of `isRun` characters followed by blanks and
 * `close`. The run is the longest from its start (a shorter one leaves a run character before
 * the lookahead, which is neither a blank nor `close`), so every start inside one run ends at
 * the same place: when the first fails, the run's other starts fail too.
 */
function runBefore(isRun: (c: number) => boolean, close: number): Matcher {
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      if (!isRun(text.charCodeAt(i))) continue;
      let r = i + 1;
      while (r < n && isRun(text.charCodeAt(r))) r++;
      const s = skipBlank(text, r);
      if (s < n && text.charCodeAt(s) === close) return { index: i, length: r - i };
      i = r; // text[r] is no run character
    }
    return null;
  };
}

/** `[\w-]+(?=[ \t]*\{)` */
const component = runBefore(isName, OPEN);

/** `[\w.-]+(?=[ \t]*:)` */
const property = runBefore(isPropertyName, COLON);

/**
 * `(=[ \t]*(?![ \t]))[^,;]+`, lookbehind. At each `=`: the blanks after it all go to the
 * lookbehind (giving one back makes `(?![ \t])` fail), then the longest run of `[^,;]` (line
 * terminators included), at least one character. A `=` followed by blanks and then `,`, `;` or
 * the end fails, and the next `=` is tried.
 */
const value: Matcher = (text, from) => {
  const n = text.length;
  for (let q = text.indexOf("=", from); q >= 0; q = text.indexOf("=", q + 1)) {
    const s = skipBlank(text, q + 1);
    let r = s;
    while (r < n) {
      const c = text.charCodeAt(r);
      if (c === COMMA || c === SEMICOLON) break;
      r++;
    }
    if (r > s) return { index: s, length: r - s };
  }
  return null;
};

/** `\(optional\)` */
const optional: Matcher = (text, from) => {
  const i = text.indexOf("(optional)", from);
  return i < 0 ? null : { index: i, length: 10 };
};

/** `(\.)\*`, lookbehind: the `*` of a `.*` whose `.` is at `from` or later. */
const wildcard: Matcher = (text, from) => {
  const i = text.indexOf(".*", from);
  return i < 0 ? null : { index: i + 1, length: 1 };
};

export const roboconf: Grammar = {
  comment: { match: comment },
  keyword: { match: keyword },
  component: { match: component, alias: "variable" },
  property: { match: property },
  value: { match: value, alias: "attr-value" },
  optional: { match: optional, alias: "builtin" },
  wildcard: { match: wildcard, alias: "operator" },
  punctuation: { match: oneOf("{},.;:=") },
};

export const definition: LanguageDefinition = { prism: "roboconf", grammar: roboconf };
