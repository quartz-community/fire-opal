// Pure as Obsidian has it: prism-pure.js. Token types in Obsidian's order (the effective grammar is
// `scripts/dump-grammar.ts pure 3`).
//
// prism-pure.js inserts an `inline-lang-<lang>` type before `inline-lang` for each of C, C++ and
// Fortran (all loaded before it in Obsidian): `%< -*- c++ -*- … %>` is tokenized with that
// language, and a plain `%< … %>` with C. Their inside is a clone of `inline-lang`'s (`lang`,
// `delimiter`) with a clone of the language as `rest`; the clones are alike to C's, C++'s and
// Fortran's grammars, so those are reused. The keyword and function word lists are in
// `pure-words.ts` (spelled out from the regexes).
import { at, isBoundary, isDigit, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, memoized, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import { c } from "./c";
import { cpp } from "./cpp";
import type { LanguageDefinition } from "./definition";
import { fortran } from "./fortran";
import { PURE_FUNCTIONS, PURE_KEYWORDS } from "./pure-words";

const SPACE = 0x20;
const DOT = 0x2e;
const UNDERSCORE = 0x5f;
const BACKSLASH = 0x5c;
const QUOTE = 0x22;

/** The end of the run of word characters that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

function digitsEnd(text: string, i: number): number {
  while (isDigit(at(text, i))) i++;
  return i;
}

/** An ASCII letter in lower case (`i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

function isLetter(c: number): boolean {
  const l = lower(c);
  return l >= 0x61 && l <= 0x7a;
}

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

// ------------------------------------------------------------------------------------- comments

/** `(^|[^\\])\/\*[\s\S]*?\*\/` (lookbehind): a block comment needs its `*\/`. */
const blockComment: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "/*", from); q >= 0; q = nextOccurrence(text, "/*", q + 1)) {
    // the lookbehind character must be at `from` or later (or `^` at 0)
    if (q !== 0 && (q - 1 < from || text.charCodeAt(q - 1) === BACKSLASH)) continue;
    const close = nextBlockClose(text, q + 2);
    // a later comment would need a `*/` further on
    if (close < 0) return null;
    return { index: q, length: close + 2 - q };
  }
  return null;
};

/** `(^|[^\\:])\/\/.*` (lookbehind) */
const lineComment: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "//", from); q >= 0; q = nextOccurrence(text, "//", q + 1)) {
    if (q !== 0) {
      if (q - 1 < from) continue;
      const b = text.charCodeAt(q - 1);
      if (b === BACKSLASH || b === 0x3a) continue;
    }
    return { index: q, length: nextLineEnd(text, q + 2) - q };
  }
  return null;
};

/** `#!.+` */
const shebang: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "#!", from); q >= 0; q = nextOccurrence(text, "#!", q + 1)) {
    if (q + 2 < text.length && !isLineTerminator(text.charCodeAt(q + 2)))
      return { index: q, length: nextLineEnd(text, q + 3) - q };
  }
  return null;
};

// ---------------------------------------------------------------------------------- inline code

/** `-*-` at `i` */
function isMarker(text: string, i: number): boolean {
  return text.startsWith("-*-", i);
}

function spacesEnd(text: string, i: number): number {
  while (text.charCodeAt(i) === SPACE) i++;
  return i;
}

/**
 * `%< *-\*- *<name>\d* *-\*-[\s\S]+?%>` (i flag; `name` in lower case): a block of code in a
 * language. Its header has no `%`, so a later `%<` starts after it and would need a `%>` further
 * on.
 */
function inlineLanguage(name: string): Matcher {
  return (text, from) => {
    for (let q = nextOccurrence(text, "%<", from); q >= 0; q = nextOccurrence(text, "%<", q + 2)) {
      let k = spacesEnd(text, q + 2);
      if (!isMarker(text, k)) continue;
      k = spacesEnd(text, k + 3);
      if (!startsWithI(text, name, k)) continue;
      k = spacesEnd(text, digitsEnd(text, k + name.length));
      if (!isMarker(text, k)) continue;
      const close = nextOccurrence(text, "%>", k + 4);
      if (close < 0) return null;
      return { index: q, length: close + 2 - q };
    }
    return null;
  };
}

/** `%<[\s\S]+?%>` (greedy) */
const inlineCode: Matcher = (text, from) => {
  const q = nextOccurrence(text, "%<", from);
  if (q < 0) return null;
  // a later `%<` would need a `%>` further on
  const close = nextOccurrence(text, "%>", q + 3);
  return close < 0 ? null : { index: q, length: close + 2 - q };
};

