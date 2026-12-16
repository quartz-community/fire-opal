// C as Obsidian has it: prism-c.js (`Prism.languages.extend('clike', …)`, then `char`, `macro`
// and `constant` inserted and `boolean` deleted), with what later components insert into it:
// prism-opencl.js's host API (`type-opencl-host`, `boolean-opencl-host`, `constant-opencl-host`,
// `function-opencl-host`, before `keyword`) and prism-cilkc.js's `parallel-keyword` (before
// `function`). The effective grammar is `scripts/dump-grammar.ts c 3`. Token types in Obsidian's
// order. C is the base of C++ and Objective-C: its matchers are exported (`cMatchers`).
import { at, isDigit, isLineStart, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { words } from "../core/match";
import { located, memo, memoized, nextBlockClose, nextOccurrence } from "../core/textindex";
import { clikeMatchers, quotedEnd } from "./clike";
import {
  C_CONSTANTS,
  C_KEYWORDS,
  C_PARALLEL_KEYWORDS,
  OPENCL_HOST_BOOLEANS,
  OPENCL_HOST_CONSTANTS,
  OPENCL_HOST_FUNCTIONS,
  OPENCL_HOST_TYPES,
} from "./c-words";
import type { LanguageDefinition } from "./definition";

const TAB = 0x09;
const LF = 0x0a;
const CR = 0x0d;
const SPACE = 0x20;
const HASH = 0x23;
const SQUOTE = 0x27;
const LPAREN = 0x28;
const STAR = 0x2a;
const DOT = 0x2e;
const SLASH = 0x2f;
const LT = 0x3c;
const BACKSLASH = 0x5c;
const UNDERSCORE = 0x5f;

/** `[a-z]` with the `i` flag (ASCII only without `u`). */
function isLetter(c: number): boolean {
  return (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
}

/** `[a-z]` without flags. */
function isLower(c: number): boolean {
  return c >= 0x61 && c <= 0x7a;
}

/** The end of the run of word characters that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

// ------------------------------------------------------------------------------------- comments

/** The next `\r` or `\n` at `from` or later (by lookup in a long text), or -1. */
function nextBreak(text: string, from: number): number {
  const lf = nextOccurrence(text, "\n", from);
  const cr = nextOccurrence(text, "\r", from);
  return lf < 0 ? cr : cr < 0 ? lf : Math.min(lf, cr);
}

/**
 * The end of `(?:[^\r\n\\]|\\(?:\r\n?|\n|(?![\r\n])))*` from `i`: a line comment's body. A
 * backslash takes a following line break (`\r\n`, `\r` or `\n`) or nothing (then the next
 * character is read on its own, so `\\` + LF continues the comment too); `\r` and `\n` end it,
 * U+2028 and U+2029 don't. No unit takes a backslash as its second character, so a line break
 * is taken exactly when a backslash is right before it (or before the `\r` of `\r\n`): from one
 * line break to the next (lookups), memoized (the end doesn't depend on where it started).
 */
function lineCommentEnd(text: string, i: number): number {
  return memoized(memo(text, "c-line-comment"), i, (k) => {
    const t = nextBreak(text, k);
    if (t < 0) return { done: text.length };
    if (text.charCodeAt(t - 1) === BACKSLASH) return t + 1;
    // the \n of a \r\n that a backslash took
    if (text.charCodeAt(t) === LF && text.charCodeAt(t - 1) === CR) {
      if (text.charCodeAt(t - 2) === BACKSLASH) return t + 1;
    }
    return { done: t };
  });
}

/**
 * `\/\/(?:…)*|\/\*[\s\S]*?(?:\*\/|$)` (greedy): a line comment, or a block comment to its first
 * `*\/` (to the end of the text if unclosed: `$` without `m`).
 */
const comment: Matcher = (text, from) => {
  for (let q = text.indexOf("/", from); q >= 0; q = text.indexOf("/", q + 1)) {
    const d = at(text, q + 1);
    if (d === SLASH) return { index: q, length: lineCommentEnd(text, q + 2) - q };
    if (d === STAR) {
      const close = nextBlockClose(text, q + 2);
      return { index: q, length: (close < 0 ? text.length : close + 2) - q };
    }
  }
  return null;
};

// ---------------------------------------------------------------------------------- characters

/**
 * `'(?:\\(?:\r\n|[\s\S])|[^'\\\r\n]){0,32}'` at the quote `q`: the end, or -1. The units are
 * determined left to right (a backslash and the next character, `\r\n` as one; any other
 * character but `'`, `\r`, `\n`), and none starts with `'`, so giving units back never finds a
 * closing quote: the quote has to follow at most 32 units.
 */
function charEnd(text: string, q: number): number {
  let i = q + 1;
  for (let units = 0; ; units++) {
    const c = at(text, i);
    if (c === SQUOTE) return i + 1;
    if (units === 32) return -1;
    if (c === BACKSLASH) {
      if (i + 1 >= text.length) return -1;
      i += text.startsWith("\r\n", i + 1) ? 3 : 2;
    } else if (c < 0 || c === LF || c === CR) return -1;
    else i++;
  }
}

/** The char pattern: the first quote that starts a closed character constant. */
const char: Matcher = (text, from) => {
  for (let q = text.indexOf("'", from); q >= 0; q = text.indexOf("'", q + 1)) {
    const end = charEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

// -------------------------------------------------------------------------------------- strings

/**
 * `"(?:\\(?:\r\n|[\s\S])|[^"\\\r\n])*"` (greedy): clike's string body for `"` (`quotedEnd`,
 * memoized per quote kind). No unit starts with `"`, so backtracking finds no other end.
 */
const string: Matcher = (text, from) => {
  for (let q = text.indexOf('"', from); q >= 0; q = text.indexOf('"', q + 1)) {
    const end = quotedEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

// --------------------------------------------------------------------------------------- macros

/**
 * The end of `(?:[^\r\n\\/]|\/(?!\*)|\/\*(?:[^*]|\*(?!\/))*\*\/|\\(?:\r\n|[\s\S]))*` from `i`.
 * Nothing follows the loop, so each step takes the first alternative that matches: a block
 * comment only if it is closed (the first `*\/` after `/*`), a backslash with the next character
 * (`\r\n` as one). It stops at `\r`, `\n`, an unclosed `/*` and a backslash at the end. From one
 * of these to the next (lookups), memoized (the end doesn't depend on where it started).
 */
function macroBodyEnd(text: string, i: number): number {
  const n = text.length;
  return memoized(memo(text, "c-macro"), i, (k) => {
    let a = nextBreak(text, k);
    const b = nextOccurrence(text, "\\", k);
    if (b >= 0 && (a < 0 || b < a)) a = b;
    const o = nextOccurrence(text, "/*", k);
    if (o >= 0 && (a < 0 || o < a)) a = o;
    if (a < 0) return { done: n };
    const c = text.charCodeAt(a);
    if (c === LF || c === CR) return { done: a };
    if (c === BACKSLASH) {
      if (a + 1 >= n) return { done: a };
      return text.startsWith("\r\n", a + 1) ? a + 3 : a + 2;
    }
    const close = nextBlockClose(text, a + 2);
    return close < 0 ? { done: a } : close + 2;
  });
}

/**
 * `(^[\t ]*)#\s*[a-z](?:…)*` (`i`, `m`; greedy, lookbehind): a `#` with only tabs and spaces
 * before it on its line, `\s*` (line breaks too), a letter, and the body. Jumps from `#` to `#`;
 * the line start (the lookbehind's start) has to be at `from` or later. Only the run's start can
 * be a line start, so one `#` per line is a candidate, and they come in order.
 */
const macro: Matcher = (text, from) => {
  for (let h = text.indexOf("#", from); h >= 0; h = text.indexOf("#", h + 1)) {
    let p = h;
    while (p > from) {
      const c = text.charCodeAt(p - 1);
      if (c !== TAB && c !== SPACE) break;
      p--;
    }
    if (!isLineStart(text, p)) continue;
    const l = skipSpace(text, h + 1);
    if (!isLetter(at(text, l))) continue;
    return { index: h, length: macroBodyEnd(text, l + 1) - h };
  }
  return null;
};

// Inside a macro: these run on the macro's text (or the pieces between its tokens), where `^`
// (no `m`) is the start of that piece, so they can only match with `from` 0.

/** `^#\s*` at the start: the end of it, or -1. */
function afterHash(text: string, from: number): number {
  return from === 0 && at(text, 0) === HASH ? skipSpace(text, 1) : -1;
}

/** `^(#\s*include\s*)<[^>]+>` (lookbehind): the path of an `#include`. */
const includePath: Matcher = (text, from) => {
  const i = afterHash(text, from);
  if (i < 0 || !text.startsWith("include", i)) return null;
  const lt = skipSpace(text, i + 7);
  if (at(text, lt) !== LT) return null;
  const gt = text.indexOf(">", lt + 1);
  return gt > lt + 1 ? { index: lt, length: gt + 1 - lt } : null;
};

/** `define` with the `i` flag at `i` (ASCII folding: `c | 0x20` is the lower case letter). */
function defineAt(text: string, i: number): boolean {
  if (i + 6 > text.length) return false;
  for (let k = 0; k < 6; k++) {
    if ((text.charCodeAt(i + k) | 0x20) !== "define".charCodeAt(k)) return false;
  }
  return true;
}

/**
 * `(^#\s*define\s+)\w+\b(?!\()` and `…(?=\()` (`i`, lookbehind): the macro's name, without or
 * with a `(` right after it. Giving back part of the name leaves no `\b`, and giving back a
 * space leaves no `\w`, so the whole name is the only candidate.
 */
function macroName(paren: boolean): Matcher {
  return (text, from) => {
    const i = afterHash(text, from);
    if (i < 0 || !defineAt(text, i) || !isSpace(at(text, i + 6))) return null;
    const s = skipSpace(text, i + 6);
    const e = wordEnd(text, s);
    if (e === s || (at(text, e) === LPAREN) !== paren) return null;
    return { index: s, length: e - s };
  };
}

/** `^(#\s*)[a-z]+` (lookbehind, no `i`): the directive. */
const directive: Matcher = (text, from) => {
  const i = afterHash(text, from);
  if (i < 0 || !isLower(at(text, i))) return null;
  let e = i + 1;
  while (isLower(at(text, e))) e++;
  return { index: i, length: e - i };
};

/** `^#` */
const directiveHash: Matcher = (text, from) =>
  from === 0 && at(text, 0) === HASH ? { index: 0, length: 1 } : null;

/** `##|\\(?=[\r\n])`: token pasting, or a backslash that continues the line. */
const macroPunctuation: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === HASH && at(text, i + 1) === HASH) return { index: i, length: 2 };
    if (c === BACKSLASH) {
      const d = at(text, i + 1);
      if (d === LF || d === CR) return { index: i, length: 1 };
    }
  }
  return null;
};

/** `\S[\s\S]*`: from the first non-space character to the end. */
const expression: Matcher = (text, from) => {
  const s = skipSpace(text, from);
  return s < text.length ? { index: s, length: text.length - s } : null;
};

// ---------------------------------------------------------------------------------- class names

/**
 * The first `))` at `k` or later that `\s*\w` follows, or -1: where the lazy `[\s\S]*?` of
 * `__attribute__\s*\(\([\s\S]*?\)\)\s*` stops for the `\w+` after it to match. It doesn't depend
 * on where the search started, so it is memoized, stepping from one `))` to the next, on the
 * text this one is a fragment of: `class-name` isn't greedy, and each match leaves a new fragment
 * (a memo of the fragment would be lost, and every `__attribute__((` without a name after its
 * `))` would scan to the end again). A close found there counts here if its name is in this text.
 */
function attributeClose(text: string, k: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "c-attribute-close"), k + offset, (j) => {
    const close = nextOccurrence(root, "))", j);
    if (close < 0) return { done: -1 };
    return isWord(at(root, skipSpace(root, close + 2))) ? { done: close } : close + 1;
  });
  if (e < 0 || skipSpace(root, e + 2) >= offset + text.length) return -1;
  return e - offset;
}

/**
 * `(\b(?:enum|struct)\s+(?:__attribute__\s*\(\([\s\S]*?\)\)\s*)?)\w+` at the word start `s`.
 * The attribute group is tried first; if it fails (no `((`, or no `))` with a name after it),
 * the name is the word after `\s+`, `__attribute__` itself included. `\s+` gives back nothing a
 * name could start with.
 */
function afterEnumStruct(text: string, s: number): Match | null {
  const k = text.startsWith("enum", s) ? s + 4 : text.startsWith("struct", s) ? s + 6 : -1;
  if (k < 0 || !isSpace(at(text, k))) return null;
  const q = skipSpace(text, k);
  if (text.startsWith("__attribute__", q)) {
    const r = skipSpace(text, q + 13);
    if (text.startsWith("((", r)) {
      const close = attributeClose(text, r + 2);
      if (close >= 0) {
        const w = skipSpace(text, close + 2);
        return { index: w, length: wordEnd(text, w) - w };
      }
    }
  }
  const e = wordEnd(text, q);
  return e > q ? { index: q, length: e - q } : null;
}

/**
 * `(\b(?:enum|struct)\s+(?:…)?)\w+|\b[a-z]\w*_t\b` (lookbehind on the first alternative). Both
 * start at a word start (`\b` before a word character), the first alternative tried first. The
 * second: `\w*` gives back until `_t` is followed by `\b`, which inside a word it never is, so
 * the whole word has to end in `_t`.
 */
const className: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const e = wordEnd(text, s + 1);
    if (s === 0 || !isWord(text.charCodeAt(s - 1))) {
      // e(num), s(truct)
      if (c === 0x65 || c === 0x73) {
        const m = afterEnumStruct(text, s);
        if (m) return m;
      }
      if (
        isLower(c) &&
        e - s >= 3 &&
        text.charCodeAt(e - 2) === UNDERSCORE &&
        text.charCodeAt(e - 1) === 0x74
      )
        return { index: s, length: e - s };
    }
    s = e - 1;
  }
  return null;
};

