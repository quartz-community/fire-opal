// Power Query M as Obsidian has it: prism-powerquery.js. Token types in Obsidian's order.
import { at, isBoundary, isDigit, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import type { LanguageDefinition } from "./definition";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";

function is(text: string, i: number, c: string): boolean {
  return i < text.length && text.charCodeAt(i) === c.charCodeAt(0);
}

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** `(^|[^\\])(?:\/\*[\s\S]*?\*\/|\/\/.*)`: a block comment (it needs its `*\/`) or a line comment. */
const comment: Matcher = (text, from) => {
  // the next block and line comment openers, by lookup (each advanced when it is passed); a
  // match starts at the character before an opener, or at the start
  let block = nextOccurrence(text, "/*", from);
  let line = nextOccurrence(text, "//", from);
  while (block >= 0 || line >= 0) {
    const isBlock = line < 0 || (block >= 0 && block < line);
    const q = isBlock ? block : line;
    if (isBlock) block = nextOccurrence(text, "/*", q + 1);
    else line = nextOccurrence(text, "//", q + 1);
    if (q === 0 ? from !== 0 : q - 1 < from || text.charCodeAt(q - 1) === 0x5c) continue;
    if (!isBlock) return { index: q, length: nextLineEnd(text, q + 2) - q };
    const close = nextBlockClose(text, q + 2);
    if (close >= 0) return { index: q, length: close + 2 - q };
  }
  return null;
};

/**
 * `"(?:[^"\r\n]|"")*"(?!")` from the opening quote at `i`: the end, or -1. The loop takes doubled
 * quotes, so it stops at the first quote that isn't doubled (the close: the lookahead holds) or at
 * a line break or the end, where no giving back helps (a doubled quote given back is followed by
 * its other half). Where a scan from a position ends doesn't depend on where it started.
 */
function quotedEnd(text: string, i: number): number {
  return memoized(memo(text, "powerquery-quoted"), i + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === 0x22) return text.charCodeAt(k + 1) === 0x22 ? k + 2 : { done: k + 1 };
    if (c === 0x0a || c === 0x0d) return { done: -1 };
    return k + 1;
  });
}

/** `#"(?:[^"\r\n]|"")*"(?!")` */
const quotedIdentifier: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, '#"', from); s >= 0; s = nextOccurrence(text, '#"', s + 1)) {
    const end = quotedEnd(text, s + 1);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/** `(?:#!)?"(?:[^"\r\n]|"")*"(?!")`: from `#!` before the quote when it is there. */
const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    const end = quotedEnd(text, q);
    if (end < 0) continue;
    const s = q - 2 >= from && text.startsWith("#!", q - 2) ? q - 2 : q;
    return { index: s, length: end - s };
  }
  return null;
};

/** `\bPrefix(?:A|B|…)\b` (the prefix starts with a word character): from each occurrence of it. */
function prefixed(prefix: string, names: readonly string[]): Matcher {
  return (text, from) => {
    for (let s = text.indexOf(prefix, from); s >= 0; s = text.indexOf(prefix, s + 1)) {
      if (s > 0 && isWord(text.charCodeAt(s - 1))) continue;
      const k = s + prefix.length;
      for (const n of names) {
        if (text.startsWith(n, k) && !isWord(at(text, k + n.length)))
          return { index: s, length: prefix.length + n.length };
      }
    }
    return null;
  };
}

/**
 * `\b(?:A|B|…)\.Type\b`: from each `.Type`, the name is the run of word characters before it
 * (it starts at a `\b`), at `from` or later.
 */
function typed(names: readonly string[]): Matcher {
  const set = new Set(names);
  return (text, from) => {
    for (let k = text.indexOf(".Type", from); k >= 0; k = text.indexOf(".Type", k + 1)) {
      if (isWord(at(text, k + 5))) continue;
      let s = k;
      while (s > 0 && isWord(text.charCodeAt(s - 1))) s--;
      if (s >= from && set.has(text.slice(s, k))) return { index: s, length: k + 5 - s };
    }
    return null;
  };
}

