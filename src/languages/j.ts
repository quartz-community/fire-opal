// J as Obsidian has it: prism-j.js (no other component changes it, no hook). Token types in
// Obsidian's order. Only `comment` and `string` are greedy.
//
// Most patterns are a set of one- to three-character spellings decided by their first character
// (J's primitives: `+/`, `%:`, `{::`, `&.:`), with no `\b`, so they match inside names too
// (`ix:` has the verb `x:`). `keyword` and `number` start at a `\b` before a word character, so
// only the first character of a run of word characters can start them.
import { at, isBoundary, isDigit, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const code = (c: string) => c.charCodeAt(0);
const DOT = 0x2e;
const COLON = 0x3a;
const UNDERSCORE = 0x5f;

/** A `\b` before the word character at `i` (the character before is no word character). */
const startsWord = (text: string, i: number) => i === 0 || !isWord(text.charCodeAt(i - 1));

/** `\bNB\..*` (greedy): `NB.` at a word start, to the end of the line. */
const comment: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "NB.", from); q >= 0; q = nextOccurrence(text, "NB.", q + 1)) {
    if (startsWord(text, q)) return { index: q, length: nextLineEnd(text, q + 3) - q };
  }
  return null;
};

/**
 * `'(?:''|[^'\r\n])*'` at the quote `i`: the end, or -1. The loop takes doubled quotes; where no
 * single quote closes the string before a line break (`\r`, `\n` only: U+2028 is an ordinary
 * character here) or the end, the regex gives the last doubled quote back and closes on its
 * first half. Without a doubled quote either, there is no match.
 */
function stringEnd(text: string, i: number): number {
  // Where the scan from a position ends doesn't depend on where the string started, so long
  // scans are remembered (from the 65th step on): a closing quote's end, or, without one, the
  // last doubled quote found (stored as -(position + 2); one before the position it is read at
  // isn't on that reader's way, and it keeps its own).
  const handle = memo(text, "j-string");
  let m: Map<number, number> | undefined;
  let path: number[] | undefined;
  let k = i + 1;
  let steps = 0;
  let close = -1;
  let lastDoubled = -1;
  for (;;) {
    if (++steps > 64) {
      if (steps === 65) m = handle();
      if (m) {
        const v = m.get(k);
        if (v !== undefined) {
          if (v >= 0) close = v;
          else if (-v - 2 >= k) lastDoubled = -v - 2;
          break;
        }
        (path ??= []).push(k);
      }
    }
    if (k >= text.length) break;
    const c = text.charCodeAt(k);
    if (c === 0x27) {
      if (at(text, k + 1) === 0x27) {
        lastDoubled = k;
        k += 2;
      } else {
        close = k + 1;
        break;
      }
    } else if (c === 0x0a || c === 0x0d) break;
    else k++;
  }
  if (m && path) {
    const v = close >= 0 ? close : -(lastDoubled + 2);
    for (const p of path) m.set(p, v);
  }
  return close >= 0 ? close : lastDoubled >= 0 ? lastDoubled + 1 : -1;
}

/** `'(?:''|[^'\r\n])*'` (greedy) */
const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "'", from); q >= 0; q = nextOccurrence(text, "'", q + 1)) {
    const end = stringEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** `\w*` at `i`: the end. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `(?:CR|LF|adverb|…|verb)\b`, the words in the regex's order */
const NAMES = [
  "CR",
  "LF",
  "adverb",
  "conjunction",
  "def",
  "define",
  "dyad",
  "monad",
  "noun",
  "verb",
];

/** `(?:assert|…|whilst)\.` without the `_\w+` ones, in the regex's order */
const CONTROLS = [
  "assert",
  "break",
  "case",
  "catch",
  "catchd",
  "catcht",
  "continue",
  "do",
  "else",
  "elseif",
  "end",
  "fcase",
  "for",
  "for_",
  "goto_",
  "if",
  "label_",
  "return",
  "select",
  "throw",
  "try",
  "while",
  "whilst",
];

/** The keyword at the word start `i`: its length, or 0. */
function keywordAt(text: string, i: number): number {
  for (const w of NAMES) {
    if (text.startsWith(w, i) && isBoundary(text, i + w.length)) return w.length;
  }
  for (const w of CONTROLS) {
    if (!text.startsWith(w, i)) continue;
    let e = i + w.length;
    // `for_\w+`, `goto_\w+`, `label_\w+`: the whole run of word characters (giving some back
    // leaves a word character before the `.`)
    if (w.endsWith("_")) {
      const run = wordEnd(text, e);
      if (run === e) continue;
      e = run;
    }
    if (at(text, e) === DOT) return e + 1 - i;
  }
  return 0;
}

/** `\b(?:(?:CR|…|verb)\b|(?:assert|…|whilst)\.)` */
const keyword: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    if (!isWord(text.charCodeAt(i))) continue;
    if (startsWord(text, i)) {
      const length = keywordAt(text, i);
      if (length) return { index: i, length };
    }
    // no `\b` inside the run of word characters
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

/**
 * A matcher for a pattern of short alternatives decided at each position: `lengthAt(text, i, c)`
 * gives the length of the match at `i` (whose character is `c`), or 0. Only positions with one
 * of `first` (ASCII) can start a match; the others are skipped by table.
 */
function short(first: string, lengthAt: (text: string, i: number, c: number) => number): Matcher {
  const table = new Uint8Array(128);
  for (const ch of first) table[ch.charCodeAt(0)] = 1;
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      const c = text.charCodeAt(i);
      if (c >= 128 || !table[c]) continue;
      const length = lengthAt(text, i, c);
      if (length) return { index: i, length };
    }
    return null;
  };
}

