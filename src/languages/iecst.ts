// IEC 61131-3 Structured Text as Obsidian has it: prism-iecst.js (no other component changes it,
// no hook). Token types in Obsidian's order. `comment` and `string` are greedy; no pattern has an
// `inside` grammar.
import { isDigit, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import {
  INDEX_MIN_LENGTH,
  indexOf,
  memo,
  memoized,
  nextLineEnd,
  nextOccurrence,
} from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** `\w` for ASCII (no other character is one). */
const WORD = new Uint8Array(128);
for (let c = 0; c < 128; c++) WORD[c] = isWord(c) ? 1 : 0;
const word = (c: number) => c < 128 && WORD[c] === 1;

/** The code unit at `i`, or -1 past the end. */
const code = (text: string, i: number) => (i < text.length ? text.charCodeAt(i) : -1);

/** The end of the `\w*` run at `i`. */
function wordEnd(text: string, i: number): number {
  const n = text.length;
  while (i < n && word(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the run of characters `ok` accepts at `i`. */
function runEnd(text: string, i: number, ok: (c: number) => boolean): number {
  const n = text.length;
  while (i < n && ok(text.charCodeAt(i))) i++;
  return i;
}

const isLetter = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
/** `[\da-f]` (i flag) */
const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

// --- comment -------------------------------------------------------------------------------

/** The closer of each block comment's opener, and where its scan starts (after the opener). */
const BLOCK_OPENERS = ["/*", "(*", "{"] as const;
const BLOCK_CLOSERS = ["*/", "*)", "}"] as const;

/**
 * `(^|[^\\])(?:\/\*[\s\S]*?(?:\*\/|$)|\(\*[\s\S]*?(?:\*\)|$)|\{[\s\S]*?(?:\}|$))` (greedy, no
 * `m`): an opener not after a backslash, to its closer or the end of the text (the `$`). The
 * opener decides the alternative (they start with different characters), and the lazy body
 * always ends at the first closer after the opener or at the end, so every unescaped opener is
 * a match.
 */
/** The kind of block comment opener at `q` (an index into `BLOCK_OPENERS`), or -1. */
function openerAt(text: string, q: number): number {
  const c = text.charCodeAt(q);
  if (c === 0x7b) return 2;
  if ((c === 0x2f || c === 0x28) && code(text, q + 1) === 0x2a) return c === 0x2f ? 0 : 1;
  return -1;
}

/**
 * For a long text: every opener not after a backslash, ascending, as `position * 4 + kind`.
 * Every greedy search (one after each match, and in each rematch) is then one binary search, not
 * three. Kept for the last text, by value.
 */
let openersText: string | undefined;
let openersTable = new Int32Array(0);
function openers(text: string): Int32Array | undefined {
  if (text.length < INDEX_MIN_LENGTH || !indexOf(text)) return undefined;
  if (text !== openersText) {
    const found: number[] = [];
    for (let q = 0; q < text.length; q++) {
      const c = text.charCodeAt(q);
      if (c !== 0x7b && c !== 0x2f && c !== 0x28) continue;
      const o = openerAt(text, q);
      if (o >= 0 && (q === 0 || text.charCodeAt(q - 1) !== 0x5c)) found.push(q * 4 + o);
    }
    openersTable = Int32Array.from(found);
    openersText = text;
  }
  return openersTable;
}

/** The comment from the opener of kind `o` at `q`: to its closer, or to the end of the text. */
function blockFrom(text: string, q: number, o: number): Match {
  const closer = BLOCK_CLOSERS[o]!;
  const close = nextOccurrence(text, closer, q + BLOCK_OPENERS[o]!.length);
  const end = close < 0 ? text.length : close + closer.length;
  return { index: q, length: end - q };
}

const blockComment: Matcher = (text, from) => {
  // the core starts at `from + 1` (after the lookbehind character), or at 0 for `^`
  const first = from === 0 ? 0 : from + 1;
  const table = openers(text);
  if (table) {
    let lo = 0;
    let hi = table.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (table[mid]! >> 2 < first) lo = mid + 1;
      else hi = mid;
    }
    if (lo === table.length) return null;
    const v = table[lo]!;
    return blockFrom(text, v >> 2, v & 3);
  }
  for (let q = first; q < text.length; q++) {
    const o = openerAt(text, q);
    if (o >= 0 && (q === 0 || text.charCodeAt(q - 1) !== 0x5c)) return blockFrom(text, q, o);
  }
  return null;
};

/** `(^|[^\\:])\/\/.*` (greedy) */
const lineComment: Matcher = (text, from) => {
  for (
    let q = nextOccurrence(text, "//", from === 0 ? 0 : from + 1);
    q >= 0;
    q = nextOccurrence(text, "//", q + 1)
  ) {
    if (q > 0) {
      const c = text.charCodeAt(q - 1);
      if (c === 0x5c || c === 0x3a) continue;
    }
    return { index: q, length: nextLineEnd(text, q + 2) - q };
  }
  return null;
};

// --- string --------------------------------------------------------------------------------

/**
 * `(["'])(?:\\(?:\r\n|[\s\S])|(?!\1)[^\\\r\n])*\1` at the quote `q`: the end, or -1. The loop's
 * choices exclude each other (a backslash only starts an escape, the quote only ends it), and
 * giving an item back leaves a backslash or another character where the quote would have to be,
 * so the scan is deterministic: up to the quote, failing at `\r`, `\n` (not U+2028/U+2029), the
 * end, or a backslash at the end. Where a scan ends doesn't depend on where it started: memoized
 * per quote kind.
 */
function stringEnd(text: string, q: number, quote: number): number {
  const n = text.length;
  return memoized(
    memo(text, quote === 0x22 ? "iecst-string-double" : "iecst-string-single"),
    q + 1,
    (k) => {
      if (k >= n) return { done: -1 };
      const c = text.charCodeAt(k);
      if (c === quote) return { done: k + 1 };
      if (c === 0x5c) {
        if (k + 1 >= n) return { done: -1 };
        // `\r\n` is taken whole (else the `\n` would end the string)
        return text.charCodeAt(k + 1) === 0x0d && code(text, k + 2) === 0x0a ? k + 3 : k + 2;
      }
      if (c === 0x0a || c === 0x0d) return { done: -1 };
      return k + 1;
    },
  );
}

const string: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "'", from);
  for (;;) {
    let q: number;
    let quote: number;
    if (dq >= 0 && (sq < 0 || dq < sq)) {
      q = dq;
      quote = 0x22;
      dq = nextOccurrence(text, '"', q + 1);
    } else if (sq >= 0) {
      q = sq;
      quote = 0x27;
      sq = nextOccurrence(text, "'", q + 1);
    } else return null;
    const end = stringEnd(text, q, quote);
    if (end >= 0) return { index: q, length: end - q };
  }
};

// --- word lists ----------------------------------------------------------------------------

/**
 * `\b(?:a|b|…)\b` for words of `\w` characters only: the `\b`s make the match the whole word, so
 * only listed words match, whatever the alternatives' order. `foldCase`: in any ASCII case.
 */
function wordList(list: readonly string[], foldCase: boolean): Matcher {
  // by first character (lower case when folding) and length: most words are ruled out there
  const table: Array<string[] | undefined> = [];
  for (const w of list) {
    const l = foldCase ? w.toLowerCase() : w;
    (table[l.charCodeAt(0) * 32 + l.length] ??= []).push(l);
  }
  const listed = (text: string, s: number, e: number): boolean => {
    const length = e - s;
    if (length >= 32) return false;
    const c = text.charCodeAt(s);
    const candidates = table[(foldCase ? lower(c) : c) * 32 + length];
    if (!candidates) return false;
    for (const w of candidates) {
      let k = 1;
      if (foldCase) while (k < length && lower(text.charCodeAt(s + k)) === w.charCodeAt(k)) k++;
      else while (k < length && text.charCodeAt(s + k) === w.charCodeAt(k)) k++;
      if (k === length) return true;
    }
    return false;
  };
  return (text, from) => {
    const n = text.length;
    let i = from;
    // inside a word at `from`: its rest has no `\b` before a word character
    if (i > 0 && i < n && word(text.charCodeAt(i - 1))) i = wordEnd(text, i);
    for (; i < n; i++) {
      if (!word(text.charCodeAt(i))) continue;
      const e = wordEnd(text, i);
      if (listed(text, i, e)) return { index: i, length: e - i };
      i = e;
    }
    return null;
  };
}

const KEYWORDS_BLOCK = [
  "PROGRAM",
  "CONFIGURATION",
  "INTERFACE",
  "FUNCTION_BLOCK",
  "FUNCTION",
  "ACTION",
  "TRANSITION",
  "TYPE",
  "STRUCT",
  "INITIAL_STEP",
  "STEP",
  "NAMESPACE",
  "LIBRARY",
  "CHANNEL",
  "FOLDER",
  "RESOURCE",
  "VAR_ACCESS",
  "VAR_CONFIG",
  "VAR_EXTERNAL",
  "VAR_GLOBAL",
  "VAR_INPUT",
  "VAR_IN_OUT",
  "VAR_OUTPUT",
  "VAR_TEMP",
  "VAR",
  "METHOD",
  "PROPERTY",
];

/** `\b(?:END_)?(?:PROGRAM|…|PROPERTY)\b` (i flag) */
const keywordBlock = wordList([...KEYWORDS_BLOCK, ...KEYWORDS_BLOCK.map((w) => "END_" + w)], true);

const ENDED = ["CASE", "FOR", "IF", "REPEAT", "WHILE"];

/** `\b(?:AT|BY|(?:END_)?(?:CASE|FOR|IF|REPEAT|WHILE)|…|__TRY)\b` (case-sensitive) */
const keywordFlow = wordList(
  [
    "AT",
    "BY",
    ...ENDED,
    ...ENDED.map((w) => "END_" + w),
    "CONSTANT",
    "CONTINUE",
    "DO",
    "ELSE",
    "ELSIF",
    "EXIT",
    "EXTENDS",
    "FROM",
    "GET",
    "GOTO",
    "IMPLEMENTS",
    "JMP",
    "NON_RETAIN",
    "OF",
    "PRIVATE",
    "PROTECTED",
    "PUBLIC",
    "RETAIN",
    "RETURN",
    "SET",
    "TASK",
    "THEN",
    "TO",
    "UNTIL",
    "USING",
    "WITH",
    "__CATCH",
    "__ENDTRY",
    "__FINALLY",
    "__TRY",
  ],
  false,
);

/**
 * `\b(?:ANY|ARRAY|BOOL|BYTE|U?(?:D|L|S)?INT|(?:D|L)?WORD|DATE(?:_AND_TIME)?|DT|L?REAL|POINTER|
 * STRING|TIME(?:_OF_DAY)?|TOD)\b` (case-sensitive)
 */
const className = wordList(
  [
    "ANY",
    "ARRAY",
    "BOOL",
    "BYTE",
    "INT",
    "DINT",
    "LINT",
    "SINT",
    "UINT",
    "UDINT",
    "ULINT",
    "USINT",
    "WORD",
    "DWORD",
    "LWORD",
    "DATE",
    "DATE_AND_TIME",
    "DT",
    "REAL",
    "LREAL",
    "POINTER",
    "STRING",
    "TIME",
    "TIME_OF_DAY",
    "TOD",
  ],
  false,
);

/** `\b(?:FALSE|NULL|TRUE)\b` */
const boolean = wordList(["FALSE", "NULL", "TRUE"], false);

/** `\b(?:AND|EQ|…|XOR)\b`: the length of the word operator at the word start `s`, or 0. */
const WORD_OPERATORS = new Set([
  "AND",
  "EQ",
  "EXPT",
  "GE",
  "GT",
  "LE",
  "LT",
  "MOD",
  "NE",
  "NOT",
  "OR",
  "XOR",
]);

// --- address -------------------------------------------------------------------------------

const isDigitOrDot = (c: number) => isDigit(c) || c === 0x2e;

/** `%[IQM][XBWDL][\d.]*|%[IQ][\d.]*` */
const address: Matcher = (text, from) => {
  for (let s = text.indexOf("%", from); s >= 0; s = text.indexOf("%", s + 1)) {
    const a = code(text, s + 1);
    const b = code(text, s + 2);
    if (
      (a === 0x49 || a === 0x51 || a === 0x4d) &&
      (b === 0x58 || b === 0x42 || b === 0x57 || b === 0x44 || b === 0x4c)
    )
      return { index: s, length: runEnd(text, s + 3, isDigitOrDot) - s };
    if (a === 0x49 || a === 0x51)
      return { index: s, length: runEnd(text, s + 2, isDigitOrDot) - s };
  }
  return null;
};

// --- number --------------------------------------------------------------------------------

/** `[01_]` */
const isBinary = (c: number) => c === 0x30 || c === 0x31 || c === 0x5f;
/** `[\d_shmd:]` (i flag) */
const isDuration = (c: number) => {
  if (isDigit(c) || c === 0x5f || c === 0x3a) return true;
  const l = lower(c);
  return l === 0x73 || l === 0x68 || l === 0x6d || l === 0x64;
};
/** `[\d.,_]` */
const isLiteral = (c: number) => isDigit(c) || c === 0x2e || c === 0x2c || c === 0x5f;

/** `(?:e[+-]?\d+)?` (i flag) at `k`: the end (`k` when there is no exponent). */
function exponentEnd(text: string, k: number): number {
  if (lower(code(text, k)) !== 0x65) return k;
  let j = k + 1;
  const c = code(text, j);
  if (c === 0x2b || c === 0x2d) j++;
  if (!isDigit(code(text, j))) return k;
  return runEnd(text, j, isDigit);
}

/**
 * `[\da-f]+` (or `[01_]+`) then `\b` at `i`: the end, or -1. A shorter run would end between two
 * word characters, so only the whole run can be followed by `\b`.
 */
function radixEnd(text: string, i: number, ok: (c: number) => boolean): number {
  const e = runEnd(text, i, ok);
  return e > i && !word(code(text, e)) ? e : -1;
}

/**
 * `\b(?:16#[\da-f]+|2#[01_]+|0x[\da-f]+)\b|\b(?:D|DT|T|TOD)#[\d_shmd:]*|\b[A-Z]*#[\d.,_]*|
 * (?:\b\d+(?:\.\d*)?|\B\.\d+)(?:e[+-]?\d+)?` (i flag) at `s`: the end, or -1.
 */
function numberAt(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const afterWord = s > 0 && word(text.charCodeAt(s - 1));
  if (!word(c)) {
    // `\b` before `#` (an empty `[A-Z]*`), `\B` before `.`
    if (c === 0x23) return afterWord ? runEnd(text, s + 1, isLiteral) : -1;
    if (c === 0x2e && !afterWord && isDigit(code(text, s + 1)))
      return exponentEnd(text, runEnd(text, s + 1, isDigit));
    return -1;
  }
  if (afterWord) return -1;
  // 16#…, 2#…, 0x…
  if (c === 0x31 && code(text, s + 1) === 0x36 && code(text, s + 2) === 0x23) {
    const e = radixEnd(text, s + 3, isHex);
    if (e >= 0) return e;
  } else if (c === 0x32 && code(text, s + 1) === 0x23) {
    const e = radixEnd(text, s + 2, isBinary);
    if (e >= 0) return e;
  } else if (c === 0x30 && lower(code(text, s + 1)) === 0x78) {
    const e = radixEnd(text, s + 2, isHex);
    if (e >= 0) return e;
  }
  // D#, DT#, T#, TOD#
  const l = lower(c);
  if (l === 0x64) {
    if (code(text, s + 1) === 0x23) return runEnd(text, s + 2, isDuration);
    if (lower(code(text, s + 1)) === 0x74 && code(text, s + 2) === 0x23)
      return runEnd(text, s + 3, isDuration);
  } else if (l === 0x74) {
    if (code(text, s + 1) === 0x23) return runEnd(text, s + 2, isDuration);
    if (
      lower(code(text, s + 1)) === 0x6f &&
      lower(code(text, s + 2)) === 0x64 &&
      code(text, s + 3) === 0x23
    )
      return runEnd(text, s + 4, isDuration);
  }
  // letters then `#` (giving letters back leaves a letter where `#` has to be)
  if (isLetter(c)) {
    const e = runEnd(text, s, isLetter);
    return code(text, e) === 0x23 ? runEnd(text, e + 1, isLiteral) : -1;
  }
  if (!isDigit(c)) return -1;
  let e = runEnd(text, s, isDigit);
  if (code(text, e) === 0x2e) e = runEnd(text, e + 1, isDigit);
  return exponentEnd(text, e);
}

const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (word(c)) {
      // only a word's start can start a number (every alternative there needs a `\b`)
      if (s > 0 && word(text.charCodeAt(s - 1))) {
        s = wordEnd(text, s) - 1;
        continue;
      }
    } else if (c !== 0x23 && c !== 0x2e) continue;
    const e = numberAt(text, s);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

// --- operator ------------------------------------------------------------------------------

/** The ASCII characters an operator can start with, and the word operators' first letters. */
const OPERATOR_CHAR = new Uint8Array(128);
for (const ch of "SR:=&*<>-^/+#AEGLMNOX") OPERATOR_CHAR[ch.charCodeAt(0)] = 1;
const WORD_OPERATOR_FIRST = new Uint8Array(128);
for (const ch of "AEGLMNOX") WORD_OPERATOR_FIRST[ch.charCodeAt(0)] = 1;

/**
 * `S?R?:?=>?|&&?|\*\*?|<[=>]?|>=?|[-:^/+#]|\b(?:AND|…|XOR)\b` at `s`: the length, or 0. The
 * first alternative's optional characters all differ, so it is a fixed parse: `S`, `R`, `:` each
 * taken if there, then `=` required.
 */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  let k = s;
  if (code(text, k) === 0x53) k++;
  if (code(text, k) === 0x52) k++;
  if (code(text, k) === 0x3a) k++;
  if (code(text, k) === 0x3d) return k + 1 - s + (code(text, k + 1) === 0x3e ? 1 : 0);
  const d = code(text, s + 1);
  switch (c) {
    case 0x26: // &
      return d === 0x26 ? 2 : 1;
    case 0x2a: // *
      return d === 0x2a ? 2 : 1;
    case 0x3c: // <
      return d === 0x3d || d === 0x3e ? 2 : 1;
    case 0x3e: // >
      return d === 0x3d ? 2 : 1;
    case 0x2d:
    case 0x3a:
    case 0x5e:
    case 0x2f:
    case 0x2b:
    case 0x23:
      return 1;
  }
  return 0;
}

