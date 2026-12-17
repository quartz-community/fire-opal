// Excel formulas as Obsidian has them: prism-excel-formula.js (aliases xlsx, xls). No component
// modifies the grammar and it has no hooks. Token types in Obsidian's order.
import { at, isBoundary, isDigit, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import type { LanguageDefinition } from "./definition";
import { oneOf } from "../core/match";
import { memo, memoized, nextOccurrence } from "../core/textindex";

const QUOTE = 0x22; // "
const APOSTROPHE = 0x27; // '
const BANG = 0x21; // !
const DOLLAR = 0x24; // $
const OPEN = 0x5b; // [
const CLOSE = 0x5d; // ]
const COLON = 0x3a; // :

/** `[A-Za-z]` (also `[A-Z]` with the `i` flag: without `u` it folds only ASCII letters). */
const isLetter = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
const isUpper = (c: number) => c >= 0x41 && c <= 0x5a;

/** The end of the run of characters `pred` accepts that starts at `i`. */
function runEnd(text: string, i: number, pred: (c: number) => boolean): number {
  while (i < text.length && pred(text.charCodeAt(i))) i++;
  return i;
}
const lettersEnd = (text: string, i: number) => runEnd(text, i, isLetter);
const digitsEnd = (text: string, i: number) => runEnd(text, i, isDigit);

/**
 * The body `(?:[^"]|"")*` that starts at `k`, as far as it goes: the position of the first lone
 * `"` (one not followed by another), or the end of the text. The regexes after it (`"(?!")` and
 * `"(?=\s*\))`) can't close on a quote the loop gave back: each such quote is the first half of a
 * `""`, so the character after it is a `"`. Memoized: where it ends doesn't depend on where it
 * started (the scan hops from quote pair to quote pair, so the positions it records are all on
 * the same parity).
 */
function bodyEnd(text: string, k: number): number {
  return memoized(memo(text, "excel-formula-dq"), k, (p) => {
    const q = nextOccurrence(text, '"', p);
    if (q < 0) return { done: text.length };
    if (at(text, q + 1) === QUOTE) return q + 2;
    return { done: q };
  });
}

/** `(\bN\(\s*)"(?:[^"]|"")*"(?=\s*\))` (i flag) */
const comment: Matcher = (text, from) => {
  // by `(`: the lookbehind's `N` is right before it, and has to be at `from` or later
  for (let p = nextOccurrence(text, "(", from + 1); p >= 0; p = nextOccurrence(text, "(", p + 1)) {
    const n = text.charCodeAt(p - 1);
    if ((n !== 0x4e && n !== 0x6e) || isWord(at(text, p - 2))) continue;
    const q = skipSpace(text, p + 1);
    if (at(text, q) !== QUOTE) continue;
    const e = bodyEnd(text, q + 1);
    if (e >= text.length) continue;
    if (at(text, skipSpace(text, e + 1)) === 0x29) return { index: q, length: e + 1 - q };
  }
  return null;
};

/** `"(?:[^"]|"")*"(?!")`: a string needs a lone closing quote. */
const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    const e = bodyEnd(text, q + 1);
    if (e < text.length) return { index: q, length: e + 1 - q };
  }
  return null;
};

/** `[\s()[\]{}<>*?"']`: what neither of the reference's classes takes. */
function isRefStop(c: number): boolean {
  return (
    isSpace(c) ||
    c === 0x28 ||
    c === 0x29 ||
    c === OPEN ||
    c === CLOSE ||
    c === 0x7b ||
    c === 0x7d ||
    c === 0x3c ||
    c === 0x3e ||
    c === 0x2a ||
    c === 0x3f ||
    c === QUOTE ||
    c === APOSTROPHE
  );
}
/** `[^\s()[\]{}<>*?"';,$&]`: the path before a `[file]`. */
const isPath = (c: number) =>
  !isRefStop(c) && c !== 0x3b && c !== 0x2c && c !== DOLLAR && c !== 0x26;
/** `[^^\s()[\]{}<>*?"']`: a file name in brackets. */
const isFile = (c: number) => !isRefStop(c) && c !== 0x5e;

