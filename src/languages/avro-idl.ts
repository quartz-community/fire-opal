// Avro IDL as Obsidian has it: prism-avro-idl.js (alias `avdl`; no other component changes it, no
// hook). Token types in Obsidian's order.
import { at, isDigit, isLineTerminator, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { literal, oneOf, words } from "../core/match";
import {
  indexOf,
  memo,
  memoized,
  nextBlockClose,
  nextLineEnd,
  nextOccurrence,
  type TextIndex,
} from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** The earlier of two positions from searches that give -1 for none. */
const first = (a: number, b: number) => (a < 0 ? b : b < 0 ? a : Math.min(a, b));

/** The next `\r` or `\n` at or after `p` (what `[^\r\n…]` refuses; U+2028 is allowed), or -1. */
const nextBreak = (text: string, p: number) =>
  first(nextOccurrence(text, "\n", p), nextOccurrence(text, "\r", p));

/** `[$\w]` */
const isIdChar = (c: number) => c === 0x24 || isWord(c);

/**
 * `\/\/.*|\/\*[\s\S]*?\*\/` by searching: the first `/` where either holds (a block needs its
 * `*\/`).
 */
function searchComment(text: string, from: number): Match | null {
  const next = (q: number) => first(nextOccurrence(text, "//", q), nextOccurrence(text, "/*", q));
  for (let q = next(from); q >= 0; q = next(q + 1)) {
    if (text.charCodeAt(q + 1) === 0x2f) return { index: q, length: nextLineEnd(text, q + 2) - q };
    const close = nextBlockClose(text, q + 2);
    if (close >= 0) return { index: q, length: close + 2 - q };
    // no `*/` after this opener: none after any later one either, only line comments are left
    const line = nextOccurrence(text, "//", q + 1);
    return line < 0 ? null : { index: line, length: nextLineEnd(text, line + 2) - line };
  }
  return null;
}

/**
 * Per text: where the comment found from each position starts (-1: none), and its end there. A
 * comment's start and end depend only on the position searched from, and Prism's rematches
 * search for comments again after every string or backtick name that swallows one (`"/*\/*`
 * repeated: O(n²) searches, as in Prism), so after a few searches in a long text a table answers
 * them. Kept on the text's index, so it goes when the tokenize ends.
 */
interface CommentTable {
  /** Searches so far, while there is no table. */
  calls: number;
  start?: Int32Array;
  end?: Int32Array;
}
const COMMENTS = Symbol("avro-idl comments");
type Indexed = TextIndex & { [COMMENTS]?: CommentTable };

/** Searches in one text before its table is built (most texts have a few comments). */
const TABLE_AFTER = 64;

function commentTable(text: string): CommentTable | undefined {
  const index = indexOf(text) as Indexed | undefined;
  if (!index) return undefined;
  let t = index[COMMENTS];
  if (!t) index[COMMENTS] = t = { calls: 0 };
  if (!t.start && ++t.calls > TABLE_AFTER) {
    // one pass backwards: the next line terminator, `*/` and comment start after each position
    const n = text.length;
    const start = new Int32Array(n + 1).fill(-1);
    const end = new Int32Array(n + 1);
    let lineEnd = n;
    let close = -1;
    /** The `*\/` after `close` (for a `/*` just before `close`: `/*\/` is unclosed). */
    let after = -1;
    let next = -1;
    for (let i = n - 1; i >= 0; i--) {
      const c = text.charCodeAt(i);
      if (isLineTerminator(c)) lineEnd = i;
      else if (c === 0x2a && text.charCodeAt(i + 1) === 0x2f) {
        after = close;
        close = i;
      } else if (c === 0x2f) {
        const d = text.charCodeAt(i + 1);
        if (d === 0x2f) {
          // `.*` from i + 2: a line terminator at i + 1 isn't possible (it is a `/`)
          next = i;
          end[i] = lineEnd;
        } else if (d === 0x2a) {
          // the `*/` must start at i + 2 or later (`/*/` is unclosed)
          const e = close === i + 1 ? after : close;
          if (e >= 0) {
            next = i;
            end[i] = e + 2;
          }
        }
      }
      start[i] = next;
    }
    t.start = start;
    t.end = end;
  }
  return t;
}

/** `\/\/.*|\/\*[\s\S]*?\*\/`: by table in a long text searched often, else by searching. */
const comment: Matcher = (text, from) => {
  const t = commentTable(text);
  if (!t?.start) return searchComment(text, from);
  const q = t.start[from] ?? -1;
  return q < 0 ? null : { index: q, length: t.end![q]! - q };
};

/**
 * `(?:[^\r\n"\\]|\\.)*"` from `k` (after the opening quote): the end after the closing quote, or
 * -1. Every character takes one alternative at most, and giving iterations back leaves no `"`
 * at the end, so the scan has one result. A step per backslash.
 */
function stringEnd(text: string, k: number): number {
  return memoized(memo(text, "avro-idl-string"), k, (p) => {
    const close = nextOccurrence(text, '"', p);
    if (close < 0) return { done: -1 };
    const b = nextOccurrence(text, "\\", p);
    const stop = b < 0 || close < b ? close : b;
    const br = nextBreak(text, p);
    if (br >= 0 && br < stop) return { done: -1 };
    if (stop === close) return { done: close + 1 };
    // `\\.`: any character but a line terminator (U+2028 and U+2029 too)
    return b + 1 >= text.length || isLineTerminator(text.charCodeAt(b + 1)) ? { done: -1 } : b + 2;
  });
}

/** `(^|[^\\])"(?:[^\r\n"\\]|\\.)*"` */
const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    // the lookbehind starts at the search start or later; a quote at 0 is found only from 0,
    // where `^` holds
    if (q > 0 && (q - 1 < from || text.charCodeAt(q - 1) === 0x5c)) continue;
    const end = stringEnd(text, q + 1);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** `[^\r\n`]+`` ` `` from `k` (after the opening backtick): the end after the closing one, or -1. */
function tickEnd(text: string, k: number): number {
  const close = nextOccurrence(text, "`", k);
  if (close <= k) return -1;
  const br = nextBreak(text, k);
  return br >= 0 && br < close ? -1 : close + 1;
}

