// Rip as Obsidian has it: prism-rip.js (no other component changes it, no hook). Token types in
// Obsidian's order. `comment`, `char`, `string` and `regex` are greedy.
import { at, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** ``[`'",.:;#\/\\()<>\[\]{}]``: the characters no name, char or symbol holds. */
const STOP = new Uint8Array(128);
for (const ch of "`'\",.:;#/\\()<>[]{}") STOP[ch.charCodeAt(0)] = 1;
const isStop = (c: number) => c < 128 && STOP[c] === 1;

/** ``[^\s`'",.:;#\/\\()<>\[\]{}]``, by table for ASCII */
const NAME = new Uint8Array(128);
for (let c = 0; c < 128; c++) NAME[c] = isStop(c) || isSpace(c) ? 0 : 1;
const isNamePart = (c: number) => (c < 128 ? NAME[c] === 1 : !isSpace(c));
/** ``[^\d\s`'",.:;#\/\\()<>\[\]{}]`` */
const isNameStart = (c: number) => isNamePart(c) && !isDigit(c);

/** The end of the run of `ok` characters at `i`. */
function run(text: string, i: number, ok: (c: number) => boolean): number {
  while (i < text.length && ok(text.charCodeAt(i))) i++;
  return i;
}

/** The first of `a` and `b` (-1: none). */
const first = (a: number, b: number) => (a < 0 ? b : b < 0 ? a : Math.min(a, b));

/** `#.*` (greedy) */
const comment: Matcher = (text, from) => {
  const s = nextOccurrence(text, "#", from);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 1) - s };
};

/** ``\B`[^\s`'",.:;#\/\\()<>\[\]{}]\b`` at the backtick `s` */
function charAt(text: string, s: number): boolean {
  // \B before a backtick: no word character before it
  if (isWord(at(text, s - 1)) || s + 1 >= text.length) return false;
  const c = text.charCodeAt(s + 1);
  return isNamePart(c) && isWord(c) !== isWord(at(text, s + 2));
}

/**
 * ``\B`[^\s`'",.:;#\/\\()<>\[\]{}]\b`` (greedy). Whether a backtick starts a char depends only on
 * the backtick, so the next one that does, from any position, is memoized: a rematch cascade
 * (each `'#'` swallowing the comment to the end of the line) searches again after every match,
 * and many failing backticks before a far-away char would otherwise be walked every time.
 */
const char: Matcher = (text, from) => {
  const s = memoized(memo(text, "rip-char"), from, (k) => {
    const b = nextOccurrence(text, "`", k);
    if (b < 0) return { done: -1 };
    return charAt(text, b) ? { done: b } : b + 1;
  });
  return s < 0 ? null : { index: s, length: 2 };
};

/**
 * `("|')(?:\\.|(?!\1)[^\\\r\n])*\1` at the quote `q`: the end, or -1. The loop has no choice (a
 * backslash takes the next character unless it ends a line; anything else but `\r`, `\n` and
 * the quote is one character: U+2028 and U+2029 are taken), so the string closes at the first
 * unescaped quote. Where the scan from a position ends doesn't depend on where the string
 * started: memoized, one memo per quote.
 */
function stringEnd(text: string, q: number): number {
  const quote = text.charCodeAt(q);
  return memoized(memo(text, quote === 0x22 ? "rip-string-dq" : "rip-string-sq"), q + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === quote) return { done: k + 1 };
    if (c === 0x5c) {
      const n = at(text, k + 1);
      return n < 0 || isLineTerminator(n) ? { done: -1 } : k + 2;
    }
    return c === 0x0a || c === 0x0d ? { done: -1 } : k + 1;
  });
}

/** `("|')(?:\\.|(?!\1)[^\\\r\n])*\1` (greedy) */
const string: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "'", from);
  while (dq >= 0 || sq >= 0) {
    const q = first(dq, sq);
    const end = stringEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
    if (q === dq) dq = nextOccurrence(text, '"', q + 1);
    else sq = nextOccurrence(text, "'", q + 1);
  }
  return null;
};

/** `[^\n\r\]]*\]` after the `[` at `i - 1`: the end, or -1 (U+2028 and U+2029 are taken). */
function classEnd(text: string, i: number): number {
  const close = nextOccurrence(text, "]", i);
  if (close < 0) return -1;
  const lf = nextOccurrence(text, "\n", i);
  const cr = nextOccurrence(text, "\r", i);
  if ((lf >= 0 && lf < close) || (cr >= 0 && cr < close)) return -1;
  return close + 1;
}

/**
 * `(?:\[[^\n\r\]]*\]|\\.|[^/\\\r\n\[])+\/` from `i` (after the opening slash): the closing slash,
 * or -1. Each alternative starts with its own characters (`[`, a backslash, anything else but
 * `/`, `\r`, `\n`), so the loop has no choice and only its stop can be the closing slash. From an
 * iteration's start the scan doesn't depend on where it began: memoized.
 */
