// Java stack traces as Obsidian has them: prism-javastacktrace.js (no other component changes it,
// no hook). Token types in Obsidian's order. No pattern is greedy, so there are no rematches:
// every pattern runs once over each fragment.
//
// The three outer patterns are anchored with `^` and the `m` flag behind a `([\t ]*)` lookbehind,
// so their candidates are line starts (the fragment's start, or after `\n`, `\r`, U+2028 or
// U+2029). What follows the indentation starts with a letter or `.`, so `[\t ]*` never gives
// back. Two scans cross lines: the thread name of `Exception in thread "…"` (`[^"]*`) and a
// frame's `([^()]*)`. Each starts just after its own opening `"` or `(`, and stops at the next
// one, so the scans of different candidates never overlap: linear without memos.
//
// Inner patterns without `m` anchor `^` at their text's start only and `$` at its end only:
// `exceptions` needs `:` or the end of the fragment after the name, `class-name` (in
// exceptions) is the run of `[\w$]` that ends the text, `keyword` (in a frame's source) is the
// whole source.
import { isBoundary, isDigit, isLineStart, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { literal, oneOf } from "../core/match";
import { INDEX_MIN_LENGTH, indexOf, located, nextLineEnd } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const TAB = 0x09;
const SPACE = 0x20;
const QUOTE = 0x22;
const DOLLAR = 0x24;
const LPAREN = 0x28;
const RPAREN = 0x29;
const PLUS = 0x2b;
const MINUS = 0x2d;
const DOT = 0x2e;
const SLASH = 0x2f;
const COLON = 0x3a;
const AT = 0x40;

/** `[a-z]` */
const isLower = (c: number) => c >= 0x61 && c <= 0x7a;
/** `[\w$]` */
const isWordDollar = (c: number) => c === DOLLAR || isWord(c);
/** `[\w$.]` */
const isName = (c: number) => c === DOT || isWordDollar(c);
/** `[\w$./]` */
const isPathChar = (c: number) => c === SLASH || isName(c);
/** `[\w$.+-]` */
const isVersionChar = (c: number) => c === PLUS || c === MINUS || isName(c);

/** The end of the run of characters `ok` accepts that starts at `i`. */
function run(text: string, i: number, ok: (c: number) => boolean): number {
  const n = text.length;
  while (i < n && ok(text.charCodeAt(i))) i++;
  return i;
}

/** The end of `[\t ]*` at `i`. */
const indent = (text: string, i: number) => run(text, i, (c) => c === TAB || c === SPACE);

/**
 * The first line start at `from` or later (`^` with the `m` flag) where `at(p)` gives a match,
 * lines visited in order (in a long text by the index's table of line ends).
 */
function atLineStarts(at: (text: string, p: number) => Match | null): Matcher {
  return (text, from) => {
    const n = text.length;
    if (isLineStart(text, from)) {
      const m = at(text, from);
      if (m) return m;
    }
    const table = n < INDEX_MIN_LENGTH ? undefined : lineTable(text);
    if (!table) {
      for (let i = from; i < n; i++) {
        if (!isLineTerminator(text.charCodeAt(i))) continue;
        const m = at(text, i + 1);
        if (m) return m;
      }
      return null;
    }
    // the line ends of the text this fragment is part of, from the first at `from` on
    const [, offset] = located(text);
    let lo = 0;
    let hi = table.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (table[mid]! < from + offset) lo = mid + 1;
      else hi = mid;
    }
    const limit = offset + n;
    for (let k = lo; k < table.length; k++) {
      const t = table[k]!;
      if (t >= limit) break;
      const m = at(text, t + 1 - offset);
      if (m) return m;
    }
    return null;
  };
}

/** The line ends of the text `text` is (a fragment of), for a long text: the index's table. */
function lineTable(text: string): Int32Array | undefined {
  const [root] = located(text);
  const index = indexOf(root);
  if (!index) return undefined;
  if (!index.lineEnds) nextLineEnd(text, 0);
  return index.lineEnds;
}

// --- summary ---------------------------------------------------------------------------------

/**
 * `[\w$.]+(?::.*)?$` (m flag) at `i`: the end, or -1. Giving back any of the name leaves a name
 * character, which is neither `:` nor a line's end.
 */
function summaryTail(text: string, i: number): number {
  const j = run(text, i, isName);
  if (j === i) return -1;
  if (j === text.length) return j;
  const c = text.charCodeAt(j);
  if (c === COLON) return run(text, j + 1, (d) => !isLineTerminator(d));
  return isLineTerminator(c) ? j : -1;
}

/**
 * `(?:Caused by:|Suppressed:|Exception in thread "[^"]*")[\t ]+` at `i`: the end, or -1.
 * `[\t ]+` takes all: a name character has to follow.
 */
