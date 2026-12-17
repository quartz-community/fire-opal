// NEON (Nette Object Notation) as Obsidian has it: prism-neon.js (no other component changes it,
// no hook). Token types in Obsidian's order. Most patterns share the lookbehind
// `(^|[[{(=:,\s])` and a lookahead for the end of a value.
import { isDigit, isSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** A continuation: the end of the whole match from `i`, or -1 (the regex's backtracking). */
type K = (i: number) => number;

/** A table of ASCII characters (others: false). */
function table(chars: string): (c: number) => boolean {
  const t = new Uint8Array(128);
  for (const ch of chars) t[ch.charCodeAt(0)] = 1;
  return (c) => c >= 0 && c < 128 && t[c] === 1;
}

/** `[[{(=:,\s]`: the lookbehind character of most patterns. */
const inValueLookbehind = table("[{(=:,");
const valueLookbehind = (c: number) => inValueLookbehind(c) || isSpace(c);
/** `[[{(,\s]`: `key`'s lookbehind character. */
const inKeyLookbehind = table("[{(,");
const keyLookbehind = (c: number) => inKeyLookbehind(c) || isSpace(c);

/** The code unit at `i`, or -1 past the end. */
function at(text: string, i: number): number {
  return i < text.length ? text.charCodeAt(i) : -1;
}

/** `(?=$|[\]}),\s])`: datetime's lookahead. */
const inDateEnd = table("]}),");
function dateEnd(text: string, i: number): boolean {
  if (i >= text.length) return true;
  const c = text.charCodeAt(i);
  return inDateEnd(c) || isSpace(c);
}

/** `(?=$|[\]}),:=\s])`: the lookahead of numbers, booleans and null. */
const inValueEnd = table("]}),:=");
function valueEnd(text: string, i: number): boolean {
  if (i >= text.length) return true;
  const c = text.charCodeAt(i);
  return inValueEnd(c) || isSpace(c);
}

/**
 * `(^|LOOKBEHIND)core`: `core(text, at)` gives the end of a match whose token starts at `at`, or
 * -1; `first` accepts every character a match of `core` can start with. The token's start
 * `i` ascending is the regex's order: `^` (only when searching from the start) at 0, then the
 * lookbehind character at `i - 1` (at `from` or later), checked after the cheaper first
 * character.
 */
function afterLookbehind(
  allowed: (c: number) => boolean,
  first: (c: number) => boolean,
  core: (text: string, at: number) => number,
): Matcher {
  return (text, from) => {
    if (from === 0 && text.length > 0 && first(text.charCodeAt(0))) {
      const end = core(text, 0);
      if (end >= 0) return { index: 0, length: end };
    }
    for (let i = from + 1; i < text.length; i++) {
      if (!first(text.charCodeAt(i)) || !allowed(text.charCodeAt(i - 1))) continue;
      const end = core(text, i);
      if (end >= 0) return { index: i, length: end - i };
    }
    return null;
  };
}

/** `#.*` (greedy) */
const comment: Matcher = (text, from) => {
  const q = nextOccurrence(text, "#", from);
  return q < 0 ? null : { index: q, length: nextLineEnd(text, q + 1) - q };
};

/** `\d\d?` at `i`, then `k`. */
function digits12(text: string, i: number, k: K): number {
  if (!isDigit(at(text, i))) return -1;
  if (isDigit(at(text, i + 1))) {
    const r = k(i + 2);
    if (r >= 0) return r;
  }
  return k(i + 1);
}

/** `(?:\.\d*)?` at `i`, then `k`. */
function fraction(text: string, i: number, k: K): number {
  if (at(text, i) === 0x2e) {
    let n = i + 1;
    while (isDigit(at(text, n))) n++;
    for (let e = n; e > i; e--) {
      const r = k(e);
      if (r >= 0) return r;
    }
  }
  return k(i);
}

/** `X*` (or `X+` with `min` 1) of the characters `is` accepts at `i`, then `k`. */
function run(text: string, i: number, is: (c: number) => boolean, min: number, k: K): number {
  let n = i;
  while (n < text.length && is(text.charCodeAt(n))) n++;
  for (let e = n; e >= i + min; e--) {
    const r = k(e);
    if (r >= 0) return r;
  }
  return -1;
}

const isBlank = (c: number) => c === 0x20;

/** `(?:Z|[-+]\d\d?(?::?\d\d)?)?` at `i`, then `k`. */
function zone(text: string, i: number, k: K): number {
  const c = at(text, i);
  if (c === 0x5a) {
    const r = k(i + 1);
    if (r >= 0) return r;
  } else if (c === 0x2d || c === 0x2b) {
    const r = digits12(text, i + 1, (j) => {
      // `(?::?\d\d)?`: with the colon, without it, then nothing
      if (at(text, j) === 0x3a && isDigit(at(text, j + 1)) && isDigit(at(text, j + 2))) {
        const r = k(j + 3);
        if (r >= 0) return r;
      }
      if (isDigit(at(text, j)) && isDigit(at(text, j + 1))) {
        const r = k(j + 2);
        if (r >= 0) return r;
      }
      return k(j);
    });
    if (r >= 0) return r;
  }
  return k(i);
}

/** `\d\d?:\d\d:\d\d(?:\.\d*)? *(?:Z|…)?` at `i`, then `k`. */
function time(text: string, i: number, k: K): number {
  return digits12(text, i, (j) => {
    if (
      at(text, j) !== 0x3a ||
      !isDigit(at(text, j + 1)) ||
      !isDigit(at(text, j + 2)) ||
      at(text, j + 3) !== 0x3a ||
      !isDigit(at(text, j + 4)) ||
      !isDigit(at(text, j + 5))
    )
      return -1;
    return fraction(text, j + 6, (f) => run(text, f, isBlank, 0, (z) => zone(text, z, k)));
  });
}

/**
 * `\d\d\d\d-\d\d?-\d\d?(?:(?:[Tt]| +)TIME)?(?=$|[\]}),\s])` at `i`: the end, or -1.
 */
function datetimeCore(text: string, i: number): number {
  if (
    !isDigit(at(text, i)) ||
    !isDigit(at(text, i + 1)) ||
    !isDigit(at(text, i + 2)) ||
    !isDigit(at(text, i + 3)) ||
    at(text, i + 4) !== 0x2d
  )
    return -1;
  const end: K = (e) => (dateEnd(text, e) ? e : -1);
  return digits12(text, i + 5, (j) => {
    if (at(text, j) !== 0x2d) return -1;
    return digits12(text, j + 1, (d) => {
      const c = at(text, d);
      if (c === 0x54 || c === 0x74) {
        const r = time(text, d + 1, end);
        if (r >= 0) return r;
      } else if (c === 0x20) {
        const r = run(text, d, isBlank, 1, (t) => time(text, t, end));
        if (r >= 0) return r;
      }
      return end(d);
    });
  });
}

/** `[^,:=[\]{}()'"\s]`: a character of a key. */
const notInKey = table(",:=[]{}()'\"");
const isKeyChar = (c: number) => !notInKey(c) && !isSpace(c);

/**
 * `[^,:=[\]{}()'"\s]+(?=\s*:(?:$|[\]}),\s])|\s*=)` at `i`. Only the whole run can be followed by
 * spaces, `:` or `=` (a shorter one is followed by a key character), so it is the only end tried.
 */
function keyCore(text: string, i: number): number {
  let e = i;
  while (e < text.length && isKeyChar(text.charCodeAt(e))) e++;
  if (e === i) return -1;
  let j = e;
  while (j < text.length && isSpace(text.charCodeAt(j))) j++;
  const c = at(text, j);
  if (c === 0x3a && dateEnd(text, j + 1)) return e;
  if (c === 0x3d) return e;
  return -1;
}

const isHexDigit = (c: number) =>
  isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);
const isOctal = (c: number) => c >= 0x30 && c <= 0x37;
const isBinary = (c: number) => c === 0x30 || c === 0x31;

/** `(?:[eE][+-]?\d+)?` at `i`, then the lookahead. */
function exponent(text: string, i: number): number {
  const c = at(text, i);
  if (c === 0x65 || c === 0x45) {
    let j = i + 1;
    const s = at(text, j);
    // `[+-]?`: with the sign, then without (a sign is no digit: only one can go on)
    if (s === 0x2b || s === 0x2d) j++;
    const r = run(text, j, isDigit, 1, (e) => (valueEnd(text, e) ? e : -1));
    if (r >= 0) return r;
  }
  return valueEnd(text, i) ? i : -1;
}

/**
 * `[+-]?(?:0x[\da-fA-F]+|0o[0-7]+|0b[01]+|(?:\d+(?:\.\d*)?|\.?\d+)(?:[eE][+-]?\d+)?)` and the
 * lookahead `(?=$|[\]}),:=\s])` at `i`.
 */
function numberCore(text: string, i: number): number {
  let p = i;
  const s = at(text, p);
  // `[+-]?`: without the sign nothing can start at a sign, so taking it is the only choice
  if (s === 0x2b || s === 0x2d) p++;
  const end: K = (e) => (valueEnd(text, e) ? e : -1);
  if (at(text, p) === 0x30) {
    const x = at(text, p + 1);
    const prefixed =
      x === 0x78 ? isHexDigit : x === 0x6f ? isOctal : x === 0x62 ? isBinary : undefined;
    if (prefixed) {
      const r = run(text, p + 2, prefixed, 1, end);
      if (r >= 0) return r;
    }
  }
  // `\d+(?:\.\d*)?` then the exponent
  let r = run(text, p, isDigit, 1, (d) => fraction(text, d, (f) => exponent(text, f)));
  if (r >= 0) return r;
  // `\.?\d+` then the exponent
  if (at(text, p) === 0x2e) {
    r = run(text, p + 1, isDigit, 1, (d) => exponent(text, d));
    if (r >= 0) return r;
  }
  return run(text, p, isDigit, 1, (d) => exponent(text, d));
}

/** `[+-.\d]`: what a number can start with. */
const inNumberStart = table("+-.0123456789");
const numberStart = (c: number) => inNumberStart(c);
/** `[fntyFNTY]`: what a boolean can start with. */
const inBooleanStart = table("fntyFNTY");
const booleanStart = (c: number) => inBooleanStart(c);

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** `(?:w1|w2|…)(?=$|[\]}),:=\s])` with the `i` flag at `i`. */
function wordsCore(list: readonly string[]): (text: string, i: number) => number {
  return (text, i) => {
    for (const w of list) {
      if (i + w.length > text.length) continue;
      let k = 0;
      while (k < w.length && lower(text.charCodeAt(i + k)) === w.charCodeAt(k)) k++;
      if (k === w.length && valueEnd(text, i + w.length)) return i + w.length;
    }
    return -1;
  };
}

/** Positions of the next `\r` or `\n` at or after `k`, or -1. */
function nextBreak(text: string, k: number): number {
  const n = nextOccurrence(text, "\n", k);
  const r = nextOccurrence(text, "\r", k);
  return n < 0 ? r : r < 0 ? n : Math.min(n, r);
}

/** Whether `[\t ]*Q` (Q a triple quote) is at `i`: the end of the match, or -1. */
function closingLine(text: string, i: number, quote: string): number {
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (c !== 0x20 && c !== 0x09) break;
    i++;
  }
  return text.startsWith(quote, i) ? i + 3 : -1;
}

