// Kusto (KQL) as Obsidian has it: prism-kusto.js. Token types in Obsidian's order; no inside
// grammars, no hooks.
import { at, isBoundary, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import type { LanguageDefinition } from "./definition";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";

const isLower = (c: number) => c >= 0x61 && c <= 0x7a;
const isUpper = (c: number) => c >= 0x41 && c <= 0x5a;
/** `[a-z]` with the `i` flag (no `u`: ASCII only) */
const isLetter = (c: number) => isLower(c) || isUpper(c);

function is(text: string, i: number, c: string): boolean {
  return i < text.length && text.charCodeAt(i) === c.charCodeAt(0);
}

/** `\s*` at `i`: its end. */
function spaces(text: string, i: number): number {
  while (i < text.length && isSpace(text.charCodeAt(i))) i++;
  return i;
}

/** `\d{n}` at `i` */
function digits(text: string, i: number, n: number): boolean {
  if (i + n > text.length) return false;
  for (let k = i; k < i + n; k++) if (!isDigit(text.charCodeAt(k))) return false;
  return true;
}

/** `\d*` at `i`: its end. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** A table of the ASCII characters in `chars`. */
function table(chars: string): Uint8Array {
  const t = new Uint8Array(128);
  for (const ch of chars) t[ch.charCodeAt(0)] = 1;
  return t;
}

const DIGITS = "0123456789";
const LOWER = "abcdefghijklmnopqrstuvwxyz";
const WORD = table(`${DIGITS}${LOWER}${LOWER.toUpperCase()}_`);

/**
 * Tries `at(s)` at every word start `s` from `from` on (a position with `\b` before a word
 * character) whose character is in `first`, skipping the rest of each word: the matches of
 * patterns that start with `\b\w`. Leftmost first.
 */
function atWordStarts(
  text: string,
  from: number,
  first: Uint8Array,
  at: (s: number) => Match | null,
): Match | null {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c >= 128 || !WORD[c]) continue;
    if (first[c] && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      const m = at(i);
      if (m) return m;
    }
    while (i + 1 < n) {
      const d = text.charCodeAt(i + 1);
      if (d >= 128 || !WORD[d]) break;
      i++;
    }
  }
  return null;
}

/** `\/\/.*` (greedy) */
const comment: Matcher = (text, from) => {
  const q = nextOccurrence(text, "//", from);
  return q < 0 ? null : { index: q, length: nextLineEnd(text, q + 2) - q };
};

/**
 * `Q(?:[^\r\n\\Q]|\\.)*Q` after the opening quote at `i - 1`: the end, or -1. Its result from a
 * position doesn't depend on where the string began, so it is memoized (one memo per quote).
 */
function quotedEnd(text: string, i: number, q: number): number {
  return memoized(memo(text, q === 0x22 ? "kusto-dq" : "kusto-sq"), i, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === q) return { done: k + 1 };
    if (c === 0x5c) {
      // `\\.`: an escape takes anything but a line terminator
      const n = at(text, k + 1);
      return n < 0 || isLineTerminator(n) ? { done: -1 } : k + 2;
    }
    // `[^\r\n\\Q]`: U+2028 and U+2029 are fine here
    return c === 0x0a || c === 0x0d ? { done: -1 } : k + 1;
  });
}

/** `@Q[^\r\nQ]*Q` after `@Q` at `i - 2`: the end, or -1 (memoized per quote). */
function verbatimEnd(text: string, i: number, q: number): number {
  return memoized(memo(text, q === 0x22 ? "kusto-at-dq" : "kusto-at-sq"), i, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === q) return { done: k + 1 };
    return c === 0x0a || c === 0x0d ? { done: -1 } : k + 1;
  });
}

/** `"…"|'…'|@"…"|@'…'` at `i`: the end, or -1. */
function bodyEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c === 0x22 || c === 0x27) return quotedEnd(text, i + 1, c);
  if (c === 0x40) {
    const q = at(text, i + 1);
    if (q === 0x22 || q === 0x27) return verbatimEnd(text, i + 2, q);
  }
  return -1;
}