/** `\w+` from `k` (memoized: a long word is scanned once). */
function wordEnd(text: string, k: number): number {
  return memoized(memo(text, "excel-formula-word"), k, (p) =>
    p < text.length && isWord(text.charCodeAt(p)) ? p + 1 : { done: p },
  );
}

/** The end of the run of path characters from `k`. */
function pathEnd(text: string, k: number): number {
  return memoized(memo(text, "excel-formula-path"), k, (p) =>
    p < text.length && isPath(text.charCodeAt(p)) ? p + 1 : { done: p },
  );
}

/** The end of the run of file-name characters from `k`. */
function fileEnd(text: string, k: number): number {
  return memoized(memo(text, "excel-formula-file"), k, (p) =>
    p < text.length && isFile(text.charCodeAt(p)) ? p + 1 : { done: p },
  );
}

/**
 * The first position from `k` on, in the run of path characters `k` is in, where `\w+!`
 * matches (a word character whose word ends at a `!`), or `-(run end) - 1`. A `!` is a path
 * character, so such a word lies inside the run.
 */
function wordBang(text: string, k: number): number {
  return memoized(memo(text, "excel-formula-bang"), k, (p) => {
    if (p >= text.length || !isPath(text.charCodeAt(p))) return { done: -p - 1 };
    if (!isWord(text.charCodeAt(p))) return p + 1;
    const e = wordEnd(text, p);
    return at(text, e) === BANG ? { done: p } : e;
  });
}

/** `\[[^^\s()[\]{}<>*?"']+\]\w+!` at `x` (a `[`): the end of the `!`, or -1. */
function fileTail(text: string, x: number): number {
  const y = fileEnd(text, x + 1);
  if (y === x + 1 || at(text, y) !== CLOSE) return -1;
  const e = wordEnd(text, y + 1);
  return e > y + 1 && at(text, e) === BANG ? e + 1 : -1;
}

/**
 * `(?:'[^']*'|(?:[^\s()[\]{}<>*?"';,$&]*\[[^^\s()[\]{}<>*?"']+\])?\w+)!`. None of the classes
 * can give back usefully (a run of path characters holds no `[`, a file name no `]`, a word no
 * `!`), so at a start: a quoted sheet, else the path run's end has to be a `[file]` followed by
 * `\w+!` (then any start in the run matches, so the search's first one does), else a word from
 * the start on that ends at a `!`.
 */
const reference: Matcher = (text, from) => {
  const n = text.length;
  let s = from;
  while (s < n) {
    const c = text.charCodeAt(s);
    if (c === APOSTROPHE) {
      const t = nextOccurrence(text, "'", s + 1);
      if (t >= 0 && at(text, t + 1) === BANG) return { index: s, length: t + 2 - s };
      s++;
    } else if (c === OPEN || isPath(c)) {
      const x = c === OPEN ? s : pathEnd(text, s);
      if (at(text, x) === OPEN) {
        const end = fileTail(text, x);
        if (end >= 0) return { index: s, length: end - s };
      }
      if (x > s) {
        const p = wordBang(text, s);
        if (p >= 0) return { index: p, length: wordEnd(text, p) + 1 - p };
      }
      // every start up to the run's end fails as this one did; at a `[` itself too
      s = x > s ? x : s + 1;
    } else s++;
  }
  return null;
};

/** `!$` */
const bangAtEnd: Matcher = (text, from) => {
  const i = text.length - 1;
  return i >= from && text.charCodeAt(i) === BANG ? { index: i, length: 1 } : null;
};

/** `[^[\]]+$`: the run without brackets at the end of the text. */
const sheet: Matcher = (text, from) => {
  let i = text.length;
  while (i > from) {
    const c = text.charCodeAt(i - 1);
    if (c === OPEN || c === CLOSE) break;
    i--;
  }
  return i < text.length ? { index: i, length: text.length - i } : null;
};

/** `\[[^[\]]+\]$` */
const file: Matcher = (text, from) => {
  const last = text.length - 1;
  if (last < from || text.charCodeAt(last) !== CLOSE) return null;
  let b = last - 1;
  while (b >= from) {
    const c = text.charCodeAt(b);
    if (c === OPEN || c === CLOSE) break;
    b--;
  }
  return b >= from && b < last - 1 && text.charCodeAt(b) === OPEN
    ? { index: b, length: text.length - b }
    : null;
};