/**
 * `(?:(?:[^\r\n]|\r?\n(?![\t ]*Q))*\r?\n)?[\t ]*Q` after a triple quote's line break, from `j`.
 * The loop stops at a line break before a closing line (the group then ends there), at a `\r`
 * without `\n` or at the end; in the last two, giving back finds no line break before a closing
 * line either (the loop would have stopped there), so the group is skipped and the closing line
 * has to follow at once. Where the loop stops doesn't depend on where it started: memoized.
 */
function tripleEnd(text: string, j: number, quote: string): number {
  const close = memoized(memo(text, `neon-triple-${quote}`), j, (k) => {
    const b = nextBreak(text, k);
    if (b < 0) return { done: -1 };
    let n = b;
    if (text.charCodeAt(b) === 0x0d) {
      if (at(text, b + 1) !== 0x0a) return { done: -1 };
      n = b + 1;
    }
    const end = closingLine(text, n + 1, quote);
    return end >= 0 ? { done: end } : n + 1;
  });
  return close >= 0 ? close : closingLine(text, j, quote);
}

/** `"(?:\\.|[^\\"\r\n])*"` at `q` (the opening quote): the end, or -1. */
function doubleQuotedEnd(text: string, q: number): number {
  return memoized(memo(text, "neon-double"), q + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === 0x22) return { done: k + 1 };
    if (c === 0x0a || c === 0x0d) return { done: -1 };
    if (c === 0x5c) {
      const d = at(text, k + 1);
      // `.`: anything but a line terminator
      return d < 0 || d === 0x0a || d === 0x0d || d === 0x2028 || d === 0x2029
        ? { done: -1 }
        : k + 2;
    }
    return k + 1;
  });
}