function regexClose(text: string, i: number): number {
  return memoized(memo(text, "rip-regex"), i, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === 0x2f) return { done: k };
    if (c === 0x5b) {
      const e = classEnd(text, k + 1);
      return e < 0 ? { done: -1 } : e;
    }
    if (c === 0x5c) {
      const n = at(text, k + 1);
      return n < 0 || isLineTerminator(n) ? { done: -1 } : k + 2;
    }
    return c === 0x0a || c === 0x0d ? { done: -1 } : k + 1;
  });
}

/**
 * `(?=\s*(?:$|[\r\n,.;})]))` at `i`: `\s*` gives back down to a `\r` or `\n` it took, so a line
 * break among the spaces is enough.
 */
function regexFollows(text: string, i: number): boolean {
  let k = i;
  for (; k < text.length; k++) {
    const c = text.charCodeAt(k);
    if (!isSpace(c)) break;
    if (c === 0x0a || c === 0x0d) return true;
  }
  if (k >= text.length) return true;
  const c = text.charCodeAt(k);
  return c === 0x2c || c === 0x2e || c === 0x3b || c === 0x7d || c === 0x29;
}

/**
 * `(^|[^/])\/(?!\/)(?:\[[^\n\r\]]*\]|\\.|[^/\\\r\n\[])+\/(?=\s*(?:$|[\r\n,.;})]))` (greedy,
 * lookbehind): the lookbehind character is at `from` or later.
 */
const regex: Matcher = (text, from) => {
  for (
    let q = nextOccurrence(text, "/", from === 0 ? 0 : from + 1);
    q >= 0;
    q = nextOccurrence(text, "/", q + 1)
  ) {
    if (q > 0 && text.charCodeAt(q - 1) === 0x2f) continue;
    if (at(text, q + 1) === 0x2f) continue;
    const close = regexClose(text, q + 1);
    // at least one iteration: the character after the opening slash isn't a slash
    if (close < 0 || !regexFollows(text, close + 1)) continue;
    return { index: q, length: close + 1 - q };
  }
  return null;
};

const KEYWORDS = [
  "case",
  "catch",
  "class",
  "else",
  "exit",
  "finally",
  "if",
  "raise",
  "return",
  "switch",
  "try",
];
const KEYWORD_SET = new Set(KEYWORDS);
/** The keywords' first letters. */
const KEYWORD_FIRST = new Uint8Array(128);
for (const k of KEYWORDS) KEYWORD_FIRST[k.charCodeAt(0)] = 1;

/** `\w` for ASCII. */
const WORD = new Uint8Array(128);
for (let c = 0; c < 128; c++) WORD[c] = isWord(c) ? 1 : 0;
const isWordAt = (text: string, i: number) => {
  const c = at(text, i);
  return c >= 0 && c < 128 && WORD[c] === 1;
};

/** The end of the run of `\w` characters at `i`. */
function wordEnd(text: string, i: number): number {
  const n = text.length;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c >= 128 || !WORD[c]) break;
    i++;
  }
  return i;
}

/** `(?:=>|->)|\b(?:case|…|try)\b`: only a whole word lies between two boundaries. */
const keyword: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c >= 128) continue;
    if (WORD[c]) {
      const end = wordEnd(text, i + 1);
      if (
        KEYWORD_FIRST[c] &&
        end - i <= 7 &&
        !isWordAt(text, i - 1) &&
        KEYWORD_SET.has(text.slice(i, end))
      )
        return { index: i, length: end - i };
      i = end - 1;
    } else if ((c === 0x3d || c === 0x2d) && text.charCodeAt(i + 1) === 0x3e)
      return { index: i, length: 2 };
  }
  return null;
};

/** `@|\bSystem\b` */
const builtin: Matcher = (text, from) => {
  const a = text.indexOf("@", from);
  let s = text.indexOf("System", from);
  while (s >= 0 && (a < 0 || s < a)) {
    if (!isWordAt(text, s - 1) && !isWordAt(text, s + 6)) return { index: s, length: 6 };
    s = text.indexOf("System", s + 1);
  }
  return a < 0 ? null : { index: a, length: 1 };
};

/** `\d{n}` at `i` */
function digits(text: string, i: number, n: number): boolean {
  for (let k = 0; k < n; k++) if (!isDigit(at(text, i + k))) return false;
  return true;
}

/**
 * `\b` + a shape of digits + `\b`, found by the separator at `offset` in it (`-` or `:`):
 * `shape(text, i)` gives the end of the shape at `i`, or -1. The separators in order give the
 * starts in order.
 */