function summaryPrefix(text: string, i: number): number {
  let j: number;
  if (text.startsWith("Caused by:", i)) j = i + 10;
  else if (text.startsWith("Suppressed:", i)) j = i + 11;
  else if (text.startsWith('Exception in thread "', i)) {
    j = i + 21;
    while (j < text.length && text.charCodeAt(j) !== QUOTE) j++;
    if (j >= text.length) return -1;
    j++;
  } else return -1;
  const k = indent(text, j);
  return k > j ? k : -1;
}

/**
 * `^([\t ]*)(?:(?:Caused by:|Suppressed:|Exception in thread "[^"]*")[\t ]+)?[\w$.]+(?::.*)?$`
 * (m flag). The prefix is tried first; without it, only `Suppressed:` can still match (as a name
 * and a message: `Suppressed: a b`).
 */
const summary = atLineStarts((text, p) => {
  const q = indent(text, p);
  const prefix = summaryPrefix(text, q);
  let end = prefix >= 0 ? summaryTail(text, prefix) : -1;
  if (end < 0) end = summaryTail(text, q);
  return end < 0 ? null : { index: q, length: end - q };
});

/** `^([\t ]*)(?:(?:Caused by|Suppressed)(?=:)|Exception in thread)/m` */
const summaryKeyword = atLineStarts((text, q0) => {
  const q = indent(text, q0);
  for (const [word, colon] of [
    ["Caused by", true],
    ["Suppressed", true],
    ["Exception in thread", false],
  ] as const) {
    if (!text.startsWith(word, q)) continue;
    if (colon && text.charCodeAt(q + word.length) !== COLON) continue;
    return { index: q, length: word.length };
  }
  return null;
});

/** `^(\s*)"[^"]*"` (no `m`: the text's start only) */
const threadName: Matcher = (text, from) => {
  if (from > 0) return null;
  const q = run(text, 0, isSpace);
  if (text.charCodeAt(q) !== QUOTE) return null;
  const close = text.indexOf('"', q + 1);
  return close < 0 ? null : { index: q, length: close + 1 - q };
};

/**
 * `^(:?\s*)[\w$.]+(?=:|$)` (no `m`: `$` is the text's end). Without the `:`, `\s*` and the name
 * can't start at it, so `:?` never gives back.
 */
const exceptions: Matcher = (text, from) => {
  if (from > 0) return null;
  const q = run(text, text.charCodeAt(0) === COLON ? 1 : 0, isSpace);
  const j = run(text, q, isName);
  if (j === q) return null;
  return j === text.length || text.charCodeAt(j) === COLON ? { index: q, length: j - q } : null;
};

/** `[\w$]+$` (no `m`): the run of `[\w$]` that ends the text, from `from` on. */
const trailingClassName: Matcher = (text, from) => {
  const n = text.length;
  let r = n;
  while (r > from && isWordDollar(text.charCodeAt(r - 1))) r--;
  return r < n ? { index: r, length: n - r } : null;
};

/** `\b[a-z]\w*\b`: `\w*` takes the whole word, which ends at a boundary. */
const lowerWord: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    if (isLower(c) && (i === 0 || !isWord(text.charCodeAt(i - 1))))
      return { index: i, length: run(text, i, isWord) - i };
    i = run(text, i, isWord) - 1;
  }
  return null;
};

/**
 * `(:\s*)\S.*`: the first `:` after which whitespace (across lines) ends at a character. Without
 * one, a later `:` can't have one either (it would be that character).
 */
const message: Matcher = (text, from) => {
  const c = text.indexOf(":", from);
  if (c < 0) return null;
  const j = run(text, c + 1, isSpace);
  if (j >= text.length) return null;
  return { index: j, length: run(text, j + 1, (d) => !isLineTerminator(d)) - j };
};

const colon = literal(":");
const dot = literal(".");

// --- stack-frame -----------------------------------------------------------------------------

/**
 * `^([\t ]*)at (?:[\w$./]|@[\w$.+-]*\/)+(?:<init>)?\([^()]*\)` (m flag). The loop takes all it
 * can (what it gives back is never `<` or `(`); `@` is a step only when `[\w$.+-]*` ends at `/`.
 */
const stackFrame = atLineStarts((text, p) => {
  const q = indent(text, p);
  if (!text.startsWith("at ", q)) return null;
  const n = text.length;
  let k = q + 3;
  for (;;) {
    if (k >= n) return null;
    const c = text.charCodeAt(k);
    if (isPathChar(c)) {
      k++;
      continue;
    }
    if (c === AT) {
      const j = run(text, k + 1, isVersionChar);
      if (text.charCodeAt(j) === SLASH) {
        k = j + 1;
        continue;
      }
    }
    break;
  }
  if (k === q + 3) return null;
  if (text.startsWith("<init>", k)) k += 6;
  if (text.charCodeAt(k) !== LPAREN) return null;
  let j = k + 1;
  while (j < n) {
    const c = text.charCodeAt(j);
    if (c === LPAREN || c === RPAREN) break;
    j++;
  }
  if (text.charCodeAt(j) !== RPAREN) return null;
  return { index: q, length: j + 1 - q };
});

