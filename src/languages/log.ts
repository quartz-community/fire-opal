// Log files as Obsidian has them: prism-log.js (no other component changes it, no hook). Token
// types in Obsidian's order. Obsidian loads javastacktrace before log, so `exception`'s inside is
// Java stack trace (src/languages/javastacktrace.ts), not prism-log.js's fallback grammar.
//
// Three patterns are greedy: `string`, `exception` and `file-path`. They are searched again after
// every match and in Prism's rematches, so each finds its candidates by lookup (a quote, an
// `Error:`/`Exception:`, a `/` or `:\`) and memoizes, on the whole text, both the scans that
// decide a candidate (a string's body, a path's run) and the walk from a candidate to the next
// one that matches: a failed candidate is tried once per text, not once per search.
//
// Every other pattern runs once over each fragment between tokens; their candidates are word
// starts, line starts, whitespace or a few punctuation characters, and the scans from different
// candidates don't overlap.
//
// The `i` flag without `u` folds ASCII letters only, and `\w`, `\b` stay ASCII.
import { isDigit, isLineStart, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import {
  INDEX_MIN_LENGTH,
  located,
  memo,
  memoized,
  type MemoHandle,
  nextLineEnd,
  nextOccurrence,
} from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { javastacktrace } from "./javastacktrace";

const TAB = 0x09;
const LF = 0x0a;
const CR = 0x0d;
const SPACE = 0x20;
const DQUOTE = 0x22;
const SQUOTE = 0x27;
const LPAREN = 0x28;
const RPAREN = 0x29;
const PLUS = 0x2b;
const MINUS = 0x2d;
const DOT = 0x2e;
const SLASH = 0x2f;
const COLON = 0x3a;
const GT = 0x3e;
const LBRACKET = 0x5b;
const BACKSLASH = 0x5c;
const RBRACKET = 0x5d;
const UNDERSCORE = 0x5f;
const PIPE = 0x7c;

/** The code unit at `i`, -1 outside the text (no class accepts it). */
const at = (text: string, i: number) => (i >= 0 && i < text.length ? text.charCodeAt(i) : -1);

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters). */
const lower = (c: number) => (c >= 0x41 && c <= 0x5a ? c + 0x20 : c);
/** `[a-z]` without the i flag. */
const isLowerAZ = (c: number) => c >= 0x61 && c <= 0x7a;
/** `[a-z]` with the i flag. */
const isLetter = (c: number) => isLowerAZ(lower(c));
/** `[a-f0-9]` with the i flag. */
const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/** Whether `text` has `word` (lower case, ASCII letters) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i < 0 || i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

/** `\w` for ASCII, as a table. */
const WORD = new Uint8Array(128);
for (let c = 0; c < 128; c++) WORD[c] = isWord(c) ? 1 : 0;

/** A table of the ASCII characters in `chars`. */
function table(chars: string): Uint8Array {
  const t = new Uint8Array(128);
  for (const ch of chars) t[ch.charCodeAt(0)] = 1;
  return t;
}

const DIGITS = "0123456789";
const HEX = DIGITS + "abcdefABCDEF";

/**
 * Twelve patterns (levels, addresses, hashes, dates, times, booleans) and `number` start at word
 * starts only, each with its own first characters. Prism runs each pattern over every fragment
 * between the tokens found so far, so a scan per pattern and fragment reads the whole text once
 * per pattern. For a long text, each pattern's word starts are listed once for the text the
 * fragments are part of (`located`), and a fragment looks up the ones inside it.
 */
/** Each word-start pattern's first characters, by pattern number. */
const firstTables: Uint8Array[] = [];
/** By ASCII character: the patterns it can start. */
const patternsByFirst: number[][] = Array.from({ length: 128 }, () => []);

/** The last long text's word starts, one list per pattern (all listed in one pass). */
let listsRoot: string | undefined;
let lists: Int32Array[] = [];

function listStarts(root: string): void {
  const found: number[][] = firstTables.map(() => []);
  const n = root.length;
  let i = 0;
  while (i < n) {
    const c = root.charCodeAt(i++);
    if (c >= 128 || !WORD[c]) continue;
    for (const j of patternsByFirst[c]!) found[j]!.push(i - 1);
    while (i < n) {
      const d = root.charCodeAt(i);
      if (d >= 128 || !WORD[d]) break;
      i++;
    }
  }
  listsRoot = root;
  lists = found.map((f) => Int32Array.from(f));
}

/**
 * The first word start at `from` or later whose first character is in `first` and where `test`
 * matches.
 */
function atWordStarts(
  first: string,
  test: (text: string, r: number, from: number) => Match | null,
): Matcher {
  const ok = table(first);
  const id = firstTables.push(ok) - 1;
  for (let c = 0; c < 128; c++) if (ok[c]) patternsByFirst[c]!.push(id);
  return (text, from) => {
    const [root, offset] = located(text);
    if (root.length < INDEX_MIN_LENGTH) return atWordStartsFrom(text, from, ok, test);
    if (listsRoot !== root) listStarts(root);
    const list = lists[id]!;
    // a fragment's first character starts a word in the fragment even after a word character
    // of the text
    if (from === 0 && offset > 0 && WORD[text.charCodeAt(0)] && ok[text.charCodeAt(0)]) {
      if (WORD[root.charCodeAt(offset - 1)]) {
        const m = test(text, 0, from);
        if (m) return m;
      }
    }
    const lo0 = offset + from;
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid]! < lo0) lo = mid + 1;
      else hi = mid;
    }
    for (let k = lo; k < list.length; k++) {
      const r = list[k]! - offset;
      if (r >= text.length) break;
      const m = test(text, r, from);
      if (m) return m;
    }
    return null;
  };
}

