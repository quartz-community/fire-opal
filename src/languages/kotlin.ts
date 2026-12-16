// Kotlin as Obsidian has it: prism-kotlin.js, which extends clike (no other component changes
// it). Token types in Obsidian's order (`scripts/dump-grammar.ts kotlin 3`): clike's comments,
// Kotlin's `string-literal` (two patterns, not greedy, with interpolations) and `char`, then
// `annotation`, `keyword`, clike's `boolean`, `label`, Kotlin's two `function` patterns, `number`,
// `operator`, and clike's `punctuation`. clike's `class-name` and `string` are deleted.
import { at, isDigit, isLineTerminator, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { located, memo, memoized, nextOccurrence } from "../core/textindex";
import { clikeMatchers } from "./clike";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const QUOTE = 0x22;
const APOSTROPHE = 0x27;
const DOLLAR = 0x24;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const BACKTICK = 0x60;

// -------------------------------------------------------------------------------- interpolation

/**
 * `\{[^{}]*\}` at `k` (a `{`): the end, or -1. `[^{}]*` takes everything up to the next brace
 * (line breaks and quotes too), which has to be a `}`.
 */
function bracedEnd(text: string, k: number): number {
  const open = nextOccurrence(text, "{", k + 1);
  const close = nextOccurrence(text, "}", k + 1);
  if (close < 0 || (open >= 0 && open < close)) return -1;
  return close + 1;
}

/**
 * `\$(?:(?!\{)|\{[^{}]*\})` at `k` (a `$`): the end, or -1. A `$` not before a `{` is the `$`
 * alone; before a `{`, only the braces can follow.
 */
function dollarUnitEnd(text: string, k: number): number {
  return at(text, k + 1) === OPEN_BRACE ? bracedEnd(text, k + 1) : k + 1;
}

/** `[a-z_]` with the `i` flag (ASCII only without `u`). */
function isNameStart(c: number): boolean {
  return (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;
}

/** `\$(?:[a-z_]\w*|\{[^{}]*\})` (`i` flag) at `p` (a `$`): the end, or -1. */
function interpolationEnd(text: string, p: number): number {
  const c = at(text, p + 1);
  if (isNameStart(c)) {
    let k = p + 2;
    while (k < text.length && isWord(text.charCodeAt(k))) k++;
    return k;
  }
  return c === OPEN_BRACE ? bracedEnd(text, p + 1) : -1;
}

/** `interpolation` in a multi-line string: `\$(?:[a-z_]\w*|\{[^{}]*\})` (`i` flag). */
const multilineInterpolation: Matcher = (text, from) => {
  for (let p = text.indexOf("$", from); p >= 0; p = text.indexOf("$", p + 1)) {
    const end = interpolationEnd(text, p);
    if (end >= 0) return { index: p, length: end - p };
  }
  return null;
};

/**
 * `interpolation` in a single-line string: `((?:^|[^\\])(?:\\{2})*)\$(?:[a-z_]\w*|\{[^{}]*\})`
 * (`i` flag, lookbehind). The group is one character that isn't a backslash (or the start of
 * the text) and an even number of backslashes: for a `$` at `p` after a run of `b` backslashes
 * (the whole run: a shorter one leaves a backslash before it), `b` has to be even, and the match
 * starts at `p - b - 1` (or at 0 when the run reaches the start), which has to be `from` or later.
 * Those starts are in the order of the `$`s.
 */
const singlelineInterpolation: Matcher = (text, from) => {
  for (let p = text.indexOf("$", from); p >= 0; p = text.indexOf("$", p + 1)) {
    let r = p;
    while (r > 0 && text.charCodeAt(r - 1) === BACKSLASH) r--;
    if ((p - r) % 2 !== 0) continue;
    // the start: the character before the run, or the start of the text (`^`)
    const start = r === 0 ? 0 : r - 1;
    if (start < from) continue;
    const end = interpolationEnd(text, p);
    if (end >= 0) return { index: p, length: end - p };
  }
  return null;
};

/**
 * `^\$\{?|\}$` (no `m` flag): a `$` (and a `{`) at the start of the text, else a `}` that ends
 * it.
 */
const interpolationPunctuation: Matcher = (text, from) => {
  if (from === 0 && at(text, 0) === DOLLAR)
    return { index: 0, length: at(text, 1) === OPEN_BRACE ? 2 : 1 };
  const last = text.length - 1;
  if (last >= from && text.charCodeAt(last) === CLOSE_BRACE) return { index: last, length: 1 };
  return null;
};

/** `[\s\S]+` */
const rest: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

// -------------------------------------------------------------------------------------- strings

/**
 * A string's end found in the text a fragment is part of (`e`, or -1), as the fragment (at
 * `offset`, `length` long) has it. Both string patterns aren't greedy: they run on the text
 * between tokens, and each match leaves a new fragment. A memo of the fragment would be lost
 * with it, and every quote that opens no string would scan to the end again (`"""}${` repeated:
 * the `""` of each `"""` is a string, and the scan from the quote after it fails only at the last
 * `${`). The scan in the whole text takes the fragment's steps as long as they stay inside it, so
 * an end inside the fragment is its end, and an end after it, or a failure, is a failure there
 * (its steps reach its end, or a `${` whose `}` lies after it, or the same failure).
 */
function inFragment(e: number, offset: number, length: number): number {
  return e >= 0 && e <= offset + length ? e - offset : -1;
}

/**
 * `"""(?:[^$]|\$(?:(?!\{)|\{[^{}]*\}))*?"""` at `q` (a `"""`): the end, or -1. The lazy loop
 * tries `"""` before each unit, so the first `"""` the units reach closes it; a `${` without its
 * `}` (another `{` first, or none) fails it. Units have no choices, so where the body from a
 * position ends doesn't depend on where the string started: memoized, on the text this one is a
 * fragment of (see `inFragment`).
 */
function tripleQuotedEnd(text: string, q: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "kotlin-multiline"), q + 3 + offset, (k) => {
    if (k >= root.length) return { done: -1 };
    const c = root.charCodeAt(k);
    if (c === QUOTE && at(root, k + 1) === QUOTE && at(root, k + 2) === QUOTE)
      return { done: k + 3 };
    if (c !== DOLLAR) return k + 1;
    const end = dollarUnitEnd(root, k);
    return end < 0 ? { done: -1 } : end;
  });
  return inFragment(e, offset, text.length);
}

