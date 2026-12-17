// Monkey as Obsidian has it: prism-monkey.js. Token types in Obsidian's order.
import { at, isDigit, isLineStart, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import type { LanguageDefinition } from "./definition";
import { oneOf } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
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
 * The first `^#End` (m and i flags: at a line start, any case, nothing required after it) at `p`
 * or later: its position, or -1. Doesn't depend on where the scan started, so it is memoized;
 * the last answer is kept too (under negative keys): every `p` from the last start up to its
 * answer has the same one, and after a -1 every later `p` has -1 (a long text of unclosed
 * `#Rem`s would otherwise cost the memo's first 64 steps at each of them).
 */
function remEnd(text: string, p: number): number {
  const handle = memo(text, "monkey-rem-end");
  const m = handle();
  if (m) {
    const lastStart = m.get(-1);
    if (lastStart !== undefined && p >= lastStart) {
      const last = m.get(-2)!;
      if (last < 0 || p <= last) return last;
    }
  }
  const e = memoized(handle, p, (k) => {
    const q = nextOccurrence(text, "#", k);
    if (q < 0) return { done: -1 };
    if (isLineStart(text, q) && startsWithI(text, "end", q + 1)) return { done: q };
    return q + 1;
  });
  if (m) {
    m.set(-1, p);
    m.set(-2, e);
  }
  return e;
}

/**
 * `^#Rem\s[\s\S]*?^#End|'.+` (i and m flags): a `#Rem` block at a line start, up to the first
 * `#End` at a line start (it needs one), or a `'` and the rest of its line (at least one
 * character).
 */
const comment: Matcher = (text, from) => {
  let h = nextOccurrence(text, "#", from);
  let a = nextOccurrence(text, "'", from);
  while (h >= 0 || a >= 0) {
    if (h >= 0 && (a < 0 || h < a)) {
      if (isLineStart(text, h) && startsWithI(text, "rem", h + 1) && isSpace(at(text, h + 4))) {
        const e = remEnd(text, h + 5);
        if (e >= 0) return { index: h, length: e + 4 - h };
      }
      h = nextOccurrence(text, "#", h + 1);
    } else {
      if (a + 1 < text.length && !isLineTerminator(text.charCodeAt(a + 1)))
        return { index: a, length: nextLineEnd(text, a + 1) - a };
      a = nextOccurrence(text, "'", a + 1);
    }
  }
  return null;
};

/** `"[^"\r\n]*"` from the quote at `q`: the end, or -1 (a `\r` or `\n` first, or the end). */
function stringEnd(text: string, q: number): number {
  return memoized(memo(text, "monkey-string"), q + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === 0x22) return { done: k + 1 };
    if (c === 0x0a || c === 0x0d) return { done: -1 };
    return k + 1;
  });
}

/** `"[^"\r\n]*"` */
const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    const e = stringEnd(text, q);
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

/**
 * `(^[ \t]*)#.+` (m flag, lookbehind): a `#` after nothing but spaces and tabs on its line, and the
 * rest of the line (at least one character). The line's start has to be at `from` or later.
 */
const preprocessor: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "#", from); q >= 0; q = nextOccurrence(text, "#", q + 1)) {
    if (q + 1 >= text.length || isLineTerminator(text.charCodeAt(q + 1))) continue;
    let l = q;
    while (l > from) {
      const c = text.charCodeAt(l - 1);
      if (c !== 0x20 && c !== 0x09) break;
      l--;
    }
    if (!isLineStart(text, l)) continue;
    return { index: q, length: nextLineEnd(text, q + 1) - q };
  }
  return null;
};

/** `\b\w+(?=\()`: a whole word (it starts at a `\b`) right before a `(`. */
const fn: Matcher = (text, from) => {
  for (let p = text.indexOf("(", from); p >= 0; p = text.indexOf("(", p + 1)) {
    let s = p;
    while (s > 0 && isWord(text.charCodeAt(s - 1))) s--;
    // a word that starts before `from` has no `\b` at or after `from`
    if (s < p && s >= from) return { index: s, length: p - s };
  }
  return null;
};

/** `\b[?%#$]`: one of them right after a word character. */
const typeChar: Matcher = (text, from) => {
  for (let i = Math.max(from, 1); i < text.length; i++) {
    const c = text.charCodeAt(i);
    if ((c === 0x3f || c === 0x25 || c === 0x23 || c === 0x24) && isWord(text.charCodeAt(i - 1)))
      return { index: i, length: 1 };
  }
  return null;
};

const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/**
 * `(?:(?:\b|\B-\.?|\B\.)\d+(?:(?!\.\.)\.\d*)?|\$[\da-f]+)` (i flag) at `p`: the end, or -1.
 */
