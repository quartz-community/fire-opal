// Standard ML as Obsidian has it: prism-sml.js (alias smlnj). No other component changes it, no
// hook. Token types in Obsidian's order; `class-name`'s first pattern has the whole grammar inside.
import { at, isDigit, isLineTerminator, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { oneOf } from "../core/match";
import {
  indexOf,
  located,
  memo,
  memoized,
  nextOccurrence,
  type TextIndex,
} from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** `[a-z_]` (i flag) */
const isNameStart = (c: number) => (lower(c) >= 0x61 && lower(c) <= 0x7a) || c === 0x5f;
// character classes as bits, for ASCII (none of them has a character above it)
const WORD = 1; // \w
const QUOTE = 2; // '
const DOT = 4; // .
const DIGIT = 8; // \d
const HEX = 16; // [\da-f] (i flag)
const CLASS = new Uint8Array(128);
for (let c = 0; c < 128; c++) {
  if (isWord(c)) CLASS[c] |= WORD;
  if (isDigit(c)) CLASS[c] |= DIGIT | HEX;
  if ((c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46)) CLASS[c] |= HEX;
}
CLASS[0x27] |= QUOTE;
CLASS[0x2e] |= DOT;

/** Whether the code unit `c` (or -1) is in one of the classes in `mask`. */
const isIn = (c: number, mask: number) => c >= 0 && c < 128 && (CLASS[c]! & mask) !== 0;

/** `[\w']` */
const isWordOrQuote = (c: number) => isIn(c, WORD | QUOTE);

/** The end of the run of characters in the classes `mask` from `i`. */
function runEnd(text: string, i: number, mask: number): number {
  const n = text.length;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c >= 128 || (CLASS[c]! & mask) === 0) break;
    i++;
  }
  return i;
}

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

const KEYWORDS = new Set([
  "abstype",
  "and",
  "andalso",
  "as",
  "case",
  "datatype",
  "do",
  "else",
  "end",
  "eqtype",
  "exception",
  "fn",
  "fun",
  "functor",
  "handle",
  "if",
  "in",
  "include",
  "infix",
  "infixr",
  "let",
  "local",
  "nonfix",
  "of",
  "op",
  "open",
  "orelse",
  "raise",
  "rec",
  "sharing",
  "sig",
  "signature",
  "struct",
  "structure",
  "then",
  "type",
  "val",
  "where",
  "while",
  "with",
  "withtype",
]);

/** The keywords by first letter. */
const KEYWORDS_BY_FIRST: Array<string[] | undefined> = [];
for (const k of KEYWORDS) (KEYWORDS_BY_FIRST[k.charCodeAt(0)] ??= []).push(k);

/**
 * Whether the word characters from `i` to `end` (a whole `\w` run) are a keyword (ASCII case
 * folded). A keyword followed by `\b` is the whole run: every keyword is letters only.
 */
function isKeywordRun(text: string, i: number, end: number): boolean {
  const candidates = KEYWORDS_BY_FIRST[lower(text.charCodeAt(i))];
  if (!candidates) return false;
  for (const k of candidates) {
    if (k.length === end - i && startsWithI(text, k, i)) return true;
  }
  return false;
}

/** `\b(?:abstype|…|withtype)\b` (i flag) at `i`: whether it matches (the keyword lookahead). */
function keywordAt(text: string, i: number): boolean {
  if (!isWord(at(text, i)) || isWord(at(text, i - 1))) return false;
  return isKeywordRun(text, i, runEnd(text, i, WORD));
}

// --------------------------------------------------------------------------------------- comment

/**
 * `\(\*(?:[^*(]|\*(?!\))|\((?!\*)|\(\*(?:[^*(]|\*(?!\))|\((?!\*))*\*\))*\*\)`: a comment with one
 * level of nesting. The body is one way only: a `*` closes when a `)` follows, a `(` opens a
 * nested comment when a `*` follows. A nested comment that meets another `(*` or the end fails,
 * and so does the whole comment (nothing given back can be followed by `*)`).
 */
