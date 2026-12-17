// ARFF (Weka's Attribute-Relation File Format) as Obsidian has it: prism-arff.js (no other
// component changes it, no hook). Token types in Obsidian's order; only `string` is greedy.
import { isBoundary, isDigit, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const LF = 0x0a;
const CR = 0x0d;

/** `%.*` */
const comment: Matcher = (text, from) => {
  const s = nextOccurrence(text, "%", from);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 1) - s };
};

/**
 * The end of the string whose loop starts at `k` (after its opening quote `q`), or -1:
 * `(?:\\.|(?!\1)[^\\\r\n])*\1`. A backslash takes the next character unless it is a line
 * terminator (`.`); `[^\\\r\n]` takes U+2028 and U+2029 but stops at `\r` and `\n`. Giving loop
 * iterations back never helps: every iteration starts with a backslash or a character other than
 * the quote, so no given-back position has the closing quote. Where a scan from a position ends
 * doesn't depend on where it started, so long scans are memoized (one memo per quote kind).
 */
function stringEnd(text: string, k: number, q: number): number {
  return memoized(memo(text, q === 0x22 ? "arff-string-dq" : "arff-string-sq"), k, (p) => {
    if (p >= text.length) return { done: -1 };
    const c = text.charCodeAt(p);
    if (c === q) return { done: p + 1 };
    if (c === BACKSLASH) {
      if (p + 1 >= text.length || isLineTerminator(text.charCodeAt(p + 1))) return { done: -1 };
      return p + 2;
    }
    if (c === LF || c === CR) return { done: -1 };
    return p + 1;
  });
}

/** `(["'])(?:\\.|(?!\1)[^\\\r\n])*\1` (greedy) */
const string: Matcher = (text, from) => {
  let d = nextOccurrence(text, '"', from);
  let s = nextOccurrence(text, "'", from);
  for (;;) {
    if (d < 0 && s < 0) return null;
    if (d >= 0 && (s < 0 || d < s)) {
      const end = stringEnd(text, d + 1, 0x22);
      if (end >= 0) return { index: d, length: end - d };
      d = nextOccurrence(text, '"', d + 1);
    } else {
      const end = stringEnd(text, s + 1, 0x27);
      if (end >= 0) return { index: s, length: end - s };
      s = nextOccurrence(text, "'", s + 1);
    }
  }
};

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

const KEYWORDS = ["attribute", "data", "end", "relation"];

/** `@(?:attribute|data|end|relation)\b` with `i` */
const keyword: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "@", from); s >= 0; s = nextOccurrence(text, "@", s + 1)) {
    for (const w of KEYWORDS) {
      if (startsWithI(text, w, s + 1) && isBoundary(text, s + 1 + w.length))
        return { index: s, length: w.length + 1 };
    }
  }
  return null;
};

/** The end of the `\d+` that starts at `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `\b\d+(?:\.\d+)?\b`. The integer part takes every digit (giving digits back leaves a digit
 * after it: no `\b`); the fraction is taken whole when a `\b` follows it, else skipped (its
 * digits given back the same way), and the integer part then needs a `\b` after it. A start
 * needs a `\b` before its digit, so a failed start skips the rest of its word.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    if (isDigit(c) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      const d = digitsEnd(text, i + 1);
      if (d + 1 < n && text.charCodeAt(d) === 0x2e && isDigit(text.charCodeAt(d + 1))) {
        const f = digitsEnd(text, d + 2);
        if (isBoundary(text, f)) return { index: i, length: f - i };
      }
      if (isBoundary(text, d)) return { index: i, length: d - i };
    }
    // past the word (no `\b` before a digit inside it)
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

export const arff: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  keyword: { match: keyword },
  number: { match: number },
  punctuation: { match: oneOf("{},") },
};

export const definition: LanguageDefinition = { prism: "arff", grammar: arff };
