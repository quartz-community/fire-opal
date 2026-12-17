// Dhall as Obsidian has it: prism-dhall.js (no other component changes it, no hook). Token types
// in Obsidian's order: `comment`, `string` (greedy, with `interpolation` inside, whose
// `expression` is Dhall again), `label` (greedy), `url` (greedy), `env` (greedy), `hash`,
// `keyword`, `builtin`, `boolean`, `number`, `operator`, `punctuation`, `class-name`.
//
// Every body here is a loop with one way through (at each position at most one alternative, or
// the exit, can go on), so where a body stops doesn't depend on where it started: the long scans
// are memoized on the text.
import { at, isBoundary, isDigit, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { literal, words } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const QUOTE = 0x27; // '
const DQUOTE = 0x22; // "
const BACKSLASH = 0x5c;
const DOLLAR = 0x24;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const MINUS = 0x2d;
const PLUS = 0x2b;
const DOT = 0x2e;
const SLASH = 0x2f;
const QUESTION = 0x3f;
const EQUALS = 0x3d;

/** `[\da-fA-F]` */
const isHex = (c: number) =>
  (c >= 0x30 && c <= 0x39) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);
/** `[A-Z]` */
const isUpper = (c: number) => c >= 0x41 && c <= 0x5a;

/** The end of the `\w*` that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `[\da-fA-F]*` from `i`: the end. */
function hexEnd(text: string, i: number): number {
  while (i < text.length && isHex(text.charCodeAt(i))) i++;
  return i;
}

/** `\d*` from `i`: the end. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * An end found in the text a fragment is part of (`e`, or -1), as the fragment (at `offset`,
 * `length` long) has it: the scan in the whole text takes the fragment's steps as long as they
 * stay inside it, so an end inside the fragment is its end, and an end after it, or a failure,
 * is a failure there (see kotlin.ts).
 */
function inFragment(e: number, offset: number, length: number): number {
  return e >= 0 && e <= offset + length ? e - offset : -1;
}

// ---------------------------------------------------------------------------------- comments

/**
 * `(?:[^-{]|-(?!\})|\{(?!-))*-\}` from `k` (inside a nested `{-`): the end after its `-}`, or -1.
 * A `-` takes the second alternative unless a `}` follows, a `{` the third unless a `-` follows,
 * so the loop stops at the first `-}` (which closes it) or `{-` (which fails it), and giving
 * characters back leaves none of them in front of a `-}`.
 */
function nestedEnd(root: string, k: number): number {
  return memoized(memo(root, "dhall-nested"), k, (p) => {
    if (p >= root.length) return { done: -1 };
    const c = root.charCodeAt(p);
    if (c === MINUS && at(root, p + 1) === CLOSE_BRACE) return { done: p + 2 };
    if (c === OPEN_BRACE && at(root, p + 1) === MINUS) return { done: -1 };
    return p + 1;
  });
}

/**
 * `\{-(?:[^-{]|-(?!\})|\{(?!-)|\{-(?:…)*-\})*-\}` at `q` (a `{-`): the end, or -1. As in
 * {@link nestedEnd}, with a `{-` opening one nested comment (its failure fails this one).
 * Memoized on the text this one is a fragment of (the pattern isn't greedy).
 */
function blockCommentEnd(text: string, q: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "dhall-block"), q + 2 + offset, (p) => {
    if (p >= root.length) return { done: -1 };
    const c = root.charCodeAt(p);
    if (c === MINUS && at(root, p + 1) === CLOSE_BRACE) return { done: p + 2 };
    if (c === OPEN_BRACE && at(root, p + 1) === MINUS) {
      const end = nestedEnd(root, p + 2);
      return end < 0 ? { done: -1 } : end;
    }
    return p + 1;
  });
  return inFragment(e, offset, text.length);
}

/** `--.*|\{-…-\}`: at each start the line comment first, then the block. */
const comment: Matcher = (text, from) => {
  // both alternatives have a `-` first or second
  for (let q = text.indexOf("-", from); q >= 0; q = text.indexOf("-", q + 1)) {
    if (q - 1 >= from && text.charCodeAt(q - 1) === OPEN_BRACE) {
      const end = blockCommentEnd(text, q - 1);
      if (end >= 0) return { index: q - 1, length: end - q + 1 };
    }
    if (at(text, q + 1) === MINUS) return { index: q, length: nextLineEnd(text, q + 2) - q };
  }
  return null;
};