/** `[\s\S]+` */
const rest: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

/** `\b[A-Z]\w*(?=\()` (i flag): a word that starts with a letter, right before a `(`. */
const functionName: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const e = runEnd(text, s, isWord);
    if (isLetter(c) && !isWord(at(text, s - 1)) && at(text, e) === 0x28)
      return { index: s, length: e - s };
    s = e;
  }
  return null;
};

/** `\$?` then the digits of `\d+` at `i`: their end, or -1. */
function dollarDigits(text: string, i: number): number {
  if (at(text, i) === DOLLAR) i++;
  const e = digitsEnd(text, i);
  return e > i ? e : -1;
}
/** `\$?[A-Z]+` (i flag) at `i`: the end, or -1. */
function dollarLetters(text: string, i: number): number {
  if (at(text, i) === DOLLAR) i++;
  const e = lettersEnd(text, i);
  return e > i ? e : -1;
}

/**
 * `(?:[A-Z]+\$?\d+:\$?[A-Z]+\$?\d+|[A-Z]+:\$?[A-Z]+|\d+:\$?\d+)\b` (i flag) at `p`: the end,
 * or -1. Every part is a run of one class followed by a character it doesn't take, so nothing
 * gives back usefully: each alternative is one try.
 */
function rangeAt(text: string, p: number): number {
  const l = lettersEnd(text, p);
  if (l > p) {
    const d = dollarDigits(text, l);
    if (d >= 0 && at(text, d) === COLON) {
      const l2 = dollarLetters(text, d + 1);
      if (l2 >= 0) {
        const d2 = dollarDigits(text, l2);
        if (d2 >= 0 && !isWord(at(text, d2))) return d2;
      }
    }
    if (at(text, l) === COLON) {
      const l2 = dollarLetters(text, l + 1);
      if (l2 >= 0 && !isWord(at(text, l2))) return l2;
    }
    return -1;
  }
  const d = digitsEnd(text, p);
  if (d > p && at(text, d) === COLON) {
    const d2 = dollarDigits(text, d + 1);
    if (d2 >= 0 && !isWord(at(text, d2))) return d2;
  }
  return -1;
}

/** `\$?\b(?:…)\b` (i flag) */
const range: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === DOLLAR) {
      // `$` then `\b`: a word character after it (no `$` then fails at the `$` itself)
      const end = rangeAt(text, s + 1);
      if (end >= 0) return { index: s, length: end - s };
    } else if (isWord(c) && !isWord(at(text, s - 1))) {
      const end = rangeAt(text, s);
      if (end >= 0) return { index: s, length: end - s };
    }
  }
  return null;
};

/**
 * `\$?[A-Z]+\$?\d+` (i flag). A start whose letters end at `l` without `\$?\d+` after them
 * fails; every later start up to `l` ends its letters at `l` too and fails the same way, so the
 * search goes on at `l` (linear on a long run of letters, where Prism is quadratic).
 */
const rangeCell: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const l = dollarLetters(text, s);
    if (l < 0) continue;
    const d = dollarDigits(text, l);
    if (d >= 0) return { index: s, length: d - s };
    s = l - 1;
  }
  return null;
};

/** `\$?[A-Z]+` (i flag) */
const column: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const l = dollarLetters(text, s);
    if (l >= 0) return { index: s, length: l - s };
  }
  return null;
};

/** `\$?\d+` */
const row: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const d = dollarDigits(text, s);
    if (d >= 0) return { index: s, length: d - s };
  }
  return null;
};

/** `\b[A-Z]+\d+\b|\$[A-Za-z]+\$?\d+\b|\b[A-Za-z]+\$\d+\b` (case-sensitive) */
const cell: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === DOLLAR) {
      const l = lettersEnd(text, s + 1);
      if (l > s + 1) {
        const d = dollarDigits(text, l);
        if (d >= 0 && !isWord(at(text, d))) return { index: s, length: d - s };
      }
    } else if (isLetter(c) && !isWord(at(text, s - 1))) {
      const u = runEnd(text, s, isUpper);
      if (u > s) {
        const d = digitsEnd(text, u);
        if (d > u && !isWord(at(text, d))) return { index: s, length: d - s };
      }
      const l = lettersEnd(text, s);
      if (at(text, l) === DOLLAR) {
        const d = digitsEnd(text, l + 1);
        if (d > l + 1 && !isWord(at(text, d))) return { index: s, length: d - s };
      }
    }
  }
  return null;
};

