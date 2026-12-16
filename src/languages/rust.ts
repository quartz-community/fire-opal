// Rust as Obsidian has it: prism-rust.js (no other component changes it). Token types in
// Obsidian's order. A closure's parameters are tokenized with Rust itself (`rest`), an
// attribute's strings with Rust's string pattern.
import { at, isDigit, isLineTerminator, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { literal, words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const isLower = (c: number) => c >= 0x61 && c <= 0x7a;
const isUpper = (c: number) => c >= 0x41 && c <= 0x5a;
/** `[a-z_\d]` */
const isLowerName = (c: number) => isLower(c) || isDigit(c) || c === 0x5f;
/** `[\da-fA-F]` */
const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

/** The end of the `\w*` run that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/**
 * Calls `at(i)` for each word start `i` (a `\w` with no `\w` before it) from `from` on: where a
 * `\b` followed by a word character can be. The first match wins.
 */
function atWordStarts(text: string, from: number, at: (i: number) => Match | null): Match | null {
  const n = text.length;
  for (let i = from; i < n; i++) {
    if (!isWord(text.charCodeAt(i))) continue;
    if (i === 0 || !isWord(text.charCodeAt(i - 1))) {
      const m = at(i);
      if (m) return m;
    }
    i = wordEnd(text, i + 1);
  }
  return null;
}

// --- comments ---

/** Nesting levels of block comments the regex has (`<self>` replaced twice). */
const COMMENT_DEPTH = 4;

/**
 * `\/\*(?:[^*\/]|\*(?!\/)|\/(?!\*)|<nested>)*\*\/` at `q` (a `/*`): the end, or -1. Each
 * alternative takes different characters and a nested comment has one way to match, so the
 * regex can't backtrack into another match: the first `*\/` at depth 0 ends it, and an opener
 * past the fourth level (`[^\s\S]` there) or the end of the text fails it.
 */
function blockCommentEnd(text: string, q: number): number {
  const n = text.length;
  let depth = 1;
  let k = q + 2;
  while (k < n) {
    const c = text.charCodeAt(k);
    if (c === 0x2a && at(text, k + 1) === 0x2f) {
      k += 2;
      if (--depth === 0) return k;
    } else if (c === 0x2f && at(text, k + 1) === 0x2a) {
      if (depth === COMMENT_DEPTH) return -1;
      depth++;
      k += 2;
    } else k++;
  }
  return -1;
}

/** `(^|[^\\])` + a block comment (greedy). */
const blockComment: Matcher = (text, from) => {
  // the match starts at the character before the `/*` (or at 0, `^`), at `from` or later
  for (
    let q = nextOccurrence(text, "/*", from === 0 ? 0 : from + 1);
    q >= 0;
    q = nextOccurrence(text, "/*", q + 1)
  ) {
    if (q > 0 && text.charCodeAt(q - 1) === 0x5c) continue;
    const end = blockCommentEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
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
      const b = text.charCodeAt(q - 1);
      if (b === 0x5c || b === 0x3a) continue;
    }
    return { index: q, length: nextLineEnd(text, q + 2) - q };
  }
  return null;
};

// --- strings ---

/**
 * `(?:\\[\s\S]|[^\\"])*"` from `k`: the position of the closing quote, or -1. The loop can't give
 * back into another match (an escape's backslash is no quote), so the first quote not escaped
 * closes. Where a scan ends doesn't depend on where it started: memoized.
 */
function stringClose(text: string, k: number): number {
  const n = text.length;
  return memoized(memo(text, "rust-str"), k, (i) => {
    if (i >= n) return { done: -1 };
    const c = text.charCodeAt(i);
    if (c === 0x5c) return i + 1 >= n ? { done: -1 } : i + 2;
    if (c === 0x22) return { done: i };
    return i + 1;
  });
}

/** `(?:[^"]|"(?!#{h}))*"#{h}` from `k`: the end, or -1 (the first `"` followed by `h` `#`). */
function rawEnd(text: string, k: number, h: number): number {
  const close = nextOccurrence(text, h === 0 ? '"' : '"' + "#".repeat(h), k);
  return close < 0 ? -1 : close + 1 + h;
}

/** `b?"(?:\\[\s\S]|[^\\"])*"|b?r(#*)"(?:[^"]|"(?!\1))*"\1` (greedy) */
const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    // the starts that need this quote, leftmost first: `br#…"`, `r#…"`, `b"`, `"`
    let r = q - 1;
    while (r >= from && text.charCodeAt(r) === 0x23) r--;
    if (r >= from && text.charCodeAt(r) === 0x72) {
      const end = rawEnd(text, q + 1, q - r - 1);
      if (end >= 0) {
        const s = r - 1 >= from && text.charCodeAt(r - 1) === 0x62 ? r - 1 : r;
        return { index: s, length: end - s };
      }
    }
    const close = stringClose(text, q + 1);
    if (close >= 0) {
      const s = q - 1 >= from && text.charCodeAt(q - 1) === 0x62 ? q - 1 : q;
      return { index: s, length: close + 1 - s };
    }
  }
  return null;
};