/** {@link atWordStarts} by a plain scan (a short text). */
function atWordStartsFrom(
  text: string,
  from: number,
  ok: Uint8Array,
  test: (text: string, r: number, from: number) => Match | null,
): Match | null {
  const n = text.length;
  let i = from;
  // inside a word: its next start is after it
  if (isWord(at(text, i - 1))) while (i < n && isWord(text.charCodeAt(i))) i++;
  while (i < n) {
    const c = text.charCodeAt(i++);
    if (c >= 128 || !WORD[c]) continue;
    if (ok[c]) {
      const m = test(text, i - 1, from);
      if (m) return m;
    }
    while (i < n) {
      const d = text.charCodeAt(i);
      if (d >= 128 || !WORD[d]) break;
      i++;
    }
  }
  return null;
}

/** `\b(?:a|b|…)\b` (case-sensitive): the first of `list` (in order) at a word start. */
function wordsAtStarts(list: string[]): Matcher {
  const byFirst: Array<string[] | undefined> = [];
  for (const w of list) (byFirst[w.charCodeAt(0)] ??= []).push(w);
  return atWordStarts(list.map((w) => w[0]).join(""), (text, r) => {
    for (const w of byFirst[text.charCodeAt(r)]!) {
      if (text.startsWith(w, r) && !isWord(at(text, r + w.length)))
        return { index: r, length: w.length };
    }
    return null;
  });
}

/**
 * A walk from candidate to candidate until one matches (`memoized`), with its start looked up
 * and recorded too: each search starts such a walk, and `memoized` alone runs a walk's first
 * steps without its memo.
 */
function walk(
  handle: MemoHandle,
  start: number,
  step: (k: number) => number | { done: number },
): number {
  const m = handle();
  const known = m?.get(start);
  if (known !== undefined) return known;
  const result = memoized(handle, start, step);
  m?.set(start, result);
  return result;
}

// ---------------------------------------------------------------------------------------------
// string: "(?:[^"\\\r\n]|\\.)*"|'(?![st] | \w)(?:[^'\\\r\n]|\\.)*'   (greedy)

/**
 * The end (after the closing quote) of the string that opens at `open`, or -1. The body stops at
 * CR or LF only (U+2028 and U+2029 are body characters), but `\` before any line terminator is no
 * escape (`.`): the string fails there. The first unescaped quote closes; nothing gives back.
 */
function stringEnd(text: string, open: number, q: number): number {
  return memoized(memo(text, q === DQUOTE ? "log-string-dq" : "log-string-sq"), open + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = at(text, k);
    if (c === q) return { done: k + 1 };
    if (c === CR || c === LF) return { done: -1 };
    if (c === BACKSLASH) {
      if (k + 1 >= text.length || isLineTerminator(at(text, k + 1))) return { done: -1 };
      return k + 2;
    }
    return k + 1;
  });
}

/** `'(?![st] | \w)`: whether a `'` at `q` may open a string. */
function singleOpens(text: string, q: number): boolean {
  const a = at(text, q + 1);
  const b = at(text, q + 2);
  if ((a === 0x73 || a === 0x74) && b === SPACE) return false;
  return !(a === SPACE && isWord(b));
}

/** The first quote `quote` at `from` or later that opens a string that closes, or -1. */
function nextString(text: string, from: number, quote: string): number {
  const q = quote.charCodeAt(0);
  const first = nextOccurrence(text, quote, from);
  if (first < 0) return -1;
  return walk(memo(text, q === DQUOTE ? "log-next-dq" : "log-next-sq"), first, (p) => {
    if ((q === DQUOTE || singleOpens(text, p)) && stringEnd(text, p, q) >= 0) return { done: p };
    const next = nextOccurrence(text, quote, p + 1);
    return next < 0 ? { done: -1 } : next;
  });
}

const string: Matcher = (text, from) => {
  const d = nextString(text, from, '"');
  const s = nextString(text, from, "'");
  const p = d < 0 ? s : s < 0 ? d : Math.min(d, s);
  if (p < 0) return null;
  return { index: p, length: stringEnd(text, p, at(text, p)) - p };
};

// ---------------------------------------------------------------------------------------------
// exception (greedy, lookbehind):
// (^|[^\w.])[a-z][\w.]*(?:Error|Exception):.*(?:(?:\r\n?|\n)[ \t]*(?:at[ \t].+|\.{3}.*|Caused by:.*))+
//   (?:(?:\r\n?|\n)[ \t]*\.\.\. .*)?
//
// `:` is no `[\w.]`, so the name is a whole run of `[\w.]` (its start has a non-`[\w.]` before it,
// or is the text's start: `^` without `m`) whose end is followed by `:` and ends in `Error` or
// `Exception`. The line part takes one line after another (`.+`/`.*` to the line's end; only CR
// or LF continue, so a line that ends in U+2028 ends the match). The last group can't add
// anything: a `... ` line is already one of the loop's `\.{3}.*` lines.