/** `string-literal[0]`: the first `"""` that starts a closed multi-line string. */
const multilineString: Matcher = (text, from) => {
  for (let q = text.indexOf('"""', from); q >= 0; q = text.indexOf('"""', q + 1)) {
    const end = tripleQuotedEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/**
 * `"(?:[^"\\\r\n$]|\\.|\$(?:(?!\{)|\{[^{}]*\}))*"` at `q` (a `"`): the end, or -1. No unit starts
 * with a `"` (the braces may hold one), so giving units back can't put a `"` next: the first `"`
 * the units reach closes it. A CR or LF fails it, as does a backslash before a line terminator
 * (U+2028 too: `.`) or the end, and a `${` without its `}`. Memoized, on the text this one is a
 * fragment of (see `inFragment`).
 */
function quotedEnd(text: string, q: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "kotlin-singleline"), q + 1 + offset, (k) => {
    if (k >= root.length) return { done: -1 };
    const c = root.charCodeAt(k);
    if (c === QUOTE) return { done: k + 1 };
    if (c === BACKSLASH) {
      if (k + 1 >= root.length || isLineTerminator(root.charCodeAt(k + 1))) return { done: -1 };
      return k + 2;
    }
    if (c === DOLLAR) {
      const end = dollarUnitEnd(root, k);
      return end < 0 ? { done: -1 } : end;
    }
    return c === 0x0a || c === 0x0d ? { done: -1 } : k + 1;
  });
  return inFragment(e, offset, text.length);
}

