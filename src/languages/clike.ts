// C-like as Obsidian has it: prism-clike.js, the base that 33 of Prism's languages extend
// (`Prism.languages.extend('clike', …)` copies it): JavaScript, C, C++, Java, C#, Go, Kotlin, …
// Obsidian's bundle has the older `class-name` (no `i` flag, no `trait`, no `catch (`), which the
// effective grammar (`scripts/dump-grammar.ts clike`) shows. Token types in Obsidian's order.
// The matchers are exported (`clikeMatchers`) for the languages built on it.
import { at, isDigit, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { afterStartOrAt, oneOf, words } from "../core/match";
import { memo, memoized, nextBlockClose, nextLineEnd } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;

/** Whether `text[i]` is `c` (a one-character string). */
function is(text: string, i: number, c: string): boolean {
  return i < text.length && text.charCodeAt(i) === c.charCodeAt(0);
}

// ------------------------------------------------------------------------------------- comments

/** `(^|[^\\])\/\*[\s\S]*?(?:\*\/|$)` (greedy): a block comment, to the end if unclosed. */
const blockComment = afterStartOrAt(
  "/",
  (c) => c !== BACKSLASH,
  (text, q) => {
    if (!is(text, q + 1, "*")) return -1;
    const close = nextBlockClose(text, q + 2);
    return close < 0 ? text.length : close + 2;
  },
);

/** `(^|[^\\:])\/\/.*` (greedy) */
const lineComment = afterStartOrAt(
  "/",
  (c) => c !== BACKSLASH && c !== 0x3a,
  (text, q) => (is(text, q + 1, "/") ? nextLineEnd(text, q + 2) : -1),
);

// -------------------------------------------------------------------------------------- strings

/**
 * `(["'])(?:\\(?:\r\n|[\s\S])|(?!\1)[^\\\r\n])*\1` at `i`: a quoted string. The end, or -1. A
 * backslash takes the next character (\r\n as one); a \r or \n ends the string unclosed, U+2028
 * and U+2029 don't.
 */
export function quotedEnd(text: string, i: number): number {
  const q = at(text, i);
  if (q !== 0x22 && q !== 0x27) return -1;
  // where the body from a position ends doesn't depend on where the string started: with every
  // later quote escaped, each quote would scan to the end of the line
  return memoized(memo(text, q === 0x22 ? "string-dq" : "string-sq"), i + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === BACKSLASH) {
      if (k + 1 >= text.length) return { done: -1 };
      return k + (text.startsWith("\r\n", k + 1) ? 3 : 2);
    }
    if (c === q) return { done: k + 1 };
    return c === 0x0a || c === 0x0d ? { done: -1 } : k + 1;
  });
}

/** The string pattern: the first quote that starts a closed string. */
const string: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c !== 0x22 && c !== 0x27) continue;
    const end = quotedEnd(text, i);
    if (end >= 0) return { index: i, length: end - i };
  }
  return null;
};

// ---------------------------------------------------------------------------------- class names

const CLASS_KEYWORDS = ["class", "extends", "implements", "instanceof", "interface", "new"];

/**
 * `(\b(?:class|extends|implements|instanceof|interface|new)\s+)[\w.\\]+`: the name after a
 * keyword. The keywords share no prefix that a later one could match after an earlier one failed
 * (`in` alone isn't one), so the first that matches at a start is the only one; `\s+` gives back
 * nothing a name could start with.
 */
const classNameAfterKeyword: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const first = text.charCodeAt(s);
    if (!isWord(first)) continue;
    // a word: only its start is a `\b` before a word character (a run that starts at `from` may
    // continue a word before it)
    const atStart = s === 0 || !isWord(text.charCodeAt(s - 1));
    // c(lass), e(xtends), i(mplements|nstanceof|nterface), n(ew)
    if (atStart && (first === 0x63 || first === 0x65 || first === 0x69 || first === 0x6e)) {
      const m = afterClassKeyword(text, s);
      if (m) return m;
    }
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

/** The class name after a keyword that starts at the word start `s`, if any. */
function afterClassKeyword(text: string, s: number): Match | null {
  for (const kw of CLASS_KEYWORDS) {
    if (!text.startsWith(kw, s)) continue;
    const k = s + kw.length;
    if (!isSpace(at(text, k))) return null;
    const q = skipSpace(text, k);
    let e = q;
    while (e < text.length) {
      const c = text.charCodeAt(e);
      if (isWord(c) || c === 0x2e || c === BACKSLASH) e++;
      else break;
    }
    return e > q ? { index: q, length: e - q } : null;
  }
  return null;
}

// ------------------------------------------------------------------------------------ functions

/**
 * `\b\w+(?=\()`: a word followed by `(`. Only a word's start is a `\b` before a word character,
 * and giving back part of the word leaves a word character before the `(`, so the whole word is
 * the only candidate. From one `(` to the next: the word right before each (words before `(`s in
 * order give the matches in order).
 */
