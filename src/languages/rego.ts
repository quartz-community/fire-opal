// Rego (Open Policy Agent) as Obsidian has it: prism-rego.js, no other component changes it, no
// hook. Token types in Obsidian's order.
import { at, isDigit, isLineTerminator, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** `[a-z_]` (i flag, no u: ASCII letters only) */
const isNameStart = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;

/** `\w*` at `i`: the end. */
function wordsEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `\d*` at `i`: the end. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `"(?:\\.|[^\\"\r\n])*"` at the quote `q`: the end, or -1. Deterministic: the loop's steps start
 * with a backslash or with no quote, so giving one back never puts a `"` where the closing one
 * is needed. `\\.` takes no line terminator (U+2028 and U+2029 included), the body takes U+2028
 * and U+2029 but no `\r` or `\n`. Where the scan ends doesn't depend on where it started:
 * memoized.
 */
function dqEnd(text: string, q: number): number {
  return memoized(memo(text, "rego-dq"), q + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === 0x5c) {
      const n = at(text, k + 1);
      return n < 0 || isLineTerminator(n) ? { done: -1 } : k + 2;
    }
    if (c === 0x22) return { done: k + 1 };
    if (c === 0x0a || c === 0x0d) return { done: -1 };
    return k + 1;
  });
}

/** `` `[^`]*` `` at the backtick `b`: the end, or -1. */
function btEnd(text: string, b: number): number {
  const k = nextOccurrence(text, "`", b + 1);
  return k < 0 ? -1 : k + 1;
}

/** `#.*` */
const comment: Matcher = (text, from) => {
  const s = nextOccurrence(text, "#", from);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 1) - s };
};

/** `(?=\s*:(?!=))` at `i` */
function colonFollows(text: string, i: number): boolean {
  const k = skipSpace(text, i);
  return at(text, k) === 0x3a && at(text, k + 1) !== 0x3d;
}

/**
 * `(^|[^\\.])(?:"…"|`[^`]*`|\b[a-z_]\w*\b)(?=\s*:(?!=))` (i flag, greedy): the key at `q` comes
 * after a character other than `\` and `.` (from `from` on), or at the start of the text. A name
 * is a whole word run (`\b` on both sides: `\w*` giving back breaks the second).
 */
const property: Matcher = (text, from) => {
  for (let q = from === 0 ? 0 : from + 1; q < text.length; q++) {
    const c = text.charCodeAt(q);
    const before = at(text, q - 1);
    if (isWord(c)) {
      // a word run: only its start can be a name (`\b`), and only after an allowed character
      const e = wordsEnd(text, q);
      if (
        isNameStart(c) &&
        !isWord(before) &&
        before !== 0x5c &&
        before !== 0x2e &&
        colonFollows(text, e)
      )
        return { index: q, length: e - q };
      q = e - 1;
      continue;
    }
    if (before === 0x5c || before === 0x2e) continue;
    let end = -1;
    if (c === 0x22) end = dqEnd(text, q);
    else if (c === 0x60) end = btEnd(text, q);
    if (end >= 0 && colonFollows(text, end)) return { index: q, length: end - q };
  }
  return null;
};

/**
 * `(^|[^\\])"(?:\\.|[^\\"\r\n])*"|`[^`]*`` (greedy): the lookbehind belongs to the first
 * alternative only. At one start `p`: a `"` at `p` when `p` is 0, then a `"` after a character
 * at `p` other than `\`, then a backtick at `p` (so `` `"a"` `` is the string `"a"`, its
 * backtick no part of it).
 */
const string: Matcher = (text, from) => {
  let q = nextOccurrence(text, '"', from === 0 ? 0 : from + 1);
  let b = nextOccurrence(text, "`", from);
  while (q >= 0 || b >= 0) {
    // the start of the `"` alternative: the character before the quote (or 0 for `^`)
    const p = q === 0 ? 0 : q - 1;
    if (q >= 0 && (b < 0 || p <= b)) {
      if (q === 0 || text.charCodeAt(q - 1) !== 0x5c) {
        const e = dqEnd(text, q);
        if (e >= 0) return { index: q, length: e - q };
      }
      q = nextOccurrence(text, '"', q + 1);
    } else {
      const e = btEnd(text, b);
      if (e >= 0) return { index: b, length: e - b };
      // no backtick after it: none later closes either
      b = -1;
    }
  }
  return null;
};

const KEYWORDS = [
  "as",
  "default",
  "else",
  "import",
  "not",
  "null",
  "package",
  "set",
  "some",
  "with",
];
const KEYWORDS_BY_FIRST: Array<string[] | undefined> = [];
for (const w of KEYWORDS) (KEYWORDS_BY_FIRST[w.charCodeAt(0)] ??= []).push(w);