const CONSTANTS: Matcher[] = [
  prefixed("Day.", ["Friday", "Monday", "Saturday", "Sunday", "Thursday", "Tuesday", "Wednesday"]),
  prefixed("TraceLevel.", ["Critical", "Error", "Information", "Verbose", "Warning"]),
  prefixed("Occurrence.", ["All", "First", "Last"]),
  prefixed("Order.", ["Ascending", "Descending"]),
  prefixed("RoundingMode.", ["AwayFromZero", "Down", "ToEven", "TowardZero", "Up"]),
  prefixed("MissingField.", ["Error", "Ignore", "UseNull"]),
  prefixed("QuoteStyle.", ["Csv", "None"]),
  prefixed("JoinKind.", ["FullOuter", "Inner", "LeftAnti", "LeftOuter", "RightAnti", "RightOuter"]),
  prefixed("GroupKind.", ["Global", "Local"]),
  prefixed("ExtraValues.", ["Error", "Ignore", "List"]),
  prefixed("JoinAlgorithm.", [
    "Dynamic",
    "LeftHash",
    "LeftIndex",
    "PairwiseHash",
    "RightHash",
    "RightIndex",
    "SortMerge",
  ]),
  prefixed("JoinSide.", ["Left", "Right"]),
  prefixed("Precision.", ["Decimal", "Double"]),
  prefixed("RelativePosition.From", ["End", "Start"]),
  prefixed("TextEncoding.", ["Ascii", "BigEndianUnicode", "Unicode", "Utf16", "Utf8", "Windows"]),
  typed([
    "Any",
    "Binary",
    "Date",
    "DateTime",
    "DateTimeZone",
    "Duration",
    "Function",
    "Int16",
    "Int32",
    "Int64",
    "Int8",
    "List",
    "Logical",
    "None",
    "Number",
    "Record",
    "Table",
    "Text",
    "Time",
  ]),
  words(["null"]),
];

const KEYWORD_WORDS = [
  "and",
  "as",
  "each",
  "else",
  "error",
  "if",
  "in",
  "is",
  "let",
  "meta",
  "not",
  "nullable",
  "optional",
  "or",
  "otherwise",
  "section",
  "shared",
  "then",
  "try",
  "type",
];

// the keywords by first letter, in the regex's order
const KEYWORDS_BY_FIRST = new Map<number, string[]>();
for (const k of KEYWORD_WORDS) {
  const c = k.charCodeAt(0);
  KEYWORDS_BY_FIRST.set(c, [...(KEYWORDS_BY_FIRST.get(c) ?? []), k]);
}

const HASH_KEYWORDS = [
  "binary",
  "date",
  "datetime",
  "datetimezone",
  "duration",
  "infinity",
  "nan",
  "sections",
  "shared",
  "table",
  "time",
];

/**
 * `\b(?:and|…|type)\b|#(?:binary|…|time)\b`: the alternatives start at different characters, so
 * one pass tries each where it can start (two searches would each run to the end of the text
 * when one kind doesn't occur, for every match of the other).
 */
const keyword: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x23) {
      for (const w of HASH_KEYWORDS) {
        if (text.startsWith(w, i + 1) && !isWord(at(text, i + 1 + w.length)))
          return { index: i, length: w.length + 1 };
      }
      continue;
    }
    if (!isWord(c)) continue;
    // a word: only its start can be a boundary
    const candidates = KEYWORDS_BY_FIRST.get(c);
    if (candidates && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      for (const w of candidates) {
        if (text.startsWith(w, i) && !isWord(at(text, i + w.length)))
          return { index: i, length: w.length };
      }
    }
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

/** `[\w.]` */
const isNamePart = (c: number) => isWord(c) || c === 0x2e;

/**
 * `(^|[^#\w.])[a-z_][\w.]*(?=\s*\()` (i flag): a name after anything but `#`, a word character
 * or a dot, and then `(`. Giving back `[\w.]*` never helps: the lookahead would see a word
 * character or a dot.
 */
const fn: Matcher = (text, from) => {
  // from each `(` back over the spaces and the run of `[\w.]` before it: the run's start is the
  // only place a match ending there can start (the starts come in order, as the `(`s do)
  for (let k = text.indexOf("(", from); k >= 0; k = text.indexOf("(", k + 1)) {
    let e = k;
    while (e > from && isSpace(text.charCodeAt(e - 1))) e--;
    let s = e;
    while (s > from && isNamePart(text.charCodeAt(s - 1))) s--;
    if (s === e) continue;
    // the run must start after the lookbehind character, which is at `from` or later
    if (s === from ? s !== 0 : text.charCodeAt(s - 1) === 0x23) continue;
    const c = text.charCodeAt(s);
    const l = lower(c);
    if ((l >= 0x61 && l <= 0x7a) || c === 0x5f) return { index: s, length: e - s };
  }
  return null;
};

const dataType = words([
  "any",
  "anynonnull",
  "binary",
  "date",
  "datetime",
  "datetimezone",
  "duration",
  "function",
  "list",
  "logical",
  "none",
  "number",
  "record",
  "table",
  "text",
  "time",
]);

