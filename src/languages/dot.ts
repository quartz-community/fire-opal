// DOT (Graphviz) as Obsidian has it: prism-dot.js (`dot`, `gv`; no other component changes it, no
// hook). Token types in Obsidian's order. An HTML-like ID (`<…>`) has markup inside: markup is
// loaded before dot in Obsidian's order, so prism-dot.js's `inside: Prism.languages.markup` is
// markup's grammar.
import { isDigit, isLineStart, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, memoized, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { markup } from "./markup";

const DQ = 0x22;
const SQ = 0x27;
const LT = 0x3c;
const GT = 0x3e;
const BACKSLASH = 0x5c;
const MINUS = 0x2d;
const DOT = 0x2e;
const EQUALS = 0x3d;
const COLON = 0x3a;

/** `[ \t\r\n]` */
function isBlank(c: number): boolean {
  return c === 0x20 || c === 0x09 || c === 0x0d || c === 0x0a;
}

/** `[\w\x80-￿]`: a character of an identifier. */
function isIdPart(c: number): boolean {
  return c >= 0x80 || isWord(c);
}

/** `[a-zA-Z_\x80-￿]`: an identifier's first character. */
function isIdStart(c: number): boolean {
  return c >= 0x80 || c === 0x5f || (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
}

/** The end of the `[ \t\r\n]*` that starts at `i`. */
function skipBlank(text: string, i: number): number {
  while (i < text.length && isBlank(text.charCodeAt(i))) i++;
  return i;
}

/** A scan's result `d` (-1: no match) as `memoized`'s `done`. */
const done = (d: number) => ({ done: d });

/**
 * `"[^"\\]*(?:\\[\s\S][^"\\]*)*"` with its opening quote at `i`: the end, or -1. A backslash
 * always takes the next character (the loops can't take a backslash otherwise), so the string
 * ends at the first quote no backslash takes; a backslash at the end leaves no match. Where the
 * scan from a position ends doesn't depend on where it started: memoized.
 */
function stringEnd(text: string, i: number): number {
  return memoized(memo(text, "dot-string"), i + 1, (k) => {
    if (k >= text.length) return done(-1);
    const c = text.charCodeAt(k);
    if (c === DQ) return done(k + 1);
    if (c !== BACKSLASH) return k + 1;
    return k + 1 < text.length ? k + 2 : done(-1);
  });
}

/**
 * `(?!<!--)<(?:[^<>"']|"[^"]*"|'[^']*')+>` at `k` (a `<`): the end, or -1. The loop's items never
 * start with `>`, so giving any back leaves no `>` to close on: the loop runs as far as it can,
 * and a quote without its closing quote stops it (on the quote, which is no `>`).
 */
function tagEnd(text: string, k: number): number {
  let m = k + 1;
  for (;;) {
    if (m >= text.length) return -1;
    const c = text.charCodeAt(m);
    if (c === DQ || c === SQ) {
      const close = nextOccurrence(text, c === DQ ? '"' : "'", m + 1);
      if (close < 0) return -1;
      m = close + 1;
    } else if (c === GT) return m > k + 1 ? m + 1 : -1;
    else if (c === LT) return -1;
    else m++;
  }
}

/**
 * `<(?:[^<>]|(?!<!--)<…>|<!--(?:[^-]|-(?!->))*-->)*>` with its `<` at `i`: the end, or -1. At
 * each position at most one of the three items applies (a `<` starts a comment or a tag, never
 * both) and each has one way to match, and none starts with `>`: the loop runs as far as it can
 * and needs a `>` there. A comment ends at the first `-->` after its `<!--`. Memoized on the
 * loop's positions (the result doesn't depend on where the ID started).
 */
function htmlEnd(text: string, i: number): number {
  return memoized(memo(text, "dot-html"), i + 1, (k) => {
    if (k >= text.length) return done(-1);
    const c = text.charCodeAt(k);
    if (c === GT) return done(k + 1);
    if (c !== LT) return k + 1;
    if (text.startsWith("<!--", k)) {
      const close = nextOccurrence(text, "-->", k + 4);
      return close < 0 ? done(-1) : close + 3;
    }
    const end = tagEnd(text, k);
    return end < 0 ? done(-1) : end;
  });
}

/** The end of the `\d+` at `i` (`i` itself if none). */
function digits(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * prism-dot.js's `<ID>` at `i`: an identifier, a number, a quoted string or an HTML-like string.
 * Their first characters differ, and each takes the longest it can (no pattern around an ID
 * makes one give back: what follows a shorter one is never what a lookahead wants). The end,
 * or -1.
 */
function idEnd(text: string, i: number): number {
  if (i >= text.length) return -1;
  const c = text.charCodeAt(i);
  if (isIdStart(c)) {
    let k = i + 1;
    while (k < text.length && isIdPart(text.charCodeAt(k))) k++;
    return k;
  }
  if (c === DQ) return stringEnd(text, i);
  if (c === LT) return htmlEnd(text, i);
  // -?(?:\.\d+|\d+(?:\.\d*)?)
  let k = c === MINUS ? i + 1 : i;
  if (k >= text.length) return -1;
  const d = text.charCodeAt(k);
  if (d === DOT) {
    const e = digits(text, k + 1);
    return e > k + 1 ? e : -1;
  }
  if (!isDigit(d)) return -1;
  k = digits(text, k + 1);
  return k < text.length && text.charCodeAt(k) === DOT ? digits(text, k + 1) : k;
}

/** An ASCII letter in lower case (`i` without `u` folds only ASCII letters). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** Whether `text` from `i` to `end` is `word` (lower case), ignoring ASCII case. */
function isWordI(text: string, i: number, end: number, word: string): boolean {
  if (end - i !== word.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

/** The end of the `\w` run at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/**
 * Calls `at(start, end)` for each `\w` run from `from` on (a run that starts before `from` is
 * cut: `\b` holds at neither side of `from` inside it, so only its whole runs count), until it
 * returns a match.
 */
function eachWord<T>(
  text: string,
  from: number,
  at: (start: number, end: number) => T | null,
): T | null {
  let i = from;
  // inside a word: its start is before `from`
  if (i > 0 && i < text.length && isWord(text.charCodeAt(i - 1))) i = wordEnd(text, i);
  while (i < text.length) {
    if (!isWord(text.charCodeAt(i))) {
      i++;
      continue;
    }
    const end = wordEnd(text, i);
    const m = at(i, end);
    if (m) return m;
    i = end;
  }
  return null;
}

/** `\/\/.*|\/\*[\s\S]*?\*\/|^#.*` (m flag) */
const comment: Matcher = (text, from) => {
  let line = nextOccurrence(text, "//", from);
  // a block comment needs a `*/` after its `/*`: once one has none, no later one has
  let block = nextOccurrence(text, "/*", from);
  let hash = nextOccurrence(text, "#", from);
  while (line >= 0 || block >= 0 || hash >= 0) {
    const p = Math.min(
      line < 0 ? Infinity : line,
      block < 0 ? Infinity : block,
      hash < 0 ? Infinity : hash,
    );
    if (p === line) return { index: p, length: nextLineEnd(text, p + 2) - p };
    if (p === block) {
      const close = nextBlockClose(text, p + 2);
      if (close >= 0) return { index: p, length: close + 2 - p };
      block = -1;
      continue;
    }
    if (isLineStart(text, p)) return { index: p, length: nextLineEnd(text, p + 1) - p };
    hash = nextOccurrence(text, "#", p + 1);
  }
  return null;
};

const GRAPH_WORDS = ["digraph", "graph", "subgraph"];

/** `(\b(?:digraph|graph|subgraph)[ \t\r\n]+)<ID>` (i flag) */
const graphName: Matcher = (text, from) =>
  eachWord(text, from, (start, end) => {
    if (!GRAPH_WORDS.some((w) => isWordI(text, start, end, w))) return null;
    const s = skipBlank(text, end);
    if (s === end) return null;
    const e = idEnd(text, s);
    return e < 0 ? null : { index: s, length: e - s };
  });

/** `(=[ \t\r\n]*)<ID>` */
const attrValue: Matcher = (text, from) => {
  for (let p = nextOccurrence(text, "=", from); p >= 0; p = nextOccurrence(text, "=", p + 1)) {
    const s = skipBlank(text, p + 1);
    const e = idEnd(text, s);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

/** `[\[;, \t\r\n]` */
function isNameBefore(c: number): boolean {
  return c === 0x5b || c === 0x3b || c === 0x2c || isBlank(c);
}

/** `([\[;, \t\r\n])<ID>(?=[ \t\r\n]*=)` */
const attrName: Matcher = (text, from) => {
  for (let p = from; p + 1 < text.length; p++) {
    if (!isNameBefore(text.charCodeAt(p))) continue;
    const e = idEnd(text, p + 1);
    if (e < 0) continue;
    const q = skipBlank(text, e);
    if (q < text.length && text.charCodeAt(q) === EQUALS)
      return { index: p + 1, length: e - p - 1 };
  }
  return null;
};

const KEYWORDS = ["digraph", "edge", "graph", "node", "strict", "subgraph"];

/** `\b(?:digraph|edge|graph|node|strict|subgraph)\b` (i flag) */
const keyword: Matcher = (text, from) =>
  eachWord(text, from, (start, end) =>
    end - start >= 4 && end - start <= 8 && KEYWORDS.some((w) => isWordI(text, start, end, w))
      ? { index: start, length: end - start }
      : null,
  );

/** `(:[ \t\r\n]*)(?:[ewc_]|[ns][ew]?)(?![\w\x80-￿])` */
const compassPoint: Matcher = (text, from) => {
  for (let p = text.indexOf(":", from); p >= 0; p = text.indexOf(":", p + 1)) {
    const s = skipBlank(text, p + 1);
    if (s >= text.length) return null;
    const c = text.charCodeAt(s);
    let e: number;
    if (c === 0x65 || c === 0x77 || c === 0x63 || c === 0x5f) e = s + 1;
    else if (c === 0x6e || c === 0x73) {
      const d = s + 1 < text.length ? text.charCodeAt(s + 1) : -1;
      // `[ew]?` taken or not, an `e` or `w` after it is an identifier character
      e = d === 0x65 || d === 0x77 ? s + 2 : s + 1;
    } else continue;
    if (e < text.length && isIdPart(text.charCodeAt(e))) continue;
    return { index: s, length: e - s };
  }
  return null;
};

/** `[^-.\w\x80-￿\\]` */
function isNodeBefore(c: number): boolean {
  return c !== MINUS && c !== DOT && c !== BACKSLASH && !isIdPart(c);
}

/** `(^|[^-.\w\x80-￿\\])<ID>` (no m flag: `^` is the start of the text) */
const node: Matcher = (text, from) => {
  if (from === 0) {
    const e = idEnd(text, 0);
    if (e >= 0) return { index: 0, length: e };
  }
  for (let s = from + 1; s < text.length; s++) {
    if (!isNodeBefore(text.charCodeAt(s - 1))) continue;
    const e = idEnd(text, s);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

/** `[=:]|-[->]` */
const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === EQUALS || c === COLON) return { index: i, length: 1 };
    if (c === MINUS && i + 1 < text.length) {
      const d = text.charCodeAt(i + 1);
      if (d === MINUS || d === GT) return { index: i, length: 2 };
    }
  }
  return null;
};

/** `(^<)[\s\S]+(?=>$)`: an HTML-like ID's text between its `<` and its last `>`. */
const markupInID: Matcher = (text, from) =>
  from === 0 &&
  text.length >= 3 &&
  text.charCodeAt(0) === LT &&
  text.charCodeAt(text.length - 1) === GT
    ? { index: 1, length: text.length - 2 }
    : null;

const idInside: Grammar = {
  markup: {
    match: markupInID,
    alias: ["language-markup", "language-html", "language-xml"],
    inside: markup,
  },
};

export const dot: Grammar = {
  comment: { match: comment, greedy: true },
  "graph-name": { match: graphName, greedy: true, alias: "class-name", inside: idInside },
  "attr-value": { match: attrValue, greedy: true, inside: idInside },
  "attr-name": { match: attrName, greedy: true, inside: idInside },
  keyword: { match: keyword },
  "compass-point": { match: compassPoint, alias: "builtin" },
  node: { match: node, greedy: true, inside: idInside },
  operator: { match: operator },
  punctuation: { match: oneOf("[]{};,") },
};

export const definition: LanguageDefinition = { prism: "dot", grammar: dot };