/** `(^%< *)-\*-.+?-\*-` (lookbehind): the header's language, at the start of the block only. */
const lang: Matcher = (text, from) => {
  if (from !== 0 || !text.startsWith("%<")) return null;
  const k = spacesEnd(text, 2);
  if (!isMarker(text, k)) return null;
  const a = k + 3;
  // `.+?`: at least one character, then the first `-*-`, all on the line
  if (a >= text.length || isLineTerminator(text.charCodeAt(a))) return null;
  for (let j = a + 1; j + 3 <= text.length; j++) {
    if (isMarker(text, j)) return { index: k, length: j + 3 - k };
    if (isLineTerminator(text.charCodeAt(j))) return null;
  }
  return null;
};

/** `^%<.*|%>$` (no `m`: the start and the end of the text) */
const delimiter: Matcher = (text, from) => {
  if (from === 0 && text.startsWith("%<")) return { index: 0, length: nextLineEnd(text, 2) };
  const last = text.length - 2;
  return last >= from && text.startsWith("%>", last) ? { index: last, length: 2 } : null;
};

// -------------------------------------------------------------------------------------- strings

/**
 * The end of `(?:\\.|[^"\\\r\n])*"` from `k` (after the opening quote), or -1. A backslash can
 * only be taken with the character after it, so there is nothing to backtrack into: the loop
 * stops at the first `"` it reaches as a character of its own.
 */
function stringBodyEnd(text: string, k: number): number {
  return memoized(memo(text, "pure-string"), k, (i) => {
    if (i >= text.length) return { done: -1 };
    const ch = text.charCodeAt(i);
    if (ch === QUOTE) return { done: i + 1 };
    if (ch === BACKSLASH) {
      if (i + 1 >= text.length || isLineTerminator(text.charCodeAt(i + 1))) return { done: -1 };
      return i + 2;
    }
    if (ch === 0x0a || ch === 0x0d) return { done: -1 };
    return i + 1;
  });
}

/** `"(?:\\.|[^"\\\r\n])*"` (greedy) */
const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    const end = stringBodyEnd(text, q + 1);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

// -------------------------------------------------------------------------------------- numbers

function isHex(ch: number): boolean {
  return isDigit(ch) || (lower(ch) >= 0x61 && lower(ch) <= 0x66);
}

/**
 * `\b(?:inf|nan)\b|\b0x[\da-f]+|(?:\b(?:0b)?\d+(?:\.\d+)?|\B\.\d+)(?:e[+-]?\d+)?L?` (i flag) at
 * `p`: the end, or -1.
 */
function numberEnd(text: string, p: number): number {
  const ch = at(text, p);
  if (ch === DOT) {
    // `\B\.\d+`: no word character before the dot
    if (isWord(at(text, p - 1)) || !isDigit(at(text, p + 1))) return -1;
    return suffixEnd(text, digitsEnd(text, p + 2));
  }
  if (!isWord(ch) || isWord(at(text, p - 1))) return -1;
  if ((startsWithI(text, "inf", p) || startsWithI(text, "nan", p)) && !isWord(at(text, p + 3)))
    return p + 3;
  if (ch === 0x30 && lower(at(text, p + 1)) === 0x78 && isHex(at(text, p + 2))) {
    let e = p + 3;
    while (isHex(at(text, e))) e++;
    return e;
  }
  if (!isDigit(ch)) return -1;
  // `(?:0b)?` is taken when digits follow it, else given back
  let e =
    ch === 0x30 && lower(at(text, p + 1)) === 0x62 && isDigit(at(text, p + 2))
      ? digitsEnd(text, p + 3)
      : digitsEnd(text, p + 1);
  if (at(text, e) === DOT && isDigit(at(text, e + 1))) e = digitsEnd(text, e + 2);
  return suffixEnd(text, e);
}

/** `(?:e[+-]?\d+)?L?` (i flag) at `i`: the end. */
function suffixEnd(text: string, i: number): number {
  if (lower(at(text, i)) === 0x65) {
    let k = i + 1;
    const sign = at(text, k);
    if (sign === 0x2b || sign === 0x2d) k++;
    if (isDigit(at(text, k))) i = digitsEnd(text, k + 1);
  }
  return lower(at(text, i)) === 0x6c ? i + 1 : i;
}

/** `((?:\.\.)?)` + the number (lookbehind): after `..`, the number starts after it. */
const number: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (ch === DOT) {
      if (at(text, i + 1) === DOT) {
        // the group takes `..` first; given back, the number at the first dot fails (a dot
        // after it)
        const e = numberEnd(text, i + 2);
        if (e >= 0) return { index: i + 2, length: e - i - 2 };
        continue;
      }
      const e = numberEnd(text, i);
      if (e >= 0) return { index: i, length: e - i };
      continue;
    }
    if (!isWord(ch)) continue;
    // a word: only its start is a `\b`
    if (!isWord(at(text, i - 1))) {
      const e = numberEnd(text, i);
      if (e >= 0) return { index: i, length: e - i };
    }
    i = wordEnd(text, i + 1) - 1;
  }
  return null;
};