// ---------------------------------------------------------------------------------------- words

/**
 * `\b(?:…)\b` for a long list of words that all start with `prefix` and are made of word
 * characters: a whole word (only a word's start and end are `\b`) that is one of them.
 */
function prefixedWords(prefix: string, list: readonly string[]): Matcher {
  const set = new Set(list);
  return (text, from) => {
    for (let s = text.indexOf(prefix, from); s >= 0; s = text.indexOf(prefix, s + 1)) {
      if (s > 0 && isWord(text.charCodeAt(s - 1))) continue;
      const e = wordEnd(text, s + prefix.length);
      if (set.has(text.slice(s, e))) return { index: s, length: e - s };
      // the rest of the word holds no other start
      s = e - 1;
    }
    return null;
  };
}

// ------------------------------------------------------------------------------------ functions

/**
 * `\b[a-z_]\w*(?=\s*\()` (`i`): a name, then `(` after optional spaces. Giving back part of the
 * name leaves a word character before the lookahead, so the whole word is the only candidate,
 * and it can't start with a digit. Jumps from `(` to `(` and walks back over spaces and the
 * word (the words before successive `(`s come in order).
 */
const functionName: Matcher = (text, from) => {
  for (let p = text.indexOf("(", from); p >= 0; p = text.indexOf("(", p + 1)) {
    let e = p;
    while (e > from && isSpace(text.charCodeAt(e - 1))) e--;
    let s = e;
    while (s > from && isWord(text.charCodeAt(s - 1))) s--;
    if (s === e || isDigit(text.charCodeAt(s))) continue;
    // a word that reaches `from` may continue before it: no `\b` there
    if (s === from && s > 0 && isWord(text.charCodeAt(s - 1))) continue;
    return { index: s, length: e - s };
  }
  return null;
};