// ----------------------------------------------------------------------------------- strings

/**
 * `(?:[^"\\]|\\.)*"` from `k` (after a `"`): the end, or -1. A `\` before a line terminator or
 * the end stops the loop in front of a character that isn't a `"`: no match (giving back an
 * escape leaves its `\`, which no alternative but the escape takes).
 */
function doubleQuotedEnd(text: string, k: number): number {
  return memoized(memo(text, "dhall-double"), k, (p) => {
    if (p >= text.length) return { done: -1 };
    const c = text.charCodeAt(p);
    if (c === DQUOTE) return { done: p + 1 };
    if (c === BACKSLASH) {
      return p + 1 < text.length && !isLineTerminator(text.charCodeAt(p + 1))
        ? p + 2
        : { done: -1 };
    }
    return p + 1;
  });
}

/**
 * `(?:[^']|'(?!')|'''|''\$\{)*''(?!'|\$)` from `k` (after the opening `''`): the end, or -1.
 * Quotes come in runs: in a run of r, `'''` takes three while three are left, a last single
 * one is `'(?!')`; two left close the string unless a `$` follows, and with `${` after them
 * they are `''\$\{`. Closing and going on never both work at one position (a close needs no
 * `$` after it, `''${` needs one), so the loop has one way through.
 */
function singleQuotedEnd(text: string, k: number): number {
  return memoized(memo(text, "dhall-single"), k, (p) => {
    if (p >= text.length) return { done: -1 };
    if (text.charCodeAt(p) !== QUOTE) return p + 1;
    let e = p + 1;
    while (e < text.length && text.charCodeAt(e) === QUOTE) e++;
    if ((e - p) % 3 !== 2) return e;
    const c = at(text, e);
    if (c !== DOLLAR) return { done: e };
    return at(text, e + 1) === OPEN_BRACE ? e + 2 : { done: -1 };
  });
}

/** `"…"|''…''`: at each start the double-quoted string first. */
const string: Matcher = (text, from) => {
  let d = nextOccurrence(text, '"', from);
  let s = nextOccurrence(text, "''", from);
  while (d >= 0 || s >= 0) {
    if (d >= 0 && (s < 0 || d < s)) {
      const end = doubleQuotedEnd(text, d + 1);
      if (end >= 0) return { index: d, length: end - d };
      d = nextOccurrence(text, '"', d + 1);
    } else {
      const end = singleQuotedEnd(text, s + 2);
      if (end >= 0) return { index: s, length: end - s };
      s = nextOccurrence(text, "''", s + 1);
    }
  }
  return null;
};

/** `\$\{[^{}]*\}` */
const interpolation: Matcher = (text, from) => {
  for (let q = text.indexOf("${", from); q >= 0; q = text.indexOf("${", q + 1)) {
    let p = q + 2;
    while (p < text.length) {
      const c = text.charCodeAt(p);
      if (c === OPEN_BRACE || c === CLOSE_BRACE) break;
      p++;
    }
    if (at(text, p) === CLOSE_BRACE) return { index: q, length: p + 1 - q };
  }
  return null;
};

/** `(^\$\{)[\s\S]+(?=\}$)` */
const interpolationExpression: Matcher = (text, from) =>
  from === 0 &&
  text.startsWith("${") &&
  text.length >= 4 &&
  text.charCodeAt(text.length - 1) === CLOSE_BRACE
    ? { index: 2, length: text.length - 3 }
    : null;

/** `\$\{|\}` */
const interpolationPunctuation: Matcher = (text, from) => {
  for (let p = from; p < text.length; p++) {
    const c = text.charCodeAt(p);
    if (c === DOLLAR && at(text, p + 1) === OPEN_BRACE) return { index: p, length: 2 };
    if (c === CLOSE_BRACE) return { index: p, length: 1 };
  }
  return null;
};

// ------------------------------------------------------------------------------ label, url, env

/** `` `[^`]*` ``: a backtick and the next one (none: no later backtick has one either). */
const label: Matcher = (text, from) => {
  const q = nextOccurrence(text, "`", from);
  if (q < 0) return null;
  const e = nextOccurrence(text, "`", q + 1);
  return e < 0 ? null : { index: q, length: e + 1 - q };
};