/** The string alternatives at `q`: the end, or -1. */
function stringCore(text: string, q: number): number {
  const c = text.charCodeAt(q);
  const quote = c === 0x27 ? "'''" : '"""';
  if (text.startsWith(quote, q)) {
    // `\r?\n` after the opening
    let j = q + 3;
    if (at(text, j) === 0x0d && at(text, j + 1) === 0x0a) j += 2;
    else if (at(text, j) === 0x0a) j++;
    else j = -1;
    if (j >= 0) {
      const end = tripleEnd(text, j, quote);
      if (end >= 0) return end;
    }
  }
  if (c === 0x27) {
    // `'[^'\r\n]*'`
    const close = nextOccurrence(text, "'", q + 1);
    if (close < 0) return -1;
    const b = nextBreak(text, q + 1);
    return b >= 0 && b < close ? -1 : close + 1;
  }
  return doubleQuotedEnd(text, q);
}

/**
 * `(^|[[{(=:,\s])(?:('''|""")…|'[^'\r\n]*'|"(?:\\.|[^\\"\r\n])*")` (greedy): from quote to quote,
 * with the lookbehind character checked backwards (it has to be at `from` or later).
 */
const string: Matcher = (text, from) => {
  let single = nextOccurrence(text, "'", from);
  let double = nextOccurrence(text, '"', from);
  for (;;) {
    const q = single < 0 ? double : double < 0 ? single : Math.min(single, double);
    if (q < 0) return null;
    if (q === 0 ? from === 0 : q - 1 >= from && valueLookbehind(text.charCodeAt(q - 1))) {
      const end = stringCore(text, q);
      if (end >= 0) return { index: q, length: end - q };
    }
    if (q === single) single = nextOccurrence(text, "'", q + 1);
    else double = nextOccurrence(text, '"', q + 1);
  }
};