/** `^(\s*)at(?= )` (no `m`) */
const frameKeyword: Matcher = (text, from) => {
  if (from > 0) return null;
  const q = run(text, 0, isSpace);
  return text.startsWith("at ", q) ? { index: q, length: 2 } : null;
};

/** `(\()\w+\.\w+:\d+(?=\))` */
const sourceLine: Matcher = (text, from) => {
  for (let k = text.indexOf("(", from); k >= 0; k = text.indexOf("(", k + 1)) {
    const a = run(text, k + 1, isWord);
    if (a === k + 1 || text.charCodeAt(a) !== DOT) continue;
    const b = run(text, a + 1, isWord);
    if (b === a + 1 || text.charCodeAt(b) !== COLON) continue;
    const d = run(text, b + 1, isDigit);
    if (d === b + 1 || text.charCodeAt(d) !== RPAREN) continue;
    return { index: k + 1, length: d - k - 1 };
  }
  return null;
};

/** `^\w+\.\w+` (no `m`) */
const sourceFile: Matcher = (text, from) => {
  if (from > 0) return null;
  const a = run(text, 0, isWord);
  if (a === 0 || text.charCodeAt(a) !== DOT) return null;
  const b = run(text, a + 1, isWord);
  return b === a + 1 ? null : { index: 0, length: b };
};

/** `\b\d+\b`: the digits from a word's start, when the word is all digits. */
const lineNumber: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    const e = run(text, i, isWord);
    if (isDigit(c) && (i === 0 || !isWord(text.charCodeAt(i - 1))) && run(text, i, isDigit) === e)
      return { index: i, length: e - i };
    i = e - 1;
  }
  return null;
};

/** `(\()[^()]*(?=\))`: may be empty (`()`). */
const sourceAny: Matcher = (text, from) => {
  const n = text.length;
  for (let k = text.indexOf("(", from); k >= 0;) {
    let j = k + 1;
    while (j < n) {
      const c = text.charCodeAt(j);
      if (c === LPAREN || c === RPAREN) break;
      j++;
    }
    if (j >= n) return null;
    if (text.charCodeAt(j) === RPAREN) return { index: k + 1, length: j - k - 1 };
    k = j;
  }
  return null;
};

/** `^(?:Native Method|Unknown Source)$` (no `m`: the whole text) */
const sourceKeyword: Matcher = (text, from) =>
  from === 0 && (text === "Native Method" || text === "Unknown Source")
    ? { index: 0, length: text.length }
    : null;

/**
 * `[\w$]+(?=\.(?:<init>|[\w$]+)\()`: every start in a run of `[\w$]` reaches the run's end, so a
 * run either matches from its first start or not at all.
 */
const frameClassName: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    if (!isWordDollar(text.charCodeAt(i))) continue;
    const e = run(text, i, isWordDollar);
    if (text.charCodeAt(e) === DOT) {
      let f = -1;
      if (text.startsWith("<init>", e + 1)) f = e + 7;
      else {
        const g = run(text, e + 1, isWordDollar);
        if (g > e + 1) f = g;
      }
      if (f >= 0 && text.charCodeAt(f) === LPAREN) return { index: i, length: e - i };
    }
    i = e - 1;
  }
  return null;
};

/** `(?:<init>|[\w$]+)(?=\()` */
const frameFunction: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x3c) {
      if (text.startsWith("<init>(", i)) return { index: i, length: 6 };
      continue;
    }
    if (!isWordDollar(c)) continue;
    const e = run(text, i, isWordDollar);
    if (text.charCodeAt(e) === LPAREN) return { index: i, length: e - i };
    i = e - 1;
  }
  return null;
};

/**
 * `[a-z]\w*(?:\.[a-z]\w*)*` at `i`: the end, or -1. Each part takes its whole word, and giving one
 * back leaves a `.` (or a word character), which what follows (`@`, `/`) can't start with.
 */
function dottedName(text: string, i: number): number {
  if (!isLower(text.charCodeAt(i))) return -1;
  let e = run(text, i + 1, isWord);
  while (text.charCodeAt(e) === DOT && isLower(text.charCodeAt(e + 1)))
    e = run(text, e + 2, isWord);
  return e;
}

/** `(\s)[a-z]\w*(?:\.[a-z]\w*)*(?=\/[\w@$.]*\/)` */
const classLoader: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n - 1; s++) {
    if (!isSpace(text.charCodeAt(s))) continue;
    const e = dottedName(text, s + 1);
    if (e < 0 || text.charCodeAt(e) !== SLASH) continue;
    const f = run(text, e + 1, (c) => c === AT || isName(c));
    if (text.charCodeAt(f) === SLASH) return { index: s + 1, length: e - s - 1 };
  }
  return null;
};