/**
 * `(?:\\(?:x[0-7][\da-fA-F]|u\{(?:[\da-fA-F]_*){1,6}\}|.)|[^\\\r\n\t'])'` at `k`: the end, or
 * -1. An escape that isn't complete falls back to `.` (the `x` or `u` alone), which then needs
 * the quote right after it.
 */
function charBodyEnd(text: string, k: number): number {
  const c = at(text, k);
  if (c < 0) return -1;
  if (c === 0x5c) {
    const e = at(text, k + 1);
    if (e < 0 || isLineTerminator(e)) return -1;
    if (e === 0x78) {
      const d = at(text, k + 2);
      if (d >= 0x30 && d <= 0x37 && isHex(at(text, k + 3)) && at(text, k + 4) === 0x27)
        return k + 5;
    } else if (e === 0x75 && at(text, k + 2) === 0x7b) {
      let j = k + 3;
      let groups = 0;
      while (groups < 6 && isHex(at(text, j))) {
        j++;
        while (at(text, j) === 0x5f) j++;
        groups++;
      }
      return groups > 0 && at(text, j) === 0x7d && at(text, j + 1) === 0x27 ? j + 2 : -1;
    }
    return at(text, k + 2) === 0x27 ? k + 3 : -1;
  }
  if (c === 0x0a || c === 0x0d || c === 0x09 || c === 0x27) return -1;
  return at(text, k + 1) === 0x27 ? k + 2 : -1;
}

/** `b?'…'` (greedy) */
const char: Matcher = (text, from) => {
  for (let q = text.indexOf("'", from); q >= 0; q = text.indexOf("'", q + 1)) {
    const end = charBodyEnd(text, q + 1);
    if (end < 0) continue;
    const s = q - 1 >= from && text.charCodeAt(q - 1) === 0x62 ? q - 1 : q;
    return { index: s, length: end - s };
  }
  return null;
};

/**
 * `(?:[^\[\]"]|"(?:\\[\s\S]|[^\\"])*")*\]` from `k`: the position of the `]`, or -1. The loop
 * stops at a `[`, a `]` or a quote that doesn't close, and only a `]` ends a match (nothing
 * given back is a `]`). Memoized like the string body.
 */
function attributeClose(text: string, k: number): number {
  const n = text.length;
  return memoized(memo(text, "rust-attr"), k, (i) => {
    if (i >= n) return { done: -1 };
    const c = text.charCodeAt(i);
    if (c === 0x5d) return { done: i };
    if (c === 0x5b) return { done: -1 };
    if (c === 0x22) {
      const close = stringClose(text, i + 1);
      return close < 0 ? { done: -1 } : close + 1;
    }
    return i + 1;
  });
}

/** `#!?\[…\]` (greedy) */
const attribute: Matcher = (text, from) => {
  for (let h = nextOccurrence(text, "#", from); h >= 0; h = nextOccurrence(text, "#", h + 1)) {
    let k = h + 1;
    if (at(text, k) === 0x21) k++;
    if (at(text, k) !== 0x5b) continue;
    const close = attributeClose(text, k + 1);
    if (close >= 0) return { index: h, length: close + 1 - h };
  }
  return null;
};

// --- closures ---

/**
 * `([=(,:]\s*|\bmove\s*)\|[^|]*\||\|[^|]*\|(?=\s*(?:\{|->))` (greedy, lookbehind): both
 * alternatives give the same token (the pipes and what is between them); the first needs one of
 * `=(,:` or `move` before the opening pipe (only whitespace between), the second a `{` or `->`
 * after the closing one.
 */