// ---------------------------------------------------------------------------------------- words

/**
 * `\b(?:…)\b` for words of word characters only: a match is a whole word in the list. A word that
 * reaches back before `from` has no `\b` at `from`.
 */
function wholeWords(list: readonly string[]): Matcher {
  const set = new Set(list);
  let longest = 0;
  let shortest = Infinity;
  for (const w of list) {
    longest = Math.max(longest, w.length);
    shortest = Math.min(shortest, w.length);
  }
  return (text, from) => {
    const n = text.length;
    for (let s = from; s < n; s++) {
      if (!isWord(text.charCodeAt(s))) continue;
      const e = wordEnd(text, s + 1);
      if ((s === 0 || !isWord(text.charCodeAt(s - 1))) && e - s <= longest && e - s >= shortest) {
        if (set.has(text.slice(s, e))) return { index: s, length: e - s };
      }
      s = e;
    }
    return null;
  };
}

/** `\b__[a-z]+__\b` (i flag): a whole word. */
const special: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    const e = wordEnd(text, s + 1);
    if (
      (s === 0 || !isWord(text.charCodeAt(s - 1))) &&
      e - s >= 5 &&
      text.charCodeAt(s) === UNDERSCORE &&
      text.charCodeAt(s + 1) === UNDERSCORE &&
      text.charCodeAt(e - 1) === UNDERSCORE &&
      text.charCodeAt(e - 2) === UNDERSCORE
    ) {
      let k = s + 2;
      while (k < e - 2 && isLetter(text.charCodeAt(k))) k++;
      if (k === e - 2) return { index: s, length: e - s };
    }
    s = e;
  }
  return null;
};

// ------------------------------------------------------------------------------------ operators

/** ``[!"#$%&'*+,\-.\/:<=>?@\\^`|~¡-¿×-÷⃐-⯿]`` */
const OPERATOR_ASCII = new Uint8Array(128);
for (const ch of "!\"#$%&'*+,-./:<=>?@\\^`|~") OPERATOR_ASCII[ch.charCodeAt(0)] = 1;
function isOperatorChar(ch: number): boolean {
  if (ch < 128) return ch >= 0 && OPERATOR_ASCII[ch] === 1;
  return (ch >= 0xa1 && ch <= 0xbf) || (ch >= 0xd7 && ch <= 0xf7) || (ch >= 0x20d0 && ch <= 0x2bff);
}

/** `\b_+\b` at `i` (a whole word of underscores): its end, or -1. */
function underscoresEnd(text: string, i: number): number {
  if (at(text, i) !== UNDERSCORE || isWord(at(text, i - 1))) return -1;
  let e = i + 1;
  while (at(text, e) === UNDERSCORE) e++;
  // given back, an underscore follows: no `\b` either
  return isWord(at(text, e)) ? -1 : e;
}

const WORD_OPERATORS = new Set(["and", "div", "mod", "not", "or"]);

/** `(?:[…]|\b_+\b)+|\b(?:and|div|mod|not|or)\b` */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const ch = text.charCodeAt(s);
    let e = s;
    for (;;) {
      if (isOperatorChar(at(text, e))) e++;
      else {
        const u = underscoresEnd(text, e);
        if (u < 0) break;
        e = u;
      }
    }
    if (e > s) return { index: s, length: e - s };
    if (!isWord(ch)) continue;
    const w = wordEnd(text, s + 1);
    if (isBoundary(text, s) && w - s <= 3 && WORD_OPERATORS.has(text.slice(s, w)))
      return { index: s, length: w - s };
    s = w - 1;
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

const langPattern: Pattern = { match: lang, alias: "comment" };
const delimiterPattern: Pattern = { match: delimiter, alias: "punctuation" };

function inlineInside(rest: Grammar): Grammar {
  return { lang: langPattern, delimiter: delimiterPattern, rest };
}

const cInside = inlineInside(c);

export const pure: Grammar = {
  comment: [{ match: blockComment }, { match: lineComment }, { match: shebang }],
  "inline-lang-c": { match: inlineLanguage("c"), inside: cInside },
  "inline-lang-cpp": { match: inlineLanguage("c++"), inside: inlineInside(cpp) },
  "inline-lang-fortran": { match: inlineLanguage("fortran"), inside: inlineInside(fortran) },
  "inline-lang": { match: inlineCode, greedy: true, inside: cInside },
  string: { match: string, greedy: true },
  number: { match: number },
  keyword: { match: wholeWords(PURE_KEYWORDS) },
  function: { match: wholeWords(PURE_FUNCTIONS) },
  special: { match: special, alias: "builtin" },
  operator: { match: operator },
  punctuation: { match: oneOf("(){}[];,|") },
};

export const definition: LanguageDefinition = { prism: "pure", grammar: pure };