const STRING_STARTS = ['"', "'", "@", "```"];

/**
 * ``` ```[\s\S]*?```|[hH]?(?:"(?:[^\r\n\\"]|\\.)*"|'(?:[^\r\n\\']|\\.)*'|@(?:"[^\r\n"]*"|'[^\r\n']*')) ```
 * (greedy). A match starts at a quote, an `@`, three backticks, or an `h` before one of the first
 * three; the starts are found by lookup.
 */
const string: Matcher = (text, from) => {
  const next = STRING_STARTS.map((s) => nextOccurrence(text, s, from));
  for (;;) {
    let q = -1;
    let which = -1;
    for (let j = 0; j < next.length; j++) {
      const p = next[j]!;
      if (p >= 0 && (q < 0 || p < q)) {
        q = p;
        which = j;
      }
    }
    if (q < 0) return null;
    if (which === 3) {
      // three backticks: the first three after them close
      const close = nextOccurrence(text, "```", q + 3);
      if (close >= 0) return { index: q, length: close + 3 - q };
    } else {
      // `[hH]?` takes an `h` before the quote first (the match then starts one earlier)
      const end = bodyEnd(text, q);
      if (end >= 0) {
        const h = at(text, q - 1);
        const s = q - 1 >= from && (h === 0x68 || h === 0x48) ? q - 1 : q;
        return { index: s, length: end - s };
      }
    }
    next[which] = nextOccurrence(text, STRING_STARTS[which]!, q + 1);
  }
};

/** `(\|\s*)[a-z][\w-]*` (i flag, lookbehind) */
const verb: Matcher = (text, from) => {
  for (let p = nextOccurrence(text, "|", from); p >= 0; p = nextOccurrence(text, "|", p + 1)) {
    const s = spaces(text, p + 1);
    if (!isLetter(at(text, s))) continue;
    let e = s + 1;
    while (e < text.length) {
      const c = text.charCodeAt(e);
      if (isWord(c) || c === 0x2d) e++;
      else break;
    }
    return { index: s, length: e - s };
  }
  return null;
};

/** `\.[a-z][a-z\d-]*\b`: the loop gives back characters until a `\b` holds. */
const command: Matcher = (text, from) => {
  for (let p = text.indexOf(".", from); p >= 0; p = text.indexOf(".", p + 1)) {
    if (!isLower(at(text, p + 1))) continue;
    let e = p + 2;
    while (e < text.length) {
      const c = text.charCodeAt(e);
      if (isLower(c) || isDigit(c) || c === 0x2d) e++;
      else break;
    }
    for (; e >= p + 2; e--) if (isBoundary(text, e)) return { index: p, length: e - p };
  }
  return null;
};

const CLASS_NAMES = [
  "bool",
  "datetime",
  "decimal",
  "dynamic",
  "guid",
  "int",
  "long",
  "real",
  "string",
  "timespan",
];

/**
 * The keyword regex's alternatives in the order it tries them (optional parts expanded, taken
 * first): a word, or `\s+` between two words.
 */
