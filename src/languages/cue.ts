// CUE as Obsidian has it: prism-cue.js (no other component changes it, no hook). Token types in
// Obsidian's order. `comment` and `string-literal` are greedy; a string's `interpolation`
// (`\(…)`, `\#(…)` in a `#"…"#` string) holds CUE again.
import { at, isDigit, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const DQUOTE = 0x22; // "
const QUOTE = 0x27; // '
const HASH = 0x23; // #
const BACKSLASH = 0x5c;
const OPEN = 0x28; // (
const CLOSE = 0x29; // )
const CR = 0x0d;
const LF = 0x0a;
const DOLLAR = 0x24;
const DOT = 0x2e;
const UNDERSCORE = 0x5f;

const isQuote = (c: number) => c === DQUOTE || c === QUOTE;

/** `[\w$]` */
function isWordOrDollar(c: number): boolean {
  return c === DOLLAR || isWord(c);
}

/** Whether `text` has `h` `#` at `k`. */
function hashesAt(text: string, k: number, h: number): boolean {
  if (k + h > text.length) return false;
  for (let i = 0; i < h; i++) if (text.charCodeAt(k + i) !== HASH) return false;
  return true;
}

// -------------------------------------------------------------------------------------- comment

/** `\/\/.*` (greedy) */
const comment: Matcher = (text, from) => {
  const s = nextOccurrence(text, "//", from);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 2) - s };
};

// -------------------------------------------------------------------------------- string-literal

/**
 * The escape `\\(?:(?!\2)|\2(?:[^()\r\n]|\([^()]*\)))` at `k` (a `\`), with `h` hashes: where
 * the string's loop continues after it, or -1 (no escape there: the loop stops at the `\`, and
 * the string can't close there). Its alternatives exclude each other: with hashes, a `\` not
 * followed by all of them is an escape of its own; otherwise the hashes and one character that
 * isn't `(`, `)`, `\r` or `\n`, or a `(` and everything up to the first `)` (no `(` before it,
 * line breaks fine).
 */
function escapeEnd(text: string, k: number, h: number): number {
  if (h > 0 && !hashesAt(text, k + 1, h)) return k + 1;
  const j = k + 1 + h;
  if (j >= text.length) return -1;
  const c = text.charCodeAt(j);
  if (c === OPEN) {
    const close = nextOccurrence(text, ")", j + 1);
    if (close < 0) return -1;
    const open = nextOccurrence(text, "(", j + 1);
    return open >= 0 && open < close ? -1 : close + 1;
  }
  return c === CLOSE || c === CR || c === LF ? -1 : j + 1;
}

/**
 * The body and close of a string at `k` (after its opening quotes), quote `q`, `h` hashes:
 * the end of the match (after the closing hashes), or -1.
 *
 * Triple: `(?:[^\\Q]|Q(?!QQ\2)|ESC)*QQQ(?!["'])\2`. Single: `(?:[^\\\r\nQ]|Q(?!\2)|ESC)*Q(?!["'])\2`.
 * At each position at most one of the loop's units applies, so the loop runs to where none does:
 * a `QQQ` + hashes (a `Q` + hashes) closes there, unless no hashes are wanted and a quote follows
 * (`"""a""""` and `"a""` fail: the loop can't take those quotes, and giving units back reaches
 * no other close). A `\` that is no escape, a line break in a single-quoted string, or the end
 * fail the string. No choices: memoized per quote kind and number of hashes.
 */
function bodyEnd(text: string, k: number, q: number, triple: boolean, h: number): number {
  const n = text.length;
  return memoized(memo(text, `cue-${q}-${triple ? 3 : 1}-${h}`), k, (i) => {
    if (i >= n) return { done: -1 };
    const c = text.charCodeAt(i);
    if (c === BACKSLASH) {
      const e = escapeEnd(text, i, h);
      return e < 0 ? { done: -1 } : e;
    }
    if (c === q) {
      if (triple) {
        if (at(text, i + 1) !== q || at(text, i + 2) !== q || !hashesAt(text, i + 3, h))
          return i + 1;
        if (h === 0 && isQuote(at(text, i + 3))) return { done: -1 };
        return { done: i + 3 + h };
      }
      if (h > 0) return hashesAt(text, i + 1, h) ? { done: i + 1 + h } : i + 1;
      return isQuote(at(text, i + 1)) ? { done: -1 } : { done: i + 1 };
    }
    if (!triple && (c === CR || c === LF)) return { done: -1 };
    // to the next character that matters
    for (i++; i < n; i++) {
      const d = text.charCodeAt(i);
      if (d === BACKSLASH || d === q || (!triple && (d === CR || d === LF))) break;
    }
    return i;
  });
}