/** `\b(?:as|default|else|import|not|null|package|set(?=\s*\()|some|with)\b` */
const keyword: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const e = wordsEnd(text, s);
    const candidates = KEYWORDS_BY_FIRST[c];
    if (candidates && !isWord(at(text, s - 1))) {
      for (const w of candidates) {
        if (s + w.length !== e || !text.startsWith(w, s)) continue;
        if (w === "set" && at(text, skipSpace(text, e)) !== 0x28) continue;
        return { index: s, length: w.length };
      }
    }
    s = e - 1;
  }
  return null;
};

/** `\b(?:false|true)\b` */
const boolean: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const e = wordsEnd(text, s);
    if (!isWord(at(text, s - 1))) {
      const n = e - s;
      if ((n === 5 && text.startsWith("false", s)) || (n === 4 && text.startsWith("true", s)))
        return { index: s, length: n };
    }
    s = e - 1;
  }
  return null;
};

/**
 * `\b[a-z_]\w*\b(?:\s*\.\s*\b[a-z_]\w*\b)*(?=\s*\()` (i flag): a chain of names joined by dots,
 * then a `(`. The repetitions only give back to an end followed by `.`, where the lookahead
 * fails, so only the whole chain's end counts; every name start inside a failed chain fails the
 * same way, so the search goes on after it.
 */
const fn: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    let e = wordsEnd(text, s);
    if (!isNameStart(c) || isWord(at(text, s - 1))) {
      s = e - 1;
      continue;
    }
    for (;;) {
      const dot = skipSpace(text, e);
      if (at(text, dot) !== 0x2e) break;
      const n = skipSpace(text, dot + 1);
      if (!isNameStart(at(text, n))) break;
      e = wordsEnd(text, n + 1);
    }
    if (at(text, skipSpace(text, e)) === 0x28) return { index: s, length: e - s };
    s = e - 1;
  }
  return null;
};

/** `\b\w+\b(?=\s*\.)` */
const namespace: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    const e = wordsEnd(text, s);
    if (!isWord(at(text, s - 1)) && at(text, skipSpace(text, e)) === 0x2e)
      return { index: s, length: e - s };
    s = e - 1;
  }
  return null;
};

/**
 * `\d+(?:\.\d+)?(?:e[+-]?\d+)?\b` (i flag) at `d`: the end, or -1. Backtracking: without the
 * closing `\b` the exponent is given back, then the fraction (after which the `.` gives the
 * `\b`); the digits can't stop inside their run.
 */
function numberEnd(text: string, d: number): number {
  const intEnd = digitsEnd(text, d);
  const fracEnd =
    at(text, intEnd) === 0x2e && isDigit(at(text, intEnd + 1)) ? digitsEnd(text, intEnd + 1) : -1;
  const base = fracEnd >= 0 ? fracEnd : intEnd;
  const e = at(text, base);
  if (e === 0x65 || e === 0x45) {
    let k = base + 1;
    const sign = at(text, k);
    if (sign === 0x2b || sign === 0x2d) k++;
    if (isDigit(at(text, k))) {
      const end = digitsEnd(text, k);
      if (!isWord(at(text, end))) return end;
    }
  }
  if (!isWord(at(text, base))) return base;
  return fracEnd >= 0 ? intEnd : -1;
}

/** `-?\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b` (i flag): a `-` right before the digits is taken along. */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (isDigit(c) && !isWord(at(text, s - 1))) {
      const end = numberEnd(text, s);
      if (end >= 0) {
        const start = s - 1 >= from && text.charCodeAt(s - 1) === 0x2d ? s - 1 : s;
        return { index: start, length: end - start };
      }
    }
    s = wordsEnd(text, s) - 1;
  }
  return null;
};

/** `[-+*\/%|&]|[<>:=]=?|!=|\b_\b` */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    switch (c) {
      case 0x2d: // -
      case 0x2b: // +
      case 0x2a: // *
      case 0x2f: // /
      case 0x25: // %
      case 0x7c: // |
      case 0x26: // &
        return { index: s, length: 1 };
      case 0x3c: // <
      case 0x3e: // >
      case 0x3a: // :
      case 0x3d: // =
        return { index: s, length: at(text, s + 1) === 0x3d ? 2 : 1 };
      case 0x21: // !
        if (at(text, s + 1) === 0x3d) return { index: s, length: 2 };
        break;
      case 0x5f: // _
        if (!isWord(at(text, s - 1)) && !isWord(at(text, s + 1))) return { index: s, length: 1 };
        break;
    }
  }
  return null;
};

export const rego: Grammar = {
  comment: { match: comment },
  property: { match: property, greedy: true },
  string: { match: string, greedy: true },
  keyword: { match: keyword },
  boolean: { match: boolean },
  function: {
    match: fn,
    inside: {
      namespace: { match: namespace },
      punctuation: { match: oneOf(".") },
    },
  },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf(",;.[]{}()") },
};

export const definition: LanguageDefinition = { prism: "rego", grammar: rego };
