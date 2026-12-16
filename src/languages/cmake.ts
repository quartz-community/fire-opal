// CMake as Obsidian has it: prism-cmake.js (no other component changes it, no hook). Token types
// in Obsidian's order. `string` is the only greedy pattern.
//
// Every word pattern here starts with `\b` before a word character, so a match can only start
// where a word starts (a word: a run of `\w`), and almost all of them end with `\b` after word
// characters, so they take the whole word: each matcher walks the words of the text and asks
// whether a word (from `s` to `e`) is one of its own.
import { isDigit, isLineTerminator, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { memo, nextLineEnd, nextOccurrence } from "../core/textindex";
import {
  KEYWORDS,
  PROPERTY_PREFIXES,
  PROPERTY_SUFFIXES,
  PROPERTY_WORDS,
  VARIABLE_SUFFIXES,
  VARIABLE_WORDS,
} from "./cmake-words";
import type { LanguageDefinition } from "./definition";

const QUOTE = 0x22;
const DOLLAR = 0x24;
const OPEN_PAREN = 0x28;
const BACKSLASH = 0x5c;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;

/** `\w`, for ASCII (no other character is one). */
const WORD = new Uint8Array(128);
for (let c = 0; c < 128; c++) WORD[c] = isWord(c) ? 1 : 0;

/** The end of the run of `\w` at `i`. */
function wordEnd(text: string, i: number): number {
  const n = text.length;
  for (; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c >= 128 || !WORD[c]) break;
  }
  return i;
}

/**
 * A word pattern: the first word at or after `from` (one that starts there: `\b` before it) for
 * which `test(text, s, e)` gives a match end (or -1), `s`..`e` being the word.
 */
function byWord(test: (text: string, s: number, e: number) => number): Matcher {
  return (text, from) => {
    const n = text.length;
    let i = from;
    // in the middle of a word: no `\b` before the rest of it
    if (i > 0 && i < n && isWord(text.charCodeAt(i - 1))) i = wordEnd(text, i);
    for (; i < n; i++) {
      const c = text.charCodeAt(i);
      if (c >= 128 || !WORD[c]) continue;
      const e = wordEnd(text, i + 1);
      const end = test(text, i, e);
      if (end >= 0) return { index: i, length: end - i };
      i = e;
    }
    return null;
  };
}

/** A set of words, with quick rejections (first and last character, length) before a lookup. */
class WordSet {
  private readonly set: Set<string>;
  private readonly first = new Uint8Array(128);
  private readonly last = new Uint8Array(128);
  private readonly min: number;
  private readonly max: number;
  constructor(list: readonly string[]) {
    this.set = new Set(list);
    for (const w of list) {
      this.first[w.charCodeAt(0)] = 1;
      this.last[w.charCodeAt(w.length - 1)] = 1;
    }
    this.min = Math.min(...list.map((w) => w.length));
    this.max = Math.max(...list.map((w) => w.length));
  }
  /** Whether the word `s`..`e` (ASCII word characters) is one of the set. */
  has(text: string, s: number, e: number): boolean {
    const length = e - s;
    return (
      length >= this.min &&
      length <= this.max &&
      this.first[text.charCodeAt(s)] === 1 &&
      this.last[text.charCodeAt(e - 1)] === 1 &&
      this.set.has(text.slice(s, e))
    );
  }
}

/** Words that end with one of a list of endings, after at least one character. */
class Endings {
  private readonly last = new Uint8Array(128);
  constructor(private readonly endings: readonly string[]) {
    for (const w of endings) this.last[w.charCodeAt(w.length - 1)] = 1;
  }
  /** Whether the word `s`..`e` is a character or more and then one of the endings. */
  has(text: string, s: number, e: number): boolean {
    if (this.last[text.charCodeAt(e - 1)] !== 1) return false;
    for (const ending of this.endings) {
      const at = e - ending.length;
      if (at > s && text.startsWith(ending, at)) return true;
    }
    return false;
  }
}

/** Words that start with one of a list of starts, followed by at least one character. */
class Starts {
  private readonly byFirst: Array<string[] | undefined> = [];
  constructor(starts: readonly string[]) {
    for (const w of starts) (this.byFirst[w.charCodeAt(0)] ??= []).push(w);
  }
  /** Whether the word `s`..`e` is one of the starts and then a character or more. */
  has(text: string, s: number, e: number): boolean {
    const candidates = this.byFirst[text.charCodeAt(s)];
    if (!candidates) return false;
    for (const start of candidates) {
      if (e > s + start.length && text.startsWith(start, s)) return true;
    }
    return false;
  }
}

/** `\b(?:a|b|…)\b` for words of word characters only: the whole word, if it is one of them. */
function wordList(list: readonly string[]): Matcher {
  const set = new WordSet(list);
  return byWord((text, s, e) => (set.has(text, s, e) ? e : -1));
}