function digitShape(
  separator: string,
  offset: number,
  shape: (text: string, i: number) => number,
): Matcher {
  return (text, from) => {
    for (
      let p = text.indexOf(separator, from + offset);
      p >= 0;
      p = text.indexOf(separator, p + 1)
    ) {
      const i = p - offset;
      if (!isDigit(text.charCodeAt(i)) || isWordAt(text, i - 1)) continue;
      const end = shape(text, i);
      if (end >= 0 && !isWordAt(text, end)) return { index: i, length: end - i };
    }
    return null;
  };
}

/** `\d{4}-\d{2}-\d{2}` at `i`: the end, or -1 */
function dateEnd(text: string, i: number): number {
  return digits(text, i, 4) &&
    text[i + 4] === "-" &&
    digits(text, i + 5, 2) &&
    text[i + 7] === "-" &&
    digits(text, i + 8, 2)
    ? i + 10
    : -1;
}

/** `\d{2}:\d{2}:\d{2}` at `i`: the end, or -1 */
function timeEnd(text: string, i: number): number {
  return digits(text, i, 2) &&
    text[i + 2] === ":" &&
    digits(text, i + 3, 2) &&
    text[i + 5] === ":" &&
    digits(text, i + 6, 2)
    ? i + 8
    : -1;
}

/** `\b\d{4}-\d{2}-\d{2}\b` */
const date = digitShape("-", 4, dateEnd);
/** `\b\d{2}:\d{2}:\d{2}\b` */
const time = digitShape(":", 2, timeEnd);
/** `\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\b` */
const datetime = digitShape("-", 4, (text, i) => {
  const d = dateEnd(text, i);
  return d >= 0 && text[d] === "T" ? timeEnd(text, d + 1) : -1;
});

/** ``:[^\d\s`'",.:;#\/\\()<>\[\]{}][^\s`'",.:;#\/\\()<>\[\]{}]*`` */
const symbol: Matcher = (text, from) => {
  for (let i = text.indexOf(":", from); i >= 0; i = text.indexOf(":", i + 1)) {
    if (i + 1 < text.length && isNameStart(text.charCodeAt(i + 1)))
      return { index: i, length: run(text, i + 2, isNamePart) - i };
  }
  return null;
};

/**
 * `[+-]?\b(?:\d+\.\d+|\d+)\b`: the digits, then a `.` and digits if a non-word character follows
 * them, else the digits if a non-word character follows (no digit given back changes that). A
 * sign before the digits is part of the match (the `\b` between them always holds).
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c >= 128) continue;
    let d: number;
    if (WORD[c]) {
      // a word: only its start can be a boundary
      if (!isDigit(c) || (i === from && isWordAt(text, i - 1))) {
        i = wordEnd(text, i + 1) - 1;
        continue;
      }
      d = i;
    } else if ((c === 0x2b || c === 0x2d) && isDigit(text.charCodeAt(i + 1))) d = i + 1;
    else continue;
    const end = run(text, d + 1, isDigit);
    if (text.charCodeAt(end) === 0x2e && isDigit(text.charCodeAt(end + 1))) {
      const f = run(text, end + 2, isDigit);
      if (!isWordAt(text, f)) return { index: i, length: f - i };
    }
    if (!isWordAt(text, end)) return { index: i, length: end - i };
    // the start at the digits fails alike, and the rest of the word has no boundary
    i = wordEnd(text, end) - 1;
  }
  return null;
};

/** ``(?:\.{2,3})|[`,.:;=\/\\()<>\[\]{}]`` */
const PUNCTUATION = new Uint8Array(128);
for (const ch of "`,.:;=/\\()<>[]{}") PUNCTUATION[ch.charCodeAt(0)] = 1;
const punctuation: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 128 || !PUNCTUATION[c]) continue;
    if (c === 0x2e && text[i + 1] === ".") return { index: i, length: text[i + 2] === "." ? 3 : 2 };
    return { index: i, length: 1 };
  }
  return null;
};

/** ``[^\d\s`'",.:;#\/\\()<>\[\]{}][^\s`'",.:;#\/\\()<>\[\]{}]*`` */
const reference: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    if (isNameStart(text.charCodeAt(i)))
      return { index: i, length: run(text, i + 1, isNamePart) - i };
  }
  return null;
};

export const rip: Grammar = {
  comment: { match: comment, greedy: true },
  char: { match: char, greedy: true },
  string: { match: string, greedy: true },
  regex: { match: regex, greedy: true },
  keyword: { match: keyword },
  builtin: { match: builtin },
  boolean: { match: words(["false", "true"]) },
  date: { match: date },
  time: { match: time },
  datetime: { match: datetime },
  symbol: { match: symbol },
  number: { match: number },
  punctuation: { match: punctuation },
  reference: { match: reference },
};

export const definition: LanguageDefinition = { prism: "rip", grammar: rip };
