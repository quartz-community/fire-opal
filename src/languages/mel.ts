// MEL (Maya Embedded Language) as Obsidian has it: prism-mel.js. Token types in Obsidian's order.
// A backtick expression (`code`) holds MEL again (`statement.inside = mel`).
import { at, isBoundary, isDigit, isLineStart, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const BACKTICK = 0x60;
const QUOTE = 0x22;

/** A line terminator: what `.` doesn't match. */
const isLT = (c: number) => c === 0x0a || c === 0x0d || c === 0x2028 || c === 0x2029;

/** `[a-z_]` with the `i` flag (no `u`: ASCII letters only) */
const isNameStart = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;

/** `\w*` at `i`: the end. */
function wordsEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `\/\/.*|\/\*[\s\S]*?\*\/` (greedy): the leftmost `//` or a `/*` that has its `*\/`. */
const comment: Matcher = (text, from) => {
  let blocks = true; // a `/*` without a `*/` after it: no later one has one either
  let line = nextOccurrence(text, "//", from);
  let block = nextOccurrence(text, "/*", from);
  for (;;) {
    if (!blocks) block = -1;
    if (line < 0 && block < 0) return null;
    if (block < 0 || (line >= 0 && line < block)) {
      return { index: line, length: nextLineEnd(text, line + 2) - line };
    }
    const close = nextBlockClose(text, block + 2);
    if (close >= 0) return { index: block, length: close + 2 - block };
    blocks = false;
  }
};

/**
 * The body of `` `(?:\\.|[^\\`])*` `` or `"(?:\\.|[^\\"\r\n])*"` from `k` (after the opening
 * quote): the end of the closing quote, or -1. The alternatives start with different characters,
 * so there is one way through: a backslash before a line terminator (or at the end) fails it.
 */
function bodyEnd(text: string, k: number, quote: number, name: string): number {
  return memoized(memo(text, name), k, (i) => {
    if (i >= text.length) return { done: -1 };
    const c = text.charCodeAt(i);
    if (c === quote) return { done: i + 1 };
    if (c === BACKSLASH) {
      if (i + 1 >= text.length || isLT(text.charCodeAt(i + 1))) return { done: -1 };
      return i + 2;
    }
    // the string's class leaves out `\r` and `\n` (not U+2028, U+2029)
    if (quote === QUOTE && (c === 0x0a || c === 0x0d)) return { done: -1 };
    return i + 1;
  });
}

/** A quoted text (greedy): the leftmost opening quote whose body closes. */
function quoted(q: string, name: string): Matcher {
  const quote = q.charCodeAt(0);
  return (text, from) => {
    for (let s = nextOccurrence(text, q, from); s >= 0; s = nextOccurrence(text, q, s + 1)) {
      const end = bodyEnd(text, s + 1, quote, name);
      if (end >= 0) return { index: s, length: end - s };
    }
    return null;
  };
}

/** `^`|`$` (not multiline) */
const delimiter: Matcher = (text, from) => {
  if (from === 0 && text.charCodeAt(0) === BACKTICK) return { index: 0, length: 1 };
  const last = text.length - 1;
  return last >= from && text.charCodeAt(last) === BACKTICK ? { index: last, length: 1 } : null;
};

/** `[\s\S]+` */
const everything: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

/** `\$\w+` */
const variable: Matcher = (text, from) => {
  for (let s = text.indexOf("$", from); s >= 0; s = text.indexOf("$", s + 1)) {
    if (isWord(at(text, s + 1))) return { index: s, length: wordsEnd(text, s + 1) - s };
  }
  return null;
};

const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

/** `\b0x[\da-fA-F]+\b|\b\d+(?:\.\d*)?|\B\.\d+` */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (isDigit(c)) {
      if (!isBoundary(text, s)) continue;
      if (c === 0x30 && at(text, s + 1) === 0x78) {
        let e = s + 2;
        while (e < text.length && isHex(text.charCodeAt(e))) e++;
        if (e > s + 2 && !isWord(at(text, e))) return { index: s, length: e - s };
      }
      let e = s + 1;
      while (e < text.length && isDigit(text.charCodeAt(e))) e++;
      if (at(text, e) === 0x2e) {
        e++;
        while (e < text.length && isDigit(text.charCodeAt(e))) e++;
      }
      return { index: s, length: e - s };
    }
    // \B before a `.`: no word character before it
    if (c === 0x2e && !isWord(at(text, s - 1)) && isDigit(at(text, s + 1))) {
      let e = s + 2;
      while (e < text.length && isDigit(text.charCodeAt(e))) e++;
      return { index: s, length: e - s };
    }
    // inside a word no `\b` (and no `\B` before a `.`)
    if (isWord(c)) s = wordsEnd(text, s) - 1;
  }
  return null;
};