/** `#.*` */
const comment: Matcher = (text, from) => {
  const q = nextOccurrence(text, "#", from);
  return q < 0 ? null : { index: q, length: nextLineEnd(text, q + 1) - q };
};

/**
 * `"(?:[^\\"]|\\.)*"` at the `"` at `q`: the end, or -1. A backslash takes the next character
 * unless it is a line terminator (`.`) or the end; the loop stops there, or at a `"`, and
 * nothing it gives back is a `"`, so only a `"` where it stops closes the string.
 *
 * Where the body ends from a position doesn't depend on where it started. A failed string's next
 * try starts at the next `"`, which may be an escaped one inside its body (`"\"\"\"…` unclosed:
 * Prism scans to the end from each), so the result is remembered (on the text) at the positions
 * right after escaped quotes: the only ones where another try's body can start inside this one.
 */
function stringEnd(text: string, q: number): number {
  const n = text.length;
  let m: Map<number, number> | undefined | null = null; // null: not asked for yet
  let path: number[] | undefined;
  let k = q + 1;
  let result = -1;
  while (k < n) {
    const c = text.charCodeAt(k);
    if (c === QUOTE) {
      result = k + 1;
      break;
    }
    if (c !== BACKSLASH) {
      k++;
      continue;
    }
    if (k + 1 >= n || isLineTerminator(text.charCodeAt(k + 1))) break;
    k += 2;
    if (text.charCodeAt(k - 1) === QUOTE) {
      if (m === null) m = memo(text, "cmake-string")();
      if (m) {
        const known = m.get(k);
        if (known !== undefined) {
          result = known;
          break;
        }
        (path ??= []).push(k);
      }
    }
  }
  if (m && path) for (const p of path) m.set(p, result);
  return result;
}

const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    const end = stringEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** `[^{}$]` */
const isPlain = (c: number) => c !== OPEN_BRACE && c !== CLOSE_BRACE && c !== DOLLAR;

/**
 * `\$\{(?:[^{}$]|\$\{[^{}$]*\})*\}` at the `${` at `s`: the end, or -1. The loop stops at a `{`,
 * a `}`, or a `$` that doesn't start a whole `${…}`; only a `}` there closes it (nothing given
 * back is a `}`). Not memoized: a later `${` inside a failed one's loop is a nested `${…}`, which
 * matches at once, so no stretch is scanned more than twice.
 */
function interpolationEnd(text: string, s: number): number {
  const n = text.length;
  let k = s + 2;
  while (k < n) {
    const c = text.charCodeAt(k);
    if (isPlain(c)) {
      k++;
      continue;
    }
    if (c === CLOSE_BRACE) return k + 1;
    if (c !== DOLLAR || k + 1 >= n || text.charCodeAt(k + 1) !== OPEN_BRACE) return -1;
    let j = k + 2;
    while (j < n && isPlain(text.charCodeAt(j))) j++;
    if (j >= n || text.charCodeAt(j) !== CLOSE_BRACE) return -1;
    k = j + 1;
  }
  return -1;
}

const interpolation: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "${", from); s >= 0; s = nextOccurrence(text, "${", s + 1)) {
    const end = interpolationEnd(text, s);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/** `\$\{|\}` */
const interpolationPunctuation: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === CLOSE_BRACE) return { index: i, length: 1 };
    if (c === DOLLAR && i + 1 < text.length && text.charCodeAt(i + 1) === OPEN_BRACE)
      return { index: i, length: 2 };
  }
  return null;
};

/** `\w+` */
const wordRun: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    if (isWord(text.charCodeAt(i))) return { index: i, length: wordEnd(text, i + 1) - i };
  }
  return null;
};

const VARIABLE_SET = new WordSet(VARIABLE_WORDS.filter((w) => w !== "GHS-MULTI"));
const VARIABLE_ENDINGS = new Endings(VARIABLE_SUFFIXES.map((w) => `_${w}`));
const VARIABLE_STARTS = new Starts(["CMAKE_"]);

/**
 * `\b(?:CMAKE_\w+|\w+_(?:SUFFIXES)|(?:WORDS))\b`: every alternative ends in a word character
 * before `\b`, so it takes the whole word, except `GHS-MULTI`, which takes the word `GHS`, the
 * `-` and the word `MULTI`.
 */
const variable = byWord((text, s, e) => {
  if (
    VARIABLE_STARTS.has(text, s, e) ||
    VARIABLE_ENDINGS.has(text, s, e) ||
    VARIABLE_SET.has(text, s, e)
  )
    return e;
  if (
    e === s + 3 &&
    text.startsWith("GHS-MULTI", s) &&
    (e + 6 >= text.length || !isWord(text.charCodeAt(e + 6)))
  )
    return e + 6;
  return -1;
});

