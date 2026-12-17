// BBj as Obsidian has it: prism-bbj.js (no other component changes it, no hook). Token types in
// Obsidian's order.
import { at, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import { lower, startsWithI } from "./basic";
import type { LanguageDefinition } from "./definition";

/**
 * Whether a comment can start at `q`: `rem` (ASCII case folded) followed by a `\s`, and before it
 * the start of the text or a character other than `\` and `:`. (That the lookbehind character
 * lies at or after the search's start is the caller's business.)
 */
function remAt(text: string, q: number): boolean {
  if ((text.charCodeAt(q) | 0x20) !== 0x72) return false;
  if ((text.charCodeAt(q + 1) | 0x20) !== 0x65 || (text.charCodeAt(q + 2) | 0x20) !== 0x6d)
    return false;
  if (q + 3 >= text.length || !isSpace(text.charCodeAt(q + 3))) return false;
  if (q === 0) return true;
  const b = text.charCodeAt(q - 1);
  return b !== 0x5c && b !== 0x3a;
}

/** `rem` in every case (`/i` without `u`: only ASCII letters fold). */
const REM_SPELLINGS = ["rem", "reM", "rEm", "rEM", "Rem", "ReM", "REm", "REM"];

/** The first `rem` (any case) at or after `k`, or -1, by lookup. */
function nextRemSpelling(text: string, k: number): number {
  let first = -1;
  for (const w of REM_SPELLINGS) {
    const q = nextOccurrence(text, w, k);
    if (q >= 0 && (first < 0 || q < first)) first = q;
  }
  return first;
}

/**
 * The first position at or after `k` where a comment can start (see `remAt`), or -1. It doesn't
 * depend on where the search started, so a long one (past many `rem`s that can't start one, as in
 * `remark`) is memoized: the comment is greedy and is searched again from every rematch.
 */
function nextRem(text: string, k: number): number {
  return memoized(memo(text, "bbj-rem"), k, (i) => {
    // from one `rem` to the next (a step)
    const q = nextRemSpelling(text, i);
    if (q < 0 || remAt(text, q)) return { done: q };
    return q + 1;
  });
}

/**
 * `(^|[^\\:])rem\s+.*` (i flag, greedy): `rem` anywhere (no `\b`: `prem x` has the comment `rem
 * x`) after the start or a character other than `\` and `:`, at least one `\s` (line breaks too:
 * `\s+` runs over every blank line), then the rest of the line the spaces end on.
 */
const comment: Matcher = (text, from) => {
  // the lookbehind character has to be at `from` or later: `rem` at `from + 1` (or `^` at 0)
  const q = nextRem(text, from === 0 ? 0 : from + 1);
  if (q < 0) return null;
  let e = q + 4;
  while (e < text.length && isSpace(text.charCodeAt(e))) e++;
  return { index: q, length: nextLineEnd(text, e) - q };
};

/**
 * The end (after the closing quote) of `(?:(?!\1|\\).|\\.)*\1` from `k`, inside a string quoted
 * with `quote`, or -1: the body runs over anything but the quote, `\` and line terminators, and
 * `\` with the character after it (not a line terminator). Nothing else fits, so nothing is given
 * back. Memoized per quote: a run of escaped quotes on a line starts a scan at each.
 */
function stringEnd(text: string, k: number, quote: number): number {
  // `memoized`, inline (a call per character costs too much in ordinary strings): short scans
  // neither look up nor record; from the 65th character on, the positions passed are recorded
  const n = text.length;
  const handle = memo(text, quote === 0x22 ? "bbj-string-dq" : "bbj-string-sq");
  let m: Map<number, number> | undefined;
  let path: number[] | undefined;
  let steps = 0;
  let result: number;
  for (;;) {
    if (++steps > 64) {
      if (steps === 65) m = handle();
      if (m) {
        const known = m.get(k);
        if (known !== undefined) {
          result = known;
          break;
        }
        (path ??= []).push(k);
      }
    }
    if (k >= n) {
      result = -1;
      break;
    }
    const c = text.charCodeAt(k);
    if (c === quote) {
      result = k + 1;
      break;
    }
    if (c === 0x5c) {
      if (k + 1 >= n || isLineTerminator(text.charCodeAt(k + 1))) {
        result = -1;
        break;
      }
      k += 2;
    } else if (isLineTerminator(c)) {
      result = -1;
      break;
    } else k++;
  }
  if (m && path) for (const p of path) m.set(p, result);
  return result;
}

/** `(['"])(?:(?!\1|\\).|\\.)*\1` (greedy): the first quote of either kind that closes. */
const string: Matcher = (text, from) => {
  let d = nextOccurrence(text, '"', from);
  let s = nextOccurrence(text, "'", from);
  while (d >= 0 || s >= 0) {
    if (d >= 0 && (s < 0 || d < s)) {
      const end = stringEnd(text, d + 1, 0x22);
      if (end >= 0) return { index: d, length: end - d };
      d = nextOccurrence(text, '"', d + 1);
    } else {
      const end = stringEnd(text, s + 1, 0x27);
      if (end >= 0) return { index: s, length: end - s };
      s = nextOccurrence(text, "'", s + 1);
    }
  }
  return null;
};

/** The end of `(?:E[+-]?\d+)?` (i flag) at `e`. */
function exponentEnd(text: string, e: number): number {
  if ((at(text, e) | 0x20) !== 0x65) return e;
  let k = e + 1;
  const c = at(text, k);
  if (c === 0x2b || c === 0x2d) k++;
  if (!isDigit(at(text, k))) return e;
  while (isDigit(at(text, k))) k++;
  return k;
}

/** `(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:E[+-]?\d+)?` (i flag; BASIC's) */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c > 0x39 || (c < 0x30 && c !== 0x2e)) continue;
    if (c !== 0x2e) {
      // a digit: `\b` before it, or none inside this run of word characters
      if (isWord(at(text, s - 1))) {
        while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
        continue;
      }
      let e = s + 1;
      while (isDigit(at(text, e))) e++;
      if (at(text, e) === 0x2e) {
        e++;
        while (isDigit(at(text, e))) e++;
      }
      return { index: s, length: exponentEnd(text, e) - s };
    }
    // \B before a `.`: no word character before it
    if (!isWord(at(text, s - 1)) && isDigit(at(text, s + 1))) {
      let e = s + 2;
      while (isDigit(at(text, e))) e++;
      return { index: s, length: exponentEnd(text, e) - s };
    }
  }
  return null;
};

