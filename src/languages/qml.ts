// QML as Obsidian has it: prism-qml.js (no other component changes it, no hook). Token types in
// Prism's order: `comment` (greedy), `javascript-function` (greedy, JavaScript inside),
// `class-name`, `property` (two patterns, the second with its own `inside`),
// `javascript-expression` (greedy, JavaScript inside), `string` (greedy), `keyword`,
// `punctuation`.
//
// Both JavaScript patterns are built from prism-qml.js's `jsExpr`: one JavaScript "item" (a
// character other than `\ ( ) [ ] { } " ' /`, a string, a `/` that starts no comment, a comment,
// a bracketed group of items, an escape), with groups nested four deep (the innermost group
// empty). At each position at most one alternative applies and a loop of items can only stop
// before a character no item starts with, so a group's end is a function of where its body
// starts: the scans are memoized on the text, one memo per nesting level.
import {
  at,
  isIdPart,
  isIdStart,
  isLineStart,
  isLineTerminator,
  isSpace,
  isWord,
  skipSpace,
} from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { javascript } from "./javascript";

const BACKSLASH = 0x5c;
const DQ = 0x22;
const SQ = 0x27;
const SLASH = 0x2f;
const STAR = 0x2a;

/** `[ \t]` */
const isBlank = (c: number) => c === 0x20 || c === 0x09;

/** The end of the `[ \t]*` that starts at `i`. */
function skipBlank(text: string, i: number): number {
  while (i < text.length && isBlank(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the `\w*` that starts at `i`. */
function wordsEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `(?!\d)\w+(?:\.\w+)*` at `i`: the end, or -1 (greedy; nothing after it can use less). */
function dottedNameEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c < 0 || !isWord(c) || (c >= 0x30 && c <= 0x39)) return -1;
  let e = wordsEnd(text, i + 1);
  while (at(text, e) === 0x2e && isWord(at(text, e + 1))) e = wordsEnd(text, e + 2);
  return e;
}

/**
 * `"(?:\\.|[^\\"\r\n])*"` (or with `'`) at `i`, a quote: the end, or -1. `\` escapes anything but
 * a line terminator (`.`), and the body stops at `\r`, `\n` (not U+2028/U+2029) and an escape
 * that can't be one.
 */
function stringEnd(text: string, i: number): number {
  const q = text.charCodeAt(i);
  return memoized(memo(text, q === DQ ? "qml-string-dq" : "qml-string-sq"), i + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === BACKSLASH) {
      const n = at(text, k + 1);
      return n < 0 || isLineTerminator(n) ? { done: -1 } : k + 2;
    }
    if (c === q) return { done: k + 1 };
    return c === 0x0a || c === 0x0d ? { done: -1 } : k + 1;
  });
}

/** The closing bracket for an opening one. */
function closer(c: number): number {
  return c === 0x28 ? 0x29 : c === 0x5b ? 0x5d : 0x7d;
}

/**
 * One item of `jsExpr` nested `level` deep (level 4: prism-qml.js's `jsExpr`; level 0 matches
 * nothing) at `k`: its end, or -1.
 */
function itemEnd(text: string, k: number, level: number): number {
  if (k >= text.length) return -1;
  const c = text.charCodeAt(k);
  switch (c) {
    case DQ:
    case SQ:
      return stringEnd(text, k);
    case SLASH: {
      const n = at(text, k + 1);
      // `\/\/.*(?!.)`: to the end of the line
      if (n === SLASH) return nextLineEnd(text, k + 2);
      // `\/\*(?:[^*]|\*(?!\/))*\*\/`: to the first `*/`
      if (n === STAR) {
        const close = nextBlockClose(text, k + 2);
        return close < 0 ? -1 : close + 2;
      }
      return k + 1;
    }
    case BACKSLASH:
      return k + 1 < text.length ? k + 2 : -1;
    case 0x28:
    case 0x5b:
    case 0x7b: {
      const stop = loopEnd(text, k + 1, level - 1);
      return at(text, stop) === closer(c) ? stop + 1 : -1;
    }
    case 0x29:
    case 0x5d:
    case 0x7d:
      return -1;
    default:
      return k + 1;
  }
}

