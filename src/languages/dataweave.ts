// DataWeave as Obsidian has it: prism-dataweave.js (no component modifies it, no hook). Token
// types in Obsidian's order.
import { at, isBoundary, isDigit, isLineTerminator, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const isLetter = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);

/** The end of the run of `\w` at `i`. */
function wordsEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `nextOccurrence`, but a needle within the next few characters is found by looking at them
 * (cheaper than the lookup: Prism's rematch cascades search again and again just ahead).
 */
function find(text: string, needle: string, from: number): number {
  const first = needle.charCodeAt(0);
  const end = Math.min(text.length - needle.length, from + 16);
  for (let i = from; i <= end; i++) {
    if (text.charCodeAt(i) === first && text.startsWith(needle, i)) return i;
  }
  return end < text.length - needle.length ? nextOccurrence(text, needle, end + 1) : -1;
}

/** The leftmost of the next occurrences of `needles` from `from`, or -1. */
function nextOf(text: string, needles: readonly string[], from: number): number {
  let best = -1;
  for (const n of needles) {
    const i = find(text, n, from);
    if (i >= 0 && (best < 0 || i < best)) best = i;
  }
  return best;
}

/** `[\w/:.?=&-]` */
const isUrlChar = (c: number) =>
  isWord(c) ||
  c === 0x2f ||
  c === 0x3a ||
  c === 0x2e ||
  c === 0x3f ||
  c === 0x3d ||
  c === 0x26 ||
  c === 0x2d;
/** `[\w:.?=&-]` */
const isUrnChar = (c: number) => c !== 0x2f && isUrlChar(c);

/**
 * `\b[A-Za-z]+:\/\/[\w/:.?=&-]+|\burn:[\w:.?=&-]+`: both need a `:` right after a run of
 * letters that starts at a `\b`, so the search jumps from one `:` to the next and looks back. The
 * start is the run of letters before the `:` (a shorter run would start inside it, at no `\b`),
 * and the colons in order give the starts in order.
 */
const url: Matcher = (text, from) => {
  for (let c = find(text, ":", from); c >= 0; c = find(text, ":", c + 1)) {
    let s = c;
    while (s > from && isLetter(text.charCodeAt(s - 1))) s--;
    if (s === c || isWord(at(text, s - 1))) continue;
    if (text.startsWith("//", c + 1) && isUrlChar(at(text, c + 3))) {
      let k = c + 4;
      while (k < text.length && isUrlChar(text.charCodeAt(k))) k++;
      return { index: s, length: k - s };
    }
    if (c - s === 3 && text.startsWith("urn", s) && isUrnChar(at(text, c + 1))) {
      let k = c + 2;
      while (k < text.length && isUrnChar(text.charCodeAt(k))) k++;
      return { index: s, length: k - s };
    }
  }
  return null;
};

/** `"(?:\\.|[^\\"\r\n])*` from `k` (after the quote): where the loop stops. */
function propertyStringStop(text: string, k: number): number {
  return memoized(memo(text, "dataweave-property-string"), k, (p) => {
    if (p >= text.length) return { done: p };
    const c = text.charCodeAt(p);
    if (c === 0x5c) {
      const n = at(text, p + 1);
      return n < 0 || isLineTerminator(n) ? { done: p } : p + 2;
    }
    return c === 0x22 || c === 0x0a || c === 0x0d ? { done: p } : p + 1;
  });
}

/** `(?:"(?:\\.|[^\\"\r\n])*"|\b\w+)(?=\s*[:@])` at `p`: the end, or -1. */
function propertyName(text: string, p: number): number {
  const c = at(text, p);
  let e: number;
  if (c === 0x22) {
    const stop = propertyStringStop(text, p + 1);
    if (at(text, stop) !== 0x22) return -1;
    e = stop + 1;
  } else if (c >= 0 && isWord(c) && !isWord(at(text, p - 1))) e = wordsEnd(text, p);
  else return -1;
  const f = at(text, skipSpace(text, e));
  return f === 0x3a || f === 0x40 ? e : -1;
}

/** `(?:\b\w+#)?(?:"(?:\\.|[^\\"\r\n])*"|\b\w+)(?=\s*[:@])` */
const property: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x22) {
      const e = propertyName(text, s);
      if (e >= 0) return { index: s, length: e - s };
      continue;
    }
    if (!isWord(c)) continue;
    const runEnd = wordsEnd(text, s);
    if (!isWord(at(text, s - 1))) {
      // with the namespace prefix `\w+#` (the whole run: `#` is no word character), then
      // without it (the run alone, which then has a `#` after it: no match either way)
      const e = at(text, runEnd) === 0x23 ? propertyName(text, runEnd + 1) : propertyName(text, s);
      if (e >= 0) return { index: s, length: e - s };
    }
    s = runEnd - 1;
  }
  return null;
};