const KEYWORDS: Array<string | [string, string]> = [
  "access",
  "alias",
  "and",
  "anti",
  "as",
  "asc",
  "auto",
  "between",
  "by",
  ...["contains", "endswith", "startswith", "hasperfix", "hassuffix", "has"].flatMap((w) => [
    `${w}_cs`,
    w,
  ]),
  "database",
  "declare",
  "desc",
  "external",
  "from",
  "fullouter",
  "has_all",
  "in",
  "ingestion",
  "inline",
  "inner",
  "innerunique",
  "into",
  ...["left", "right"].flatMap((w) => [
    `${w}antisemi`,
    `${w}anti`,
    `${w}inner`,
    `${w}outer`,
    `${w}semi`,
    w,
  ]),
  "let",
  "like",
  "local",
  "not",
  "of",
  "on",
  "or",
  "pattern",
  "print",
  "query_parameters",
  "range",
  "restrict",
  "schema",
  "set",
  "step",
  "table",
  "tables",
  "to",
  "view",
  "where",
  "with",
  ["matches", "regex"],
  ["nulls", "first"],
  ["nulls", "last"],
];
const KEYWORDS_BY_FIRST: Array<Array<string | [string, string]> | undefined> = [];
for (const k of KEYWORDS)
  (KEYWORDS_BY_FIRST[(typeof k === "string" ? k : k[0]).charCodeAt(0)] ??= []).push(k);
const KEYWORD_FIRST = table(KEYWORDS.map((k) => (typeof k === "string" ? k : k[0])[0]).join(""));

/** `(?![\w-])` at `i` */
const notWordOrDash = (text: string, i: number) => {
  const c = at(text, i);
  return c < 0 || (!isWord(c) && c !== 0x2d);
};

/** `\b(?:access|…|matches\s+regex|nulls\s+(?:first|last))(?![\w-])` */
const keyword: Matcher = (text, from) =>
  atWordStarts(text, from, KEYWORD_FIRST, (s) => {
    const candidates = KEYWORDS_BY_FIRST[text.charCodeAt(s)];
    if (!candidates) return null;
    for (const k of candidates) {
      let e: number;
      if (typeof k === "string") {
        if (!text.startsWith(k, s)) continue;
        e = s + k.length;
      } else {
        if (!text.startsWith(k[0], s)) continue;
        const w = spaces(text, s + k[0].length);
        if (w === s + k[0].length || !text.startsWith(k[1], w)) continue;
        e = w + k[1].length;
      }
      if (notWordOrDash(text, e)) return { index: s, length: e - s };
    }
    return null;
  });

const FUNCTION_FIRST = table(`${LOWER}_`);

/** `\b[a-z_]\w*(?=\s*\()` */
const fn: Matcher = (text, from) =>
  atWordStarts(text, from, FUNCTION_FIRST, (s) => {
    let e = s + 1;
    while (e < text.length && isWord(text.charCodeAt(e))) e++;
    return is(text, spaces(text, e), "(") ? { index: s, length: e - s } : null;
  });

const DAYS = [
  "Fri",
  "Friday",
  "Mon",
  "Monday",
  "Sat",
  "Saturday",
  "Sun",
  "Sunday",
  "Thu",
  "Thursday",
  "Tue",
  "Tuesday",
  "Wed",
  "Wednesday",
];
const MONTHS = ["Apr", "Aug", "Dec", "Feb", "Jan", "Jul", "Jun", "Mar", "May", "Nov", "Oct", "Sep"];

/** `(?:\s+|-)` at `i`: its end, or -1. */
function separator(text: string, i: number): number {
  const e = spaces(text, i);
  if (e > i) return e;
  return is(text, i, "-") ? i + 1 : -1;
}

/**
 * `\s*(?:\b(?:[A-Z]|(?:[ECMT][DS]|GM|U)T)|[+-]\d{4})` and the final `\b` at `i`: the end, or -1.
 * Giving back a space of `\s*` leaves a space where a zone's first character has to be, so only
 * the longest `\s*` can match.
 */
function zoneEnd(text: string, i: number): number {
  const k = spaces(text, i);
  const c = at(text, k);
  if (isBoundary(text, k)) {
    if (isUpper(c) && isBoundary(text, k + 1)) return k + 1;
    const c1 = at(text, k + 1);
    if (
      (c === 0x45 || c === 0x43 || c === 0x4d || c === 0x54) &&
      (c1 === 0x44 || c1 === 0x53) &&
      is(text, k + 2, "T") &&
      isBoundary(text, k + 3)
    )
      return k + 3;
    if (text.startsWith("GMT", k) && isBoundary(text, k + 3)) return k + 3;
    if (text.startsWith("UT", k) && isBoundary(text, k + 2)) return k + 2;
  }
  if ((c === 0x2b || c === 0x2d) && digits(text, k + 1, 4) && isBoundary(text, k + 5)) return k + 5;
  return -1;
}