const functionName: Matcher = (text, from) => {
  for (let p = text.indexOf("(", from); p >= 0; p = text.indexOf("(", p + 1)) {
    let r = p;
    while (r > from && isWord(text.charCodeAt(r - 1))) r--;
    if (r === p) continue;
    // a word that reaches `from` may continue before it: no `\b` there
    if (r === from && r > 0 && isWord(text.charCodeAt(r - 1))) continue;
    return { index: r, length: p - r };
  }
  return null;
};

// -------------------------------------------------------------------------------------- numbers

/** `[\da-f]` with the `i` flag (ASCII only without `u`). */
function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
}

/** `(?:e[+-]?\d+)?` (`i` flag) at `i`: its end (`i` when it's absent). */
function exponentEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c !== 0x65 && c !== 0x45) return i;
  let k = i + 1;
  if (is(text, k, "+") || is(text, k, "-")) k++;
  if (!isDigit(at(text, k))) return i;
  while (k < text.length && isDigit(text.charCodeAt(k))) k++;
  return k;
}

/** `\d+` at `i`: its end. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `\b0x[\da-f]+\b|(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:e[+-]?\d+)?` (`i` flag). The first two
 * alternatives start at a digit that starts a word (`\b`); the third at a `.` without a word
 * character before it (`\B`) and a digit after it. Everything after `\d+` is optional, so the
 * greedy path is the one taken. A hex run ends before a non-word character or not at all (each
 * hex digit is a word character, so giving one back can't reach a `\b`).
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (isWord(c)) {
      const start = i;
      // past the word: no `\b` inside it, and its end is no `.`
      while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
      if (!isDigit(c) || (start > 0 && isWord(text.charCodeAt(start - 1)))) continue;
      if (c === 0x30) {
        const x = at(text, start + 1);
        if ((x === 0x78 || x === 0x58) && isHex(at(text, start + 2))) {
          let k = start + 3;
          while (k < n && isHex(text.charCodeAt(k))) k++;
          if (!isWord(at(text, k))) return { index: start, length: k - start };
        }
      }
      let k = digitsEnd(text, start + 1);
      if (is(text, k, ".")) k = digitsEnd(text, k + 1);
      k = exponentEnd(text, k);
      return { index: start, length: k - start };
    }
    if (c === 0x2e && isDigit(at(text, i + 1)) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      const k = exponentEnd(text, digitsEnd(text, i + 2));
      return { index: i, length: k - i };
    }
  }
  return null;
};

// ----------------------------------------------------------------------------------- operators

/** `[<>]=?|[!=]=?=?|--?|\+\+?|&&?|\|\|?|[?*\/~^%]` at `i`: the length, or 0. */
function operatorLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  switch (c) {
    case 0x3c: // <
    case 0x3e: // >
      return is(text, i + 1, "=") ? 2 : 1;
    case 0x21: // !
    case 0x3d: // =
      return is(text, i + 1, "=") ? (is(text, i + 2, "=") ? 3 : 2) : 1;
    case 0x2d: // -
    case 0x2b: // +
    case 0x26: // &
    case 0x7c: // |
      return text.charCodeAt(i + 1) === c ? 2 : 1;
    case 0x3f: // ?
    case 0x2a: // *
    case 0x2f: // /
    case 0x7e: // ~
    case 0x5e: // ^
    case 0x25: // %
      return 1;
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

const KEYWORDS = [
  "break",
  "catch",
  "continue",
  "do",
  "else",
  "finally",
  "for",
  "function",
  "if",
  "in",
  "instanceof",
  "new",
  "null",
  "return",
  "throw",
  "try",
  "while",
];

/** clike's matchers, for the languages built on it (JavaScript, C, Java, …). */
export const clikeMatchers = {
  blockComment,
  lineComment,
  string,
  classNameAfterKeyword,
  /** `[.\\]`: punctuation inside a class name. */
  classNamePunctuation: oneOf(".\\"),
  keyword: words(KEYWORDS),
  boolean: words(["false", "true"]),
  function: functionName,
  number,
  operator,
  punctuation: oneOf("{}[];(),.:"),
};

const m = clikeMatchers;

export const clike: Grammar = {
  comment: [
    { match: m.blockComment, greedy: true },
    { match: m.lineComment, greedy: true },
  ],
  string: { match: m.string, greedy: true },
  "class-name": {
    match: m.classNameAfterKeyword,
    inside: { punctuation: { match: m.classNamePunctuation } },
  },
  keyword: { match: m.keyword },
  boolean: { match: m.boolean },
  function: { match: m.function },
  number: { match: m.number },
  operator: { match: m.operator },
  punctuation: { match: m.punctuation },
};

export const definition: LanguageDefinition = { prism: "clike", grammar: clike };