/** `string-literal[1]`: the first `"` that starts a closed single-line string. */
const singlelineString: Matcher = (text, from) => {
  for (let q = text.indexOf('"', from); q >= 0; q = text.indexOf('"', q + 1)) {
    const end = quotedEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

// ---------------------------------------------------------------------------------------- chars

/** `[a-fA-F0-9]` */
function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
}

/**
 * `'(?:[^'\\\r\n]|\\(?:.|u[a-fA-F0-9]{0,4}))'` at `q` (a `'`): the end, or -1. After a
 * backslash, `.` is tried first (`'\u'`); then `u` and up to four hex digits, all of them (giving
 * one back leaves a hex digit before the closing `'`).
 */
function charEnd(text: string, q: number): number {
  const c = at(text, q + 1);
  if (c < 0 || c === APOSTROPHE || c === 0x0a || c === 0x0d) return -1;
  if (c !== BACKSLASH) return at(text, q + 2) === APOSTROPHE ? q + 3 : -1;
  const e = at(text, q + 2);
  if (e >= 0 && !isLineTerminator(e) && at(text, q + 3) === APOSTROPHE) return q + 4;
  if (e !== 0x75) return -1;
  let k = q + 3;
  while (k < q + 7 && isHex(at(text, k))) k++;
  return at(text, k) === APOSTROPHE ? k + 1 : -1;
}

/** `char` (greedy): the first `'` that starts one. */
const char: Matcher = (text, from) => {
  for (let q = text.indexOf("'", from); q >= 0; q = text.indexOf("'", q + 1)) {
    const end = charEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

// ----------------------------------------------------------------------------------- annotation

/** The end of the `\w*` run from `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `(?:[A-Z]\w*|\[[^\]]+\])` at `k`: the end, or -1. */
function annotationNameEnd(text: string, k: number): number {
  const c = at(text, k);
  if (c >= 0x41 && c <= 0x5a) return wordEnd(text, k + 1);
  if (c !== 0x5b) return -1;
  const close = nextOccurrence(text, "]", k + 1);
  return close > k + 1 ? close + 1 : -1;
}

/**
 * `\B@(?:\w+:)?(?:[A-Z]\w*|\[[^\]]+\])`: a `@` with no word character before it (`\B`). The
 * prefix `\w+:` is tried first (all of the word, then a `:`); if the name after it fails, the
 * name right after the `@`.
 */
const annotation: Matcher = (text, from) => {
  for (let p = text.indexOf("@", from); p >= 0; p = text.indexOf("@", p + 1)) {
    if (p > 0 && isWord(text.charCodeAt(p - 1))) continue;
    const w = wordEnd(text, p + 1);
    if (w > p + 1 && at(text, w) === 0x3a) {
      const end = annotationNameEnd(text, w + 1);
      if (end >= 0) return { index: p, length: end - p };
    }
    const end = annotationNameEnd(text, p + 1);
    if (end >= 0) return { index: p, length: end - p };
  }
  return null;
};

// -------------------------------------------------------------------------------------- keyword

const KEYWORDS = [
  "abstract",
  "actual",
  "annotation",
  "as",
  "break",
  "by",
  "catch",
  "class",
  "companion",
  "const",
  "constructor",
  "continue",
  "crossinline",
  "data",
  "do",
  "dynamic",
  "else",
  "enum",
  "expect",
  "external",
  "final",
  "finally",
  "for",
  "fun",
  "get",
  "if",
  "import",
  "in",
  "infix",
  "init",
  "inline",
  "inner",
  "interface",
  "internal",
  "is",
  "lateinit",
  "noinline",
  "null",
  "object",
  "open",
  "operator",
  "out",
  "override",
  "package",
  "private",
  "protected",
  "public",
  "reified",
  "return",
  "sealed",
  "set",
  "super",
  "suspend",
  "tailrec",
  "this",
  "throw",
  "to",
  "try",
  "typealias",
  "val",
  "var",
  "vararg",
  "when",
  "where",
  "while",
];

/** The keywords by first character. */
const KEYWORDS_BY_FIRST: Array<string[] | undefined> = [];
for (const w of KEYWORDS) (KEYWORDS_BY_FIRST[w.charCodeAt(0)] ??= []).push(w);

/** Whether the word that starts at `w` is one of `byFirst`'s (all of it: `\b` after). */
function isWholeWord(text: string, w: number, byFirst: Array<string[] | undefined>): number {
  const list = byFirst[text.charCodeAt(w)];
  if (!list) return 0;
  for (const kw of list) {
    if (text.startsWith(kw, w) && !isWord(at(text, w + kw.length))) return kw.length;
  }
  return 0;
}

/**
 * `(^|[^.])\b(?:abstract|…|while)\b` (lookbehind): a keyword that is a whole word (`\b` on both
 * sides), after a character that isn't a `.` (or at the start of the text). The lookbehind
 * character is the one right before the word, and has to be at `from` or later: a word that
 * starts at `from` only counts at the start of the text.
 */
const keyword: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    const start = i;
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
    // a word start (no word character before it) whose lookbehind character, before it, is at
    // `from` or later and no `.`; at 0 it is `^`
    if (start > 0) {
      const before = text.charCodeAt(start - 1);
      if (start === from || isWord(before) || before === 0x2e) continue;
    }
    const length = isWholeWord(text, start, KEYWORDS_BY_FIRST);
    if (length) return { index: start, length };
  }
  return null;
};

// ---------------------------------------------------------------------------------------- label

/**
 * `\b\w+@|@\w+\b`: a word with a `@` after it (all of the word: `\b` before), or a `@` with a word
 * after it. Both have a `@`: from one to the next, the word before it (which starts before it)
 * comes first. A word that reaches `from` continues before it if a word character is there.
 */
const label: Matcher = (text, from) => {
  for (let p = text.indexOf("@", from); p >= 0; p = text.indexOf("@", p + 1)) {
    let r = p;
    while (r > from && isWord(text.charCodeAt(r - 1))) r--;
    if (r < p && !(r === from && r > 0 && isWord(text.charCodeAt(r - 1))))
      return { index: r, length: p + 1 - r };
    const e = wordEnd(text, p + 1);
    if (e > p + 1) return { index: p, length: e - p };
  }
  return null;
};

// ------------------------------------------------------------------------------------- function

/** `` `[^\r\n`]+` `` at `b` (a backtick): the end, or -1. */
function backtickNameEnd(text: string, b: number): number {
  let k = b + 1;
  while (k < text.length) {
    const c = text.charCodeAt(k);
    if (c === BACKTICK) return k > b + 1 ? k + 1 : -1;
    if (c === 0x0a || c === 0x0d) return -1;
    k++;
  }
  return -1;
}

/** `(?=\s*X)` at `k`: whether `X` (a character code) comes after the spaces. */
function before(text: string, k: number, x: number): boolean {
  return at(text, skipSpace(text, k)) === x;
}

/**
 * `function[0]`: `` (?:`[^\r\n`]+`|\b\w+)(?=\s*\() `` (greedy). A backticked name, or a whole word
 * (`\b` before it, and giving back part of it leaves a word character before the spaces), with a
 * `(` after the spaces.
 */
const functionCall: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === BACKTICK) {
      const end = backtickNameEnd(text, i);
      if (end >= 0 && before(text, end, 0x28)) return { index: i, length: end - i };
      continue;
    }
    if (!isWord(c)) continue;
    const atStart = i === 0 || !isWord(text.charCodeAt(i - 1));
    const start = i;
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
    if (atStart && before(text, i + 1, 0x28)) return { index: start, length: i + 1 - start };
  }
  return null;
};