/** `[\w.:%!$&'*+;=@~-]` */
function isUrlChar(c: number): boolean {
  if (isWord(c)) return true;
  switch (c) {
    case 0x2e: // .
    case 0x3a: // :
    case 0x25: // %
    case 0x21: // !
    case 0x24: // $
    case 0x26: // &
    case 0x27: // '
    case 0x2a: // *
    case 0x2b: // +
    case 0x3b: // ;
    case 0x3d: // =
    case 0x40: // @
    case 0x7e: // ~
    case 0x2d: // -
      return true;
  }
  return false;
}

/** The end of the `[\w.:%!$&'*+;=@~-]*` that starts at `i`. */
function urlCharsEnd(text: string, i: number): number {
  while (i < text.length && isUrlChar(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `\bhttps?:\/\/[\w.:%!$&'*+;=@~-]+(?:\/[\w.:%!$&'*+;=@~-]*)*(?:\?[/?\w.:%!$&'*+;=@~-]*)?`: the
 * loops are greedy and nothing after them can fail, so they take all they can.
 */
const url: Matcher = (text, from) => {
  for (
    let q = nextOccurrence(text, "http", from);
    q >= 0;
    q = nextOccurrence(text, "http", q + 1)
  ) {
    if (isWord(at(text, q - 1))) continue;
    let p = q + 4;
    if (at(text, p) === 0x73) p++; // s
    if (!text.startsWith("://", p)) continue;
    p += 3;
    let e = urlCharsEnd(text, p);
    if (e === p) continue;
    while (at(text, e) === SLASH) e = urlCharsEnd(text, e + 1);
    if (at(text, e) === QUESTION) {
      e++;
      for (;;) {
        const c = at(text, e);
        if (c === SLASH || c === QUESTION || (c >= 0 && isUrlChar(c))) e++;
        else break;
      }
    }
    return { index: q, length: e - q };
  }
  return null;
};

/** `"(?:[^"\\=]|\\.)*"` from `k` (after the `"`): the end, or -1. */
function envQuotedEnd(text: string, k: number): number {
  return memoized(memo(text, "dhall-env"), k, (p) => {
    if (p >= text.length) return { done: -1 };
    const c = text.charCodeAt(p);
    if (c === DQUOTE) return { done: p + 1 };
    if (c === EQUALS) return { done: -1 };
    if (c === BACKSLASH) {
      return p + 1 < text.length && !isLineTerminator(text.charCodeAt(p + 1))
        ? p + 2
        : { done: -1 };
    }
    return p + 1;
  });
}

/** `\benv:(?:(?!\d)\w+|"(?:[^"\\=]|\\.)*")` */
const env: Matcher = (text, from) => {
  for (
    let q = nextOccurrence(text, "env:", from);
    q >= 0;
    q = nextOccurrence(text, "env:", q + 1)
  ) {
    if (isWord(at(text, q - 1))) continue;
    const p = q + 4;
    const c = at(text, p);
    if (c >= 0 && isWord(c) && !isDigit(c)) return { index: q, length: wordEnd(text, p) - q };
    if (c === DQUOTE) {
      const e = envQuotedEnd(text, p + 1);
      if (e >= 0) return { index: q, length: e - q };
    }
  }
  return null;
};

/** `^X` for a literal X */
function atStart(s: string): Matcher {
  return (text, from) => (from === 0 && text.startsWith(s) ? { index: 0, length: s.length } : null);
}

/** `[\s\S]+` */
const rest: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

// ----------------------------------------------------------------------------------- hash

/** `\bsha256:[\da-fA-F]{64}\b` */
const hash: Matcher = (text, from) => {
  for (let q = text.indexOf("sha256:", from); q >= 0; q = text.indexOf("sha256:", q + 1)) {
    if (isWord(at(text, q - 1))) continue;
    const p = q + 7;
    if (hexEnd(text, p) - p >= 64 && !isWord(at(text, p + 64))) return { index: q, length: 71 };
  }
  return null;
};

/** `[\da-fA-F]{64}`: the first 64 hex digits in a row. */
const hexDigits64: Matcher = (text, from) => {
  for (let p = from; p < text.length; p++) {
    if (!isHex(text.charCodeAt(p))) continue;
    const e = hexEnd(text, p);
    if (e - p >= 64) return { index: p, length: 64 };
    p = e;
  }
  return null;
};

// ------------------------------------------------------------------------------- keywords

const KEYWORDS = [
  "as",
  "assert",
  "else",
  "forall",
  "if",
  "in",
  "let",
  "merge",
  "missing",
  "then",
  "toMap",
  "using",
  "with",
];
/** The keywords by first character, in order. */
const KEYWORDS_BY_FIRST = new Map<number, string[]>();
for (const w of KEYWORDS) {
  const c = w.charCodeAt(0);
  if (!KEYWORDS_BY_FIRST.has(c)) KEYWORDS_BY_FIRST.set(c, []);
  KEYWORDS_BY_FIRST.get(c)!.push(w);
}

/**
 * `\b(?:as|…|with)\b|\u2200`: one pass for both (`∀` is no word character), so that neither
 * alternative searches past the other's next match.
 */
const keyword: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x2200) return { index: i, length: 1 };
    if (!isWord(c)) continue;
    const e = wordEnd(text, i);
    // a word: only its start can be a `\b` (and only a whole run ends at one)
    if (!isWord(at(text, i - 1))) {
      const candidates = KEYWORDS_BY_FIRST.get(c);
      if (candidates) {
        for (const w of candidates)
          if (e - i === w.length && text.startsWith(w, i)) return { index: i, length: e - i };
      }
    }
    i = e - 1;
  }
  return null;
};