/**
 * `(^|[^#"'\\])(#*)(?:"""…"""|'''…'''|"…"|'…')(?!["'])\2` (greedy, lookbehind). The hashes are
 * the whole run of `#` before the quote (the lookbehind character can't be one), and the
 * character before them must be no quote or `\` (and at `from` or later), or they start the
 * text. A quote tripled tries the triple form first, then the single one.
 */
const stringLiteral: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "'", from);
  while (dq >= 0 || sq >= 0) {
    let p: number;
    if (dq >= 0 && (sq < 0 || dq < sq)) {
      p = dq;
      dq = nextOccurrence(text, '"', dq + 1);
    } else {
      p = sq;
      sq = nextOccurrence(text, "'", sq + 1);
    }
    let s = p;
    while (s > 0 && text.charCodeAt(s - 1) === HASH) s--;
    if (s === 0) {
      if (from !== 0) continue;
    } else {
      if (s - 1 < from) continue;
      const c = text.charCodeAt(s - 1);
      if (isQuote(c) || c === BACKSLASH) continue;
    }
    const q = text.charCodeAt(p);
    const h = p - s;
    if (at(text, p + 1) === q && at(text, p + 2) === q) {
      const end = bodyEnd(text, p + 3, q, true, h);
      if (end >= 0) return { index: s, length: end - s };
    }
    const end = bodyEnd(text, p + 1, q, false, h);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/**
 * `(?=[\s\S]*["'](#*)$)`: the number of hashes at the end of `text` after a quote, and the
 * quote's position (the lookahead holds up to it), or null (it holds nowhere).
 */
function closingHashes(text: string): [hashes: number, quote: number] | null {
  let t = text.length;
  while (t > 0 && text.charCodeAt(t - 1) === HASH) t--;
  if (t === 0 || !isQuote(text.charCodeAt(t - 1))) return null;
  return [text.length - t, t - 1];
}

const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

/** The end of up to `max` characters `ok` accepts from `k`. */
function upTo(text: string, k: number, max: number, ok: (c: number) => boolean): number {
  const n = Math.min(text.length, k + max);
  while (k < n && ok(text.charCodeAt(k))) k++;
  return k;
}

/**
 * `(?=[\s\S]*["'](#*)$)\\\1(?:U[a-fA-F0-9]{1,8}|u[a-fA-F0-9]{1,4}|x[a-fA-F0-9]{1,2}|\d{2,3}|[^(])`
 * (greedy): a `\` before the closing quote, the closing hashes, then one of the forms; a `U`,
 * `u`, `x` without hex digits, or a single digit, is the `[^(]` one.
 */
const escape: Matcher = (text, from) => {
  const close = closingHashes(text);
  if (!close) return null;
  const [g, quote] = close;
  for (
    let i = nextOccurrence(text, "\\", from);
    i >= 0 && i <= quote;
    i = nextOccurrence(text, "\\", i + 1)
  ) {
    if (!hashesAt(text, i + 1, g)) continue;
    const j = i + 1 + g;
    if (j >= text.length) continue;
    const c = text.charCodeAt(j);
    let e = -1;
    if (c === 0x55)
      e = upTo(text, j + 1, 8, isHex); // U
    else if (c === 0x75)
      e = upTo(text, j + 1, 4, isHex); // u
    else if (c === 0x78) e = upTo(text, j + 1, 2, isHex); // x
    if (e > j + 1) return { index: i, length: e - i };
    if (isDigit(c)) {
      e = upTo(text, j, 3, isDigit);
      if (e >= j + 2) return { index: i, length: e - i };
    }
    if (c !== OPEN) return { index: i, length: j + 1 - i };
  }
  return null;
};

/** `(?=[\s\S]*["'](#*)$)\\\1\([^()]*\)` (greedy) */
const interpolation: Matcher = (text, from) => {
  const close = closingHashes(text);
  if (!close) return null;
  const [g, quote] = close;
  for (
    let i = nextOccurrence(text, "\\", from);
    i >= 0 && i <= quote;
    i = nextOccurrence(text, "\\", i + 1)
  ) {
    if (!hashesAt(text, i + 1, g) || at(text, i + 1 + g) !== OPEN) continue;
    const end = nextOccurrence(text, ")", i + 2 + g);
    if (end < 0) return null; // no `)` after this one: none after a later one either
    const open = nextOccurrence(text, "(", i + 2 + g);
    if (open >= 0 && open < end) continue;
    return { index: i, length: end + 1 - i };
  }
  return null;
};

/** `^\\#*\(|\)$` */
const interpolationPunctuation: Matcher = (text, from) => {
  const n = text.length;
  if (from === 0 && at(text, 0) === BACKSLASH) {
    let k = 1;
    while (k < n && text.charCodeAt(k) === HASH) k++;
    if (at(text, k) === OPEN) return { index: 0, length: k + 1 };
  }
  return n > from && text.charCodeAt(n - 1) === CLOSE ? { index: n - 1, length: 1 } : null;
};

/** `[\s\S]+` */
const all: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

// ----------------------------------------------------------------------------------- the words

/**
 * `(^|[^\w$])(?:…)(?![\w$])` (lookbehind) for words made of `[\w$]` only: a whole run of `[\w$]`
 * that is one of them (the word has to end where the run does), at the text's start or after a
 * character at `from` or later.
 */
function runOf(list: readonly string[]): Matcher {
  const set = new Set(list);
  return (text, from) => {
    const n = text.length;
    for (let s = from; s < n; s++) {
      if (!isWordOrDollar(text.charCodeAt(s))) continue;
      let e = s + 1;
      while (e < n && isWordOrDollar(text.charCodeAt(e))) e++;
      if ((s === 0 || s - 1 >= from) && e - s <= 7 && set.has(text.slice(s, e)))
        return { index: s, length: e - s };
      s = e;
    }
    return null;
  };
}

const keyword = runOf(["for", "if", "import", "in", "let", "null", "package"]);
const boolean = runOf(["false", "true"]);
const builtin = runOf([
  "bool",
  "bytes",
  "float",
  "float32",
  "float64",
  "int",
  "int8",
  "int16",
  "int32",
  "int64",
  "int128",
  "uint",
  "uint8",
  "uint16",
  "uint32",
  "uint64",
  "uint128",
  "number",
  "rune",
  "string",
]);

/** Whether `\s*\(` holds at `k`. */
function parenAfter(text: string, k: number): boolean {
  while (k < text.length && isSpace(text.charCodeAt(k))) k++;
  return at(text, k) === OPEN;
}

/**
 * `@[\w$]+(?=\s*\()`: the whole run of `[\w$]` after the `@` (giving one back leaves a `[\w$]`
 * where `\s*\(` wants a space or `(`).
 */
const attribute: Matcher = (text, from) => {
  const n = text.length;
  for (let s = text.indexOf("@", from); s >= 0; s = text.indexOf("@", s + 1)) {
    let e = s + 1;
    while (e < n && isWordOrDollar(text.charCodeAt(e))) e++;
    if (e > s + 1 && parenAfter(text, e)) return { index: s, length: e - s };
  }
  return null;
};

/** `[a-z_$]` with `i` (no `u`: ASCII letters only) */
function isNameStart(c: number): boolean {
  return c === UNDERSCORE || c === DOLLAR || ((c | 0x20) >= 0x61 && (c | 0x20) <= 0x7a);
}

/** `(^|[^\w$])[a-z_$][\w$]*(?=\s*\()` (i flag, lookbehind): a whole run of `[\w$]`. */
const fn: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isWordOrDollar(text.charCodeAt(s))) continue;
    let e = s + 1;
    while (e < n && isWordOrDollar(text.charCodeAt(e))) e++;
    if ((s === 0 || s - 1 >= from) && isNameStart(text.charCodeAt(s)) && parenAfter(text, e))
      return { index: s, length: e - s };
    s = e;
  }
  return null;
};