/** The RFC 822 date from `\d{1,2}` on at `i`: the end, or -1. */
function rfcDateEnd(text: string, i: number): number {
  let k = i;
  if (!isDigit(at(text, k))) return -1;
  k++;
  // `\d{1,2}` giving back its second digit leaves a digit where the separator has to be
  if (isDigit(at(text, k))) k++;
  k = separator(text, k);
  if (k < 0) return -1;
  const month = MONTHS.find((m) => text.startsWith(m, k));
  if (!month) return -1;
  k = separator(text, k + 3);
  if (k < 0 || !digits(text, k, 2)) return -1;
  const w = spaces(text, k + 2);
  if (w === k + 2 || !digits(text, w, 2) || !is(text, w + 2, ":") || !digits(text, w + 3, 2))
    return -1;
  // `(?::\d{2})?` taken first, then skipped; at each, the zone first, then without
  const ends = [w + 5];
  if (is(text, w + 5, ":") && digits(text, w + 6, 2)) ends.unshift(w + 8);
  for (const b of ends) {
    const z = zoneEnd(text, b);
    if (z >= 0) return z;
    if (isBoundary(text, b)) return b;
  }
  return -1;
}

const RFC_FIRST = table(`${DIGITS}FMSTW`);

/** `\b(?:(?:Fri|…|Wednesday)\s*,\s*)?\d{1,2}(?:\s+|-)(?:Apr|…|Sep)(?:\s+|-)\d{2}\s+\d{2}:\d{2}…\b` */
const rfcDatetime: Matcher = (text, from) =>
  atWordStarts(text, from, RFC_FIRST, (s) => {
    if (isDigit(text.charCodeAt(s))) {
      const end = rfcDateEnd(text, s);
      return end < 0 ? null : { index: s, length: end - s };
    }
    for (const d of DAYS) {
      if (!text.startsWith(d, s)) continue;
      const k = spaces(text, s + d.length);
      if (!is(text, k, ",")) continue;
      const end = rfcDateEnd(text, spaces(text, k + 1));
      if (end >= 0) return { index: s, length: end - s };
    }
    return null;
  });

/** `(?::\d{2}(?:\.\d+)?)?` at `i`: its end. */
function secondsEnd(text: string, i: number): number {
  if (!is(text, i, ":") || !digits(text, i + 1, 2)) return i;
  i += 3;
  if (is(text, i, ".") && isDigit(at(text, i + 1))) i = digitsEnd(text, i + 1);
  return i;
}

/** The ISO 8601 date or time after `[+-]?\b` at `i`: the end (with `Z?`), or -1. */
function isoEnd(text: string, i: number): number {
  let e = -1;
  if (
    digits(text, i, 4) &&
    is(text, i + 4, "-") &&
    digits(text, i + 5, 2) &&
    is(text, i + 7, "-") &&
    digits(text, i + 8, 2)
  ) {
    e = i + 10;
    const c = at(text, e);
    if (
      (c === 0x20 || c === 0x54) &&
      digits(text, e + 1, 2) &&
      is(text, e + 3, ":") &&
      digits(text, e + 4, 2)
    )
      e = secondsEnd(text, e + 6);
  } else if (digits(text, i, 2) && is(text, i + 2, ":") && digits(text, i + 3, 2)) {
    e = secondsEnd(text, i + 5);
  }
  if (e < 0) return -1;
  return is(text, e, "Z") ? e + 1 : e;
}

const ISO_FIRST = table(DIGITS);