const closureParams: Matcher = (text, from) => {
  for (let p = nextOccurrence(text, "|", from); p >= 0;) {
    const close = nextOccurrence(text, "|", p + 1);
    if (close < 0) return null;
    const token = { index: p, length: close + 1 - p };
    // the character before the whitespace before the pipe
    let s = p - 1;
    while (s >= from && isSpace(text.charCodeAt(s))) s--;
    if (s >= from) {
      const c = text.charCodeAt(s);
      if (c === 0x3d || c === 0x28 || c === 0x2c || c === 0x3a) return token;
      if (c === 0x65 && s - 3 >= from && text.startsWith("move", s - 3) && !isWord(at(text, s - 4)))
        return token;
    }
    const k = skipSpace(text, close + 1);
    const c = at(text, k);
    if (c === 0x7b || (c === 0x2d && at(text, k + 1) === 0x3e)) return token;
    p = close;
  }
  return null;
};

/** `^\||\|$` */
const closurePunctuation: Matcher = (text, from) => {
  if (from === 0 && at(text, 0) === 0x7c) return { index: 0, length: 1 };
  const last = text.length - 1;
  return last >= from && text.charCodeAt(last) === 0x7c ? { index: last, length: 1 } : null;
};

// --- names ---

/** `'\w+` */
const lifetime: Matcher = (text, from) => {
  for (let q = text.indexOf("'", from); q >= 0; q = text.indexOf("'", q + 1)) {
    const e = wordEnd(text, q + 1);
    if (e > q + 1) return { index: q, length: e - q };
  }
  return null;
};

/** `(\$\w+:)[a-z]+` (lookbehind) */
const fragmentSpecifier: Matcher = (text, from) => {
  for (let d = text.indexOf("$", from); d >= 0; d = text.indexOf("$", d + 1)) {
    const e = wordEnd(text, d + 1);
    if (e === d + 1 || at(text, e) !== 0x3a) continue;
    let f = e + 1;
    while (isLower(at(text, f))) f++;
    if (f > e + 1) return { index: e + 1, length: f - e - 1 };
  }
  return null;
};

/** `\$\w+` */
const variable: Matcher = (text, from) => {
  for (let d = text.indexOf("$", from); d >= 0; d = text.indexOf("$", d + 1)) {
    const e = wordEnd(text, d + 1);
    if (e > d + 1) return { index: d, length: e - d };
  }
  return null;
};

/**
 * `(\b(?:w1|w2|…)\s+)` + what `rest(text, at)` matches (its end, or -1), lookbehind: the token
 * is what follows the keyword and its whitespace. `spaces`: `\s+` (else `\s*`).
 */
function afterKeyword(
  list: readonly string[],
  spaces: boolean,
  rest: (text: string, at: number) => number,
): Matcher {
  return (text, from) =>
    atWordStarts(text, from, (i) => {
      for (const w of list) {
        if (!text.startsWith(w, i)) continue;
        const k = skipSpace(text, i + w.length);
        if (spaces && k === i + w.length) continue;
        const end = rest(text, k);
        if (end >= 0) return { index: k, length: end - k };
      }
      return null;
    });
}

/** `\w+` at `k`: the end, or -1. */
const wordAt = (text: string, k: number) => {
  const e = wordEnd(text, k);
  return e > k ? e : -1;
};

/** `[a-z][a-z_\d]*` at `k`: the end, or -1. */
function lowerNameEnd(text: string, k: number): number {
  if (!isLower(at(text, k))) return -1;
  k++;
  while (k < text.length && isLowerName(text.charCodeAt(k))) k++;
  return k;
}

/**
 * `::\s*[a-z][a-z_\d]*\b(?:\s*::(?:\s*[a-z][a-z_\d]*\s*::)*)?` at `k`: the end, or -1. The name's
 * run can't give back to a `\b` (all word characters), the optional group takes what it can.
 */
function modulePathEnd(text: string, k: number): number {
  if (!text.startsWith("::", k)) return -1;
  let e = lowerNameEnd(text, skipSpace(text, k + 2));
  if (e < 0 || isWord(at(text, e))) return -1;
  const r = skipSpace(text, e);
  if (!text.startsWith("::", r)) return e;
  e = r + 2;
  for (;;) {
    const name = lowerNameEnd(text, skipSpace(text, e));
    if (name < 0) return e;
    const c = skipSpace(text, name);
    if (!text.startsWith("::", c)) return e;
    e = c + 2;
  }
}