/** `@(?:[$\w.-]|`[^\r\n`]+`)+` */
const annotation: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "@", from); s >= 0; s = nextOccurrence(text, "@", s + 1)) {
    let k = s + 1;
    while (k < text.length) {
      const c = text.charCodeAt(k);
      if (isIdChar(c) || c === 0x2e || c === 0x2d) k++;
      else if (c === 0x60) {
        const e = tickEnd(text, k + 1);
        if (e < 0) break;
        k = e;
      } else break;
    }
    if (k > s + 1) return { index: s, length: k - s };
  }
  return null;
};

/** `` `[^\r\n`]+` `` then `follows(end)`, at the first backtick where both hold. */
function quoted(follows: (text: string, end: number) => boolean): Matcher {
  return (text, from) => {
    for (let s = nextOccurrence(text, "`", from); s >= 0; s = nextOccurrence(text, "`", s + 1)) {
      const e = tickEnd(text, s + 1);
      if (e >= 0 && follows(text, e)) return { index: s, length: e - s };
    }
    return null;
  };
}

/** `(?=\s*\()` */
const parenFollows = (text: string, i: number) => at(text, skipSpace(text, i)) === 0x28;

/**
 * The first of `list` at or after `from` with `\b` on both sides (`\b(?:a|b|…)\b` for words that
 * start and end with a word character and don't start one another): its position and word, or
 * null. Each word is found by lookup.
 */
function nextWord(text: string, from: number, list: readonly string[]): [number, string] | null {
  const pos = list.map((w) => nextOccurrence(text, w, from));
  for (;;) {
    let k = -1;
    for (let j = 0; j < pos.length; j++) if (pos[j]! >= 0 && (k < 0 || pos[j]! < pos[k]!)) k = j;
    if (k < 0) return null;
    const s = pos[k]!;
    const w = list[k]!;
    if (!isWord(at(text, s - 1)) && !isWord(at(text, s + w.length))) return [s, w];
    pos[k] = nextOccurrence(text, w, s + 1);
  }
}

const CLASS_KEYWORDS = ["enum", "error", "protocol", "record", "throws"];

/**
 * `(\b(?:enum|error|protocol|record|throws)\b\s+)[$\w]+`: the name after a keyword and spaces.
 * `\s` and `[$\w]` share no character, so both runs are taken whole. Matches start (with their
 * lookbehind) at a keyword, which can't start inside an earlier keyword or its spaces: the names
 * come in the keywords' order.
 */
const className: Matcher = (text, from) => {
  for (
    let k = nextWord(text, from, CLASS_KEYWORDS);
    k;
    k = nextWord(text, k[0] + 1, CLASS_KEYWORDS)
  ) {
    const end = k[0] + k[1].length;
    if (!isSpace(at(text, end))) continue;
    const q = skipSpace(text, end);
    let e = q;
    while (e < text.length && isIdChar(text.charCodeAt(e))) e++;
    if (e > q) return { index: q, length: e - q };
  }
  return null;
};

/** `[a-z_]` (i flag, no u flag: ASCII only) */
const isNameStart = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;

/**
 * `\b[a-z_]\w*(?=\s*\()` (i flag): a whole word (a shorter `\w*` leaves a word character, which
 * neither `\s` nor `(` is) that starts with a letter or `_`, found back from each `(`. A word and
 * its spaces hold no `(`, so the words come in their parentheses' order.
 */
const func: Matcher = (text, from) => {
  for (let p = nextOccurrence(text, "(", from); p >= 0; p = nextOccurrence(text, "(", p + 1)) {
    let e = p;
    while (e > from && isSpace(text.charCodeAt(e - 1))) e--;
    let s = e;
    while (s > from && isWord(text.charCodeAt(s - 1))) s--;
    // the whole word, starting at `from` or later (`\b` there may look before `from`)
    if (s < e && isNameStart(text.charCodeAt(s)) && !isWord(at(text, s - 1)))
      return { index: s, length: e - s };
  }
  return null;
};