const isWordDot = (c: number) => c === DOT || isWord(c);

/** The end of the stack lines after the summary line whose `:` is at `colon`, or -1 (none). */
function stackEnd(text: string, colon: number): number {
  let e = nextLineEnd(text, colon + 1);
  let end = -1;
  for (;;) {
    let k = e;
    const c = at(text, k);
    // `\r\n?`: `\r` alone leaves `\n` where `[ \t]*` and the alternatives fail anyway
    if (c === CR) {
      k++;
      if (at(text, k) === LF) k++;
    } else if (c === LF) k++;
    else break;
    while (at(text, k) === SPACE || at(text, k) === TAB) k++;
    const t = at(text, k + 2);
    if (
      text.startsWith("at", k) &&
      (t === SPACE || t === TAB) &&
      k + 3 < text.length &&
      !isLineTerminator(at(text, k + 3))
    )
      e = nextLineEnd(text, k + 3);
    else if (text.startsWith("...", k)) e = nextLineEnd(text, k + 3);
    else if (text.startsWith("Caused by:", k)) e = nextLineEnd(text, k + 10);
    else break;
    end = e;
  }
  return end;
}

/** The start of the name whose `Error:`/`Exception:` ends at `colon`, or -1. */
function exceptionStart(text: string, colon: number): number {
  const p = text.startsWith("Error", colon - 5)
    ? colon - 5
    : text.startsWith("Exception", colon - 9)
      ? colon - 9
      : -1;
  if (p < 1) return -1;
  let s = p;
  while (s > 0 && isWordDot(at(text, s - 1))) s--;
  return s < p && isLowerAZ(at(text, s)) ? s : -1;
}

/** The `:` of the first `Error:` or `Exception:` whose `:` is at `from` or later, or -1. */
function nextSummaryColon(text: string, from: number): number {
  const e = nextOccurrence(text, "Error:", Math.max(0, from - 5));
  const x = nextOccurrence(text, "Exception:", Math.max(0, from - 9));
  if (e < 0) return x < 0 ? -1 : x + 9;
  return x < 0 ? e + 5 : Math.min(e + 5, x + 9);
}

/** The match of the candidate whose `:` is at `colon` (start, end), memoized; end -1: none. */
function exceptionAt(text: string, colon: number): [number, number] {
  const starts = memo(text, "log-exception-start")();
  const ends = memo(text, "log-exception-end")();
  const known = ends?.get(colon);
  if (known !== undefined) return [starts!.get(colon)!, known];
  const s = exceptionStart(text, colon);
  const e = s < 0 ? -1 : stackEnd(text, colon);
  starts?.set(colon, s);
  ends?.set(colon, e);
  return [s, e];
}

const exception: Matcher = (text, from) => {
  let colon = nextSummaryColon(text, from + 1);
  if (colon < 0) return null;
  // the first candidate's name may start before `from + 1` (its lookbehind character before
  // `from`); every later one starts after this one's `:`
  const [s0, e0] = exceptionAt(text, colon);
  if (e0 >= 0 && (s0 > from || (s0 === 0 && from === 0))) return { index: s0, length: e0 - s0 };
  colon = nextSummaryColon(text, colon + 1);
  if (colon < 0) return null;
  const found = walk(memo(text, "log-exception-next"), colon, (c) => {
    if (exceptionAt(text, c)[1] >= 0) return { done: c };
    const next = nextSummaryColon(text, c + 1);
    return next < 0 ? { done: -1 } : next;
  });
  if (found < 0) return null;
  const [s, e] = exceptionAt(text, found);
  return { index: s, length: e - s };
};

// ---------------------------------------------------------------------------------------------
// property (i, m, lookbehind):
// ((?:^|[\]|])[ \t]*)[a-z_](?:[\w-]|\b\/\b)*(?:[. ]\(?\w(?:[\w-]|\b\/\b)*\)?)*:(?=\s)
//
// None of the name's parts can take a `:`, so the match ends at the first `:` after the name's
// start, and every part is decided by the character after it: each `(?:[\w-]|\b\/\b)*` takes
// its whole run (a `/` between two word characters), `\(?` and `\)?` take their parenthesis
// when there is one; giving anything back leaves a character that the next part can't start
// with.

/** `(?:[\w-]|\b\/\b)*` at `i`: the end. */
function nameRun(text: string, i: number): number {
  for (;;) {
    const c = at(text, i);
    if (isWord(c) || c === MINUS) i++;
    else if (c === SLASH && isWord(at(text, i - 1)) && isWord(at(text, i + 1))) i++;
    else return i;
  }
}

/** A property whose name starts at `s`. */
function propertyAt(text: string, s: number): Match | null {
  const c0 = at(text, s);
  if (!(isLetter(c0) || c0 === UNDERSCORE)) return null;
  let i = nameRun(text, s + 1);
  for (;;) {
    const c = at(text, i);
    if (c === COLON) return isSpace(at(text, i + 1)) ? { index: s, length: i + 1 - s } : null;
    if (c !== DOT && c !== SPACE) return null;
    let j = i + 1;
    if (at(text, j) === LPAREN) j++;
    if (!isWord(at(text, j))) return null;
    j = nameRun(text, j + 1);
    if (at(text, j) === RPAREN) j++;
    i = j;
  }
}

