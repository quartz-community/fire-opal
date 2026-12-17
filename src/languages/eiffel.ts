// Eiffel as Obsidian has it: prism-eiffel.js (no other component changes it, no hook). Token types
// in Obsidian's order. The three `string` patterns are greedy (searched in the whole text, again
// after every match); the others run on the text between the tokens found so far.
import { at, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/**
 * `--.*`. The line's end by lookup: a string that swallows a comment leaves the rest of the
 * comment as a new fragment, where the comment is found again, on and on along a line of strings
 * that start comments (`"--[ a ]-"` repeated, Prism's own rematch cascade).
 */
const comment: Matcher = (text, from) => {
  const s = text.indexOf("--", from);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 2) - s };
};

/**
 * The end of a verbatim string whose `"` is at `q`: `"([^O]*)O[\s\S]*?C\1"` (`O`/`C`: `[`/`]` or
 * `{`/`}`). `[^O]*` can only stop at the first `O` after the quote, so the delimiter `\1` is the
 * text in between; the lazy body ends at the first `C` + delimiter + `"`. -1 when there is
 * none, -2 when no `O` follows (no quote from here on starts one).
 */
function verbatimEnd(text: string, q: number, open: string, close: string): number {
  const b = nextOccurrence(text, open, q + 1);
  if (b < 0) return -2;
  const length = b - q - 1;
  // the closing `C` + delimiter + `"` doesn't fit (no slice of a long delimiter)
  if (b + 1 + length + 2 > text.length) return -1;
  if (length <= SHORT_DELIMITER) {
    // looked up (cached per needle): `"[` repeated searches for `]"` once
    const e = nextOccurrence(text, close + text.slice(q + 1, b) + '"', b + 1);
    return e < 0 ? -1 : e + length + 2;
  }
  // A long delimiter isn't made a needle: many quotes before one far `[` would cache one per
  // quote, their lengths adding up quadratically (out of memory at 256k characters). Its head
  // (`C` + the delimiter's first characters, bounded) is looked up instead, and each occurrence
  // checked in place for the rest of the delimiter and the `"`.
  const head = close + text.slice(q + 1, q + SHORT_DELIMITER);
  for (let c = nextOccurrence(text, head, b + 1); c >= 0; c = text.indexOf(head, c + 1)) {
    if (c + length + 2 > text.length) return -1;
    if (
      text.charCodeAt(c + 1 + length) === 0x22 &&
      sameText(text, q + SHORT_DELIMITER, c + SHORT_DELIMITER, length - SHORT_DELIMITER + 1)
    )
      return c + length + 2;
  }
  return -1;
}

/**
 * Delimiters up to this length make the whole closing needle (cached); a longer one's first
 * `SHORT_DELIMITER - 1` characters, after the `C`, make its head.
 */
const SHORT_DELIMITER = 32;

/** `text[a, a + length)` equals `text[c, c + length)`. */
function sameText(text: string, a: number, c: number, length: number): boolean {
  for (let i = 0; i < length; i++)
    if (text.charCodeAt(a + i) !== text.charCodeAt(c + i)) return false;
  return true;
}

/** The first verbatim string from `from` on (greedy: searched again after every match). */
function verbatim(open: string, close: string): Matcher {
  const name = `eiffel-verbatim-${open}`;
  return (text, from) => {
    // the first quote at or after a position that starts one doesn't depend on `from`
    const q = memoized(memo(text, name), from, (k) => {
      const c = nextOccurrence(text, '"', k);
      if (c < 0) return { done: -1 };
      const end = verbatimEnd(text, c, open, close);
      if (end === -2) return { done: -1 };
      return end >= 0 ? { done: c } : c + 1;
    });
    if (q < 0) return null;
    return { index: q, length: verbatimEnd(text, q, open, close) - q };
  };
}

/**
 * Where `(?:%(?:(?!\n)\s)*\n\s*%|%\S|[^%"\r\n])*` from `k` stops. Each position has at most one
 * way on (the first alternative needs a `\s` after its `%`, the second a `\S`, the third no `%`),
 * and none of the ways passes a lone `"`, so the loop gives nothing back that a `"` could follow:
 * the string ends where the loop stops, if a `"` is there. Memoized (one step per `%`): where it
 * stops doesn't depend on where it started.
 */
function lineStringStop(text: string, k: number): number {
  return memoized(memo(text, "eiffel-string-line"), k, (i) => {
    let j = i;
    for (; j < text.length; j++) {
      const c = text.charCodeAt(j);
      if (c === 0x25 || c === 0x22 || c === 0x0d || c === 0x0a) break;
    }
    if (j >= text.length || text.charCodeAt(j) !== 0x25) return { done: j };
    const n = at(text, j + 1);
    if (n < 0) return { done: j };
    if (!isSpace(n)) return j + 2;
    // `%(?:(?!\n)\s)*\n\s*%`: the spaces before the `\n` give nothing back (a shorter run is
    // followed by a space that isn't `\n`), nor do those before the `%`
    let p = j + 1;
    while (p < text.length && text.charCodeAt(p) !== 0x0a && isSpace(text.charCodeAt(p))) p++;
    if (at(text, p) !== 0x0a) return { done: j };
    p++;
    while (p < text.length && isSpace(text.charCodeAt(p))) p++;
    return at(text, p) === 0x25 ? p + 1 : { done: j };
  });
}