/** `jsExpr*` nested `level` deep from `k`: where the loop stops (before the item that fails). */
function loopEnd(text: string, k: number, level: number): number {
  if (level === 0) return k;
  return memoized(memo(text, `qml-items-${level}`), k, (p) => {
    const e = itemEnd(text, p, level);
    return e < 0 ? { done: p } : e;
  });
}

/** `(?:(?!$|[;}])jsExpr)*` (m flag) from `k`: where the loop stops. */
function expressionEnd(text: string, k: number): number {
  return memoized(memo(text, "qml-expression"), k, (p) => {
    if (p >= text.length) return { done: p };
    const c = text.charCodeAt(p);
    if (isLineTerminator(c) || c === 0x3b || c === 0x7d) return { done: p };
    const e = itemEnd(text, p, 4);
    return e < 0 ? { done: p } : e;
  });
}

// ---------------------------------------------------------------------------------- patterns

/** `\/\/.*|\/\*[\s\S]*?\*\/` */
const comment: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "/", from); s >= 0; s = nextOccurrence(text, "/", s + 1)) {
    const n = at(text, s + 1);
    if (n === SLASH) return { index: s, length: nextLineEnd(text, s + 2) - s };
    if (n === STAR) {
      const close = nextBlockClose(text, s + 2);
      if (close >= 0) return { index: s, length: close + 2 - s };
    }
  }
  return null;
};

/**
 * The start of the lookbehind `(?:^|[X])[ \t]*` (m flag) that ends at `s`, at `from` or later, or
 * -1: the character before the blanks if `allowed` takes it (that start comes first), else the
 * blanks' start if a line starts there.
 */
function lookbehindStart(
  text: string,
  s: number,
  from: number,
  allowed: (c: number) => boolean,
): number {
  let b = s;
  while (b > 0 && isBlank(text.charCodeAt(b - 1))) b--;
  if (b > 0 && allowed(text.charCodeAt(b - 1))) return b - 1 >= from ? b - 1 : -1;
  return isLineStart(text, b) && b >= from ? b : -1;
}

const isSemicolon = (c: number) => c === 0x3b;
const isColonOrSemicolon = (c: number) => c === 0x3a || c === 0x3b;
const isSemicolonOrBrace = (c: number) => c === 0x3b || c === 0x7b;

/**
 * `((?:^|;)[ \t]*)function\s+(?!\s)[_$a-zA-Z\xA0-￿](?:(?!\s)[$\w\xA0-￿])*\s*\(<js>*\)\s*\{<js>*\}`
 * (m flag) at the `function` at `s`: the end, or -1.
 */
function functionEnd(text: string, s: number): number {
  let k = s + 8;
  const ws = skipSpace(text, k);
  if (ws === k) return -1;
  k = ws;
  // the name: greedy, and nothing after it can use less
  if (!isIdStart(at(text, k))) return -1;
  for (k++; k < text.length && isIdPart(text.charCodeAt(k)); k++);
  k = skipSpace(text, k);
  if (at(text, k) !== 0x28) return -1;
  k = loopEnd(text, k + 1, 4);
  if (at(text, k) !== 0x29) return -1;
  k = skipSpace(text, k + 1);
  if (at(text, k) !== 0x7b) return -1;
  k = loopEnd(text, k + 1, 4);
  return at(text, k) === 0x7d ? k + 1 : -1;
}