const PROPERTY_SET = new WordSet(PROPERTY_WORDS);
const PROPERTY_STARTS = new Starts(["cxx_", ...PROPERTY_PREFIXES.map((w) => `${w}_`)]);
const PROPERTY_ENDINGS = new Endings(PROPERTY_SUFFIXES.map((w) => `_${w}`));

/**
 * `\b(?:cxx_\w+|(?:PREFIXES)_\w+|\w+_(?:SUFFIXES)|WORDS…)\b`: all word characters, so the whole
 * word or nothing.
 */
const property = byWord((text, s, e) =>
  PROPERTY_STARTS.has(text, s, e) ||
  PROPERTY_ENDINGS.has(text, s, e) ||
  PROPERTY_SET.has(text, s, e)
    ? e
    : -1,
);

/** `(?=\s*\()` at `i` */
const parenFollows = (text: string, i: number) => {
  if (i >= text.length) return false;
  const c = text.charCodeAt(i);
  if (c === OPEN_PAREN) return true;
  if (!isSpace(c)) return false;
  const k = skipSpace(text, i + 1);
  return k < text.length && text.charCodeAt(k) === OPEN_PAREN;
};

const KEYWORD_SET = new WordSet(KEYWORDS);

/**
 * `\b(?:WORDS)(?=\s*\()\b`: the lookahead needs a space or `(` right after the keyword, so the
 * keyword is the whole word (and the `\b` after it holds).
 */
const keyword = byWord((text, s, e) =>
  parenFollows(text, e) && KEYWORD_SET.has(text, s, e) ? e : -1,
);

/** `\b\w+::\w+\b`: `\w+` gives nothing back that a `:` could follow, so both are whole words. */
const inserted = byWord((text, s, e) => {
  if (!text.startsWith("::", e) || e + 2 >= text.length || !isWord(text.charCodeAt(e + 2)))
    return -1;
  return wordEnd(text, e + 3);
});

/**
 * `\b\d+(?:\.\d+)*\b`: runs of digits joined by `.`, ending at the last run after which `\b`
 * holds (each one followed by a `.` does; the last one only before a character that isn't `\w`).
 */
const number = byWord((text, s, e) => {
  if (!isDigit(text.charCodeAt(s))) return -1;
  let k = s;
  while (k < e && isDigit(text.charCodeAt(k))) k++;
  // the ends of the runs: `k`, and after each `.\d+`
  let best = k === e ? k : -1;
  for (;;) {
    if (k >= text.length || text.charCodeAt(k) !== 0x2e) break;
    let j = k + 1;
    while (j < text.length && isDigit(text.charCodeAt(j))) j++;
    if (j === k + 1) break;
    best = k; // `\b` before the `.`
    k = j;
    if (j >= text.length || !isWord(text.charCodeAt(j))) best = j;
  }
  return best;
});

/** `[a-z_]` (i flag, no `u`: ASCII letters only) */
const isNameStart = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;

/** `\b[a-z_]\w*(?=\s*\()\b` (i flag): a word that doesn't start with a digit, before `\s*(`. */
const fn = byWord((text, s, e) =>
  isNameStart(text.charCodeAt(s)) && parenFollows(text, e) ? e : -1,
);

/** `[()>}]|\$[<{]` */
const punctuation: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x28 || c === 0x29 || c === 0x3e || c === CLOSE_BRACE) return { index: i, length: 1 };
    if (c === DOLLAR && i + 1 < text.length) {
      const d = text.charCodeAt(i + 1);
      if (d === 0x3c || d === OPEN_BRACE) return { index: i, length: 2 };
    }
  }
  return null;
};

export const cmake: Grammar = {
  comment: { match: comment },
  string: {
    match: string,
    greedy: true,
    inside: {
      interpolation: {
        match: interpolation,
        inside: {
          punctuation: { match: interpolationPunctuation },
          variable: { match: wordRun },
        },
      },
    },
  },
  variable: { match: variable },
  property: { match: property },
  keyword: { match: keyword },
  boolean: { match: wordList(["FALSE", "OFF", "ON", "TRUE"]) },
  namespace: {
    match: wordList([
      "INTERFACE",
      "PRIVATE",
      "PROPERTIES",
      "PUBLIC",
      "SHARED",
      "STATIC",
      "TARGET_OBJECTS",
    ]),
  },
  operator: {
    match: wordList([
      "AND",
      "DEFINED",
      "EQUAL",
      "GREATER",
      "LESS",
      "MATCHES",
      "NOT",
      "OR",
      "STREQUAL",
      "STRGREATER",
      "STRLESS",
      "VERSION_EQUAL",
      "VERSION_GREATER",
      "VERSION_LESS",
    ]),
  },
  inserted: { match: inserted, alias: "class-name" },
  number: { match: number },
  function: { match: fn },
  punctuation: { match: punctuation },
};

export const definition: LanguageDefinition = { prism: "cmake", grammar: cmake };