// -------------------------------------------------------------------------------------- number

/** The end of `[cls]+(?:_[cls]+)*` at `k`, or -1 (no first character). */
function separated(text: string, k: number, ok: (c: number) => boolean): number {
  const n = text.length;
  if (k >= n || !ok(text.charCodeAt(k))) return -1;
  for (;;) {
    while (k < n && ok(text.charCodeAt(k))) k++;
    if (at(text, k) === UNDERSCORE && k + 1 < n && ok(text.charCodeAt(k + 1))) k++;
    else return k;
  }
}

const isBinary = (c: number) => c === 0x30 || c === 0x31;
const isOctal = (c: number) => c >= 0x30 && c <= 0x37;

/** `(?![\w$])` at `k` */
const endsAt = (text: string, k: number) => !isWordOrDollar(at(text, k));

/**
 * The number's alternatives at `s`: the end, or -1. Every part but the `.` is made of word
 * characters, so a part given back leaves a word character before `(?![\w$])`: the greedy parse
 * is the only one that can hold, except that giving back a fraction (and what follows it) leaves
 * the integer before its `.`, which does (`1.5x` is the number `1`).
 */
function numberEnd(text: string, s: number): number {
  const c = text.charCodeAt(s);
  if (c === 0x30) {
    const d = at(text, s + 1);
    const ok =
      d === 0x62 ? isBinary : d === 0x6f ? isOctal : d === 0x78 || d === 0x58 ? isHex : undefined;
    if (ok) {
      const e = separated(text, s + 2, ok);
      if (e >= 0 && endsAt(text, e)) return e;
    }
  }
  let e: number;
  let integer = -1;
  if (isDigit(c)) {
    e = separated(text, s, isDigit);
    if (at(text, e) === DOT) {
      integer = e;
      e++;
      if (isDigit(at(text, e))) e = separated(text, e, isDigit);
    }
  } else {
    e = separated(text, s + 1, isDigit);
    if (e < 0) return -1;
  }
  // exponent
  const x = at(text, e);
  if (x === 0x65 || x === 0x45) {
    let k = e + 1;
    const sign = at(text, k);
    if (sign === 0x2b || sign === 0x2d) k++;
    const f = separated(text, k, isDigit);
    if (f >= 0) e = f;
  }
  // suffix
  const m = at(text, e);
  if (m === 0x4b || m === 0x4d || m === 0x47 || m === 0x54 || m === 0x50) {
    e++;
    if (at(text, e) === 0x69) e++;
  }
  if (endsAt(text, e)) return e;
  return integer;
}