/**
 * `function[1]`: `` (\.)(?:`[^\r\n`]+`|\w+)(?=\s*\{) `` (greedy, lookbehind): after a `.` (at
 * `from` or later), a backticked name or a word (all of it, no `\b`), with a `{` after the spaces.
 */
const functionBlock: Matcher = (text, from) => {
  for (let p = text.indexOf(".", from); p >= 0; p = text.indexOf(".", p + 1)) {
    const c = at(text, p + 1);
    let end = -1;
    if (c === BACKTICK) end = backtickNameEnd(text, p + 1);
    else if (c >= 0 && isWord(c)) end = wordEnd(text, p + 1);
    if (end >= 0 && before(text, end, OPEN_BRACE)) return { index: p + 1, length: end - p - 1 };
  }
  return null;
};

// -------------------------------------------------------------------------------------- numbers

/** The end of `X+(?:_X+)*` from `i` (`X` is `accept`), or `i` if there is no `X` at `i`. */
function groupsEnd(text: string, i: number, accept: (c: number) => boolean): number {
  if (!accept(at(text, i))) return i;
  let k = i + 1;
  for (;;) {
    while (k < text.length && accept(text.charCodeAt(k))) k++;
    if (at(text, k) === 0x5f && accept(at(text, k + 1))) k += 2;
    else return k;
  }
}

const isBinary = (c: number) => c === 0x30 || c === 0x31;

/**
 * The number at the word start `s` (a digit), or -1. Every alternative ends with a word
 * character, so the final `\b` needs a non-word character after it: giving back digits, a `_`
 * group, an exponent or a suffix leaves a word character there. Only dropping the fraction
 * leaves a `.` next: `1.5x` is `1`.
 */
function numberEnd(text: string, s: number): number {
  if (text.charCodeAt(s) === 0x30) {
    const x = at(text, s + 1);
    // 0[xX][\da-fA-F]+(?:_[\da-fA-F]+)*, then 0[bB][01]+(?:_[01]+)*
    const accept = x === 0x78 || x === 0x58 ? isHex : x === 0x62 || x === 0x42 ? isBinary : null;
    if (accept) {
      const k = groupsEnd(text, s + 2, accept);
      if (k > s + 2 && !isWord(at(text, k))) return k;
    }
  }
  // \d+(?:_\d+)*(?:\.\d+(?:_\d+)*)?(?:[eE][+-]?\d+(?:_\d+)*)?[fFL]?
  const whole = groupsEnd(text, s, isDigit);
  let k = whole;
  let fraction = false;
  if (at(text, k) === 0x2e && isDigit(at(text, k + 1))) {
    k = groupsEnd(text, k + 1, isDigit);
    fraction = true;
  }
  const e = at(text, k);
  if (e === 0x65 || e === 0x45) {
    let d = k + 1;
    const sign = at(text, d);
    if (sign === 0x2b || sign === 0x2d) d++;
    if (isDigit(at(text, d))) k = groupsEnd(text, d, isDigit);
  }
  const f = at(text, k);
  if (f === 0x66 || f === 0x46 || f === 0x4c) k++;
  if (!isWord(at(text, k))) return k;
  return fraction ? whole : -1;
}

