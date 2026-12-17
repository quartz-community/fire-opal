// JSON5 as Obsidian has it: prism-json5.js, `Prism.languages.extend('json', ...)`. `property`,
// `string` and `number` are JSON5's own; `comment`, `punctuation`, `operator`, `boolean` and
// `null` are JSON's patterns (extend copies them). Token types in Obsidian's order.
import { at, isBoundary, isDigit, isIdPart, isIdStart, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { memo, memoized, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { json } from "./json";

const DQ = 0x22;
const SQ = 0x27;
const BACKSLASH = 0x5c;
const CR = 0x0d;
const LF = 0x0a;
const COLON = 0x3a;

/** One step of the body scan from `i`: the next position, or `{ done }`. */
function bodyStep(text: string, i: number, q: number): number | { done: number } {
  if (i >= text.length) return { done: -1 };
  const c = text.charCodeAt(i);
  if (c === BACKSLASH) {
    const n = at(text, i + 1);
    if (n === CR) return at(text, i + 2) === LF ? i + 3 : i + 2;
    if (n === LF) return i + 2;
    if (n < 0 || n === 0x2028 || n === 0x2029) return { done: -1 };
    return i + 2;
  }
  if (c === q) return { done: i + 1 };
  if (c === CR || c === LF) return { done: -1 };
  return i + 1;
}

/** Steps a body scan takes directly before it goes on memoized. */
const DIRECT = 32;

/**
 * The body of `("|')(?:\\(?:\r\n?|\n|.)|(?!\1)[^\\\r\n])*\1` after its opening quote `q` at `k`:
 * the end after the closing quote, or -1. A backslash takes any character but U+2028 and U+2029
 * (`.`), and a line break (`\r\n`, `\r`, `\n`); a plain character is anything but the quote, a
 * backslash, `\r` and `\n` (U+2028 is fine). Giving back never helps: no iteration ends right
 * before a quote it could close on. Where it ends doesn't depend on where it started: a long scan
 * is memoized (one memo per quote); a short one runs directly (Prism's rematch cascades call
 * this millions of times on short strings).
 */
function bodyEnd(text: string, k: number, q: number): number {
  for (let n = 0; n < DIRECT; n++) {
    const next = bodyStep(text, k, q);
    if (typeof next !== "number") return next.done;
    k = next;
  }
  return memoized(memo(text, q === DQ ? "json5-dq" : "json5-sq"), k, (i) => bodyStep(text, i, q));
}

/** The next quote (either kind) at or after `from`, or -1: nearby directly, else by lookup. */
function nextQuote(text: string, from: number): number {
  const near = Math.min(text.length, from + DIRECT);
  for (let i = from; i < near; i++) {
    const c = text.charCodeAt(i);
    if (c === DQ || c === SQ) return i;
  }
  if (near === text.length) return -1;
  const d = nextOccurrence(text, '"', near);
  const s = nextOccurrence(text, "'", near);
  return d < 0 ? s : s < 0 ? d : Math.min(d, s);
}

/** The end of the string that starts at the quote at `s`, or -1. */
function stringAt(text: string, s: number): number {
  return bodyEnd(text, s + 1, text.charCodeAt(s));
}

/** Whether `\s*:` follows `i`. */
function colonAfter(text: string, i: number): boolean {
  while (i < text.length && isSpace(text.charCodeAt(i))) i++;
  return at(text, i) === COLON;
}

/**
 * The first quote at or after the quote `s` whose string `accept`s: its position, or -1. Which
 * one that is doesn't depend on where the search started: after a few quotes directly, the rest
 * of the way memoized (a greedy pattern is searched again after every match and in every
 * rematch).
 */
function firstString(
  text: string,
  s: number,
  name: string,
  accept: (text: string, end: number) => boolean,
): number {
  for (let n = 0; n < 4; n++) {
    const end = stringAt(text, s);
    if (end >= 0 && accept(text, end)) return s;
    s = nextQuote(text, s + 1);
    if (s < 0) return -1;
  }
  return memoized(memo(text, name), s, (q) => {
    const end = stringAt(text, q);
    if (end >= 0 && accept(text, end)) return { done: q };
    const n = nextQuote(text, q + 1);
    return n < 0 ? { done: -1 } : n;
  });
}

const always = () => true;

/** `("|')(?:\\(?:\r\n?|\n|.)|(?!\1)[^\\\r\n])*\1(?=\s*:)` (greedy) */
const quotedProperty: Matcher = (text, from) => {
  const s = nextQuote(text, from);
  if (s < 0) return null;
  const q = firstString(text, s, "json5-property", colonAfter);
  return q < 0 ? null : { index: q, length: stringAt(text, q) - q };
};

/** `("|')(?:\\(?:\r\n?|\n|.)|(?!\1)[^\\\r\n])*\1` (greedy) */
const string: Matcher = (text, from) => {
  const s = nextQuote(text, from);
  if (s < 0) return null;
  const q = firstString(text, s, "json5-string", always);
  return q < 0 ? null : { index: q, length: stringAt(text, q) - q };
};

/**
 * `(?!\s)[_$a-zA-Z\xA0-\uFFFF](?:(?!\s)[$\w\xA0-\uFFFF])*(?=\s*:)`: a match ends right before
 * `\s*:` (the loop can't give back onto a space or `:`), so it is the name before a colon, from
 * its first possible start at `from` or later. From one colon to the next, leftmost first.
 */
const unquotedProperty: Matcher = (text, from) => {
  for (let c = nextOccurrence(text, ":", from); c >= 0; c = nextOccurrence(text, ":", c + 1)) {
    let e = c;
    while (e > from && isSpace(text.charCodeAt(e - 1))) e--;
    let r = e;
    while (r > from && isIdPart(text.charCodeAt(r - 1))) r--;
    // the run must reach the spaces (or the colon) and hold a start
    for (let i = r; i < e; i++) {
      if (isIdStart(text.charCodeAt(i))) return { index: i, length: e - i };
    }
  }
  return null;
};

/** `\d+` at `i`: its end. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `[a-fA-F\d]` */
function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);
}