function numberCoreEnd(text: string, p: number): number {
  const c = at(text, p);
  let k: number;
  if (c === 0x24) {
    k = p + 1;
    while (k < text.length && isHex(text.charCodeAt(k))) k++;
    return k > p + 1 ? k : -1;
  }
  if (isDigit(c)) {
    // `\b` before a digit: no word character before it
    if (isWord(at(text, p - 1))) return -1;
    k = p;
  } else if (c === 0x2d) {
    // `\B-`: no word character before the `-`; `\.?` gives its `.` back if no digit follows
    if (isWord(at(text, p - 1))) return -1;
    k = p + 1;
    if (at(text, k) === 0x2e && isDigit(at(text, k + 1))) k++;
  } else if (c === 0x2e) {
    if (isWord(at(text, p - 1))) return -1;
    k = p + 1;
  } else return -1;
  if (!isDigit(at(text, k))) return -1;
  while (k < text.length && isDigit(text.charCodeAt(k))) k++;
  if (at(text, k) === 0x2e && at(text, k + 1) !== 0x2e) {
    k++;
    while (k < text.length && isDigit(text.charCodeAt(k))) k++;
  }
  return k;
}

/**
 * `((?:\.\.)?)(?:…)` (lookbehind): a number, after a `..` that is not part of the token. With
 * `..` first and no number after it, the number can't start at the first `.` either.
 */
const number: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x2e && at(text, i + 1) === 0x2e) {
      const e = numberCoreEnd(text, i + 2);
      if (e >= 0) return { index: i + 2, length: e - i - 2 };
      continue;
    }
    if (c !== 0x24 && c !== 0x2d && c !== 0x2e && !isDigit(c)) continue;
    const e = numberCoreEnd(text, i);
    if (e >= 0) return { index: i, length: e - i };
  }
  return null;
};

const KEYWORDS = new Set(
  [
    "Abstract",
    "Array",
    "Bool",
    "Case",
    "Catch",
    "Class",
    "Const",
    "Continue",
    "Default",
    "Eachin",
    "Else",
    "ElseIf",
    "End",
    "EndIf",
    "Exit",
    "Extends",
    "Extern",
    "False",
    "Field",
    "Final",
    "Float",
    "For",
    "Forever",
    "Function",
    "Global",
    "If",
    "Implements",
    "Import",
    "Inline",
    "Int",
    "Interface",
    "Local",
    "Method",
    "Module",
    "New",
    "Next",
    "Null",
    "Object",
    "Private",
    "Property",
    "Public",
    "Repeat",
    "Return",
    "Select",
    "Self",
    "Step",
    "Strict",
    "String",
    "Super",
    "Then",
    "Throw",
    "To",
    "True",
    "Try",
    "Until",
    "Void",
    "Wend",
    "While",
  ].map((k) => k.toLowerCase()),
);
const KEYWORD_MAX = 10;

/** The `\w` run at a word start `i`, in lower case (ASCII only: `\w` is), if it is short. */
function wordAtI(text: string, i: number, e: number, max: number): string | undefined {
  return e - i <= max ? text.slice(i, e).toLowerCase() : undefined;
}

/**
 * `\b(?:Abstract|…|While)\b` (i flag): with `\b` on both sides, a keyword is a whole word, so the
 * alternatives' order doesn't matter.
 */
const keyword: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    if (!isWord(text.charCodeAt(i))) continue;
    const e = wordEnd(text, i);
    if (i === 0 || !isWord(text.charCodeAt(i - 1))) {
      const w = wordAtI(text, i, e, KEYWORD_MAX);
      if (w !== undefined && KEYWORDS.has(w)) return { index: i, length: e - i };
    }
    i = e;
  }
  return null;
};

/**
 * `\.\.|<[=>]?|>=?|:?=|(?:[+\-*\/&~|]|\b(?:Mod|Shl|Shr)\b)=?|\b(?:And|Not|Or)\b` (i flag) at `i`:
 * the length, or 0.
 */
function operatorLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const n = at(text, i + 1);
  switch (c) {
    case 0x2e: // .
      return n === 0x2e ? 2 : 0;
    case 0x3c: // <
      return n === 0x3d || n === 0x3e ? 2 : 1;
    case 0x3e: // >
      return n === 0x3d ? 2 : 1;
    case 0x3a: // :
      return n === 0x3d ? 2 : 0;
    case 0x3d: // =
      return 1;
    case 0x2b: // +
    case 0x2d: // -
    case 0x2a: // *
    case 0x2f: // /
    case 0x26: // &
    case 0x7e: // ~
    case 0x7c: // |
      return n === 0x3d ? 2 : 1;
  }
  return 0;
}

const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (isWord(c)) {
      const e = wordEnd(text, i);
      if (i === 0 || !isWord(text.charCodeAt(i - 1))) {
        const w = wordAtI(text, i, e, 3);
        if (w === "mod" || w === "shl" || w === "shr")
          return { index: i, length: e - i + (at(text, e) === 0x3d ? 1 : 0) };
        if (w === "and" || w === "not" || w === "or") return { index: i, length: e - i };
      }
      i = e - 1;
      continue;
    }
    const length = operatorLength(text, i);
    if (length) return { index: i, length };
  }
  return null;
};

export const monkey: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true },
  preprocessor: { match: preprocessor, greedy: true, alias: "property" },
  function: { match: fn },
  "type-char": { match: typeChar, alias: "class-name" },
  number: { match: number },
  keyword: { match: keyword },
  operator: { match: operator },
  punctuation: { match: oneOf(".,:;()[]") },
};

export const definition: LanguageDefinition = { prism: "monkey", grammar: monkey };