/** `[\w$.]` */
const isNumberNeighbour = (c: number) => c === DOT || isWordOrDollar(c);

/**
 * `(^|[^\w$.])(?:0b…|0o…|0[xX]…|decimal)(?![\w$])` (lookbehind). A start inside a run of
 * `[\w$.]` has one of those before it, so a failed start skips its run.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isNumberNeighbour(c)) continue;
    if (
      (isDigit(c) || c === DOT) &&
      (s === 0 || (s - 1 >= from && !isNumberNeighbour(text.charCodeAt(s - 1))))
    ) {
      const e = numberEnd(text, s);
      if (e >= 0) return { index: s, length: e - s };
    }
    while (s + 1 < n && isNumberNeighbour(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

// ------------------------------------------------------------------------------------ operator

/** `\.{3}|_\|_|&&?|\|\|?|[=!]~|[<>=!]=?|[+\-*\/?]`: the length at `s`, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const d = at(text, s + 1);
  switch (c) {
    case DOT:
      return d === DOT && at(text, s + 2) === DOT ? 3 : 0;
    case UNDERSCORE:
      return d === 0x7c && at(text, s + 2) === UNDERSCORE ? 3 : 0;
    case 0x26: // &
      return d === 0x26 ? 2 : 1;
    case 0x7c: // |
      return d === 0x7c ? 2 : 1;
    case 0x3d: // =
    case 0x21: // !
      return d === 0x7e || d === 0x3d ? 2 : 1;
    case 0x3c: // <
    case 0x3e: // >
      return d === 0x3d ? 2 : 1;
    case 0x2b: // +
    case 0x2d: // -
    case 0x2a: // *
    case 0x2f: // /
    case 0x3f: // ?
      return 1;
    default:
      return 0;
  }
}

const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const length = operatorLength(text, s);
    if (length) return { index: s, length };
  }
  return null;
};

const expression: Pattern = { match: all };

export const cue: Grammar = {
  comment: { match: comment, greedy: true },
  "string-literal": {
    match: stringLiteral,
    greedy: true,
    inside: {
      escape: { match: escape, greedy: true, alias: "string" },
      interpolation: {
        match: interpolation,
        greedy: true,
        inside: { punctuation: { match: interpolationPunctuation }, expression },
      },
      string: { match: all },
    },
  },
  keyword: { match: keyword },
  boolean: { match: boolean },
  builtin: { match: builtin },
  attribute: { match: attribute, alias: "function" },
  function: { match: fn },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("()[]{},.:") },
};

expression.inside = cue;

export const definition: LanguageDefinition = { prism: "cue", grammar: cue };