const comment: Matcher = (text, from) => {
  for (let s = text.indexOf("(*", from); s >= 0; s = text.indexOf("(*", s + 1)) {
    const end = commentEnd(text, s + 2);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/** The end of a comment's body from `k` (after its `(*`) and its `*)`, or -1. */
function commentEnd(text: string, k: number): number {
  return memoized(memo(text, "sml-comment"), k, (j) => {
    if (j >= text.length) return { done: -1 };
    const c = text.charCodeAt(j);
    if (c === 0x2a) return at(text, j + 1) === 0x29 ? { done: j + 2 } : j + 1;
    if (c === 0x28 && at(text, j + 1) === 0x2a) {
      const e = nestedEnd(text, j + 2);
      return e < 0 ? { done: -1 } : e;
    }
    return j + 1;
  });
}

/** A nested comment's body from `k` and its `*)`: the end, or -1 (at another `(*` or the end). */
function nestedEnd(text: string, k: number): number {
  return memoized(memo(text, "sml-comment-nested"), k, (j) => {
    if (j >= text.length) return { done: -1 };
    const c = text.charCodeAt(j);
    if (c === 0x2a) return at(text, j + 1) === 0x29 ? { done: j + 2 } : j + 1;
    if (c === 0x28 && at(text, j + 1) === 0x2a) return { done: -1 };
    return j + 1;
  });
}

// ---------------------------------------------------------------------------------------- string

/** `"(?:[^"\\]|\\.)*"` from the body at `k`: the end, or -1 (a `\` before a line end or the end). */
function stringEnd(text: string, k: number): number {
  return memoized(memo(text, "sml-string"), k, (j) => {
    if (j >= text.length) return { done: -1 };
    const c = text.charCodeAt(j);
    if (c === 0x22) return { done: j + 1 };
    if (c === 0x5c) {
      const n = at(text, j + 1);
      return n < 0 || isLineTerminator(n) ? { done: -1 } : j + 2;
    }
    return j + 1;
  });
}

/**
 * `#?"(?:[^"\\]|\\.)*"` (greedy): the first quote that starts a closed string, with the `#` before
 * it (a character literal) when that is at `from` or later.
 */
const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    const end = stringEnd(text, q + 1);
    if (end < 0) continue;
    const s = q - 1 >= from && text.charCodeAt(q - 1) === 0x23 ? q - 1 : q;
    return { index: s, length: end - s };
  }
  return null;
};

// ------------------------------------------------------------------------------------ class-name

/** `(?!<KEYWORD>)[a-z\d_][\w'.]*` (i flag) at `i`, a long identifier: the end, or -1. */
function longIdEnd(text: string, i: number): number {
  if (!isWord(at(text, i)) || keywordAt(text, i)) return -1;
  return runEnd(text, i + 1, WORD | QUOTE | DOT);
}

/**
 * `\((?:[^()]|\([^()]*\))*\)` (or with braces) at `i`: the end, or -1. One level of nesting; a
 * nested group without its close stops the loop at its opener, where the close fails.
 */
function groupEnd(text: string, i: number, open: number, close: number): number {
  let k = i + 1;
  while (k < text.length) {
    const c = text.charCodeAt(k);
    if (c === close) return k + 1;
    if (c === open) {
      let j = k + 1;
      while (j < text.length) {
        const d = text.charCodeAt(j);
        if (d === open || d === close) break;
        j++;
      }
      if (at(text, j) !== close) return -1;
      k = j + 1;
    } else k++;
  }
  return -1;
}

/**
 * `<TERMINAL>` at `i`: `(?:'[\w']*|<LONG-ID>|\(…\)|\{…\})(?:\s+<LONG-ID>)*`. The end and how many
 * long identifiers follow the first part, or null. Nothing after it is given back to a later part
 * (a long identifier given back up to its first character is followed by a word character).
 */
function terminal(text: string, i: number): { end: number; ids: number } | null {
  const c = at(text, i);
  let e: number;
  if (c === 0x27) e = runEnd(text, i + 1, WORD | QUOTE);
  else if (c === 0x28) e = groupEnd(text, i, 0x28, 0x29);
  else if (c === 0x7b) e = groupEnd(text, i, 0x7b, 0x7d);
  else e = longIdEnd(text, i);
  if (e < 0) return null;
  let ids = 0;
  for (;;) {
    const j = skipSpace(text, e);
    if (j === e) break;
    const f = longIdEnd(text, j);
    if (f < 0) break;
    e = f;
    ids++;
  }
  return { end: e, ids };
}

/** `\s*(?:[*,]|->)` at `i` (the `<NOT-LAST>` lookahead). */
function notLast(text: string, i: number): boolean {
  const j = skipSpace(text, i);
  const c = at(text, j);
  return c === 0x2a || c === 0x2c || (c === 0x2d && at(text, j + 1) === 0x3e);
}