/** `([\s/])[a-z]\w*(?:\.[a-z]\w*)*(?:@[\w$.+-]*)?(?=\/)` */
const frameModule: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n - 1; s++) {
    const c = text.charCodeAt(s);
    if (c !== SLASH && !isSpace(c)) continue;
    let e = dottedName(text, s + 1);
    if (e < 0) continue;
    if (text.charCodeAt(e) === AT) e = run(text, e + 1, isVersionChar);
    if (text.charCodeAt(e) === SLASH) return { index: s + 1, length: e - s - 1 };
  }
  return null;
};

/** `(@)[\s\S]+` */
const version: Matcher = (text, from) => {
  const k = text.indexOf("@", from);
  return k < 0 || k + 1 >= text.length ? null : { index: k + 1, length: text.length - k - 1 };
};

/** `(?:\b[a-z]\w*\.)+` */
const frameNamespace: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    if (isLower(c) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      let e = run(text, i + 1, isWord);
      if (text.charCodeAt(e) === DOT) {
        e++;
        // after a `.`, `\b` holds before any word character
        while (isLower(text.charCodeAt(e))) {
          const f = run(text, e + 1, isWord);
          if (text.charCodeAt(f) !== DOT) break;
          e = f + 1;
        }
        return { index: i, length: e - i };
      }
    }
    i = run(text, i, isWord) - 1;
  }
  return null;
};

// --- more ------------------------------------------------------------------------------------

/** `^([\t ]*)\.{3} \d+ [a-z]+(?: [a-z]+)*` (m flag) */
const more = atLineStarts((text, p) => {
  const q = indent(text, p);
  if (!text.startsWith("... ", q)) return null;
  const d = run(text, q + 4, isDigit);
  if (d === q + 4 || text.charCodeAt(d) !== SPACE) return null;
  let e = run(text, d + 1, isLower);
  if (e === d + 1) return null;
  while (text.charCodeAt(e) === SPACE && isLower(text.charCodeAt(e + 1)))
    e = run(text, e + 1, isLower);
  return { index: q, length: e - q };
});

/** `\d+` */
const digits: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++)
    if (isDigit(text.charCodeAt(i))) return { index: i, length: run(text, i, isDigit) - i };
  return null;
};

/**
 * `\b[a-z]+(?: [a-z]+)*\b`: the words take all they can; the last one gives back when a word
 * character follows it (the space before it is a boundary).
 */
const moreKeyword: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    if (isLower(c) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      let prev = -1;
      let e = run(text, i + 1, isLower);
      while (text.charCodeAt(e) === SPACE && isLower(text.charCodeAt(e + 1))) {
        prev = e;
        e = run(text, e + 1, isLower);
      }
      if (isBoundary(text, e)) return { index: i, length: e - i };
      if (prev >= 0) return { index: i, length: prev - i };
    }
    i = run(text, i, isWord) - 1;
  }
  return null;
};

// --- the grammar -----------------------------------------------------------------------------

const exceptionsInside: Grammar = {
  "class-name": { match: trailingClassName },
  namespace: { match: lowerWord },
  punctuation: { match: dot },
};

const summaryInside: Grammar = {
  keyword: { match: summaryKeyword },
  string: { match: threadName },
  exceptions: { match: exceptions, inside: exceptionsInside },
  message: { match: message, alias: "string" },
  punctuation: { match: colon },
};

const stackFrameInside: Grammar = {
  keyword: { match: frameKeyword },
  source: [
    {
      match: sourceLine,
      inside: {
        file: { match: sourceFile },
        punctuation: { match: colon },
        "line-number": { match: lineNumber, alias: "number" },
      },
    },
    { match: sourceAny, inside: { keyword: { match: sourceKeyword } } },
  ],
  "class-name": { match: frameClassName },
  function: { match: frameFunction },
  "class-loader": {
    match: classLoader,
    alias: "namespace",
    inside: { punctuation: { match: dot } },
  },
  module: {
    match: frameModule,
    inside: {
      version: { match: version, alias: "number" },
      punctuation: { match: oneOf("@.") },
    },
  },
  namespace: { match: frameNamespace, inside: { punctuation: { match: dot } } },
  punctuation: { match: oneOf("()/.") },
};

export const javastacktrace: Grammar = {
  summary: { match: summary, inside: summaryInside },
  "stack-frame": { match: stackFrame, inside: stackFrameInside },
  more: {
    match: more,
    inside: {
      punctuation: { match: literal("...") },
      number: { match: digits },
      keyword: { match: moreKeyword },
    },
  },
};

export const definition: LanguageDefinition = { prism: "javastacktrace", grammar: javastacktrace };
