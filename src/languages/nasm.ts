// NASM as Obsidian has it: prism-nasm.js (no component modifies it, no hook). Token types in
// Obsidian's order. No pattern is greedy, so each runs once over the text between the tokens
// found before it (no rematches).
import {
  at,
  isBoundary,
  isDigit,
  isLineStart,
  isLineTerminator,
  isSpace,
  isWord,
  skipSpace,
} from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const SEMICOLON = 0x3b;
const CR = 0x0d;
const LF = 0x0a;

/** ASCII lower case of `c` (the `i` flag without `u` folds ASCII only). */
const lower = (c: number) => (c >= 0x41 && c <= 0x5a ? c + 0x20 : c);

/** Whether `text` has `word` (lower case ASCII) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

/**
 * `(^\s*)` (`m` flag, lookbehind) before `k`, a character that isn't whitespace: whitespace only
 * between `k` and a line start at `from` or later. Every line start inside that whitespace gives
 * the same match (the greedy `\s*` reaches `k` from each).
 */
function indented(text: string, k: number, from: number): boolean {
  for (let j = k; j >= from; j--) {
    if (isLineStart(text, j)) return true;
    if (j === from || !isSpace(text.charCodeAt(j - 1))) return false;
  }
  return false;
}

// ------------------------------------------------------------------------------------- comment

/** `;.*$` (`m`): a `;` to the end of its line. */
const comment: Matcher = (text, from) => {
  const s = text.indexOf(";", from);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s) - s };
};

// -------------------------------------------------------------------------------------- string

const QUOTE_MEMOS: Record<number, string> = {
  0x22: "nasm-string-double",
  0x27: "nasm-string-single",
  0x60: "nasm-string-backtick",
};

/**
 * `(["'`])(?:\\.|(?!\1)[^\\\r\n])*\1` at the quote `q`: the end, or -1. The units start with
 * different characters (a backslash or not), and none is the quote, so giving units back can't
 * put a quote next: the first unescaped quote of the kind closes it. A CR or LF fails it (U+2028
 * and U+2029 don't), as does a backslash before a line terminator (all four: `.`) or the end.
 * Memoized per quote kind on the text this fragment is part of: Prism cuts a new fragment after
 * each match, and a failing scan can pass over the matches after it.
 */
function quotedEnd(text: string, q: number): number {
  const quote = text.charCodeAt(q);
  // a short string (all of them in ordinary code) ends within a few units: scanned in place
  for (let k = q + 1, n = 0; n < SHORT_SCAN; n++) {
    if (k >= text.length) return -1;
    const c = text.charCodeAt(k);
    if (c === quote) return k + 1;
    if (c === BACKSLASH) {
      if (k + 1 >= text.length || isLineTerminator(text.charCodeAt(k + 1))) return -1;
      k += 2;
    } else if (c === LF || c === CR) return -1;
    else k++;
  }
  const [root, offset] = located(text);
  const e = memoized(memo(root, QUOTE_MEMOS[quote]!), q + 1 + offset, (k) => {
    if (k >= root.length) return { done: -1 };
    const c = root.charCodeAt(k);
    if (c === quote) return { done: k + 1 };
    if (c === BACKSLASH) {
      if (k + 1 >= root.length || isLineTerminator(root.charCodeAt(k + 1))) return { done: -1 };
      return k + 2;
    }
    return c === LF || c === CR ? { done: -1 } : k + 1;
  });
  return e >= 0 && e <= offset + text.length ? e - offset : -1;
}

/** Units scanned in place before the scan goes to the memoized one. */
const SHORT_SCAN = 32;

const isQuote = (c: number) => c === 0x22 || c === 0x27 || c === 0x60;