const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `(?:e[+-]?\d+)?\b` (i flag) at `k`, after a digit: the end, or -1. */
function exponentEnd(text: string, k: number): number {
  if (lower(at(text, k)) === 0x65) {
    let d = k + 1;
    const c = at(text, d);
    if (c === 0x2b || c === 0x2d) d++;
    if (isDigit(at(text, d))) {
      const e = digitsEnd(text, d);
      if (!isWord(at(text, e))) return e;
    }
  }
  return isWord(at(text, k)) ? -1 : k;
}

/**
 * `\b0x[\da-f]+\b|(?:[+-]?(?:\b\d+\.)?\b\d+|[+-]\.\d+|(^|[^.])\B\.\d+)(?:e[+-]?\d+)?\b` (i flag)
 * at `p`: the match (its lookbehind removed), or null.
 */
function numberAt(text: string, p: number): Match | null {
  const c = at(text, p);
  // \b0x[\da-f]+\b
  if (c === 0x30 && lower(at(text, p + 1)) === 0x78 && isBoundary(text, p)) {
    let e = p + 2;
    while (e < text.length && isHex(text.charCodeAt(e))) e++;
    if (e > p + 2 && !isWord(at(text, e))) return { index: p, length: e - p };
  }
  const sign = c === 0x2b || c === 0x2d;
  // [+-]?(?:\b\d+\.)?\b\d+: with the group (digits, a dot, digits), and if what follows fails,
  // without it (the digits before the dot)
  const q = sign ? p + 1 : p;
  if (isDigit(at(text, q)) && !isWord(at(text, q - 1))) {
    const d1 = digitsEnd(text, q);
    if (is(text, d1, ".") && isDigit(at(text, d1 + 1))) {
      const end = exponentEnd(text, digitsEnd(text, d1 + 1));
      if (end >= 0) return { index: p, length: end - p };
    }
    const end = exponentEnd(text, d1);
    if (end >= 0) return { index: p, length: end - p };
  }
  // [+-]\.\d+
  if (sign && is(text, p + 1, ".") && isDigit(at(text, p + 2))) {
    const end = exponentEnd(text, digitsEnd(text, p + 2));
    if (end >= 0) return { index: p, length: end - p };
  }
  // (^|[^.])\B\.\d+: `^` before a dot at the start; else a character other than a dot, and no
  // word character (\B before the dot)
  if (p === 0 && c === 0x2e && isDigit(at(text, 1))) {
    const end = exponentEnd(text, digitsEnd(text, 1));
    if (end >= 0) return { index: 0, length: end };
  }
  if (c >= 0 && c !== 0x2e && !isWord(c) && is(text, p + 1, ".") && isDigit(at(text, p + 2))) {
    const end = exponentEnd(text, digitsEnd(text, p + 2));
    if (end >= 0) return { index: p + 1, length: end - p - 1 };
  }
  return null;
}

const number: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    const c = text.charCodeAt(p);
    if (isWord(c)) {
      // in a run of word characters only its start can start a match, and only a digit
      if (isDigit(c)) {
        const m = numberAt(text, p);
        if (m) return m;
      }
      while (p + 1 < n && isWord(text.charCodeAt(p + 1))) p++;
      continue;
    }
    // a sign, a dot at the start, or the character before a dot
    if (c === 0x2b || c === 0x2d || text.charCodeAt(p + 1) === 0x2e || (p === 0 && c === 0x2e)) {
      const m = numberAt(text, p);
      if (m) return m;
    }
  }
  return null;
};

/** `[-+*\/&?@^]|<(?:=>?|>)?|>=?|=>?|\.\.\.?` */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text[s]!;
    if ("-+*/&?@^".includes(c)) return { index: s, length: 1 };
    const n = text[s + 1];
    if (c === "<") {
      if (n === "=") return { index: s, length: text[s + 2] === ">" ? 3 : 2 };
      return { index: s, length: n === ">" ? 2 : 1 };
    }
    if (c === ">" || c === "=") return { index: s, length: n === (c === ">" ? "=" : ">") ? 2 : 1 };
    if (c === "." && n === ".") return { index: s, length: text[s + 2] === "." ? 3 : 2 };
  }
  return null;
};

export const powerquery: Grammar = {
  comment: { match: comment, greedy: true },
  "quoted-identifier": { match: quotedIdentifier, greedy: true },
  string: { match: string, greedy: true },
  constant: CONSTANTS.map((match) => ({ match })),
  boolean: { match: words(["false", "true"]) },
  keyword: { match: keyword },
  function: { match: fn },
  "data-type": { match: dataType, alias: "class-name" },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf(",;[](){}") },
};

export const definition: LanguageDefinition = { prism: "powerquery", grammar: powerquery };