// -------------------------------------------------------------------------------------- numbers

/** `[\da-f]` with the `i` flag. */
function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
}

function hexEnd(text: string, i: number): number {
  while (isHex(at(text, i))) i++;
  return i;
}

function digitsEnd(text: string, i: number): number {
  while (isDigit(at(text, i))) i++;
  return i;
}

/** `(?:x[+-]?\d+)?` (`i`) at `i` for the exponent letter `x` (lower case): its end. */
function exponentEnd(text: string, i: number, letter: number): number {
  if ((at(text, i) | 0x20) !== letter) return i;
  let k = i + 1;
  const sign = at(text, k);
  if (sign === 0x2b || sign === 0x2d) k++;
  if (!isDigit(at(text, k))) return i;
  return digitsEnd(text, k + 1);
}

/** `[ful]{0,4}` (`i`) at `i`: its end. */
function suffixEnd(text: string, i: number): number {
  for (let k = 0; k < 4; k++) {
    const c = at(text, i) | 0x20;
    if (c !== 0x66 && c !== 0x75 && c !== 0x6c) break;
    i++;
  }
  return i;
}

/** A number at the word start `s` (a digit): hex if it is one, else decimal (`0x` alone is `0`). */
function numberAt(text: string, s: number): Match {
  if (text.charCodeAt(s) === 0x30 && (at(text, s + 1) | 0x20) === 0x78) {
    let k = s + 2;
    let hex = false;
    if (isHex(at(text, k))) {
      k = hexEnd(text, k + 1);
      if (at(text, k) === DOT) k = hexEnd(text, k + 1);
      hex = true;
    } else if (at(text, k) === DOT && isHex(at(text, k + 1))) {
      k = hexEnd(text, k + 2);
      hex = true;
    }
    if (hex) return { index: s, length: suffixEnd(text, exponentEnd(text, k, 0x70)) - s };
  }
  let k = digitsEnd(text, s + 1);
  if (at(text, k) === DOT) k = digitsEnd(text, k + 1);
  return { index: s, length: suffixEnd(text, exponentEnd(text, k, 0x65)) - s };
}