const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c >= 128 || !OPERATOR_CHAR[c]) continue;
    if (word(c)) {
      // a word operator at a word start (a word of at most 4 characters)
      if (WORD_OPERATOR_FIRST[c] && (s === 0 || !word(text.charCodeAt(s - 1)))) {
        let e = s + 1;
        while (e < n && e - s <= 4 && word(text.charCodeAt(e))) e++;
        if (!word(code(text, e)) && WORD_OPERATORS.has(text.slice(s, e)))
          return { index: s, length: e - s };
      }
      // `S?R?:?=` inside or at the start of a word
      if (c !== 0x53 && c !== 0x52) continue;
    }
    const length = operatorLength(text, s);
    if (length) return { index: s, length };
  }
  return null;
};

// --- function ------------------------------------------------------------------------------

/**
 * `\b[a-z_]\w*(?=\s*\()` (i flag): a whole word starting with a letter or `_` (giving `\w*` back
 * leaves a word character where `\s*\(` would have to start), then whitespace and `(`.
 */
const fn: Matcher = (text, from) => {
  const n = text.length;
  let i = from;
  if (i > 0 && i < n && word(text.charCodeAt(i - 1))) i = wordEnd(text, i);
  for (; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!word(c)) continue;
    const e = wordEnd(text, i);
    if (isLetter(c) || c === 0x5f) {
      let k = e;
      while (k < n && isSpace(text.charCodeAt(k))) k++;
      if (code(text, k) === 0x28) return { index: i, length: e - i };
    }
    i = e;
  }
  return null;
};

export const iecst: Grammar = {
  comment: [
    { match: blockComment, greedy: true },
    { match: lineComment, greedy: true },
  ],
  string: { match: string, greedy: true },
  keyword: [{ match: keywordBlock }, { match: keywordFlow }],
  "class-name": { match: className },
  address: { match: address, alias: "symbol" },
  number: { match: number },
  boolean: { match: boolean },
  operator: { match: operator },
  function: { match: fn },
  punctuation: { match: oneOf("()[].,;") },
};

export const definition: LanguageDefinition = { prism: "iecst", grammar: iecst };