// The name starts a word (`[ \t]`, a line terminator, `]` and `|` are no word characters), and
// its lookbehind starts at the start of the blanks before it: there if that is a line start, or
// one before at a `]` or `|`. Names in order are lookbehinds in order.
const LETTERS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

const property = atWordStarts(LETTERS + "_", (text, s, from) => {
  let b = s;
  while (b > 0 && (text.charCodeAt(b - 1) === SPACE || text.charCodeAt(b - 1) === TAB)) b--;
  const c = at(text, b - 1);
  if ((b >= from && isLineStart(text, b)) || (b - 1 >= from && (c === RBRACKET || c === PIPE)))
    return propertyAt(text, s);
  return null;
});

// ---------------------------------------------------------------------------------------------
// separator (m, lookbehind): (^|[^-+])-{3,}|={3,}|\*{3,}|- -
// Only the first alternative has the lookbehind group (the others leave it undefined).

/** The length of the run of `c` at `i`. */
function runOf(text: string, i: number, c: number): number {
  let k = i;
  while (at(text, k) === c) k++;
  return k - i;
}

/** The separator whose regex match starts at `r`, alternatives in order. */
function separatorAt(text: string, r: number): Match | null {
  const c = text.charCodeAt(r);
  if (c === MINUS && isLineStart(text, r)) {
    const d = runOf(text, r, MINUS);
    if (d >= 3) return { index: r, length: d };
  }
  if (c !== MINUS && c !== PLUS && at(text, r + 1) === MINUS) {
    const d = runOf(text, r + 1, MINUS);
    if (d >= 3) return { index: r + 1, length: d };
  }
  if (c === 0x3d || c === 0x2a) {
    const d = runOf(text, r, c);
    if (d >= 3) return { index: r, length: d };
  }
  if (text.startsWith("- - ", r)) return { index: r, length: 4 };
  return null;
}

/** The first place at `from` or later where a separator can start, or -1. */
function nextSeparator(text: string, from: number): number {
  let best = -1;
  const dashes = nextOccurrence(text, "---", from);
  if (dashes >= 0) best = Math.max(from, dashes - 1);
  for (const needle of ["===", "***", "- - "]) {
    const q = nextOccurrence(text, needle, from);
    if (q >= 0 && (best < 0 || q < best)) best = q;
  }
  return best;
}

// Every match has `---` at its start or one after it (its lookbehind character), or `===`, `***`
// or `- - ` at its start: the candidates are found by lookup (a pattern that isn't greedy still
// runs on every fragment, and the fragments after each match are new strings; the text index
// keeps the answers for the text they are part of).
const separator: Matcher = (text, from) => {
  for (let r = nextSeparator(text, from); r >= 0; r = nextSeparator(text, r + 2)) {
    const m = separatorAt(text, r) ?? (r + 1 < text.length ? separatorAt(text, r + 1) : null);
    if (m) return m;
  }
  return null;
};

// ---------------------------------------------------------------------------------------------
// url: \b(?:file|ftp|https?):\/\/[^\s|,;'"]*[^\s|,;'">.]
// The run gives back to its last character that isn't `>` or `.`.

const isUrlChar = (c: number) =>
  !isSpace(c) && c !== PIPE && c !== 0x2c && c !== 0x3b && c !== SQUOTE && c !== DQUOTE;

const url: Matcher = (text, from) => {
  for (let q = text.indexOf("://", from); q >= 0; q = text.indexOf("://", q + 1)) {
    const prev = at(text, q - 1);
    let s: number;
    if (prev === 0x73) s = q >= 5 && text.startsWith("https", q - 5) ? q - 5 : -1;
    else if (prev === 0x70) {
      s =
        q >= 4 && text.startsWith("http", q - 4)
          ? q - 4
          : q >= 3 && text.startsWith("ftp", q - 3)
            ? q - 3
            : -1;
    } else s = q >= 4 && text.startsWith("file", q - 4) ? q - 4 : -1;
    if (s < from || isWord(at(text, s - 1))) continue;
    let last = -1;
    for (let k = q + 3; k < text.length; k++) {
      const c = at(text, k);
      if (!isUrlChar(c)) break;
      if (c !== GT && c !== DOT) last = k;
    }
    if (last >= 0) return { index: s, length: last + 1 - s };
  }
  return null;
};

// ---------------------------------------------------------------------------------------------
// email (lookbehind): (^|\s)[-\w+.]+@[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+(?=\s)
// domain (lookbehind): (^|\s)[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*\.[a-z][a-z0-9-]+(?=\s)
// No i flag, no m flag (`^`: the fragment's start). A label takes its whole `[a-z0-9-]` run (a
// `.` or the space after it is what comes next), so the labels are decided left to right.

const isLocal = (c: number) => isWord(c) || c === MINUS || c === PLUS || c === DOT;
const isLabel = (c: number) => isLowerAZ(c) || isDigit(c) || c === MINUS;

function labelEnd(text: string, i: number): number {
  while (isLabel(at(text, i))) i++;
  return i;
}