/** `number`: at a word start that is a digit. */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    if (isDigit(c) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      const end = numberEnd(text, i);
      if (end >= 0) return { index: i, length: end - i };
    }
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

// ------------------------------------------------------------------------------------ operators

/**
 * `\+[+=]?|-[-=>]?|==?=?|!(?:!|==?)?|[\/*%<>]=?|[?:]:?|\.\.|&&|\|\|` at `i`: the length, or 0.
 */
function operatorLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const next = at(text, i + 1);
  switch (c) {
    case 0x2b: // +
      return next === 0x2b || next === 0x3d ? 2 : 1;
    case 0x2d: // -
      return next === 0x2d || next === 0x3d || next === 0x3e ? 2 : 1;
    case 0x3d: // =
      return next === 0x3d ? (at(text, i + 2) === 0x3d ? 3 : 2) : 1;
    case 0x21: // !
      if (next === 0x21) return 2;
      return next === 0x3d ? (at(text, i + 2) === 0x3d ? 3 : 2) : 1;
    case 0x2f: // /
    case 0x2a: // *
    case 0x25: // %
    case 0x3c: // <
    case 0x3e: // >
      return next === 0x3d ? 2 : 1;
    case 0x3f: // ?
    case 0x3a: // :
      return next === 0x3a ? 2 : 1;
    case 0x2e: // .
      return next === 0x2e ? 2 : 0;
    case 0x26: // &
    case 0x7c: // |
      return next === c ? 2 : 0;
    default:
      return 0;
  }
}

const OPERATOR_WORDS: Array<string[] | undefined> = [];
for (const w of ["and", "inv", "or", "shl", "shr", "ushr", "xor"])
  (OPERATOR_WORDS[w.charCodeAt(0)] ??= []).push(w);

/** `operator`: a symbol, or `\b(?:and|inv|or|shl|shr|ushr|xor)\b` (a whole word). */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (isWord(c)) {
      const atStart = i === 0 || !isWord(text.charCodeAt(i - 1));
      if (atStart) {
        const length = isWholeWord(text, i, OPERATOR_WORDS);
        if (length) return { index: i, length };
      }
      while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
      continue;
    }
    const length = operatorLength(text, i);
    if (length > 0) return { index: i, length } satisfies Match;
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

/** Kotlin's matchers. */
export const kotlinMatchers = {
  multilineString,
  singlelineString,
  multilineInterpolation,
  singlelineInterpolation,
  interpolationPunctuation,
  rest,
  char,
  annotation,
  keyword,
  label,
  functionCall,
  functionBlock,
  number,
  operator,
};

const c = clikeMatchers;
const k = kotlinMatchers;

/** The expression of an interpolation: Kotlin again (set below, once `kotlin` exists). */
const expression: Pattern = { match: k.rest };

const interpolationInside: Grammar = {
  "interpolation-punctuation": { match: k.interpolationPunctuation, alias: "punctuation" },
  expression,
};

export const kotlin: Grammar = {
  comment: [
    { match: c.blockComment, greedy: true },
    { match: c.lineComment, greedy: true },
  ],
  "string-literal": [
    {
      match: k.multilineString,
      alias: "multiline",
      inside: {
        interpolation: { match: k.multilineInterpolation, inside: interpolationInside },
        string: { match: k.rest },
      },
    },
    {
      match: k.singlelineString,
      alias: "singleline",
      inside: {
        interpolation: { match: k.singlelineInterpolation, inside: interpolationInside },
        string: { match: k.rest },
      },
    },
  ],
  char: { match: k.char, greedy: true },
  annotation: { match: k.annotation, alias: "builtin" },
  keyword: { match: k.keyword },
  boolean: { match: c.boolean },
  label: { match: k.label, alias: "symbol" },
  function: [
    { match: k.functionCall, greedy: true },
    { match: k.functionBlock, greedy: true },
  ],
  number: { match: k.number },
  operator: { match: k.operator },
  punctuation: { match: c.punctuation },
};

expression.inside = kotlin;

export const definition: LanguageDefinition = { prism: "kotlin", grammar: kotlin };