const QUOTES = ['"', "'", "`"];
const isQuote = (c: number) => c === 0x22 || c === 0x27 || c === 0x60;
const STRING_MEMOS: Record<number, string> = {
  0x22: "dataweave-string-dq",
  0x27: "dataweave-string-sq",
  0x60: "dataweave-string-bq",
};

/** The next quote from `from` (the next 16 characters directly, then by lookup), or -1. */
function nextQuote(text: string, from: number): number {
  const end = Math.min(text.length, from + 16);
  for (let i = from; i < end; i++) if (isQuote(text.charCodeAt(i))) return i;
  return end < text.length ? nextOf(text, QUOTES, end) : -1;
}

/** `(?:\\[\s\S]|(?!\1)[^\\])*\1` after the quote `q` at `s`: the closing quote, or -1. */
function stringClose(text: string, s: number, q: number): number {
  // a short body directly (the rematch cascades match the same short strings again and again)
  const limit = Math.min(text.length, s + 65);
  let p = s + 1;
  while (p < limit) {
    const c = text.charCodeAt(p);
    if (c === q) return p;
    p += c === 0x5c ? 2 : 1;
  }
  if (p >= text.length) return -1;
  return memoized(memo(text, STRING_MEMOS[q]!), s + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === 0x5c) return k + 1 < text.length ? k + 2 : { done: -1 };
    return c === q ? { done: k } : k + 1;
  });
}

/** `(["'`])(?:\\[\s\S]|(?!\1)[^\\])*\1` */
const string: Matcher = (text, from) => {
  for (let s = nextQuote(text, from); s >= 0; s = nextQuote(text, s + 1)) {
    const stop = stringClose(text, s, text.charCodeAt(s));
    if (stop >= 0) return { index: s, length: stop + 1 - s };
  }
  return null;
};

const MIME_TYPES = ["application", "audio", "image", "multipart", "text", "video"];
const isMimeChar = (c: number) => isWord(c) || c === 0x2b || c === 0x2d;

/** The next of the MIME words from `from` (the next 16 characters directly, then by lookup). */
function nextMimeWord(text: string, from: number): number {
  const end = Math.min(text.length, from + 16);
  for (let i = from; i < end; i++) {
    const c = text.charCodeAt(i);
    // a, i, m, t, v
    if (c === 0x61 || c === 0x69 || c === 0x6d || c === 0x74 || c === 0x76)
      for (const w of MIME_TYPES) if (text.startsWith(w, i)) return i;
  }
  return end < text.length ? nextOf(text, MIME_TYPES, end) : -1;
}

/**
 * `\b(?:application|audio|image|multipart|text|video)\/[\w+-]+`: from one of the words to the
 * next (by lookup; the alternatives can't both match at one start).
 */
const mimeType: Matcher = (text, from) => {
  for (let s = nextMimeWord(text, from); s >= 0; s = nextMimeWord(text, s + 1)) {
    if (isWord(at(text, s - 1))) continue;
    const word = MIME_TYPES.find((w) => text.startsWith(w, s))!;
    const slash = s + word.length;
    if (at(text, slash) === 0x2f && isMimeChar(at(text, slash + 1))) {
      let k = slash + 2;
      while (k < text.length && isMimeChar(text.charCodeAt(k))) k++;
      return { index: s, length: k - s };
    }
  }
  return null;
};

/** `[\w:+-]` */
const isDateChar = (c: number) => isWord(c) || c === 0x3a || c === 0x2b || c === 0x2d;

/** `\|[\w:+-]+\|` */
const date: Matcher = (text, from) => {
  for (let s = find(text, "|", from); s >= 0; s = find(text, "|", s + 1)) {
    let k = s + 1;
    while (k < text.length && isDateChar(text.charCodeAt(k))) k++;
    if (k > s + 1 && at(text, k) === 0x7c) return { index: s, length: k + 1 - s };
  }
  return null;
};

/** `(^|[^\\])\/\*[\s\S]*?(?:\*\/|$)`: to the first `*\/`, or to the end of the text. */
const blockComment: Matcher = (text, from) => {
  for (let q = find(text, "/*", from); q >= 0; q = find(text, "/*", q + 1)) {
    if (q > 0 && (q - 1 < from || text.charCodeAt(q - 1) === 0x5c)) continue;
    const close = find(text, "*/", q + 2);
    return { index: q, length: (close < 0 ? text.length : close + 2) - q };
  }
  return null;
};

/** `(^|[^\\:])\/\/.*` */
const lineComment: Matcher = (text, from) => {
  for (let q = find(text, "//", from); q >= 0; q = find(text, "//", q + 1)) {
    if (q > 0) {
      if (q - 1 < from) continue;
      const b = text.charCodeAt(q - 1);
      if (b === 0x5c || b === 0x3a) continue;
    }
    return { index: q, length: nextLineEnd(text, q + 2) - q };
  }
  return null;
};