const email: Matcher = (text, from) => {
  for (let a = text.indexOf("@", from); a >= 0; a = text.indexOf("@", a + 1)) {
    let s = a;
    while (s > 0 && isLocal(at(text, s - 1))) s--;
    if (s === a) continue;
    if (s === 0 ? from !== 0 : s - 1 < from || !isSpace(at(text, s - 1))) continue;
    if (!isLowerAZ(at(text, a + 1))) continue;
    let i = labelEnd(text, a + 2);
    let groups = 0;
    while (at(text, i) === DOT && isLowerAZ(at(text, i + 1))) {
      i = labelEnd(text, i + 2);
      groups++;
    }
    if (groups > 0 && isSpace(at(text, i))) return { index: s, length: i - s };
  }
  return null;
};

function domainAt(text: string, s: number): Match | null {
  if (!isLowerAZ(at(text, s))) return null;
  let i = labelEnd(text, s + 1);
  let last = -1;
  while (at(text, i) === DOT && isLowerAZ(at(text, i + 1))) {
    last = i + 1;
    i = labelEnd(text, i + 2);
  }
  return last >= 0 && i - last >= 2 && isSpace(at(text, i)) ? { index: s, length: i - s } : null;
}

// The domain starts a word (after `^` or a `\s`, the lookbehind character, at `from` or later).
const domain = atWordStarts("abcdefghijklmnopqrstuvwxyz", (text, s, from) =>
  (s === 0 ? from === 0 : s > from && isSpace(text.charCodeAt(s - 1))) ? domainAt(text, s) : null,
);

// ---------------------------------------------------------------------------------------------
// ip-address: \b(?:\d{1,3}(?:\.\d{1,3}){3})\b
// A group of four digits leaves a digit where `.` or `\b` is needed, whatever it gives back.

const ipAddress = atWordStarts(DIGITS, (text, r) => {
  let i = r;
  for (let g = 0; g < 4; g++) {
    if (g > 0) {
      if (at(text, i) !== DOT) return null;
      i++;
    }
    let k = 0;
    while (k < 3 && isDigit(at(text, i + k))) k++;
    if (k === 0 || isDigit(at(text, i + k))) return null;
    i += k;
  }
  return isWord(at(text, i)) ? null : { index: r, length: i - r };
});

// mac-address (i): \b[a-f0-9]{2}(?::[a-f0-9]{2}){5}\b
const macAddress = atWordStarts(HEX, (text, r) => {
  for (let g = 0; g < 6; g++) {
    const i = r + g * 3;
    if (g > 0 && at(text, i - 1) !== COLON) return null;
    if (!isHex(at(text, i)) || !isHex(at(text, i + 1))) return null;
  }
  return isWord(at(text, r + 17)) ? null : { index: r, length: 17 };
});

// uuid (i): \b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b
const UUID_GROUPS = [8, 4, 4, 4, 12];
const uuid = atWordStarts(HEX, (text, r) => {
  let i = r;
  for (let g = 0; g < UUID_GROUPS.length; g++) {
    if (g > 0) {
      if (at(text, i) !== MINUS) return null;
      i++;
    }
    for (let k = 0; k < UUID_GROUPS[g]!; k++) if (!isHex(at(text, i++))) return null;
  }
  return isWord(at(text, i)) ? null : { index: r, length: 36 };
});

// hash (i): \b(?:[a-f0-9]{32}){1,2}\b
// 64 first, then 32: either way the run of hex characters has to end there.
const hash = atWordStarts(HEX, (text, r) => {
  let k = 0;
  while (k <= 64 && isHex(at(text, r + k))) k++;
  return (k === 32 || k === 64) && !isWord(at(text, r + k)) ? { index: r, length: k } : null;
});

// ---------------------------------------------------------------------------------------------
// file-path (i, greedy, lookbehind):
// \b[a-z]:[\\/][^\s|,;:(){}\[\]"']+|(^|[\s:\[\](>|])\.{0,2}\/\w[^\s|,;:(){}\[\]"']*
//
// A match's first alternative has `:\` or `:/` one after its start; the second has its `/` one to
// three after its lookbehind character (or `^`, the text's start). So every match start lies in
// the window [p - 3, p] of an anchor p: a `/`, or the `:` of `:\`. Anchors are taken in order
// and each window from its left: the first window with a match holds the leftmost one (a later
// window starts at most two before an earlier one's end, at starts already tried there).

/** `[^\s|,;:(){}\[\]"']` */
const isPathChar = (c: number) =>
  c >= 0 &&
  !isSpace(c) &&
  c !== PIPE &&
  c !== 0x2c &&
  c !== 0x3b &&
  c !== COLON &&
  c !== LPAREN &&
  c !== RPAREN &&
  c !== 0x7b &&
  c !== 0x7d &&
  c !== LBRACKET &&
  c !== RBRACKET &&
  c !== DQUOTE &&
  c !== SQUOTE;

/** `[\s:\[\](>|]` */
const isPathBefore = (c: number) =>
  isSpace(c) ||
  c === COLON ||
  c === LBRACKET ||
  c === RBRACKET ||
  c === LPAREN ||
  c === GT ||
  c === PIPE;