/** `-[^\d\W]\w*` */
const flag: Matcher = (text, from) => {
  for (let s = text.indexOf("-", from); s >= 0; s = text.indexOf("-", s + 1)) {
    const c = at(text, s + 1);
    if (c >= 0 && isWord(c) && !isDigit(c)) return { index: s, length: wordsEnd(text, s + 2) - s };
  }
  return null;
};

const keyword = words([
  "break",
  "case",
  "continue",
  "default",
  "do",
  "else",
  "float",
  "for",
  "global",
  "if",
  "in",
  "int",
  "matrix",
  "proc",
  "return",
  "string",
  "switch",
  "vector",
  "while",
]);

/** `(?!\s*(?:\.(?!\.)|[[{=]))` at `i` */
function notMemberOrAssignment(text: string, i: number): boolean {
  while (i < text.length && isSpace(text.charCodeAt(i))) i++;
  const c = at(text, i);
  if (c === 0x2e) return at(text, i + 1) === 0x2e;
  return c !== 0x5b && c !== 0x7b && c !== 0x3d;
}

/** `[ \t]*` at `i`: the end. */
function blanksEnd(text: string, i: number): number {
  for (;;) {
    const c = at(text, i);
    if (c !== 0x20 && c !== 0x09) return i;
    i++;
  }
}

/** `[a-z_]\w*\b(?!…)` at `i` (the `\b` after a maximal `\w*` always holds): the end, or -1. */
function statementName(text: string, i: number): number {
  if (!isNameStart(at(text, i))) return -1;
  const e = wordsEnd(text, i + 1);
  return notMemberOrAssignment(text, e) ? e : -1;
}

/**
 * `((?:^|[{;])[ \t]*)[a-z_]\w*\b(?!\s*(?:\.(?!\.)|[[{=]))|\b[a-z_]\w*(?=[ \t]*\()` (greedy,
 * lookbehind, `im`): the leftmost start `p`, the first alternative before the second at each.
 */
const fn: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    const c = text.charCodeAt(p);
    // `^` (a line start), then `[{;]`
    if (isLineStart(text, p)) {
      const k = blanksEnd(text, p);
      const e = statementName(text, k);
      if (e >= 0) return { index: k, length: e - k };
    }
    if (c === 0x7b || c === 0x3b) {
      const k = blanksEnd(text, p + 1);
      const e = statementName(text, k);
      if (e >= 0) return { index: k, length: e - k };
    }
    if (isWord(c)) {
      const e = wordsEnd(text, p + 1);
      // `\b[a-z_]\w*(?=[ \t]*\()`: a word run's start (inside it, no `\b`)
      if (isNameStart(c) && (p === 0 || !isWord(text.charCodeAt(p - 1)))) {
        if (at(text, blanksEnd(text, e)) === 0x28) return { index: p, length: e - p };
      }
      // the rest of the run: no line start, no `{` or `;`, no `\b`
      p = e - 1;
    }
  }
  return null;
};

/** `<<|>>` */
const tensorPunctuation: Matcher = (text, from) => {
  for (let s = from; s + 1 < text.length; s++) {
    const c = text.charCodeAt(s);
    if ((c === 0x3c || c === 0x3e) && text.charCodeAt(s + 1) === c) return { index: s, length: 2 };
  }
  return null;
};

/** `\+[+=]?|-[-=]?|&&|\|\||[<>]=?|[*\/!=]=?|[%^]` */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    const d = at(text, s + 1);
    switch (c) {
      case 0x2b: // +
        return { index: s, length: d === 0x2b || d === 0x3d ? 2 : 1 };
      case 0x2d: // -
        return { index: s, length: d === 0x2d || d === 0x3d ? 2 : 1 };
      case 0x26: // &
      case 0x7c: // |
        if (d === c) return { index: s, length: 2 };
        break;
      case 0x3c: // <
      case 0x3e: // >
      case 0x2a: // *
      case 0x2f: // /
      case 0x21: // !
      case 0x3d: // =
        return { index: s, length: d === 0x3d ? 2 : 1 };
      case 0x25: // %
      case 0x5e: // ^
        return { index: s, length: 1 };
    }
  }
  return null;
};

const statement: Pattern = { match: everything };

export const mel: Grammar = {
  comment: { match: comment, greedy: true },
  code: {
    match: quoted("`", "mel-code"),
    greedy: true,
    alias: "italic",
    inside: {
      delimiter: { match: delimiter, alias: "punctuation" },
      statement,
    },
  },
  string: { match: quoted('"', "mel-string"), greedy: true },
  variable: { match: variable },
  number: { match: number },
  flag: { match: flag, alias: "operator" },
  keyword: { match: keyword },
  function: { match: fn, greedy: true },
  "tensor-punctuation": { match: tensorPunctuation, alias: "punctuation" },
  operator: { match: operator },
  punctuation: { match: oneOf(".,:;?[](){}") },
};

statement.inside = mel;

export const definition: LanguageDefinition = { prism: "mel", grammar: mel };