const javascriptFunction: Matcher = (text, from) => {
  for (
    let s = nextOccurrence(text, "function", from);
    s >= 0;
    s = nextOccurrence(text, "function", s + 1)
  ) {
    if (lookbehindStart(text, s, from, isSemicolon) < 0) continue;
    const end = functionEnd(text, s);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/**
 * A word run `(?!\d)\w+…` after the lookbehind `(?:^|[X])[ \t]*` (m flag): for each run in order
 * (a run can only start where the lookbehind ends, after a blank, `X` or a line start), `rest`
 * gives the match's end or -1.
 */
function afterLineStart(
  allowed: (c: number) => boolean,
  rest: (text: string, s: number) => number,
): Matcher {
  return (text, from) => {
    for (let s = from; s < text.length; s++) {
      const c = text.charCodeAt(s);
      if (!isWord(c)) continue;
      if (
        !(s > 0 && isWord(text.charCodeAt(s - 1))) &&
        lookbehindStart(text, s, from, allowed) >= 0
      ) {
        const end = rest(text, s);
        if (end >= 0) return { index: s, length: end - s };
      }
      s = wordsEnd(text, s) - 1;
    }
    return null;
  };
}

/** `(?!\d)\w+(?=[ \t]*\{|[ \t]+on\b)` at `s` */
const className = afterLineStart(isColonOrSemicolon, (text, s) => {
  const c = text.charCodeAt(s);
  if (c >= 0x30 && c <= 0x39) return -1;
  const e = wordsEnd(text, s);
  const k = skipBlank(text, e);
  if (at(text, k) === 0x7b) return e;
  if (k > e && text.startsWith("on", k) && !isWord(at(text, k + 2))) return e;
  return -1;
});

/** `(?=[ \t]*:)` at `e` */
const colonFollows = (text: string, e: number) => at(text, skipBlank(text, e)) === 0x3a;

/** `(?!\d)\w+(?:\.\w+)*(?=[ \t]*:)` at `s` */
const property = afterLineStart(isSemicolonOrBrace, (text, s) => {
  const e = dottedNameEnd(text, s);
  return e >= 0 && colonFollows(text, e) ? e : -1;
});

/** `property[ \t]+(?!\d)\w+(?:\.\w+)*[ \t]+(?!\d)\w+(?:\.\w+)*(?=[ \t]*:)` at `s` */
const propertyDeclaration = afterLineStart(isSemicolonOrBrace, (text, s) => {
  if (!text.startsWith("property", s)) return -1;
  let k = skipBlank(text, s + 8);
  if (k === s + 8) return -1;
  const e1 = dottedNameEnd(text, k);
  if (e1 < 0) return -1;
  k = skipBlank(text, e1);
  if (k === e1) return -1;
  const e2 = dottedNameEnd(text, k);
  return e2 >= 0 && colonFollows(text, e2) ? e2 : -1;
});

/** `^property` (no m flag) */
const propertyKeyword: Matcher = (text, from) =>
  from === 0 && text.startsWith("property") ? { index: 0, length: 8 } : null;

/** `\w+(?:\.\w+)*` */
const dottedName: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    let e = wordsEnd(text, s + 1);
    while (at(text, e) === 0x2e && isWord(at(text, e + 1))) e = wordsEnd(text, e + 2);
    return { index: s, length: e - s };
  }
  return null;
};

/** `(:[ \t]*)(?![\s;}[])(?:(?!$|[;}])<js>)+` (m flag) */
const javascriptExpression: Matcher = (text, from) => {
  for (let p = nextOccurrence(text, ":", from); p >= 0; p = nextOccurrence(text, ":", p + 1)) {
    const q = skipBlank(text, p + 1);
    const c = at(text, q);
    if (c < 0 || isSpace(c) || c === 0x3b || c === 0x7d || c === 0x5b) continue;
    const end = expressionEnd(text, q);
    if (end > q) return { index: q, length: end - q };
  }
  return null;
};

/** `"(?:\\.|[^\\"\r\n])*"` */
const string: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, '"', from); s >= 0; s = nextOccurrence(text, '"', s + 1)) {
    const end = stringEnd(text, s);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

const propertyInside: Grammar = {
  keyword: { match: propertyKeyword },
  property: { match: dottedName },
};

export const qml: Grammar = {
  comment: { match: comment, greedy: true },
  "javascript-function": {
    match: javascriptFunction,
    greedy: true,
    alias: "language-javascript",
    inside: javascript,
  },
  "class-name": { match: className },
  property: [{ match: property }, { match: propertyDeclaration, inside: propertyInside }],
  "javascript-expression": {
    match: javascriptExpression,
    greedy: true,
    alias: "language-javascript",
    inside: javascript,
  },
  string: { match: string, greedy: true },
  keyword: { match: words(["as", "import", "on"]) },
  punctuation: { match: oneOf("{}[]:;,") },
};

export const definition: LanguageDefinition = { prism: "qml", grammar: qml };