// --------------------------------------------------------------------------------- numbers

/**
 * `\d+(?:\.\d+)?(?:e[+-]?\d+)?\b` at `i` (a digit): the end, or -1. The loops of digits can't
 * give back (a digit after them is no `\b`, no `.`, no `e`), so the choices are: with the
 * fraction and the exponent, with the fraction, with the exponent, neither; the first followed
 * by a `\b` (a character that isn't a word character) wins.
 */
function decimalEnd(text: string, i: number): number {
  const intEnd = digitsEnd(text, i);
  const exponent = (k: number) => {
    if (at(text, k) !== 0x65) return -1; // e
    let p = k + 1;
    const c = at(text, p);
    if (c === PLUS || c === MINUS) p++;
    const e = digitsEnd(text, p);
    return e > p ? e : -1;
  };
  const ends = (k: number) => !isWord(at(text, k));
  if (at(text, intEnd) === DOT && isDigit(at(text, intEnd + 1))) {
    const fracEnd = digitsEnd(text, intEnd + 1);
    const e = exponent(fracEnd);
    if (e >= 0 && ends(e)) return e;
    if (ends(fracEnd)) return fracEnd;
  } else {
    const e = exponent(intEnd);
    if (e >= 0 && ends(e)) return e;
  }
  return ends(intEnd) ? intEnd : -1;
}

/** `(?:0x[\da-fA-F]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)\b` at `i`: the end, or -1. */
function numberCoreEnd(text: string, i: number): number {
  const c = at(text, i);
  if (!isDigit(c)) return -1;
  if (c === 0x30 && at(text, i + 1) === 0x78) {
    const e = hexEnd(text, i + 2);
    if (e > i + 2 && !isWord(at(text, e))) return e;
  }
  return decimalEnd(text, i);
}

/** `\bWORD\b` at `i` */
const wordAtStart = (text: string, i: number, w: string) =>
  text.startsWith(w, i) && !isWord(at(text, i - 1)) && !isWord(at(text, i + w.length));

/** `\bNaN\b|-?\bInfinity\b|[+-]?\b(?:0x[\da-fA-F]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)\b` */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === MINUS || c === PLUS) {
      // `-Infinity`, then a signed number (`\b` after the sign: a word character)
      if (c === MINUS && text.startsWith("Infinity", i + 1) && !isWord(at(text, i + 9)))
        return { index: i, length: 9 };
      const e = numberCoreEnd(text, i + 1);
      if (e >= 0) return { index: i, length: e - i };
      continue;
    }
    if (!isWord(c)) continue;
    // a word character: only at the start of a run is there a `\b`
    if (!isWord(at(text, i - 1))) {
      if (c === 0x4e && wordAtStart(text, i, "NaN")) return { index: i, length: 3 };
      if (c === 0x49 && wordAtStart(text, i, "Infinity")) return { index: i, length: 8 };
      const e = numberCoreEnd(text, i);
      if (e >= 0) return { index: i, length: e - i };
    }
    i = wordEnd(text, i) - 1;
  }
  return null;
};

