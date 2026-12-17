// JavaScript stack traces as Obsidian has them: prism-jsstacktrace.js (no other component changes
// it, no hook). Two token types at the top: `error-message` (a line that starts with a
// non-whitespace character) and `stack-frame` (an indented `at …` line), whose text is tokenized
// with not-my-code, filename, function, punctuation, keyword, alias and line-number. No pattern
// is greedy, so there are no rematches: each runs on the fragments the earlier ones left, and
// `^`, `\b` and the lookbehinds see only their fragment.
import {
  at,
  isBoundary,
  isDigit,
  isIdPartLoose,
  isIdStart,
  isLineStart,
  lineEnd,
  isSpace,
  isWord,
  skipSpace,
} from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { located, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

// No pattern is greedy, so each one scans a fragment once from left to right: lines are scanned
// directly (a table of line ends costs a pass of its own, more than these scans, and the scans
// are linear without it).

/** The text whose line terminators were last checked, and whether `\n` is its only one. */
let checked: string | undefined;
let onlyNewlines = false;

/**
 * Whether `\n` is the only line terminator in the text `text` is part of (no `\r`, U+2028 or
 * U+2029): then the native `indexOf` finds line ends.
 */
function newlinesOnly(text: string): boolean {
  const [root] = located(text);
  if (root !== checked) {
    checked = root;
    onlyNewlines = !root.includes("\r") && !root.includes("\u2028") && !root.includes("\u2029");
  }
  return onlyNewlines;
}

/** The end of the `.*` at `i` (`simple`: from {@link newlinesOnly}). */
function endOfLine(text: string, i: number, simple: boolean): number {
  if (!simple) return lineEnd(text, i);
  const e = text.indexOf("\n", i);
  return e < 0 ? text.length : e;
}

/** `^\S.*` (m flag): the first line from `from` on that starts with a non-space. */
const errorMessage: Matcher = (text, from) => {
  const simple = newlinesOnly(text);
  const n = text.length;
  let p = from;
  if (!isLineStart(text, p)) {
    const e = endOfLine(text, p, simple);
    if (e >= n) return null;
    p = e + 1;
  }
  for (;;) {
    if (p < n && !isSpace(text.charCodeAt(p)))
      return { index: p, length: endOfLine(text, p, simple) - p };
    const e = endOfLine(text, p, simple);
    if (e >= n) return null;
    p = e + 1;
  }
};

const isBlank = (c: number) => c === 0x20 || c === 0x09;

/**
 * `(^[ \t]+)at[ \t].*` (m flag): a line indented with spaces and tabs whose text starts with
 * `at` and a space or tab. The run can't give anything back (`a` is no `[ \t]`), so there is one
 * candidate per line, its first `at`: jumps from `at` to `at` and checks the indent backwards.
 */
const stackFrame: Matcher = (text, from) => {
  for (let a = text.indexOf("at", from); a >= 0; a = text.indexOf("at", a + 1)) {
    if (!isBlank(at(text, a + 2))) continue;
    let p = a;
    while (p > from && isBlank(text.charCodeAt(p - 1))) p--;
    if (p < a && isLineStart(text, p))
      return { index: a, length: endOfLine(text, a, newlinesOnly(text)) - a };
  }
  return null;
};

/** not-my-code's markers after a `(` (`node_modules` is the other, `<anonymous>` at the end) */
const IN_PARENS = ["(<anonymous>)", "(<unknown>", "(internal/", "(node.js"];

/**
 * `^at[ \t]+(?!\s)(?:node\.js|<unknown>|.*(?:node_modules|\(<anonymous>\)|\(<unknown>|<anonymous>$|\(internal\/|\(node\.js)).*`
 * (m flag). Every alternative ends with `.*`, so a match is the whole line: only whether one
 * exists depends on the alternatives.
 */
const notMyCode: Matcher = (text, from) => {
  // a stack frame's text is one line: line by line for any other text
  const nextLineStart = (i: number) => {
    const e = lineEnd(text, i);
    return e < text.length ? e + 1 : -1;
  };
  for (let p = isLineStart(text, from) ? from : nextLineStart(from); p >= 0;) {
    if (text.startsWith("at", p) && isBlank(at(text, p + 2))) {
      let q = p + 3;
      while (q < text.length && isBlank(text.charCodeAt(q))) q++;
      const end = lineEnd(text, q);
      // (?!\s) after the run (giving a blank back leaves a blank: \s)
      if (q >= text.length || !isSpace(text.charCodeAt(q))) {
        let found = text.startsWith("node.js", q) || text.startsWith("<unknown>", q);
        for (let i = q; !found && i < end; i++) {
          const c = text.charCodeAt(i);
          if (c === 0x28) {
            for (const n of IN_PARENS)
              if (i + n.length <= end && text.startsWith(n, i)) found = true;
          } else if (c === 0x6e) {
            if (i + 12 <= end && text.startsWith("node_modules", i)) found = true;
          } else if (c === 0x3c) {
            // `<anonymous>$`: at the end of the line
            if (i + 11 === end && text.startsWith("<anonymous>", i)) found = true;
          }
        }
        if (found) return { index: p, length: end - p };
      }
    }
    p = nextLineStart(p);
  }
  return null;
};

/**
 * The end of `[^():]*` from `q`: the next `(`, `)` or `:`, by lookup (the run doesn't depend on
 * where it starts, and one line of a stack frame can be long).
 */
function nameRunEnd(text: string, q: number): number {
  let end = text.length;
  for (const c of ["(", ")", ":"]) {
    const i = nextOccurrence(text, c, q);
    if (i >= 0 && i < end) end = i;
  }
  return end;
}

const isAsciiLetter = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);