/**
 * `(?:\b0x(?:[\da-f]+(?:\.[\da-f]*)?|\.[\da-f]+)(?:p[+-]?\d+)?|(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:e[+-]?\d+)?)[ful]{0,4}`
 * (`i`). A digit at a word start always matches (the decimal alternative needs only `\d+`); a
 * `.` matches with a digit after it and no word character before it (`\B`). Everything after is
 * optional and nothing follows, so the greedy path is the one taken. No `\b` after: `0x1g` is
 * `0x1`, `0xg` is `0`, `12ab` is `12`.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (isWord(c)) {
      if (isDigit(c) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) return numberAt(text, i);
      // past the word: no `\b` inside it, and its end is no `.`
      i = wordEnd(text, i + 1) - 1;
      continue;
    }
    if (c === DOT && isDigit(at(text, i + 1)) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      const k = exponentEnd(text, digitsEnd(text, i + 2), 0x65);
      return { index: i, length: suffixEnd(text, k) - i };
    }
  }
  return null;
};

// ----------------------------------------------------------------------------------- operators

/** `>>=?|<<=?|->|([-+&|:])\1|[?:~]|[-+*\/%&|^!=<>]=?` at `i`: the length, or 0. */
function operatorLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const d = at(text, i + 1);
  switch (c) {
    case 0x3c: // <
    case 0x3e: // >
      if (d === c) return at(text, i + 2) === 0x3d ? 3 : 2;
      return d === 0x3d ? 2 : 1;
    case 0x2d: // -
      return d === 0x3e || d === c || d === 0x3d ? 2 : 1;
    case 0x2b: // +
    case 0x26: // &
    case 0x7c: // |
      return d === c || d === 0x3d ? 2 : 1;
    case 0x3a: // :
      return d === c ? 2 : 1;
    case 0x3f: // ?
    case 0x7e: // ~
      return 1;
    case 0x2a: // *
    case 0x2f: // /
    case 0x25: // %
    case 0x5e: // ^
    case 0x21: // !
    case 0x3d: // =
      return d === 0x3d ? 2 : 1;
    default:
      return 0;
  }
}