/** The end of the run of path characters at `i` (memoized: it doesn't depend on `i`'s origin). */
function pathRunEnd(text: string, i: number): number {
  return memoized(memo(text, "log-path-run"), i, (k) =>
    isPathChar(at(text, k)) ? k + 1 : { done: k },
  );
}

/** `\.{0,2}\/\w[^…]*` at `t`: the end, or -1. */
function dotSlashEnd(text: string, t: number): number {
  let d = 0;
  while (d < 2 && at(text, t + d) === DOT) d++;
  if (at(text, t + d) !== SLASH || !isWord(at(text, t + d + 1))) return -1;
  return pathRunEnd(text, t + d + 2);
}

/** The file path whose regex match starts at `r`. */
function filePathAt(text: string, r: number): Match | null {
  const c = at(text, r);
  if (isLetter(c)) {
    const s = at(text, r + 2);
    if (
      at(text, r + 1) === COLON &&
      (s === BACKSLASH || s === SLASH) &&
      !isWord(at(text, r - 1)) &&
      isPathChar(at(text, r + 3))
    )
      return { index: r, length: pathRunEnd(text, r + 3) - r };
    return null;
  }
  if (r === 0) {
    const e = dotSlashEnd(text, 0);
    if (e >= 0) return { index: 0, length: e };
  }
  if (isPathBefore(c)) {
    const e = dotSlashEnd(text, r + 1);
    if (e >= 0) return { index: r + 1, length: e - r - 1 };
  }
  return null;
}

/** The next anchor at `from` or later: a `/`, or the `:` of `:\`. */
function nextAnchor(text: string, from: number): number {
  const s = nextOccurrence(text, "/", from);
  const b = nextOccurrence(text, ":\\", from);
  return s < 0 ? b : b < 0 ? s : Math.min(s, b);
}

/** The leftmost match start in anchor `p`'s window from `lo` on, or -1. */
function inWindow(text: string, p: number, lo: number): number {
  for (let r = Math.max(lo, p - 3); r <= p; r++) if (filePathAt(text, r)) return r;
  return -1;
}

const filePath: Matcher = (text, from) => {
  let p = nextAnchor(text, from);
  // windows that reach before `from`: only their starts from `from` on
  while (p >= 0 && p - 3 < from) {
    const r = inWindow(text, p, from);
    if (r >= 0) return filePathAt(text, r);
    p = nextAnchor(text, p + 1);
  }
  if (p < 0) return null;
  const r = walk(memo(text, "log-path-next"), p, (a) => {
    const found = inWindow(text, a, a - 3);
    if (found >= 0) return { done: found };
    const next = nextAnchor(text, a + 1);
    return next < 0 ? { done: -1 } : next;
  });
  return r < 0 ? null : filePathAt(text, r);
};

// ---------------------------------------------------------------------------------------------
// date (i):
//   \b\d{4}[-/]\d{2}[-/]\d{2}(?:T(?=\d{1,2}:)|(?=\s\d{1,2}:))
// | \b\d{1,4}[-/ ](?:\d{1,2}|Apr|…|Sep)[-/ ]\d{2,4}T?\b
// | \b(?:(?:Fri|…|Wed)(?:\s{1,2}(?:Apr|…|Sep))?|Apr|…|Sep)\s{1,2}\d{1,2}\b

const MONTHS = ["apr", "aug", "dec", "feb", "jan", "jul", "jun", "mar", "may", "nov", "oct", "sep"];
const DAYS = ["fri", "mon", "sat", "sun", "thu", "tue", "wed"];

/** The three letters at `i` (ASCII, lower case) as a number, or -1. */
function key3(text: string, i: number): number {
  const a = lower(at(text, i));
  const b = lower(at(text, i + 1));
  const c = lower(at(text, i + 2));
  return isLowerAZ(a) && isLowerAZ(b) && isLowerAZ(c) ? (a << 16) | (b << 8) | c : -1;
}
const keys = (list: string[]) => new Set(list.map((w) => key3(w, 0)));
const MONTH_KEYS = keys(MONTHS);
const DAY_KEYS = keys(DAYS);

/** Whether one of the names (`MONTH_KEYS`, `DAY_KEYS`) is at `i`, ignoring ASCII case. */
const nameIn = (text: string, i: number, names: Set<number>) => names.has(key3(text, i));

/** `[-/]` */
const isDateSep = (c: number) => c === MINUS || c === SLASH;
/** `[-/ ]` */
const isDateSepSpace = (c: number) => c === MINUS || c === SLASH || c === SPACE;

/** `(?=\d{1,2}:)` at `q` */
const clockAhead = (text: string, q: number) =>
  isDigit(at(text, q)) &&
  (at(text, q + 1) === COLON || (isDigit(at(text, q + 1)) && at(text, q + 2) === COLON));

/** `\s{1,2}\d{1,2}\b` at `q`: the end, or -1. */
function dayOfMonthEnd(text: string, q: number): number {
  let sp = 0;
  while (sp < 2 && isSpace(at(text, q + sp))) sp++;
  if (sp === 0 || !isDigit(at(text, q + sp))) return -1;
  let e = q + sp + 1;
  if (isDigit(at(text, e))) e++;
  return isWord(at(text, e)) ? -1 : e;
}