/** `\w` for ASCII (no other character is one). */
const WORD = new Uint8Array(128);
for (let c = 0; c < 128; c++) WORD[c] = isWord(c) ? 1 : 0;
const word = (c: number) => c < 128 && WORD[c] === 1;

/**
 * `\b(?:A|B|…)\b` (i flag, no `u`) for words made of `\w` characters: a `\b` on both sides means
 * a whole `\w` run, so the first run that is in `list` with its ASCII letters folded.
 */
function wordsI(list: readonly string[]): Matcher {
  // by first letter and length (`first * 32 + length`): the words, as lower case character codes
  const byKey: Array<number[][] | undefined> = [];
  for (const w of list) {
    const codes = [...w].map((ch) => ch.charCodeAt(0));
    (byKey[codes[0]! * 32 + codes.length] ??= []).push(codes);
  }
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      const c = text.charCodeAt(i);
      if (c >= 128 || WORD[c] === 0) continue;
      let e = i + 1;
      while (e < n && word(text.charCodeAt(e))) e++;
      // a `\b` at `i`: `from` may be inside a word
      const candidates = e - i < 32 ? byKey[lower(c) * 32 + e - i] : undefined;
      if (candidates && (i === 0 || !word(text.charCodeAt(i - 1)))) {
        for (const w of candidates) {
          let k = 1;
          while (k < w.length && lower(text.charCodeAt(i + k)) === w[k]) k++;
          if (k === w.length) return { index: i, length: e - i };
        }
      }
      i = e;
    }
    return null;
  };
}