/** One of `chars`' characters at `i`. */
const isOneOf = (chars: string) => {
  const table = new Uint8Array(128);
  for (const ch of chars) table[code(ch)] = 1;
  return (text: string, i: number) => {
    const c = at(text, i);
    return c >= 0 && c < 128 && table[c] === 1;
  };
};
const dotOrColon = isOneOf(".:");

/** `[set]` and an optional `[.:]` after it: 1 or 2. */
const withDotOrColon = (text: string, i: number) => (dotOrColon(text, i + 1) ? 2 : 1);

const VERB_DOT_COLON = isOneOf("<>+*-%$|,#");
const VERB_NEEDS_DOT_COLON = isOneOf('~}"i');
const VERB_NEEDS_DOT = isOneOf("ACeEIjLor");
const VERB_NEEDS_COLON = isOneOf("_/\\qsux");

/**
 * `(?!\^:|;\.|[=!][.:])(?:\{(?:\.|::?)?|p(?:\.\.?|:)|[=!\]]|[<>+*\-%$|,#][.:]?|[?^]\.?|[;\[]:?|
 * [~}"i][.:]|[ACeEIjLor]\.|(?:[_\/\\qsux]|_?\d):)`
 */
const verb = short('{p=!]<>+*-%$|,#?^;[~}"iACeEIjLor_/\\qsux0123456789', (text, i, c) => {
  const n = at(text, i + 1);
  // the lookahead: none of `^:`, `;.`, `=.`, `=:`, `!.`, `!:` starts here
  if (c === 0x5e && n === COLON) return 0;
  if (c === 0x3b && n === DOT) return 0;
  if ((c === 0x3d || c === 0x21) && (n === DOT || n === COLON)) return 0;
  if (c === 0x7b) {
    if (n === DOT) return 2;
    if (n === COLON) return at(text, i + 2) === COLON ? 3 : 2;
    return 1;
  }
  if (c === 0x70) {
    if (n === DOT) return at(text, i + 2) === DOT ? 3 : 2;
    if (n === COLON) return 2;
    // `p` alone isn't a verb (and no other alternative starts with it)
    return 0;
  }
  if (c === 0x3d || c === 0x21 || c === 0x5d) return 1;
  if (VERB_DOT_COLON(text, i)) return withDotOrColon(text, i);
  if (c === 0x3f || c === 0x5e) return n === DOT ? 2 : 1;
  if (c === 0x3b || c === 0x5b) return n === COLON ? 2 : 1;
  if (VERB_NEEDS_DOT_COLON(text, i)) return n === DOT || n === COLON ? 2 : 0;
  if (VERB_NEEDS_DOT(text, i)) return n === DOT ? 2 : 0;
  // `[_\/\\qsux]:` before `_?\d:`
  if (VERB_NEEDS_COLON(text, i) && n === COLON) return 2;
  if (isDigit(c)) return n === COLON ? 2 : 0;
  if (c === UNDERSCORE && isDigit(n) && at(text, i + 2) === COLON) return 3;
  return 0;
});

/** `\d+(?:\.\d+)?` at `i`: the end, or -1. */
function decimalEnd(text: string, i: number): number {
  if (!isDigit(at(text, i))) return -1;
  let e = i + 1;
  while (isDigit(at(text, e))) e++;
  if (at(text, e) === DOT && isDigit(at(text, e + 1))) {
    e += 2;
    while (isDigit(at(text, e))) e++;
  }
  return e;
}

/** `[\da-z]` */
const isDigitOrLower = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x7a);

/** `[\da-z]+` at `i`: the end (`i` for none). */
function digitsOrLowerEnd(text: string, i: number): number {
  while (isDigitOrLower(at(text, i))) i++;
  return i;
}

/** `_?` and then `\d+(?:\.\d+)?` at `i`: the end, or -1. */
function signedDecimalEnd(text: string, i: number): number {
  if (at(text, i) === UNDERSCORE) {
    const e = decimalEnd(text, i + 1);
    if (e >= 0) return e;
  }
  return decimalEnd(text, i);
}

/**
 * `(?!\d:)\d+(?:\.\d+)?(?:(?:ad|ar|[ejpx])_?\d+(?:\.\d+)?)*(?:b_?[\da-z]+(?:\.[\da-z]+)?)?` at
 * `i`: the end, or -1. Everything after the first digits is optional, so each part takes the most
 * it can and the first choice stands.
 */