const string: Matcher = (text, from) => {
  for (let q = from; q < text.length; q++) {
    if (!isQuote(text.charCodeAt(q))) continue;
    const end = quotedEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

// --------------------------------------------------------------------------------------- label

/** `[A-Za-z._?$]` */
const isLabelStart = (c: number) =>
  (c >= 0x61 && c <= 0x7a) ||
  (c >= 0x41 && c <= 0x5a) ||
  c === 0x2e ||
  c === 0x5f ||
  c === 0x3f ||
  c === 0x24;
/** `[\w.?$@~#]` */
const isLabelPart = (c: number) =>
  isWord(c) || c === 0x2e || c === 0x3f || c === 0x24 || c === 0x40 || c === 0x7e || c === 0x23;

/**
 * `(^\s*)[A-Za-z._?$][\w.?$@~#]*:` (`m`). Neither whitespace nor `:` is a name character, so a
 * match ends at a `:` and its name is the whole run of name characters before it: the colons in
 * order give the matches in order.
 */
const label: Matcher = (text, from) => {
  for (let c = nextOccurrence(text, ":", from); c >= 0; c = nextOccurrence(text, ":", c + 1)) {
    let k = c;
    // (a run that goes on before `from` fails `indented`: no line start after a name character)
    while (k > from && isLabelPart(text.charCodeAt(k - 1))) k--;
    if (k < c && isLabelStart(text.charCodeAt(k)) && indented(text, k, from))
      return { index: k, length: c + 1 - k };
  }
  return null;
};

// ------------------------------------------------------------------------------------- keyword

/** `\[?BITS (?:16|32|64)\]?` */
const bits: Matcher = (text, from) => {
  for (
    let s = nextOccurrence(text, "BITS ", from);
    s >= 0;
    s = nextOccurrence(text, "BITS ", s + 1)
  ) {
    const d = s + 5;
    const n = text.slice(d, d + 2);
    if (n !== "16" && n !== "32" && n !== "64") continue;
    const start = s > from && text.charCodeAt(s - 1) === 0x5b ? s - 1 : s;
    const end = at(text, d + 2) === 0x5d ? d + 3 : d + 2;
    return { index: start, length: end - start };
  }
  return null;
};

/** `[a-z.]` (`i`) */
const isSectionName = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x2e;

/**
 * `(^\s*)section\s*[a-z.]+:?` (`i`, `m`): `\s*` giving whitespace back leaves no name character
 * next, and `:?` always holds, so each part is taken whole. Line by line: every line start inside
 * the leading whitespace reaches the same first character `k`, so after a failure the search goes
 * on at the first line end after `k`.
 */
const section: Matcher = (text, from) => {
  let l = from;
  if (!isLineStart(text, l)) {
    l = nextLineEnd(text, l) + 1;
  }
  while (l <= text.length) {
    const k = skipSpace(text, l);
    if (startsWithI(text, "section", k)) {
      let i = skipSpace(text, k + 7);
      if (i < text.length && isSectionName(text.charCodeAt(i))) {
        while (i < text.length && isSectionName(text.charCodeAt(i))) i++;
        return { index: k, length: (at(text, i) === 0x3a ? i + 1 : i) - k };
      }
    }
    l = nextLineEnd(text, k) + 1;
  }
  return null;
};

/** `(?:extern|global)[^;\r\n]*` (`i`): no word boundary, the rest of the line up to a `;`. */
const externGlobal: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    // `| 0x20` maps only `E` to `e` and `G` to `g` among the code units that could become them
    const c = text.charCodeAt(s) | 0x20;
    if (!(
      (c === 0x65 && startsWithI(text, "extern", s)) ||
      (c === 0x67 && startsWithI(text, "global", s))
    ))
      continue;
    let i = s + 6;
    for (; i < text.length; i++) {
      const d = text.charCodeAt(i);
      if (d === SEMICOLON || d === CR || d === LF) break;
    }
    return { index: s, length: i - s };
  }
  return null;
};

/** `(?:CPU|DEFAULT|FLOAT).*$` (`m`) */
const directive: Matcher = (text, from) => {
  // the first of the three words, each found by lookup (a word that doesn't occur costs one scan
  // per text, not one per fragment)
  let s = -1;
  for (const w of DIRECTIVES) {
    const i = nextOccurrence(text, w, from);
    if (i >= 0 && (s < 0 || i < s)) s = i;
  }
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s) - s };
};
const DIRECTIVES = ["CPU", "DEFAULT", "FLOAT"];

// ------------------------------------------------------------------------------------ register

const isDigitAt = (text: string, i: number) => isDigit(text.charCodeAt(i));
/** Lower-case ASCII code unit at `i` (inside the word). */
const lc = (text: string, i: number) => lower(text.charCodeAt(i));
/** A set of lower-case ASCII letters, as bits. */
function letters(set: string): number {
  let m = 0;
  for (let k = 0; k < set.length; k++) m |= 1 << (set.charCodeAt(k) - 0x61);
  return m;
}
/** Whether the lower-case code unit `c` is one of the letters `set` (from {@link letters}). */
const oneOfChars = (c: number, set: number) =>
  c >= 0x61 && c <= 0x7a && ((set >> (c - 0x61)) & 1) === 1;
const ABCD = letters("abcd");
const BWD = letters("bwd");
const BY = letters("by");
const CDEFGS = letters("cdefgs");
const CDT = letters("cdt");
const DT = letters("dt");
const E = letters("e");
const HX = letters("hx");
const OQ = letters("oq");
const P = letters("p");
const XYZ = letters("xyz");