/** `"(?:%(?:(?!\n)\s)*\n\s*%|%\S|[^%"\r\n])*"` (greedy) */
const lineString: Matcher = (text, from) => {
  // a quote whose loop doesn't stop at a `"` has no string; nor has one its loop passed (it
  // stops at the same place): the next try is past the stop
  const q = memoized(memo(text, "eiffel-string-next"), from, (k) => {
    const c = nextOccurrence(text, '"', k);
    if (c < 0) return { done: -1 };
    const stop = lineStringStop(text, c + 1);
    return at(text, stop) === 0x22 ? { done: c } : stop + 1;
  });
  if (q < 0) return null;
  return { index: q, length: lineStringStop(text, q + 1) + 1 - q };
};

/**
 * `'(?:%.|[^%'\r\n])+'`: as in a line string, one way on from each position, and no lone `'`
 * passed; at least one character inside.
 */
const char: Matcher = (text, from) => {
  for (let q = text.indexOf("'", from); q >= 0;) {
    let k = q + 1;
    while (k < text.length) {
      const c = text.charCodeAt(k);
      if (c === 0x25) {
        if (k + 1 >= text.length || isLineTerminator(text.charCodeAt(k + 1))) break;
        k += 2;
      } else if (c === 0x27 || c === 0x0d || c === 0x0a) break;
      else k++;
    }
    if (at(text, k) === 0x27 && k > q + 1) return { index: q, length: k + 1 - q };
    // `''`: the second quote may start one; otherwise the next quote is past the stop
    q = text.indexOf("'", k);
  }
  return null;
};

const KEYWORDS = new Set(
  "across agent alias all and as assign attached attribute check class convert create Current debug deferred detachable do else elseif end ensure expanded export external feature from frozen if implies inherit inspect invariant like local loop not note obsolete old once or Precursor redefine rename require rescue Result retry select separate some then undefine until variant Void when xor"
    .toLowerCase()
    .split(" "),
);
const BOOLEANS = new Set(["false", "true"]);

/** The first word (a `\w` run, whole) from `from` on that `accept` takes. */
function wordMatcher(accept: (text: string, s: number, e: number) => boolean): Matcher {
  return (text, from) => {
    const n = text.length;
    for (let s = from; s < n; s++) {
      if (!isWord(text.charCodeAt(s))) continue;
      let e = s + 1;
      while (e < n && isWord(text.charCodeAt(e))) e++;
      // `\b` before: the word starts at `s` (only the fragment's first word can continue one)
      if (!isWord(at(text, s - 1)) && accept(text, s, e)) return { index: s, length: e - s };
      s = e;
    }
    return null;
  };
}

/** The word in ASCII lower case, if it is one of `set` (all ASCII, so other words can't be). */
function inSet(set: Set<string>, longest: number) {
  return (text: string, s: number, e: number) => {
    if (e - s > longest) return false;
    let w = "";
    for (let i = s; i < e; i++) w += String.fromCharCode(lower(text.charCodeAt(i)));
    return set.has(w);
  };
}

/**
 * `\b(?:across|…|xor)\b` (i flag): each keyword is all `\w`, so between the `\b`s it is a whole
 * word; the alternatives' order doesn't matter.
 */
const keyword = wordMatcher(inSet(KEYWORDS, 10));

/** `\b(?:False|True)\b` (i flag) */
const boolean = wordMatcher(inSet(BOOLEANS, 5));

const isUpper = (c: number) => c >= 0x41 && c <= 0x5a;

/** `\b[A-Z][\dA-Z_]*\b`: a whole word (a shorter run is followed by a word character). */
const className = wordMatcher((text, s, e) => {
  if (!isUpper(text.charCodeAt(s))) return false;
  for (let i = s + 1; i < e; i++) {
    const c = text.charCodeAt(i);
    if (!isUpper(c) && !isDigit(c) && c !== 0x5f) return false;
  }
  return true;
});

/** `[\da-f]` (i flag) */
const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/**
 * `\b0[xcb][\da-f](?:_*[\da-f])*\b` (i flag): a whole word `0`, `x`/`c`/`b`, then hex digits and
 * `_`, ending in a hex digit (a shorter match is followed by a word character).
 */
const prefixedNumber = wordMatcher((text, s, e) => {
  if (text.charCodeAt(s) !== 0x30 || e - s < 3) return false;
  const p = lower(text.charCodeAt(s + 1));
  if (p !== 0x78 && p !== 0x63 && p !== 0x62) return false;
  if (!isHex(text.charCodeAt(s + 2)) || !isHex(text.charCodeAt(e - 1))) return false;
  for (let i = s + 3; i < e; i++) {
    const c = text.charCodeAt(i);
    if (!isHex(c) && c !== 0x5f) return false;
  }
  return true;
});