/**
 * The type after a `:` at `t` (after `\s*`): `<TERMINAL>(?:\s*(?:(?:\*|->)\s*<TERMINAL>|,\s*
 * <TERMINAL>(?:(?=<NOT-LAST>)|(?!<NOT-LAST>)\s+<LONG-ID>)))*`. The end, or -1.
 *
 * Nothing follows the loop, so no iteration is given back. After a `,` the terminal has to be
 * followed by `<NOT-LAST>`, or else by `\s+<LONG-ID>`: there is none (the terminal's own loop
 * took them all), but when the terminal ends in long identifiers the regex gives the last one
 * back and takes it again there, ending at the same place. A terminal without one fails.
 */
function typeEnd(text: string, t: number): number {
  const first = terminal(text, t);
  if (!first) return -1;
  let e = first.end;
  for (;;) {
    const j = skipSpace(text, e);
    const c = at(text, j);
    if (c === 0x2a || (c === 0x2d && at(text, j + 1) === 0x3e)) {
      const next = terminal(text, skipSpace(text, j + (c === 0x2a ? 1 : 2)));
      if (!next) break;
      e = next.end;
    } else if (c === 0x2c) {
      const next = terminal(text, skipSpace(text, j + 1));
      if (!next || (next.ids === 0 && !notLast(text, next.end))) break;
      e = next.end;
    } else break;
  }
  return e;
}

/** `((?:^|[^:]):\s*)<TYPE>` (greedy, i flag): from each `:` not after another. */
const typeAnnotation: Matcher = (text, from) => {
  for (
    let c = nextOccurrence(text, ":", from === 0 ? 0 : from + 1);
    c >= 0;
    c = nextOccurrence(text, ":", c + 1)
  ) {
    if (c > 0 && text.charCodeAt(c - 1) === 0x3a) continue;
    const t = skipSpace(text, c + 1);
    const end = typeEnd(text, t);
    if (end >= 0) return { index: t, length: end - t };
  }
  return null;
};

// ------------------------------------------------------------------------------- word patterns
//
// Five patterns start at a whole word of a kind (a keyword, `true`/`false`, a digit): in a long
// text, its words of these kinds are listed once, and each search is a lookup. A fragment's edges
// are token edges, which never cut a word (every token starts and ends at a `\b` or a non-word
// character); where one would, the fragment is scanned instead.

/** Words of one kind: their starts and ends, ascending, and what each is. */
interface WordList {
  starts: number[];
  ends: number[];
  kinds: number[];
}

/** A keyword's kind: `fun`, or one that a `class-name` follows. */
const FUN = 1;
const TYPE_KEYWORD = 2;
const KIND = new Map<string, number>([
  ["fun", FUN],
  ["datatype", TYPE_KEYWORD],
  ["exception", TYPE_KEYWORD],
  ["functor", TYPE_KEYWORD],
  ["signature", TYPE_KEYWORD],
  ["structure", TYPE_KEYWORD],
  ["type", TYPE_KEYWORD],
]);

interface Words {
  keywords: WordList;
  booleans: WordList;
  digits: WordList;
}

const WORDS = new WeakMap<TextIndex, Words>();

/** The words of `root` (a text the index has: long, inside a tokenize). */
function wordsOf(root: string, index: TextIndex): Words {
  let words = WORDS.get(index);
  if (words) return words;
  const list = (): WordList => ({ starts: [], ends: [], kinds: [] });
  words = { keywords: list(), booleans: list(), digits: list() };
  const n = root.length;
  for (let i = 0; i < n; i++) {
    const c = root.charCodeAt(i);
    if (c >= 128 || (CLASS[c]! & WORD) === 0) continue;
    const e = runEnd(root, i + 1, WORD);
    let to: WordList | undefined;
    let kind = 0;
    if (c < 0x3a) to = words.digits;
    else if (isKeywordRun(root, i, e)) {
      to = words.keywords;
      kind = KIND.get(root.slice(i, e).toLowerCase()) ?? 0;
    } else if (
      (e - i === 4 && startsWithI(root, "true", i)) ||
      (e - i === 5 && startsWithI(root, "false", i))
    )
      to = words.booleans;
    if (to) {
      to.starts.push(i);
      to.ends.push(e);
      to.kinds.push(kind);
    }
    i = e;
  }
  WORDS.set(index, words);
  return words;
}