/** `[er]?(?:…)` tails: `[abcd]x` or `bp|di|si|sp` at `i` (2 characters). */
function pairAt(text: string, i: number): boolean {
  const a = lc(text, i);
  const b = lc(text, i + 1);
  return (
    (oneOfChars(a, ABCD) && b === 0x78) ||
    (a === 0x62 && b === 0x70) ||
    (a === 0x64 && b === 0x69) ||
    (a === 0x73 && (b === 0x69 || b === 0x70))
  );
}

/**
 * Whether the word `s..e` is a register. Every alternative is word characters only, so with `\b`
 * on both sides a match is a whole word: the word against each alternative (`i`).
 */
function isRegister(text: string, s: number, e: number): boolean {
  const n = e - s;
  if (n < 2 || n > 5) return false;
  const c0 = lc(text, s);
  const c1 = lc(text, s + 1);
  // st\d
  if (n === 3 && c0 === 0x73 && c1 === 0x74 && isDigitAt(text, s + 2)) return true;
  // [xyz]mm\d\d?
  if (
    (n === 4 || n === 5) &&
    oneOfChars(c0, XYZ) &&
    c1 === 0x6d &&
    lc(text, s + 2) === 0x6d &&
    isDigitAt(text, s + 3) &&
    (n === 4 || isDigitAt(text, s + 4))
  )
    return true;
  // [cdt]r\d
  if (n === 3 && oneOfChars(c0, CDT) && c1 === 0x72 && isDigitAt(text, s + 2)) return true;
  // r\d\d?[bwd]?
  if (c0 === 0x72 && n <= 4 && isDigitAt(text, s + 1)) {
    let i = s + 2;
    if (i < e && isDigitAt(text, i)) i++;
    if (i < e && oneOfChars(lc(text, i), BWD)) i++;
    if (i === e) return true;
  }
  // [er]?[abcd]x, [er]?(?:bp|di|si|sp)
  if (n === 2 && pairAt(text, s)) return true;
  if (n === 3 && (c0 === 0x65 || c0 === 0x72) && pairAt(text, s + 1)) return true;
  // [abcd][hl]
  if (n === 2 && oneOfChars(c0, ABCD) && (c1 === 0x68 || c1 === 0x6c)) return true;
  // [cdefgs]s
  if (n === 2 && oneOfChars(c0, CDEFGS) && c1 === 0x73) return true;
  return false;
}

/** `\\w` for ASCII. */
const WORD = new Uint8Array(128);
for (let c = 0; c < 128; c++) WORD[c] = isWord(c) ? 1 : 0;

const register: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c >= 128 || !WORD[c]) continue;
    let e = s + 1;
    for (; e < n; e++) {
      const d = text.charCodeAt(e);
      if (d >= 128 || !WORD[d]) break;
    }
    // a word that starts before `from` has no `\b` at `s`
    if (!isWord(at(text, s - 1)) && isRegister(text, s, e)) return { index: s, length: e - s };
    s = e;
  }
  return null;
};

// -------------------------------------------------------------------------------------- number

/** `[\da-f]` (`i`) */
const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);
const isOctal = (c: number) => c >= 0x30 && c <= 0x37;
const isBinary = (c: number) => c === 0x30 || c === 0x31;

/** The end of a run of `ok` characters from `i`. */
function run(text: string, i: number, ok: (c: number) => boolean): number {
  while (i < text.length && ok(text.charCodeAt(i))) i++;
  return i;
}

/** Whether `text` has one of the ASCII letters `set` (lower case) at `i`, ignoring case. */
const letterAt = (text: string, i: number, set: number) =>
  i < text.length && oneOfChars(lower(text.charCodeAt(i)), set);

/**
 * `p[+-]?\d+` at `i`: the end, or -1. A shorter `\d+` leaves a digit next, which no `\b` accepts,
 * so only the longest counts (everywhere below, likewise for every run).
 */
function binaryExponent(text: string, i: number): number {
  if (!letterAt(text, i, P)) return -1;
  let k = i + 1;
  const c = at(text, k);
  if (c === 0x2b || c === 0x2d) k++;
  const e = run(text, k, isDigit);
  return e > k ? e : -1;
}

/** `(?:p[+-]?\d+)?\b` after `i`: the end, or -1. */
function withBinaryExponent(text: string, i: number): number {
  const p = binaryExponent(text, i);
  if (p >= 0 && isBoundary(text, p)) return p;
  return isBoundary(text, i) ? i : -1;
}