/** `(?:e[+-]?\d+)?\b` (i flag) after a number's digits ending at `k`: the end, or -1. */
function exponentAndBoundary(text: string, k: number): number {
  const c = at(text, k);
  if (c === 0x65 || c === 0x45) {
    let m = k + 1;
    const sign = at(text, m);
    if (sign === 0x2b || sign === 0x2d) m++;
    const x = digitsEnd(text, m);
    if (x > m && !isWord(at(text, x))) return x;
  }
  // the digit before `k` is a word character
  return isWord(c) ? -1 : k;
}

/** `(?:\b\d+(?:\.\d+)?|\B\.\d+)(?:e[+-]?\d+)?\b` (i flag) */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (isDigit(c)) {
      if (isWord(at(text, s - 1))) continue;
      const d = digitsEnd(text, s);
      // with the fraction first, then without it (`1.5e` backs off to `1`)
      if (at(text, d) === 0x2e && isDigit(at(text, d + 1))) {
        const end = exponentAndBoundary(text, digitsEnd(text, d + 1));
        if (end >= 0) return { index: s, length: end - s };
      }
      const end = exponentAndBoundary(text, d);
      if (end >= 0) return { index: s, length: end - s };
      s = d - 1;
    } else if (c === 0x2e && !isWord(at(text, s - 1)) && isDigit(at(text, s + 1))) {
      const end = exponentAndBoundary(text, digitsEnd(text, s + 1));
      if (end >= 0) return { index: s, length: end - s };
    }
  }
  return null;
};

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    let c = text.charCodeAt(i + k);
    if (c >= 0x41 && c <= 0x5a) c += 0x20;
    if (c !== word.charCodeAt(k)) return false;
  }
  return true;
}

/** `\b(?:FALSE|TRUE)\b` (i flag) */
const boolean: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (!isWord(at(text, s - 1))) {
      for (const w of ["false", "true"]) {
        if (startsWithI(text, w, s) && isBoundary(text, s + w.length))
          return { index: s, length: w.length };
      }
    }
    s = runEnd(text, s, isWord) - 1;
  }
  return null;
};

/** `[-+*\/^%=&,]|<[=>]?|>=?` */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    switch (c) {
      case 0x2d: // -
      case 0x2b: // +
      case 0x2a: // *
      case 0x2f: // /
      case 0x5e: // ^
      case 0x25: // %
      case 0x3d: // =
      case 0x26: // &
      case 0x2c: // ,
        return { index: s, length: 1 };
      case 0x3c: {
        const d = at(text, s + 1);
        return { index: s, length: d === 0x3d || d === 0x3e ? 2 : 1 };
      }
      case 0x3e:
        return { index: s, length: at(text, s + 1) === 0x3d ? 2 : 1 };
    }
  }
  return null;
};

export const excelFormula: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true },
  reference: {
    match: reference,
    greedy: true,
    alias: "string",
    inside: {
      operator: { match: bangAtEnd },
      punctuation: { match: oneOf("'") },
      sheet: { match: sheet, alias: "function" },
      file: { match: file, inside: { punctuation: { match: oneOf("[]") } } },
      path: { match: rest },
    },
  },
  "function-name": { match: functionName, alias: "builtin" },
  range: {
    match: range,
    alias: "selector",
    inside: {
      operator: { match: oneOf(":") },
      cell: { match: rangeCell },
      column: { match: column },
      row: { match: row },
    },
  },
  cell: { match: cell, alias: "selector" },
  number: { match: number },
  boolean: { match: boolean },
  operator: { match: operator },
  punctuation: { match: oneOf("[]();{}|") },
};

export const definition: LanguageDefinition = { prism: "excel-formula", grammar: excelFormula };