/** `(?:[a-zA-Z]:)?[^():]+(?=:)` at `q`: the end, or -1. */
function filenameEnd(text: string, q: number): number {
  if (isAsciiLetter(at(text, q)) && at(text, q + 1) === 0x3a) {
    const e = nameRunEnd(text, q + 2);
    if (e > q + 2 && at(text, e) === 0x3a) return e;
    // without the drive: the letter alone, before its `:`
    return q + 1;
  }
  const e = nameRunEnd(text, q);
  return e > q && at(text, e) === 0x3a ? e : -1;
}

/**
 * `\bat\s+(?!\s)` at `s`: where what follows starts, or -1. `\s+` takes every space (giving one
 * back leaves a space for `(?!\s)`).
 */
function afterAt(text: string, s: number): number {
  if (!text.startsWith("at", s) || isWord(at(text, s - 1))) return -1;
  const q = skipSpace(text, s + 2);
  return q > s + 2 ? q : -1;
}

/** `(\bat\s+(?!\s)|\()(?:[a-zA-Z]:)?[^():]+(?=:)` */
const filename: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    let q = -1;
    if (c === 0x61) q = afterAt(text, s);
    else if (c === 0x28) q = s + 1;
    if (q < 0) continue;
    const e = filenameEnd(text, q);
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

/** `(?!\s)[_$a-zA-Z\xA0-￿<]` */
const isFunctionStart = (c: number) => c === 0x3c || (c >= 0 && isIdStart(c));
/** `[.$\w\xA0-￿<>]` (spaces from U+00A0 on included) */
const isFunctionPart = (c: number) => c === 0x2e || c === 0x3c || c === 0x3e || isIdPartLoose(c);

/** `(\bat\s+(?:new\s+)?)(?!\s)[_$a-zA-Z\xA0-￿<][.$\w\xA0-￿<>]*` */
const functionName: Matcher = (text, from) => {
  const nameAt = (q: number): Match | null => {
    if (!isFunctionStart(at(text, q))) return null;
    let e = q + 1;
    while (e < text.length && isFunctionPart(text.charCodeAt(e))) e++;
    return { index: q, length: e - q };
  };
  for (let s = text.indexOf("at", from); s >= 0; s = text.indexOf("at", s + 1)) {
    const q = afterAt(text, s);
    if (q < 0) continue;
    if (text.startsWith("new", q)) {
      const q2 = skipSpace(text, q + 3);
      const m = q2 > q + 3 ? nameAt(q2) : null;
      if (m) return m;
    }
    // without `new\s+` (its `n` is a name's start)
    const m = nameAt(q);
    if (m) return m;
  }
  return null;
};

/** `\[(?:as\s+)?(?!\s)[_$a-zA-Z\xA0-￿][$\w\xA0-￿]*\]` */
const alias: Matcher = (text, from) => {
  const closeAt = (q: number): number => {
    if (!isIdStart(at(text, q))) return -1;
    let e = q + 1;
    while (e < text.length && isIdPartLoose(text.charCodeAt(e))) e++;
    return at(text, e) === 0x5d ? e + 1 : -1;
  };
  for (let s = text.indexOf("[", from); s >= 0; s = text.indexOf("[", s + 1)) {
    if (text.startsWith("as", s + 1)) {
      const q = skipSpace(text, s + 3);
      const e = q > s + 3 ? closeAt(q) : -1;
      if (e >= 0) return { index: s, length: e - s };
    }
    const e = closeAt(s + 1);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `:\d+(?::\d+)?\b`. Without a `\b` after the column, the line alone matches (the `:` before the
 * column is a boundary); without one after the line, nothing (the digits can't give back to one).
 */
const lineNumber: Matcher = (text, from) => {
  for (let s = text.indexOf(":", from); s >= 0; s = text.indexOf(":", s + 1)) {
    const e = digitsEnd(text, s + 1);
    if (e === s + 1) continue;
    if (at(text, e) === 0x3a && isDigit(at(text, e + 1))) {
      const e2 = digitsEnd(text, e + 1);
      return { index: s, length: (isWord(at(text, e2)) ? e : e2) - s };
    }
    if (isBoundary(text, e)) return { index: s, length: e - s };
  }
  return null;
};

export const jsstacktrace: Grammar = {
  "error-message": { match: errorMessage, alias: "string" },
  "stack-frame": {
    match: stackFrame,
    inside: {
      "not-my-code": { match: notMyCode, alias: "comment" },
      filename: { match: filename, alias: "url" },
      function: { match: functionName, inside: { punctuation: { match: oneOf(".") } } },
      punctuation: { match: oneOf("()") },
      keyword: { match: words(["at", "new"]) },
      alias: { match: alias, alias: "variable" },
      "line-number": {
        match: lineNumber,
        alias: "number",
        inside: { punctuation: { match: oneOf(":") } },
      },
    },
  },
};

export const definition: LanguageDefinition = { prism: "jsstacktrace", grammar: jsstacktrace };