/**
 * The end of `\d(?:_*\d)*` at `i` (digits and `_`, ending in a digit), or -1. Taken whole by
 * every caller: a shorter run is followed by a digit or `_`, where neither `\b`, `.` nor `e` is.
 */
function digitsEnd(text: string, i: number): number {
  if (!isDigit(at(text, i))) return -1;
  let e = i + 1;
  let k = e;
  while (k < text.length) {
    const c = text.charCodeAt(k);
    if (isDigit(c)) e = ++k;
    else if (c === 0x5f) k++;
    else break;
  }
  return e;
}

/** `D\b` at `i` (D the digit run): the end, or -1. */
function digitsThenBoundary(text: string, i: number): number {
  const e = digitsEnd(text, i);
  return e >= 0 && !isWord(at(text, e)) ? e : -1;
}

/** `(?:(?:D)?e[+-]?)?D\b` after the `.` at `p` (i flag): the end, or -1. */
function afterDot(text: string, p: number): number {
  // the exponent group, its digits first (taken whole, they must be followed by the `e`)
  const d = digitsEnd(text, p + 1);
  const e = d >= 0 ? d : p + 1;
  if (lower(at(text, e)) === 0x65) {
    let k = e + 1;
    const c = at(text, k);
    if (c === 0x2b || c === 0x2d) k++;
    const end = digitsThenBoundary(text, k);
    if (end >= 0) return end;
  }
  // without the group
  return digitsThenBoundary(text, p + 1);
}

/**
 * `(?:\b\d(?:_*\d)*)?\.(?:(?:\d(?:_*\d)*)?e[+-]?)?\d(?:_*\d)*\b|\b\d(?:_*\d)*\b\.?` (i flag)
 */
const decimalNumber: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x2e) {
      const end = afterDot(text, s);
      if (end >= 0) return { index: s, length: end - s };
    } else if (isDigit(c) && !isWord(at(text, s - 1))) {
      const d = digitsEnd(text, s);
      if (at(text, d) === 0x2e) {
        const end = afterDot(text, d);
        if (end >= 0) return { index: s, length: end - s };
      }
      if (!isWord(at(text, d))) return { index: s, length: (at(text, d) === 0x2e ? d + 1 : d) - s };
    }
  }
  return null;
};

/** `[{}[\];(),:?]` */
const SINGLE = new Uint8Array(128);
for (const ch of "{}[];(),:?") SINGLE[ch.charCodeAt(0)] = 1;

/** `:=|<<|>>|\(\||\|\)|->|\.(?=\w)|[{}[\];(),:?]` */
const punctuation: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    const n = at(text, s + 1);
    if (
      (c === 0x3a && n === 0x3d) ||
      (c === 0x3c && n === 0x3c) ||
      (c === 0x3e && n === 0x3e) ||
      (c === 0x28 && n === 0x7c) ||
      (c === 0x7c && n === 0x29) ||
      (c === 0x2d && n === 0x3e)
    )
      return { index: s, length: 2 };
    if (c === 0x2e && n >= 0 && isWord(n)) return { index: s, length: 1 };
    if (c < 128 && SINGLE[c]) return { index: s, length: 1 };
  }
  return null;
};

/** `\\\\|\|\.\.\||\.\.|\/[~\/=]?|[><]=?|[-+*^=~]` */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    const n = at(text, s + 1);
    if (c === 0x5c) {
      if (n === 0x5c) return { index: s, length: 2 };
    } else if (c === 0x7c) {
      if (text.startsWith("..|", s + 1)) return { index: s, length: 4 };
    } else if (c === 0x2e) {
      if (n === 0x2e) return { index: s, length: 2 };
    } else if (c === 0x2f) {
      return { index: s, length: n === 0x7e || n === 0x2f || n === 0x3d ? 2 : 1 };
    } else if (c === 0x3c || c === 0x3e) {
      return { index: s, length: n === 0x3d ? 2 : 1 };
    } else if (c === 0x2d || c === 0x2b || c === 0x2a || c === 0x5e || c === 0x3d || c === 0x7e)
      return { index: s, length: 1 };
  }
  return null;
};

export const eiffel: Grammar = {
  comment: { match: comment },
  string: [
    { match: verbatim("[", "]"), greedy: true },
    { match: verbatim("{", "}"), greedy: true },
    { match: lineString, greedy: true },
  ],
  char: { match: char },
  keyword: { match: keyword },
  boolean: { match: boolean },
  "class-name": { match: className },
  number: [{ match: prefixedNumber }, { match: decimalNumber }],
  punctuation: { match: punctuation },
  operator: { match: operator },
};

export const definition: LanguageDefinition = { prism: "eiffel", grammar: eiffel };