/**
 * `(?:\b[a-z][a-z_\d]*\s*::\s*)*\b[a-z][a-z_\d]*\s*::(?!\s*<)` at `i` (a word start): the end, or
 * -1. The loop takes every segment it can, gives back the last for the final one, and if a `<`
 * follows that, one more (after which a name follows, not a `<`).
 */
function namespaceEnd(text: string, i: number): number {
  let last = -1;
  let before = -1;
  let p = i;
  for (;;) {
    const name = lowerNameEnd(text, p);
    if (name < 0) break;
    const c = skipSpace(text, name);
    if (!text.startsWith("::", c)) break;
    before = last;
    last = c + 2;
    p = skipSpace(text, last);
  }
  if (last < 0) return -1;
  return at(text, skipSpace(text, last)) === 0x3c ? before : last;
}

const namespace: Matcher = (text, from) =>
  atWordStarts(text, from, (i) => {
    const end = namespaceEnd(text, i);
    return end >= 0 ? { index: i, length: end - i } : null;
  });

/** `\b[a-z_]\w*(?=\s*(?:::\s*<|\())` */
const fn: Matcher = (text, from) =>
  atWordStarts(text, from, (i) => {
    const c = text.charCodeAt(i);
    if (!isLower(c) && c !== 0x5f) return null;
    const e = wordEnd(text, i + 1);
    const k = skipSpace(text, e);
    const d = at(text, k);
    if (d === 0x28 || (text.startsWith("::", k) && at(text, skipSpace(text, k + 2)) === 0x3c))
      return { index: i, length: e - i };
    return null;
  });

/** `\b\w+!` */
const macro: Matcher = (text, from) =>
  atWordStarts(text, from, (i) => {
    const e = wordEnd(text, i);
    return at(text, e) === 0x21 ? { index: i, length: e + 1 - i } : null;
  });

/** `\b[A-Z_][A-Z_\d]+\b` */
const constant: Matcher = (text, from) =>
  atWordStarts(text, from, (i) => {
    const c = text.charCodeAt(i);
    if (!isUpper(c) && c !== 0x5f) return null;
    let e = i + 1;
    for (;;) {
      const d = at(text, e);
      if (isUpper(d) || isDigit(d) || d === 0x5f) e++;
      else break;
    }
    return e > i + 1 && !isWord(at(text, e)) ? { index: i, length: e - i } : null;
  });

/** `\b[A-Z]\w*\b` */
const className: Matcher = (text, from) =>
  atWordStarts(text, from, (i) =>
    isUpper(text.charCodeAt(i)) ? { index: i, length: wordEnd(text, i) - i } : null,
  );

// --- numbers ---

/**
 * The ends of `c(?:_?c)*` from `k` (each iteration's end), ascending: the regex tries them
 * longest first. Empty if `c` doesn't hold at `k`.
 */
function runEnds(text: string, k: number, c: (x: number) => boolean): number[] {
  const ends: number[] = [];
  if (!c(at(text, k))) return ends;
  k++;
  ends.push(k);
  for (;;) {
    if (c(at(text, k))) k++;
    else if (at(text, k) === 0x5f && c(at(text, k + 1))) k += 2;
    else return ends;
    ends.push(k);
  }
}

/** `\b` after a word character: no word character at `e`. */
const endsWord = (text: string, e: number) => !isWord(at(text, e));

const INT_SUFFIXES = ["8", "16", "32", "64", "size"];

/**
 * `(?:_?(?:f32|f64|[iu](?:8|16|32|64|size)?))?\b` at `p` (after a digit): the end, or -1. Each
 * choice in the regex's order, the first one followed by a `\b`.
 */
function suffixEnd(text: string, p: number): number {
  // `_?` takes a `_` (without it, the letter would have to be at the `_`)
  const q = at(text, p) === 0x5f ? p + 1 : p;
  if ((text.startsWith("f32", q) || text.startsWith("f64", q)) && endsWord(text, q + 3))
    return q + 3;
  const c = at(text, q);
  if (c === 0x69 || c === 0x75) {
    for (const s of INT_SUFFIXES)
      if (text.startsWith(s, q + 1) && endsWord(text, q + 1 + s.length)) return q + 1 + s.length;
    if (endsWord(text, q + 1)) return q + 1;
  }
  // no suffix
  return endsWord(text, p) ? p : -1;
}