function dateEnd(text: string, r: number): number {
  if (isDigit(at(text, r))) {
    // \d{4}[-/]\d{2}[-/]\d{2}
    if (
      isDigit(at(text, r + 1)) &&
      isDigit(at(text, r + 2)) &&
      isDigit(at(text, r + 3)) &&
      isDateSep(at(text, r + 4)) &&
      isDigit(at(text, r + 5)) &&
      isDigit(at(text, r + 6)) &&
      isDateSep(at(text, r + 7)) &&
      isDigit(at(text, r + 8)) &&
      isDigit(at(text, r + 9))
    ) {
      const p = r + 10;
      const t = lower(at(text, p));
      if (t === 0x74 && clockAhead(text, p + 1)) return p + 1;
      if (isSpace(at(text, p)) && clockAhead(text, p + 1)) return p;
    }
    // \d{1,4}[-/ ](?:\d{1,2}|month)[-/ ]\d{2,4}T?\b
    let k = r + 1;
    while (k < r + 4 && isDigit(at(text, k))) k++;
    if (!isDateSepSpace(at(text, k))) return -1;
    const m = k + 1;
    let mEnd = -1;
    if (isDigit(at(text, m))) {
      const j = isDigit(at(text, m + 1)) ? m + 2 : m + 1;
      if (isDateSepSpace(at(text, j))) mEnd = j;
    } else if (nameIn(text, m, MONTH_KEYS) && isDateSepSpace(at(text, m + 3))) mEnd = m + 3;
    if (mEnd < 0) return -1;
    const y = mEnd + 1;
    let e = y;
    while (e < y + 4 && isDigit(at(text, e))) e++;
    if (e - y < 2) return -1;
    if (lower(at(text, e)) === 0x74) return isWord(at(text, e + 1)) ? -1 : e + 1;
    return isWord(at(text, e)) ? -1 : e;
  }
  if (nameIn(text, r, DAY_KEYS)) {
    const after = r + 3;
    let sp = 0;
    while (sp < 2 && isSpace(at(text, after + sp))) sp++;
    if (sp > 0 && nameIn(text, after + sp, MONTH_KEYS)) {
      const e = dayOfMonthEnd(text, after + sp + 3);
      if (e >= 0) return e;
    }
    return dayOfMonthEnd(text, after);
  }
  if (nameIn(text, r, MONTH_KEYS)) return dayOfMonthEnd(text, r + 3);
  return -1;
}

const date = atWordStarts(DIGITS + "adfjmnostwADFJMNOSTW", (text, r) => {
  const e = dateEnd(text, r);
  return e < 0 ? null : { index: r, length: e - r };
});

// ---------------------------------------------------------------------------------------------
// time: \b\d{1,2}:\d{1,2}:\d{1,2}(?:[.,:]\d+)?(?:\s?[+-]\d{2}:?\d{2}|Z)?\b
// A third group of three digits, or a fraction that gives digits back, leaves a digit where
// nothing can follow. With a fraction whose zone and `\b` fail, the regex drops the fraction:
// `\b` then holds before the `.`, `,` or `:`.

/** `(?:\s?[+-]\d{2}:?\d{2}|Z)?\b` at `y` (after a digit): the end, or -1. */
function zoneEnd(text: string, y: number): number {
  let k = y;
  if (isSpace(at(text, k))) k++;
  const sign = at(text, k);
  if ((sign === PLUS || sign === MINUS) && isDigit(at(text, k + 1)) && isDigit(at(text, k + 2))) {
    const m = k + 3;
    if (at(text, m) === COLON) {
      if (isDigit(at(text, m + 1)) && isDigit(at(text, m + 2)) && !isWord(at(text, m + 3)))
        return m + 3;
    } else if (isDigit(at(text, m)) && isDigit(at(text, m + 1)) && !isWord(at(text, m + 2)))
      return m + 2;
  }
  if (at(text, y) === 0x5a && !isWord(at(text, y + 1))) return y + 1;
  return isWord(at(text, y)) ? -1 : y;
}

const time = atWordStarts(DIGITS, (text, r) => {
  let i = r;
  for (let g = 0; g < 3; g++) {
    if (!isDigit(at(text, i))) return null;
    i += isDigit(at(text, i + 1)) ? 2 : 1;
    if (g < 2) {
      if (at(text, i) !== COLON) return null;
      i++;
    } else if (isDigit(at(text, i))) return null;
  }
  const c = at(text, i);
  if ((c === DOT || c === 0x2c || c === COLON) && isDigit(at(text, i + 1))) {
    let y = i + 2;
    while (isDigit(at(text, y))) y++;
    const z = zoneEnd(text, y);
    return { index: r, length: (z >= 0 ? z : i) - r };
  }
  const z = zoneEnd(text, i);
  return z < 0 ? null : { index: r, length: z - r };
});

// boolean (i): \b(?:false|null|true)\b
const BOOLEANS = ["false", "null", "true"];
const boolean = atWordStarts("fntFNT", (text, r) => {
  for (const w of BOOLEANS) {
    if (startsWithI(text, w, r) && !isWord(at(text, r + w.length)))
      return { index: r, length: w.length };
  }
  return null;
});