/** `0[hx](?:\.[\da-f]+|[\da-f]+(?:\.[\da-f]+)?)(?:p[+-]?\d+)?\b` at `s`. */
function hexPrefixed(text: string, s: number): number {
  if (text.charCodeAt(s) !== 0x30 || !letterAt(text, s + 1, HX)) return -1;
  const p = s + 2;
  if (at(text, p) === 0x2e) {
    const e = run(text, p + 1, isHex);
    return e > p + 1 ? withBinaryExponent(text, e) : -1;
  }
  const e = run(text, p, isHex);
  if (e === p) return -1;
  if (at(text, e) === 0x2e) {
    const f = run(text, e + 1, isHex);
    if (f > e + 1) {
      const end = withBinaryExponent(text, f);
      if (end >= 0) return end;
    }
  }
  return withBinaryExponent(text, e);
}

/** `\b` at `e`, or -1. */
const bounded = (text: string, e: number) => (e >= 0 && isBoundary(text, e) ? e : -1);

/** `(?:\.?e[+-]?\d+)?[dt]?\b` after `m`: the end, or -1. */
function decimalTail(text: string, m: number): number {
  let k = m;
  if (at(text, k) === 0x2e) k++;
  if (letterAt(text, k, E)) {
    k++;
    const c = at(text, k);
    if (c === 0x2b || c === 0x2d) k++;
    const x = run(text, k, isDigit);
    if (x > k) {
      if (letterAt(text, x, DT) && isBoundary(text, x + 1)) return x + 1;
      if (isBoundary(text, x)) return x;
    }
  }
  if (letterAt(text, m, DT) && isBoundary(text, m + 1)) return m + 1;
  return bounded(text, m);
}

/** The number's alternatives at a start `s` (after its `\b` or `(?=\$)`), in order: the end, or -1. */
function numberAt(text: string, s: number): number {
  const c = text.charCodeAt(s);
  if (c === 0x24) {
    // \$\d[\da-f]*
    if (!isDigitAt(text, s + 1)) return -1;
    return bounded(text, run(text, s + 2, isHex));
  }
  if (c === 0x2e) {
    // \.\d+ (the decimal alternative's second form)
    const m = run(text, s + 1, isDigit);
    return m > s + 1 ? decimalTail(text, m) : -1;
  }
  if (!isDigit(c)) return -1;
  let e = hexPrefixed(text, s);
  if (e >= 0) return e;
  // \d[\da-f]+[hx]: no hex digit is `h` or `x`, so only after the whole run
  const h = run(text, s + 1, isHex);
  if (h > s + 1 && letterAt(text, h, HX) && isBoundary(text, h + 1)) return h + 1;
  // 0[oq][0-7]+
  if (c === 0x30 && letterAt(text, s + 1, OQ)) {
    const o = run(text, s + 2, isOctal);
    if (o > s + 2 && isBoundary(text, o)) return o;
  }
  // [0-7]+[oq]
  const o = run(text, s, isOctal);
  if (o > s && letterAt(text, o, OQ) && isBoundary(text, o + 1)) return o + 1;
  // 0[by][01]+
  if (c === 0x30 && letterAt(text, s + 1, BY)) {
    const b = run(text, s + 2, isBinary);
    if (b > s + 2 && isBoundary(text, b)) return b;
  }
  // [01]+[by]
  const b = run(text, s, isBinary);
  if (b > s && letterAt(text, b, BY) && isBoundary(text, b + 1)) return b + 1;
  // 0[dt]\d+
  if (c === 0x30 && letterAt(text, s + 1, DT)) {
    const d = run(text, s + 2, isDigit);
    if (d > s + 2 && isBoundary(text, d)) return d;
  }
  // \d+(?:\.\d+)?, then the tail
  const m = run(text, s, isDigit);
  if (at(text, m) === 0x2e) {
    const f = run(text, m + 1, isDigit);
    if (f > m + 1) {
      e = decimalTail(text, f);
      if (e >= 0) return e;
    }
  }
  return decimalTail(text, m);
}

/**
 * `(?:\b|(?=\$))(?:…)\b` (`i`): a start is a `$`, a digit after a non-word character, or a `.`
 * after a word character (the only starts any alternative accepts).
 */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    let start: boolean;
    if (c === 0x24) start = true;
    else if (isDigit(c)) start = !isWord(at(text, s - 1));
    else if (c === 0x2e) start = isWord(at(text, s - 1));
    else continue;
    if (!start) continue;
    const e = numberAt(text, s);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

// ------------------------------------------------------------------------------------- grammar

export const nasm: Grammar = {
  comment: { match: comment },
  string: { match: string },
  label: { match: label, alias: "function" },
  keyword: [{ match: bits }, { match: section }, { match: externGlobal }, { match: directive }],
  register: { match: register, alias: "variable" },
  number: { match: number },
  operator: { match: oneOf("[]*+-/%<>=&|$!") },
};

export const definition: LanguageDefinition = { prism: "nasm", grammar: nasm };