/** `[+-]?\b(?:\d{4}-\d{2}-\d{2}(?:[ T]…)?|\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)Z?` */
const isoDatetime: Matcher = (text, from) =>
  atWordStarts(text, from, ISO_FIRST, (s) => {
    const end = isoEnd(text, s);
    if (end < 0) return null;
    // a sign before it starts the match one earlier (with or without, the rest is the same)
    const sign = at(text, s - 1);
    const start = s - 1 >= from && (sign === 0x2b || sign === 0x2d) ? s - 1 : s;
    return { index: start, length: end - start };
  });

const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

/** `(?:(?:min|sec|[mnµ]s|[dhms]|microsecond|tick)\b)?` at `i`: its end. */
function unitEnd(text: string, i: number): number {
  for (const u of ["min", "sec", "ms", "ns", "µs", "d", "h", "m", "s", "microsecond", "tick"]) {
    if (text.startsWith(u, i) && isBoundary(text, i + u.length)) return i + u.length;
  }
  return i;
}

/** `\binf\b` at `i` (the `\b` before it is checked by the caller) */
const infAt = (text: string, i: number) => text.startsWith("inf", i) && !isWord(at(text, i + 3));

/**
 * `\b(?:0x[0-9A-Fa-f]+|\d+(?:\.\d+)?(?:[Ee][+-]?\d+)?)(?:(?:min|…|tick)\b)?|[+-]?\binf\b`. A
 * digit at a word start always matches (everything after `\d+` is optional).
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) {
      if ((c === 0x2b || c === 0x2d) && infAt(text, s + 1)) return { index: s, length: 4 };
      continue;
    }
    if (s === 0 || !isWord(text.charCodeAt(s - 1))) {
      if (isDigit(c)) {
        let e = -1;
        if (c === 0x30 && is(text, s + 1, "x") && isHex(at(text, s + 2))) {
          e = s + 3;
          while (e < n && isHex(text.charCodeAt(e))) e++;
        } else {
          e = digitsEnd(text, s + 1);
          if (is(text, e, ".") && isDigit(at(text, e + 1))) e = digitsEnd(text, e + 1);
          const x = at(text, e);
          if (x === 0x45 || x === 0x65) {
            const sign = at(text, e + 1);
            const d = sign === 0x2b || sign === 0x2d ? e + 2 : e + 1;
            if (isDigit(at(text, d))) e = digitsEnd(text, d);
          }
        }
        e = unitEnd(text, e);
        return { index: s, length: e - s };
      }
      if (infAt(text, s)) return { index: s, length: 3 };
    }
    // the rest of the word starts nothing
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

const OPERATOR_FIRST = table("=!<>-+*/%|.");

/** `=>|[!=]~|[!=<>]=?|[-+*\/%|]|\.\.` */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c >= 128 || !OPERATOR_FIRST[c]) continue;
    const d = at(text, s + 1);
    switch (c) {
      case 0x3d: // =
        if (d === 0x3e || d === 0x7e || d === 0x3d) return { index: s, length: 2 };
        return { index: s, length: 1 };
      case 0x21: // !
        return { index: s, length: d === 0x7e || d === 0x3d ? 2 : 1 };
      case 0x3c: // <
      case 0x3e: // >
        return { index: s, length: d === 0x3d ? 2 : 1 };
      case 0x2e: // .
        if (d === 0x2e) return { index: s, length: 2 };
        break;
      default:
        return { index: s, length: 1 };
    }
  }
  return null;
};

export const kusto: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true },
  verb: { match: verb, alias: "keyword" },
  command: { match: command, alias: "keyword" },
  "class-name": { match: words(CLASS_NAMES) },
  keyword: { match: keyword },
  boolean: { match: words(["false", "null", "true"]) },
  function: { match: fn },
  datetime: [
    { match: rfcDatetime, alias: "number" },
    { match: isoDatetime, alias: "number" },
  ],
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("()[]{},;.:") },
};

export const definition: LanguageDefinition = { prism: "kusto", grammar: kusto };