/** Where `text` is in a text whose words are listed, or undefined (scan it instead). */
function wordsFor(text: string): [words: Words, offset: number] | undefined {
  const [root, offset] = located(text);
  const index = indexOf(root);
  if (!index) return undefined;
  const end = offset + text.length;
  // a fragment that starts or ends inside a word
  if (offset > 0 && isWord(root.charCodeAt(offset - 1)) && isWord(at(root, offset)))
    return undefined;
  if (end > 0 && isWord(root.charCodeAt(end - 1)) && isWord(at(root, end))) return undefined;
  return [wordsOf(root, index), offset];
}

/** The first entry of `sorted` at or after `x`. */
function firstAtOrAfter(sorted: number[], x: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * A matcher that tries `at(start, end, kind)` at each word of a kind (whole words in `text` from
 * `from`): by lookup in a long text, else by `scan` (the same words, found by scanning).
 */
function wordMatcher(
  pick: (w: Words) => WordList,
  isKind: (text: string, start: number, end: number) => number,
  at: (text: string, start: number, end: number, kind: number, from: number) => Match | null,
): Matcher {
  return (text, from) => {
    const found = wordsFor(text);
    if (found) {
      const [words, offset] = found;
      const list = pick(words);
      const last = offset + text.length;
      for (let k = firstAtOrAfter(list.starts, offset + from); k < list.starts.length; k++) {
        const s = list.starts[k]!;
        if (s >= last) break;
        const m = at(text, s - offset, list.ends[k]! - offset, list.kinds[k]!, from);
        if (m) return m;
      }
      return null;
    }
    const n = text.length;
    for (let i = from; i < n; i++) {
      const c = text.charCodeAt(i);
      if (c >= 128 || (CLASS[c]! & WORD) === 0) continue;
      const e = runEnd(text, i + 1, WORD);
      if (i === 0 || !isWord(text.charCodeAt(i - 1))) {
        const kind = isKind(text, i, e);
        if (kind >= 0) {
          const m = at(text, i, e, kind, from);
          if (m) return m;
        }
      }
      i = e;
    }
    return null;
  };
}

/** A keyword's kind, or -1 for no keyword. */
const keywordKind = (text: string, i: number, e: number) =>
  isKeywordRun(text, i, e) ? (KIND.get(text.slice(i, e).toLowerCase()) ?? 0) : -1;

/** `\b(?:abstype|…|withtype)\b` (i flag): a whole word that is a keyword. */
const keyword = wordMatcher(
  (w) => w.keywords,
  keywordKind,
  (_, i, e) => ({ index: i, length: e - i }),
);

/**
 * `((?:^|[^\w'])(?:W1|W2|…)\s+)[a-z_][\w'.]*` (i flag): the name after a keyword of `kind`
 * (`fun`, or `datatype|exception|functor|signature|structure|type`). The keyword is a whole word
 * (`\s` follows it); `\s+` gives back nothing a name could start with.
 */
function nameAfter(kind: number): Matcher {
  return wordMatcher(
    (w) => w.keywords,
    keywordKind,
    (text, i, e, k, from) => {
      if (k !== kind) return null;
      // the lookbehind: `^`, or a character at `from` or later that is no `'`
      if (i === 0 ? from !== 0 : i - 1 < from || text.charCodeAt(i - 1) === 0x27) return null;
      if (!isSpace(at(text, e))) return null;
      const s = skipSpace(text, e);
      if (!isNameStart(at(text, s))) return null;
      return { index: s, length: runEnd(text, s + 1, WORD | QUOTE | DOT) - s };
    },
  );
}

/** `(^|[^\w'])'[\w']*` */
const variable: Matcher = (text, from) => {
  for (let i = text.indexOf("'", from === 0 ? 0 : from + 1); i >= 0; i = text.indexOf("'", i + 1)) {
    if (i > 0 && isWordOrQuote(text.charCodeAt(i - 1))) continue;
    return { index: i, length: runEnd(text, i + 1, WORD | QUOTE) - i };
  }
  return null;
};

/** The end of `e~?\d+` (i flag) at `i`, or -1. */
function exponentEnd(text: string, i: number): number {
  if (lower(at(text, i)) !== 0x65) return -1;
  let k = i + 1;
  if (at(text, k) === 0x7e && isDigit(at(text, k + 1))) k++;
  return isDigit(at(text, k)) ? runEnd(text, k, DIGIT) : -1;
}

/**
 * `(?:\d+(?:\.\d+)?(?:e~?\d+)?|0x[\da-f]+)\b` (i flag) at the digit `p`: the end, or -1. Without a
 * `\b` after the longest form, the regex gives back the exponent, then the fraction (`1.5e3x` is
 * `1`, as a `.` follows it).
 */
function numberEnd(text: string, p: number): number {
  const a = runEnd(text, p, DIGIT);
  if (at(text, a) === 0x2e && isDigit(at(text, a + 1))) {
    const b = runEnd(text, a + 1, DIGIT);
    const c = exponentEnd(text, b);
    if (c >= 0 && !isWord(at(text, c))) return c;
    if (!isWord(at(text, b))) return b;
  }
  const c = exponentEnd(text, a);
  if (c >= 0 && !isWord(at(text, c))) return c;
  if (!isWord(at(text, a))) return a;
  if (
    text.charCodeAt(p) === 0x30 &&
    lower(at(text, p + 1)) === 0x78 &&
    isIn(at(text, p + 2), HEX)
  ) {
    const h = runEnd(text, p + 2, HEX);
    if (!isWord(at(text, h))) return h;
  }
  return -1;
}

/** A word that starts with a digit: 0, or -1. */
const digitKind = (text: string, i: number) => (isDigit(text.charCodeAt(i)) ? 0 : -1);

/** `~?\b(?:\d+(?:\.\d+)?(?:e~?\d+)?|0x[\da-f]+)\b` (i flag) */
const number = wordMatcher(
  (w) => w.digits,
  digitKind,
  (text, p, _e, _k, from) => {
    const end = numberEnd(text, p);
    if (end < 0) return null;
    const s = p - 1 >= from && text.charCodeAt(p - 1) === 0x7e ? p - 1 : p;
    return { index: s, length: end - s };
  },
);

/** `\b0w(?:\d+|x[\da-f]+)\b` (i flag) */
const word = wordMatcher(
  (w) => w.digits,
  digitKind,
  (text, p) => {
    if (text.charCodeAt(p) !== 0x30 || lower(at(text, p + 1)) !== 0x77) return null;
    const c = at(text, p + 2);
    let e = -1;
    if (isDigit(c)) e = runEnd(text, p + 2, DIGIT);
    else if (lower(c) === 0x78 && isIn(at(text, p + 3), HEX)) e = runEnd(text, p + 3, HEX);
    return e >= 0 && !isWord(at(text, e)) ? { index: p, length: e - p } : null;
  },
);

/** `\b(?:false|true)\b` (i flag) */
const boolean = wordMatcher(
  (w) => w.booleans,
  (text, i, e) =>
    (e - i === 4 && startsWithI(text, "true", i)) || (e - i === 5 && startsWithI(text, "false", i))
      ? 0
      : -1,
  (_, i, e) => ({ index: i, length: e - i }),
);

/** `\.\.\.|:[>=:]|=>?|->|[<>]=?|[!+\-*\/^#|@~]` at `s`: the length, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  switch (c) {
    case 0x2e: // .
      return n === 0x2e && at(text, s + 2) === 0x2e ? 3 : 0;
    case 0x3a: // :
      return n === 0x3e || n === 0x3d || n === 0x3a ? 2 : 0;
    case 0x3d: // =
      return n === 0x3e ? 2 : 1;
    case 0x2d: // -
      return n === 0x3e ? 2 : 1;
    case 0x3c: // <
    case 0x3e: // >
      return n === 0x3d ? 2 : 1;
    case 0x21: // !
    case 0x2b: // +
    case 0x2a: // *
    case 0x2f: // /
    case 0x5e: // ^
    case 0x23: // #
    case 0x7c: // |
    case 0x40: // @
    case 0x7e: // ~
      return 1;
    default:
      return 0;
  }
}

/** The characters an operator can start with. */
const OPERATOR_START = new Uint8Array(128);
for (const c of ".:=-<>!+*/^#|@~") OPERATOR_START[c.charCodeAt(0)] = 1;

const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c >= 128 || !OPERATOR_START[c]) continue;
    const length = operatorLength(text, s);
    if (length) return { index: s, length };
  }
  return null;
};

const typeAnnotationPattern: Pattern = { match: typeAnnotation, greedy: true };

export const sml: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  "class-name": [typeAnnotationPattern, { match: nameAfter(TYPE_KEYWORD) }],
  function: { match: nameAfter(FUN) },
  keyword: { match: keyword },
  variable: { match: variable },
  number: { match: number },
  word: { match: word, alias: "constant" },
  boolean: { match: boolean },
  operator: { match: operator },
  punctuation: { match: oneOf("(){}[].:,;") },
};
typeAnnotationPattern.inside = sml;

export const definition: LanguageDefinition = { prism: "sml", grammar: sml };