// ------------------------------------------------------------------------------- operators

/** `[+*#@=:?<>|\\∧⩓≡⫽λ→]` */
function isOperatorChar(c: number): boolean {
  switch (c) {
    case 0x2b: // +
    case 0x2a: // *
    case 0x23: // #
    case 0x40: // @
    case 0x3d: // =
    case 0x3a: // :
    case 0x3f: // ?
    case 0x3c: // <
    case 0x3e: // >
    case 0x7c: // |
    case 0x5c: // \
    case 0x2227:
    case 0x2a53:
    case 0x2261:
    case 0x2afd:
    case 0x03bb:
    case 0x2192:
      return true;
  }
  return false;
}

/** The operator at `i`, by the regex's alternatives in order: its length, or 0. */
function operatorAt(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const d = at(text, i + 1);
  switch (c) {
    case SLASH:
      if (d === BACKSLASH) return 2; // /\
      if (d === SLASH)
        return at(text, i + 2) === BACKSLASH && at(text, i + 3) === BACKSLASH ? 4 : 2;
      return 0;
    case 0x26: // &&
      return d === 0x26 ? 2 : 0;
    case 0x7c: // ||, |
      return d === 0x7c ? 2 : 1;
    case EQUALS: // ===, ==, =
      if (d === EQUALS) return at(text, i + 2) === EQUALS ? 3 : 2;
      return 1;
    case 0x21: // !=
      return d === EQUALS ? 2 : 0;
    case MINUS: // ->
      return d === 0x3e ? 2 : 0;
    case PLUS: // ++, +
      return d === PLUS ? 2 : 1;
    case 0x3a: // ::, :
      return d === 0x3a ? 2 : 1;
  }
  return isOperatorChar(c) ? 1 : 0;
}

/** `\/\\|\/\/\\\\|&&|\|\||===|[!=]=|\/\/|->|\+\+|::|[+*#@=:?<>|\\…]` */
const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const length = operatorAt(text, i);
    if (length) return { index: i, length };
  }
  return null;
};

/** `\.\.|[{}\[\](),./]` */
const punctuation: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    switch (text.charCodeAt(i)) {
      case DOT:
        return { index: i, length: at(text, i + 1) === DOT ? 2 : 1 };
      case OPEN_BRACE:
      case CLOSE_BRACE:
      case 0x5b: // [
      case 0x5d: // ]
      case 0x28: // (
      case 0x29: // )
      case 0x2c: // ,
      case SLASH:
        return { index: i, length: 1 };
    }
  }
  return null;
};

/** `\b[A-Z]\w*\b`: a run of word characters that starts with a capital letter. */
const className: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    const e = wordEnd(text, i);
    if (isUpper(c) && isBoundary(text, i)) return { index: i, length: e - i };
    i = e - 1;
  }
  return null;
};

// ------------------------------------------------------------------------------- grammar

/** `${…}`'s `expression`: Dhall again (set below). */
const expression: Pattern = {
  match: interpolationExpression,
  alias: "language-dhall",
};

export const dhall: Grammar = {
  comment: { match: comment },
  string: {
    match: string,
    greedy: true,
    inside: {
      interpolation: {
        match: interpolation,
        inside: {
          expression,
          punctuation: { match: interpolationPunctuation },
        },
      },
    },
  },
  label: { match: label, greedy: true },
  url: { match: url, greedy: true },
  env: {
    match: env,
    greedy: true,
    inside: {
      function: { match: atStart("env") },
      operator: { match: atStart(":") },
      variable: { match: rest },
    },
  },
  hash: {
    match: hash,
    inside: {
      function: { match: literal("sha256") },
      operator: { match: literal(":") },
      number: { match: hexDigits64 },
    },
  },
  keyword: { match: keyword },
  builtin: { match: words(["None", "Some"]) },
  boolean: { match: words(["False", "True"]) },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: punctuation },
  "class-name": { match: className },
};

// `${…}` holds Dhall again
expression.inside = dhall;

export const definition: LanguageDefinition = { prism: "dhall", grammar: dhall };