/** The keyword regex's alternatives (all `\w`, so their order doesn't matter). */
const KEYWORDS = [
  "abstract",
  "all",
  "argc",
  "begin",
  "bye",
  "callback",
  "case",
  "chn",
  "class",
  "classend",
  "ctl",
  "day",
  "declare",
  "delete",
  "dim",
  "dom",
  "dread",
  "dsz",
  "else",
  "end",
  "endif",
  "err",
  "exitto",
  "extends",
  "fi",
  "field",
  "for",
  "from",
  "gosub",
  "goto",
  "if",
  "implements",
  "interface",
  "interfaceend",
  "iol",
  "iolist",
  "let",
  "list",
  "load",
  "method",
  "methodend",
  "methodret",
  "on",
  "opts",
  "pfx",
  "print",
  "private",
  "process_events",
  "protected",
  "psz",
  "public",
  "read",
  "read_resource",
  "release",
  "remove_callback",
  "repeat",
  "restore",
  "return",
  "rev",
  "seterr",
  "setesc",
  "sqlchn",
  "sqlunt",
  "ssn",
  "start",
  "static",
  "swend",
  "switch",
  "sys",
  "then",
  "tim",
  "unt",
  "until",
  "use",
  "void",
  "wend",
  "where",
  "while",
];

/** `\b(?:…)\b` (i flag) */
const keyword = wordsI(KEYWORDS);

/** `\b\w+(?=\()`: a whole word followed by `(` (giving back characters leaves a `\w` after). */
const fn: Matcher = (text, from) => {
  // from each `(` back over the word before it (words are disjoint: the first `(` with a whole
  // word before it gives the leftmost match)
  for (let p = text.indexOf("(", from + 1); p >= 0; p = text.indexOf("(", p + 1)) {
    let i = p;
    while (i > from && word(text.charCodeAt(i - 1))) i--;
    if (i < p && (i === 0 || !word(text.charCodeAt(i - 1)))) return { index: i, length: p - i };
  }
  return null;
};

/** `\b(?:BBjAPI\.TRUE|BBjAPI\.FALSE)\b` (i flag): found by its `.` */
const boolean: Matcher = (text, from) => {
  for (let d = text.indexOf(".", from + 6); d >= 0; d = text.indexOf(".", d + 1)) {
    const i = d - 6;
    if (!startsWithI(text, "bbjapi", i) || isWord(at(text, i - 1))) continue;
    for (const w of ["true", "false"]) {
      if (startsWithI(text, w, d + 1) && !isWord(at(text, d + 1 + w.length)))
        return { index: i, length: 7 + w.length };
    }
  }
  return null;
};

const WORD_OPERATORS = ["and", "not", "or", "xor"];

/** By ASCII code: 1 a one-character operator, 2 `<`, 3 `>`, 4 a word character. */
const OPERATOR = new Uint8Array(128);
for (const ch of "+-*/^=&") OPERATOR[ch.charCodeAt(0)] = 1;
OPERATOR[0x3c] = 2;
OPERATOR[0x3e] = 3;
for (let c = 0; c < 128; c++) if (isWord(c)) OPERATOR[c] = 4;

/** `<[=>]?|>=?|[+\-*\/^=&]|\b(?:and|not|or|xor)\b` (i flag) */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    const kind = c < 128 ? OPERATOR[c] : 0;
    if (kind === 0) continue;
    if (kind === 1) return { index: s, length: 1 };
    if (kind === 2) {
      const d = at(text, s + 1);
      return { index: s, length: d === 0x3d || d === 0x3e ? 2 : 1 };
    }
    if (kind === 3) return { index: s, length: at(text, s + 1) === 0x3d ? 2 : 1 };
    // a word: the operators are whole words
    let e = s + 1;
    while (e < n && word(text.charCodeAt(e))) e++;
    if (e - s <= 3 && (s === 0 || !word(text.charCodeAt(s - 1)))) {
      for (const w of WORD_OPERATORS) {
        if (w.length === e - s && startsWithI(text, w, s)) return { index: s, length: w.length };
      }
    }
    s = e - 1;
  }
  return null;
};

export const bbj: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true },
  number: { match: number },
  keyword: { match: keyword },
  function: { match: fn },
  boolean: { match: boolean },
  operator: { match: operator },
  punctuation: { match: oneOf(".,;:()") },
};

export const definition: LanguageDefinition = { prism: "bbj", grammar: bbj };