// ---------------------------------------------------------------------------------------------
// number (i, lookbehind):
// (^|[^.\w])(?:0x[a-f0-9]+|0o[0-7]+|0b[01]+|v?\d[\da-f]*(?:\.\d+)*(?:e[+-]?\d+)?[a-z]{0,3}\b)\b(?!\.\w)
//
// Every part ends in a word character, so `\b` at the end means a non-word character next. The
// prefixed forms take their whole run. The last form's `[\da-f]*` is the one choice that
// matters: it gives back one character at a time (`1e+5` is `1e`, `0b12` is `0b12`). For each,
// the `.\d+` groups take whole digit runs (giving one back leaves `.` and a digit, which
// `(?!\.\w)` refuses), the exponent its whole digit run, and `[a-z]{0,3}` up to three letters
// (fewer leaves a letter next).

/** `\b(?!\.\w)` at `z` (after a word character). */
const numberEnds = (text: string, z: number) =>
  !isWord(at(text, z)) && !(at(text, z) === DOT && isWord(at(text, z + 1)));

/** `[a-z]{0,3}\b(?!\.\w)` at `x`: the end, or -1. */
function lettersEnd(text: string, x: number): number {
  let k = 0;
  while (k < 3 && isLetter(at(text, x + k))) k++;
  return numberEnds(text, x + k) ? x + k : -1;
}

/** `(?:\.\d+)*(?:e[+-]?\d+)?[a-z]{0,3}\b(?!\.\w)` at `h`: the end, or -1. */
function afterHex(text: string, h: number): number {
  let g = h;
  while (at(text, g) === DOT && isDigit(at(text, g + 1))) {
    g += 2;
    while (isDigit(at(text, g))) g++;
  }
  if (lower(at(text, g)) === 0x65) {
    let q = g + 1;
    if (at(text, q) === PLUS || at(text, q) === MINUS) q++;
    if (isDigit(at(text, q))) {
      let d = q + 1;
      while (isDigit(at(text, d))) d++;
      const z = lettersEnd(text, d);
      if (z >= 0) return z;
    }
  }
  return lettersEnd(text, g);
}

const isOctal = (c: number) => c >= 0x30 && c <= 0x37;
const isBinary = (c: number) => c === 0x30 || c === 0x31;

function numberEnd(text: string, s: number): number {
  const c0 = at(text, s);
  if (c0 === 0x30) {
    const x = lower(at(text, s + 1));
    const ok = x === 0x78 ? isHex : x === 0x6f ? isOctal : x === 0x62 ? isBinary : undefined;
    if (ok) {
      let k = s + 2;
      while (ok(at(text, k))) k++;
      if (k > s + 2 && numberEnds(text, k)) return k;
    }
  }
  let p = s;
  if (lower(c0) === 0x76) p++;
  if (!isDigit(at(text, p))) return -1;
  p++;
  let hEnd = p;
  while (isHex(at(text, hEnd))) hEnd++;
  for (let h = hEnd; h >= p; h--) {
    const z = afterHex(text, h);
    if (z >= 0) return z;
  }
  return -1;
}

// The number's start is a word start (after `^` or a `[^.\w]`, the lookbehind character, which
// has to be at `from` or later).
const number = atWordStarts(DIGITS + "vV", (text, s, from) => {
  if (s === 0 ? from !== 0 : s <= from || text.charCodeAt(s - 1) === DOT) return null;
  const z = numberEnd(text, s);
  return z < 0 ? null : { index: s, length: z - s };
});

export const log: Grammar = {
  string: { match: string, greedy: true },
  exception: {
    match: exception,
    greedy: true,
    alias: ["javastacktrace", "language-javastacktrace"],
    inside: javastacktrace,
  },
  level: [
    {
      match: wordsAtStarts([
        "ALERT",
        "CRIT",
        "CRITICAL",
        "EMERG",
        "EMERGENCY",
        "ERR",
        "ERROR",
        "FAILURE",
        "FATAL",
        "SEVERE",
      ]),
      alias: ["error", "important"],
    },
    { match: wordsAtStarts(["WARN", "WARNING", "WRN"]), alias: ["warning", "important"] },
    {
      match: wordsAtStarts(["DISPLAY", "INF", "INFO", "NOTICE", "STATUS"]),
      alias: ["info", "keyword"],
    },
    { match: wordsAtStarts(["DBG", "DEBUG", "FINE"]), alias: ["debug", "keyword"] },
    {
      match: wordsAtStarts(["FINER", "FINEST", "TRACE", "TRC", "VERBOSE", "VRB"]),
      alias: ["trace", "comment"],
    },
  ],
  property: { match: property },
  separator: { match: separator, alias: "comment" },
  url: { match: url },
  email: { match: email, alias: "url" },
  "ip-address": { match: ipAddress, alias: "constant" },
  "mac-address": { match: macAddress, alias: "constant" },
  domain: { match: domain, alias: "constant" },
  uuid: { match: uuid, alias: "constant" },
  hash: { match: hash, alias: "constant" },
  "file-path": { match: filePath, greedy: true, alias: "string" },
  date: { match: date, alias: "number" },
  time: { match: time, alias: "number" },
  boolean: { match: boolean },
  number: { match: number },
  operator: { match: oneOf(";:?<=>~/@!$%&+-|^(){}*#") },
  punctuation: { match: oneOf("[].,") },
};

export const definition: LanguageDefinition = { prism: "log", grammar: log };