/** `c(?:_?c)*` then the suffix: the longest run that works. */
function runThenSuffix(text: string, k: number, c: (x: number) => boolean): number {
  const ends = runEnds(text, k, c);
  for (let j = ends.length - 1; j >= 0; j--) {
    const e = suffixEnd(text, ends[j]!);
    if (e >= 0) return e;
  }
  return -1;
}

/** `\d(?:_?\d)*(?:[Ee][+-]?\d+)?` then the suffix, at `k`. */
function fractionThenSuffix(text: string, k: number): number {
  const ends = runEnds(text, k, isDigit);
  for (let j = ends.length - 1; j >= 0; j--) {
    const e = ends[j]!;
    const x = at(text, e);
    if (x === 0x45 || x === 0x65) {
      let d = e + 1;
      const sign = at(text, d);
      if (sign === 0x2b || sign === 0x2d) d++;
      let f = d;
      while (isDigit(at(text, f))) f++;
      // `\d+` longest first
      for (; f > d; f--) {
        const end = suffixEnd(text, f);
        if (end >= 0) return end;
      }
    }
    const end = suffixEnd(text, e);
    if (end >= 0) return end;
  }
  return -1;
}

const isOctal = (c: number) => c >= 0x30 && c <= 0x37;
const isBinary = (c: number) => c === 0x30 || c === 0x31;

/** The number regex at `i` (where `\b` holds): the end, or -1. */
function numberEnd(text: string, i: number): number {
  if (at(text, i) === 0x30) {
    const x = at(text, i + 1);
    const based =
      x === 0x78
        ? runThenSuffix(text, i + 2, isHex)
        : x === 0x6f
          ? runThenSuffix(text, i + 2, isOctal)
          : x === 0x62
            ? runThenSuffix(text, i + 2, isBinary)
            : -1;
    if (based >= 0) return based;
  }
  // `(?:(?:\d(?:_?\d)*)?\.)?`: with the integer part, without it, then without the group
  const ints = runEnds(text, i, isDigit);
  for (let j = ints.length - 1; j >= 0; j--) {
    const e = ints[j]!;
    if (at(text, e) === 0x2e) {
      const end = fractionThenSuffix(text, e + 1);
      if (end >= 0) return end;
    }
  }
  if (at(text, i) === 0x2e) {
    const end = fractionThenSuffix(text, i + 1);
    if (end >= 0) return end;
  }
  return fractionThenSuffix(text, i);
}

const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (isWord(c)) {
      if (isDigit(c) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
        const end = numberEnd(text, i);
        if (end >= 0) return { index: i, length: end - i };
      }
      // no `\b` inside the word
      i = wordEnd(text, i + 1) - 1;
      continue;
    }
    // a `.` after a word character (`\b`), then a digit
    if (c === 0x2e && isWord(at(text, i - 1)) && isDigit(at(text, i + 1))) {
      const end = numberEnd(text, i);
      if (end >= 0) return { index: i, length: end - i };
    }
  }
  return null;
};

// --- punctuation and operators ---

/** `->|\.\.=|\.{1,3}|::|[{}[\];(),:]` at `s`: the length, or 0. */
function punctuationLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  switch (c) {
    case 0x2d: // -
      return at(text, s + 1) === 0x3e ? 2 : 0;
    case 0x2e: {
      // .
      if (at(text, s + 1) !== 0x2e) return 1;
      if (at(text, s + 2) === 0x3d) return 3;
      return at(text, s + 2) === 0x2e ? 3 : 2;
    }
    case 0x3a: // :
      return at(text, s + 1) === 0x3a ? 2 : 1;
    case 0x7b:
    case 0x7d:
    case 0x5b:
    case 0x5d:
    case 0x3b:
    case 0x28:
    case 0x29:
    case 0x2c:
      return 1;
    default:
      return 0;
  }
}