const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const length = operatorLength(text, i);
    if (length > 0) return { index: i, length };
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

/** C's matchers, for the languages built on it (C++, Objective-C, …). */
export const cMatchers = {
  comment,
  char,
  /** `charEnd`: a character constant at a quote. */
  charEnd,
  macro,
  /** `macroBodyEnd`: the end of a macro's body from a position after its directive's letter. */
  macroBodyEnd,
  includePath,
  macroName: macroName(false),
  macroFunctionName: macroName(true),
  directive,
  directiveHash,
  macroPunctuation,
  expression,
  string,
  className,
  typeOpenclHost: prefixedWords("cl_", OPENCL_HOST_TYPES),
  booleanOpenclHost: prefixedWords("CL_", OPENCL_HOST_BOOLEANS),
  constantOpenclHost: prefixedWords("CL_", OPENCL_HOST_CONSTANTS),
  functionOpenclHost: prefixedWords("cl", OPENCL_HOST_FUNCTIONS),
  keyword: words(C_KEYWORDS),
  constant: words(C_CONSTANTS),
  parallelKeyword: words(C_PARALLEL_KEYWORDS),
  function: functionName,
  number,
  operator,
  punctuation: clikeMatchers.punctuation,
};

const m = cMatchers;

// the comment, char and string patterns are the same objects inside macros, as in Prism
const commentPattern: Pattern = { match: m.comment, greedy: true };
const charPattern: Pattern = { match: m.char, greedy: true };
const stringPattern: Pattern = { match: m.string, greedy: true };
const expressionPattern: Pattern = { match: m.expression };