/** `[^#"',:=[\]{}()\s`-]`: a literal's first character. */
const notLiteralStart = table("#\"',:=[]{}()`-");
/** `[^"',=[\]{}()\s]`: the character after a `:` or `-` that starts a literal. */
const notAfterColonOrDash = table("\"',=[]{}()");
/** `[^,:=\]})(\s]`: a literal's character. */
const notLiteralChar = table(",:=]})(");
/** `[\s,\]})]`: what may not follow a `:` inside a literal. */
const notAfterColon = table(",]})");
/** `[^#,:=\]})(\s]`: the character after spaces inside a literal. */
const notAfterBlanks = table("#,:=]})(");

/** What a literal can start with: a character of the first class, `:` or `-`. */
const notInLiteralStart = table("#\"',=[]{}()`");
const literalStart = (c: number) => !notInLiteralStart(c) && !isSpace(c);

/**
 * `(?:[^#"',:=[\]{}()\s`-]|[:-][^"',=[\]{}()\s])(?:[^,:=\]})(\s]|:(?![\s,\]})]|$)|[ \t]+[^#,:=\]})(\s])*`
 * at `i`. Nothing follows the loop, so it ends where no alternative goes on (`[ \t]+` takes no
 * less: the character after fewer blanks is a blank, which the class after it excludes).
 */
function literalCore(text: string, i: number): number {
  if (i >= text.length) return -1;
  const c = text.charCodeAt(i);
  let k: number;
  if (!notLiteralStart(c) && !isSpace(c)) k = i + 1;
  else if (c === 0x3a || c === 0x2d) {
    const d = at(text, i + 1);
    if (d < 0 || notAfterColonOrDash(d) || isSpace(d)) return -1;
    k = i + 2;
  } else return -1;
  while (k < text.length) {
    const d = text.charCodeAt(k);
    if (!notLiteralChar(d) && !isSpace(d)) k++;
    else if (d === 0x3a) {
      const e = at(text, k + 1);
      if (e < 0 || isSpace(e) || notAfterColon(e)) break;
      k++;
    } else if (d === 0x20 || d === 0x09) {
      let n = k + 1;
      while (n < text.length && (text.charCodeAt(n) === 0x20 || text.charCodeAt(n) === 0x09)) n++;
      const e = at(text, n);
      if (e < 0 || isSpace(e) || notAfterBlanks(e)) break;
      k = n + 1;
    } else break;
  }
  return k;
}

export const neon: Grammar = {
  comment: { match: comment, greedy: true },
  datetime: { match: afterLookbehind(valueLookbehind, isDigit, datetimeCore), alias: "number" },
  key: { match: afterLookbehind(keyLookbehind, isKeyChar, keyCore), alias: "property" },
  number: { match: afterLookbehind(valueLookbehind, numberStart, numberCore) },
  boolean: {
    match: afterLookbehind(
      valueLookbehind,
      booleanStart,
      wordsCore(["false", "no", "true", "yes"]),
    ),
  },
  null: {
    match: afterLookbehind(valueLookbehind, (c) => c === 0x6e || c === 0x4e, wordsCore(["null"])),
    alias: "keyword",
  },
  string: { match: string, greedy: true },
  literal: { match: afterLookbehind(valueLookbehind, literalStart, literalCore), alias: "string" },
  punctuation: { match: oneOf(",:=[]{}()-") },
};

export const definition: LanguageDefinition = { prism: "neon", grammar: neon };