/** `(?:NaN|Infinity|0x[a-fA-F\d]+)\b` at `i` (after its `\b`): the end, or -1. */
function namedEnd(text: string, i: number): number {
  let end = -1;
  if (text.startsWith("NaN", i)) end = i + 3;
  else if (text.startsWith("Infinity", i)) end = i + 8;
  else if (text.startsWith("0x", i) && isHex(at(text, i + 2))) {
    end = i + 3;
    while (end < text.length && isHex(text.charCodeAt(end))) end++;
  }
  // a shorter hex run ends between two word characters: no `\b` there either
  return end >= 0 && isBoundary(text, end) ? end : -1;
}

/**
 * `(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:[eE][+-]?\d+\b)?` at `i` (the `\b`/`\B` checked by the caller's
 * context: `before` is whether a word character precedes `i`): the end, or -1. The exponent is
 * optional, so the mantissa never gives back.
 */
function decimalEnd(text: string, i: number, before: boolean): number {
  let end: number;
  const c = at(text, i);
  if (isDigit(c)) {
    if (before) return -1;
    end = digitsEnd(text, i);
    if (at(text, end) === 0x2e) end = digitsEnd(text, end + 1);
  } else if (c === 0x2e && isDigit(at(text, i + 1))) {
    if (before) return -1;
    end = digitsEnd(text, i + 1);
  } else return -1;
  const e = at(text, end);
  if (e === 0x65 || e === 0x45) {
    let k = end + 1;
    const sign = at(text, k);
    if (sign === 0x2b || sign === 0x2d) k++;
    const d = digitsEnd(text, k);
    if (d > k && isBoundary(text, d)) return d;
  }
  return end;
}

/**
 * `[+-]?\b(?:NaN|Infinity|0x[a-fA-F\d]+)\b|[+-]?(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:[eE][+-]?\d+\b)?`
 * At a sign, the sign's variants come first (`\b` and `\B` after a sign see a non-word character
 * before); without one, the alternatives need no word character before them (`\b` before a word
 * character, `\B` before a `.`).
 */
const number: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x2b || c === 0x2d) {
      const n = isWord(at(text, i + 1)) ? namedEnd(text, i + 1) : -1;
      if (n >= 0) return { index: i, length: n - i };
      const d = decimalEnd(text, i + 1, false);
      if (d >= 0) return { index: i, length: d - i };
      continue;
    }
    if (!isDigit(c) && c !== 0x2e && c !== 0x4e && c !== 0x49) continue;
    const before = isWord(at(text, i - 1));
    if (!before) {
      const n = namedEnd(text, i);
      if (n >= 0) return { index: i, length: n - i };
    }
    const d = decimalEnd(text, i, before);
    if (d >= 0) return { index: i, length: d - i };
  }
  return null;
};

export const json5: Grammar = {
  property: [
    { match: quotedProperty, greedy: true },
    { match: unquotedProperty, alias: "unquoted" },
  ],
  string: { match: string, greedy: true },
  comment: json.comment,
  number: { match: number },
  punctuation: json.punctuation,
  operator: json.operator,
  boolean: json.boolean,
  null: json.null,
};

export const definition: LanguageDefinition = { prism: "json5", grammar: json5 };