/** `\/(?:[^\\\/\r\n]|\\[^\r\n])+\/` */
const regex: Matcher = (text, from) => {
  for (let s = find(text, "/", from); s >= 0; s = find(text, "/", s + 1)) {
    const stop = memoized(memo(text, "dataweave-regex"), s + 1, (p) => {
      if (p >= text.length) return { done: p };
      const c = text.charCodeAt(p);
      if (c === 0x5c) {
        const n = at(text, p + 1);
        return n < 0 || n === 0x0a || n === 0x0d ? { done: p } : p + 2;
      }
      return c === 0x2f || c === 0x0a || c === 0x0d ? { done: p } : p + 1;
    });
    if (stop > s + 1 && at(text, stop) === 0x2f) return { index: s, length: stop + 1 - s };
  }
  return null;
};

/** `\b[A-Z_]\w*(?=\s*\()` (i flag): a whole run of word characters (giving back leaves a `\w`). */
const fn: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const e = wordsEnd(text, s);
    if (
      (isLetter(c) || c === 0x5f) &&
      !isWord(at(text, s - 1)) &&
      at(text, skipSpace(text, e)) === 0x28
    )
      return { index: s, length: e - s };
    s = e - 1;
  }
  return null;
};

const lower = (c: number) => (c >= 0x41 && c <= 0x5a ? c + 0x20 : c);

/** `\d+` from `i`: its end. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `(?:e[+-]?\d+)?\b` (i flag) at `i`, after a digit: the end, or -1. */
function exponentThenBoundary(text: string, i: number): number {
  if (lower(at(text, i)) === 0x65) {
    let k = i + 1;
    const c = at(text, k);
    if (c === 0x2b || c === 0x2d) k++;
    if (isDigit(at(text, k))) {
      const e = digitsEnd(text, k + 1);
      if (!isWord(at(text, e))) return e;
    }
  }
  // without the exponent: `\b` after a digit
  return isWord(at(text, i)) ? -1 : i;
}

/**
 * `\d+(?:\.\d+)?(?:e[+-]?\d+)?\b` (i flag) at a digit: the end, or -1. A fraction or exponent
 * that leaves no `\b` is given back whole (giving back part leaves a digit); without the
 * fraction, the `.` after the integer is a `\b`.
 */
function numberBody(text: string, i: number): number {
  const e1 = digitsEnd(text, i);
  if (at(text, e1) === 0x2e && isDigit(at(text, e1 + 1))) {
    const e = exponentThenBoundary(text, digitsEnd(text, e1 + 2));
    if (e >= 0) return e;
  }
  return exponentThenBoundary(text, e1);
}

/** `-?\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b` (i flag) */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x2d) {
      if (isDigit(at(text, s + 1))) {
        const e = numberBody(text, s + 1);
        if (e >= 0) return { index: s, length: e - s };
      }
      continue;
    }
    if (!isWord(c)) continue;
    if (isDigit(c) && isBoundary(text, s)) {
      const e = numberBody(text, s);
      if (e >= 0) return { index: s, length: e - s };
    }
    s = wordsEnd(text, s) - 1;
  }
  return null;
};

/** `<<|>>|->|[<>~=]=?|!=|--?-?|\+\+?|!|\?` at `s`: the length, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  switch (c) {
    case 0x3c: // <
      return n === 0x3c || n === 0x3d ? 2 : 1;
    case 0x3e: // >
      return n === 0x3e || n === 0x3d ? 2 : 1;
    case 0x2d: // -
      if (n === 0x3e) return 2;
      if (n !== 0x2d) return 1;
      return at(text, s + 2) === 0x2d ? 3 : 2;
    case 0x7e: // ~
    case 0x3d: // =
      return n === 0x3d ? 2 : 1;
    case 0x21: // !
      return n === 0x3d ? 2 : 1;
    case 0x2b: // +
      return n === 0x2b ? 2 : 1;
    case 0x3f: // ?
      return 1;
  }
  return 0;
}

const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const length = operatorLength(text, s);
    if (length) return { index: s, length };
  }
  return null;
};

export const dataweave: Grammar = {
  url: { match: url },
  property: { match: property, greedy: true },
  string: { match: string, greedy: true },
  "mime-type": { match: mimeType },
  date: { match: date, greedy: true },
  comment: [
    { match: blockComment, greedy: true },
    { match: lineComment, greedy: true },
  ],
  regex: { match: regex, greedy: true },
  keyword: {
    match: words([
      "and",
      "as",
      "at",
      "case",
      "do",
      "else",
      "fun",
      "if",
      "input",
      "is",
      "match",
      "not",
      "ns",
      "null",
      "or",
      "output",
      "type",
      "unless",
      "update",
      "using",
      "var",
    ]),
  },
  function: { match: fn },
  number: { match: number },
  punctuation: { match: oneOf("{}[];(),.:@") },
  operator: { match: operator },
  boolean: { match: words(["false", "true"]) },
};

export const definition: LanguageDefinition = { prism: "dataweave", grammar: dataweave };