/** `\d+` / `\d*` at `i`: the end. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `[a-f0-9]` (i flag) */
const isHex = (c: number) => isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);

function hexEnd(text: string, i: number): number {
  while (i < text.length && isHex(text.charCodeAt(i))) i++;
  return i;
}

/** `(?:X[+-]?\d+)?` at `i` for the letter X (either case): the end. */
function exponentEnd(text: string, i: number, lower: number): number {
  const c = at(text, i);
  if (c !== lower && c !== lower - 0x20) return i;
  let k = i + 1;
  const sign = at(text, k);
  if (sign === 0x2b || sign === 0x2d) k++;
  return isDigit(at(text, k)) ? digitsEnd(text, k) : i;
}

/**
 * `[dfl]?(?![\w.])` at `i` (i flag): the end, or -1. Without the suffix letter the lookahead sees
 * it (a word character), so the letter is taken or there is no match.
 */
function suffixEnd(text: string, i: number): number {
  const c = at(text, i) | 0x20;
  const e = c === 0x64 || c === 0x66 || c === 0x6c ? i + 1 : i;
  const d = at(text, e);
  return isWord(d) || d === 0x2e ? -1 : e;
}

/**
 * `-?(?:(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|0x(?:[a-f0-9]+(?:\.[a-f0-9]*)?|\.[a-f0-9]+)(?:p[+-]?\d+)?)[dfl]?(?![\w.])`
 * (i flag) at `p`: the end, or -1. Every run is taken whole and every optional part is taken when
 * it can be: giving any of it back leaves a word character or a `.` for the lookahead (a hex
 * `d`/`f` given back to `[dfl]` ends at the same place). Without the `-` the core would start at
 * the `-`, which it can't.
 */
function numberEnd(text: string, p: number): number {
  let k = p;
  if (at(text, k) === 0x2d) k++;
  const c = at(text, k);
  if (isDigit(c)) {
    let j = digitsEnd(text, k + 1);
    if (at(text, j) === 0x2e) j = digitsEnd(text, j + 1);
    const e = suffixEnd(text, exponentEnd(text, j, 0x65));
    if (e >= 0) return e;
    if (c !== 0x30 || (at(text, k + 1) | 0x20) !== 0x78) return -1;
    // `0x…`
    let h = k + 2;
    if (isHex(at(text, h))) {
      h = hexEnd(text, h + 1);
      if (at(text, h) === 0x2e) h = hexEnd(text, h + 1);
    } else if (at(text, h) === 0x2e && isHex(at(text, h + 1))) h = hexEnd(text, h + 2);
    else return -1;
    return suffixEnd(text, exponentEnd(text, h, 0x70));
  }
  if (c === 0x2e && isDigit(at(text, k + 1))) {
    return suffixEnd(text, exponentEnd(text, digitsEnd(text, k + 2), 0x65));
  }
  return -1;
}

/** `(^|[^\w.])` then a number (i flag): `^` at 0, else after a character other than `\w`, `.` */
const decimal: Matcher = (text, from) => {
  if (from === 0) {
    const e = numberEnd(text, 0);
    if (e >= 0) return { index: 0, length: e };
  }
  for (let p = from + 1; p < text.length; p++) {
    const c = text.charCodeAt(p);
    if (!(isDigit(c) || c === 0x2e || c === 0x2d)) continue;
    const l = text.charCodeAt(p - 1);
    if (isWord(l) || l === 0x2e) continue;
    const e = numberEnd(text, p);
    if (e >= 0) return { index: p, length: e - p };
  }
  return null;
};

/** `-?\b(?:Infinity|NaN)\b`: with the `-` before it when the search reaches it. */
const special: Matcher = (text, from) => {
  const m = nextWord(text, from, ["Infinity", "NaN"]);
  if (!m) return null;
  const [s, w] = m;
  return s - 1 >= from && text.charCodeAt(s - 1) === 0x2d
    ? { index: s - 1, length: w.length + 1 }
    : { index: s, length: w.length };
};

export const avroIdl: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true },
  annotation: { match: annotation, greedy: true, alias: "function" },
  "function-identifier": { match: quoted(parenFollows), greedy: true, alias: "function" },
  identifier: { match: quoted(() => true), greedy: true },
  "class-name": { match: className, greedy: true },
  keyword: {
    match: words([
      "array",
      "boolean",
      "bytes",
      "date",
      "decimal",
      "double",
      "enum",
      "error",
      "false",
      "fixed",
      "float",
      "idl",
      "import",
      "int",
      "local_timestamp_ms",
      "long",
      "map",
      "null",
      "oneway",
      "protocol",
      "record",
      "schema",
      "string",
      "throws",
      "time_ms",
      "timestamp_ms",
      "true",
      "union",
      "uuid",
      "void",
    ]),
  },
  function: { match: func },
  number: [{ match: decimal }, { match: special }],
  operator: { match: literal("=") },
  punctuation: { match: oneOf("()[]{}<>.:,;-") },
};

export const definition: LanguageDefinition = { prism: "avro-idl", grammar: avroIdl };