/** `[-+*\/%!^]=?|=[=>]?|&[&=]?|\|[|=]?|<<?=?|>>?=?|[@?]` at `s`: the length, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  switch (c) {
    case 0x2d: // -
    case 0x2b: // +
    case 0x2a: // *
    case 0x2f: // /
    case 0x25: // %
    case 0x21: // !
    case 0x5e: // ^
      return n === 0x3d ? 2 : 1;
    case 0x3d: // =
      return n === 0x3d || n === 0x3e ? 2 : 1;
    case 0x26: // &
      return n === 0x26 || n === 0x3d ? 2 : 1;
    case 0x7c: // |
      return n === 0x7c || n === 0x3d ? 2 : 1;
    case 0x3c: // <
    case 0x3e: {
      // > (and <): doubled, then `=`
      const k = n === c ? s + 2 : s + 1;
      return (at(text, k) === 0x3d ? k + 1 : k) - s;
    }
    case 0x40: // @
    case 0x3f: // ?
      return 1;
    default:
      return 0;
  }
}

function byLength(length: (text: string, s: number) => number): Matcher {
  return (text, from) => {
    for (let s = from; s < text.length; s++) {
      const l = length(text, s);
      if (l) return { index: s, length: l };
    }
    return null;
  };
}

const KEYWORDS = [
  "Self",
  "abstract",
  "as",
  "async",
  "await",
  "become",
  "box",
  "break",
  "const",
  "continue",
  "crate",
  "do",
  "dyn",
  "else",
  "enum",
  "extern",
  "final",
  "fn",
  "for",
  "if",
  "impl",
  "in",
  "let",
  "loop",
  "macro",
  "match",
  "mod",
  "move",
  "mut",
  "override",
  "priv",
  "pub",
  "ref",
  "return",
  "self",
  "static",
  "struct",
  "super",
  "trait",
  "try",
  "type",
  "typeof",
  "union",
  "unsafe",
  "unsized",
  "use",
  "virtual",
  "where",
  "while",
  "yield",
];

// `bool|char|f(?:32|64)|[ui](?:8|16|32|64|128|size)|str`, spelled out in the regex's order
const PRIMITIVES = [
  "bool",
  "char",
  "f32",
  "f64",
  ...["u", "i"].flatMap((p) => ["8", "16", "32", "64", "128", "size"].map((s) => p + s)),
  "str",
];

const stringPattern: Pattern = { match: string, greedy: true };

const closureInside: Grammar = {
  "closure-punctuation": { match: closurePunctuation, alias: "punctuation" },
};

const pathPunctuation: Grammar = { punctuation: { match: literal("::") } };

export const rust: Grammar = {
  comment: [
    { match: blockComment, greedy: true },
    { match: lineComment, greedy: true },
  ],
  string: stringPattern,
  char: { match: char, greedy: true },
  attribute: {
    match: attribute,
    greedy: true,
    alias: "attr-name",
    inside: { string: stringPattern },
  },
  "closure-params": { match: closureParams, greedy: true, inside: closureInside },
  "lifetime-annotation": { match: lifetime, alias: "symbol" },
  "fragment-specifier": { match: fragmentSpecifier, alias: "punctuation" },
  variable: { match: variable },
  "function-definition": { match: afterKeyword(["fn"], true, wordAt), alias: "function" },
  "type-definition": {
    match: afterKeyword(["enum", "struct", "trait", "type", "union"], true, wordAt),
    alias: "class-name",
  },
  "module-declaration": [
    { match: afterKeyword(["crate", "mod"], true, lowerNameEnd), alias: "namespace" },
    {
      match: afterKeyword(["crate", "self", "super"], false, modulePathEnd),
      alias: "namespace",
      inside: pathPunctuation,
    },
  ],
  keyword: [{ match: words(KEYWORDS) }, { match: words(PRIMITIVES) }],
  function: { match: fn },
  macro: { match: macro, alias: "property" },
  constant: { match: constant },
  "class-name": { match: className },
  namespace: { match: namespace, inside: { punctuation: { match: literal("::") } } },
  number: { match: number },
  boolean: { match: words(["false", "true"]) },
  punctuation: { match: byLength(punctuationLength) },
  operator: { match: byLength(operatorLength) },
};

// a closure's parameters are Rust again
closureInside.rest = rust;

export const definition: LanguageDefinition = { prism: "rust", grammar: rust };