function numeralEnd(text: string, i: number): number {
  if (isDigit(at(text, i)) && at(text, i + 1) === COLON) return -1;
  let e = decimalEnd(text, i);
  if (e < 0) return -1;
  for (;;) {
    const c = at(text, e);
    let p = -1;
    if (c === 0x61) {
      const d = at(text, e + 1);
      if (d === 0x64 || d === 0x72) p = e + 2;
    } else if (c === 0x65 || c === 0x6a || c === 0x70 || c === 0x78) p = e + 1;
    if (p < 0) break;
    const next = signedDecimalEnd(text, p);
    if (next < 0) break;
    e = next;
  }
  if (at(text, e) === 0x62) {
    let p = e + 1;
    if (at(text, p) === UNDERSCORE && isDigitOrLower(at(text, p + 1))) p++;
    const body = digitsOrLowerEnd(text, p);
    if (body > p) {
      e = body;
      if (at(text, e) === DOT) {
        const fraction = digitsOrLowerEnd(text, e + 1);
        if (fraction > e + 1) e = fraction;
      }
    }
  }
  return e;
}

/** `(?:numeral|_\b(?!\.))` at `j`: the end, or -1. */
function numberBodyEnd(text: string, j: number): number {
  const e = numeralEnd(text, j);
  if (e >= 0) return e;
  if (at(text, j) === UNDERSCORE && !isWord(at(text, j + 1)) && at(text, j + 1) !== DOT) {
    return j + 1;
  }
  return -1;
}

/** `\b_?(?:numeral|_\b(?!\.))` at the word start `i`: the end, or -1. */
function numberEnd(text: string, i: number): number {
  if (at(text, i) === UNDERSCORE) {
    const e = numberBodyEnd(text, i + 1);
    if (e >= 0) return e;
  }
  return numberBodyEnd(text, i);
}

/**
 * `\b_?(?:(?!\d:)\d+(?:\.\d+)?(?:(?:ad|ar|[ejpx])_?\d+(?:\.\d+)?)*(?:b_?[\da-z]+(?:\.[\da-z]+)?)?
 * |_\b(?!\.))`
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    if ((isDigit(c) || c === UNDERSCORE) && startsWord(text, i)) {
      const e = numberEnd(text, i);
      if (e >= 0) return { index: i, length: e - i };
    }
    // no `\b` inside the run of word characters
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

const ADVERB_NEEDS_DOT = isOneOf("bfM");

/** `[~}]|[\/\\]\.?|[bfM]\.|t[.:]` */
const adverb = short("~}/\\bfMt", (text, i, c) => {
  const n = at(text, i + 1);
  if (c === 0x7e || c === 0x7d) return 1;
  if (c === 0x2f || c === 0x5c) return n === DOT ? 2 : 1;
  if (ADVERB_NEEDS_DOT(text, i)) return n === DOT ? 2 : 0;
  if (c === 0x74) return n === DOT || n === COLON ? 2 : 0;
  return 0;
});

/** `[=a][.:]|_\.` */
const operator = short("=a_", (text, i, c) => {
  const n = at(text, i + 1);
  if (c === 0x3d || c === 0x61) return n === DOT || n === COLON ? 2 : 0;
  return c === UNDERSCORE && n === DOT ? 2 : 0;
});

const CONJUNCTION_DOT_COLON = isOneOf(".:@");
const CONJUNCTION_NEEDS_DOT_COLON = isOneOf("!D");
const CONJUNCTION_NEEDS_DOT = isOneOf(";dHT");
const CONJUNCTION_NEEDS_COLON = isOneOf("^LS");

/** `&(?:\.:?|:)?|[.:@][.:]?|[!D][.:]|[;dHT]\.|`:?|[\^LS]:|"` */
const conjunction = short('&.:@!D;dHT`^LS"', (text, i, c) => {
  const n = at(text, i + 1);
  if (c === 0x26) {
    if (n === DOT) return at(text, i + 2) === COLON ? 3 : 2;
    return n === COLON ? 2 : 1;
  }
  if (CONJUNCTION_DOT_COLON(text, i)) return withDotOrColon(text, i);
  if (CONJUNCTION_NEEDS_DOT_COLON(text, i)) return n === DOT || n === COLON ? 2 : 0;
  if (CONJUNCTION_NEEDS_DOT(text, i)) return n === DOT ? 2 : 0;
  if (c === 0x60) return n === COLON ? 2 : 1;
  if (CONJUNCTION_NEEDS_COLON(text, i)) return n === COLON ? 2 : 0;
  return c === 0x22 ? 1 : 0;
});

export const j: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true },
  keyword: { match: keyword },
  verb: { match: verb, alias: "keyword" },
  number: { match: number },
  adverb: { match: adverb, alias: "builtin" },
  operator: { match: operator },
  conjunction: { match: conjunction, alias: "variable" },
  punctuation: { match: oneOf("()") },
};

export const definition: LanguageDefinition = { prism: "j", grammar: j };