const macroInside: Grammar = {
  string: [{ match: m.includePath }, stringPattern],
  char: charPattern,
  comment: commentPattern,
  "macro-name": [{ match: m.macroName }, { match: m.macroFunctionName, alias: "function" }],
  directive: { match: m.directive, alias: "keyword" },
  "directive-hash": { match: m.directiveHash },
  punctuation: { match: m.macroPunctuation },
  expression: expressionPattern,
};

export const c: Grammar = {
  comment: commentPattern,
  char: charPattern,
  macro: { match: m.macro, greedy: true, alias: "property", inside: macroInside },
  string: stringPattern,
  "class-name": { match: m.className },
  "type-opencl-host": { match: m.typeOpenclHost, alias: "keyword" },
  "boolean-opencl-host": { match: m.booleanOpenclHost, alias: "boolean" },
  "constant-opencl-host": { match: m.constantOpenclHost, alias: "constant" },
  "function-opencl-host": { match: m.functionOpenclHost, alias: "function" },
  keyword: { match: m.keyword },
  constant: { match: m.constant },
  "parallel-keyword": { match: m.parallelKeyword, alias: "keyword" },
  function: { match: m.function },
  number: { match: m.number },
  operator: { match: m.operator },
  punctuation: { match: m.punctuation },
};

// a macro's expression is C again
expressionPattern.inside = c;

export const definition: LanguageDefinition = { prism: "c", grammar: c };
