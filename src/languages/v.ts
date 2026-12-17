// V as Obsidian has it: prism-v.js, which extends clike (no other component changes it). Token
// types in Obsidian's order (`scripts/dump-grammar.ts v 3`): clike's comments, V's `char`
// (inserted before `string`), V's string (greedy, with interpolations whose expression is V
// again), `class-name`, `keyword`, clike's `boolean`, `generic-function` (inserted before
// `function`), clike's `function`, `number`, `attribute` and `generic` (inserted before
// `operator`), `operator`, clike's `punctuation`, and `builtin` last.
import { at, isDigit, isLineStart, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { nextOccurrence } from "../core/textindex";
import { clikeMatchers, quotedEnd } from "./clike";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const BACKTICK = 0x60;

/** The end of the `\w*` that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

// ---------------------------------------------------------------------------------------- chars

/**
 * `` `(?:\\`|\\?[^`]{1,2})` `` at `b` (a backtick): the end, or -1. In the regex's order: an
 * escaped backtick; then a backslash and two, then one, character; then (no backslash) two, then
 * one, character. `[^`]` takes a backslash and line breaks too.
 */
function charEnd(text: string, b: number): number {
  const c = (k: number) => at(text, b + k);
  const other = (k: number) => b + k < text.length && c(k) !== BACKTICK;
  if (c(1) === BACKSLASH) {
    if (c(2) === BACKTICK && c(3) === BACKTICK) return b + 4;
    if (other(2)) {
      if (other(3) && c(4) === BACKTICK) return b + 5;
      if (c(3) === BACKTICK) return b + 4;
    }
  }
  if (other(1)) {
    if (other(2) && c(3) === BACKTICK) return b + 4;
    if (c(2) === BACKTICK) return b + 3;
  }
  return -1;
}

/** The char pattern: the first backtick that starts one. */
const char: Matcher = (text, from) => {
  for (let b = text.indexOf("`", from); b >= 0; b = text.indexOf("`", b + 1)) {
    const end = charEnd(text, b);
    if (end >= 0) return { index: b, length: end - b };
  }
  return null;
};

// -------------------------------------------------------------------------------------- strings

/**
 * `r?(["'])(?:\\(?:\r\n|[\s\S])|(?!\1)[^\\\r\n])*\1` (greedy): the body is clike's string
 * (`quotedEnd`, memoized). A string that closes from a quote `q` starts at the `r` before it, if
 * there is one at `from` or later (`r?` has no `\b`: `bar"x"` gives `r"x"`); a quote that doesn't
 * close fails at the `r` before it too. Quotes by lookup: the pattern is greedy.
 */
const string: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "'", from);
  while (dq >= 0 || sq >= 0) {
    let q: number;
    if (sq < 0 || (dq >= 0 && dq < sq)) {
      q = dq;
      dq = nextOccurrence(text, '"', q + 1);
    } else {
      q = sq;
      sq = nextOccurrence(text, "'", q + 1);
    }
    const end = quotedEnd(text, q);
    if (end < 0) continue;
    const s = q > from && text.charCodeAt(q - 1) === 0x72 ? q - 1 : q;
    return { index: s, length: end - s };
  }
  return null;
};

// -------------------------------------------------------------------------------- interpolation

/**
 * `[^X]*` up to `close` from `i` (the set is `close` and `open`): the position of `close`, or -1
 * when `open` or the end comes first.
 */
function closeBefore(text: string, i: number, open: number, close: number): number {
  for (let k = i; k < text.length; k++) {
    const c = text.charCodeAt(k);
    if (c === close) return k;
    if (c === open) return -1;
  }
  return -1;
}

/**
 * `\{[^{}]*\}|\w+(?:\.\w+(?:\([^\(\)]*\))?|\[[^\[\]]+\])*` at `i`: the end, or -1. Nothing follows
 * it in the regex, so every quantifier keeps its first (greedy) success: the loop never gives an
 * iteration back.
 */
function interpolationEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c === 0x7b) {
    const close = closeBefore(text, i + 1, 0x7b, 0x7d);
    return close < 0 ? -1 : close + 1;
  }
  if (c < 0 || !isWord(c)) return -1;
  let k = wordEnd(text, i + 1);
  for (;;) {
    const d = at(text, k);
    if (d === 0x2e && isWord(at(text, k + 1))) {
      k = wordEnd(text, k + 2);
      if (at(text, k) === 0x28) {
        const close = closeBefore(text, k + 1, 0x28, 0x29);
        if (close >= 0) k = close + 1;
      }
    } else if (d === 0x5b) {
      const close = closeBefore(text, k + 1, 0x5b, 0x5d);
      if (close <= k + 1) return k;
      k = close + 1;
    } else {
      return k;
    }
  }
}

/**
 * `((?:^|[^\\])(?:\\{2})*)\$…` (lookbehind; not greedy, so `^` is the fragment's start): a `$`
 * after an even run of backslashes, which starts after a character that isn't one (the
 * lookbehind's start, at `from` or later) or at the start. A run of backslashes can't start the
 * lookbehind (`[^\\]`), so a `$` has one possible start, and later `$`s have later starts.
 */
const interpolation: Matcher = (text, from) => {
  for (let d = text.indexOf("$", from); d >= 0; d = text.indexOf("$", d + 1)) {
    let k = d;
    while (k > 0 && text.charCodeAt(k - 1) === BACKSLASH) k--;
    if ((d - k) % 2 !== 0) continue;
    if ((k === 0 ? 0 : k - 1) < from) continue;
    const end = interpolationEnd(text, d + 1);
    if (end >= 0) return { index: d, length: end - d };
  }
  return null;
};

/** `^\$\w[\s\S]*$`: the whole text. */
const interpolationVariable: Matcher = (text, from) =>
  from === 0 && at(text, 0) === 0x24 && isWord(at(text, 1))
    ? { index: 0, length: text.length }
    : null;

/** `^\$\{|\}$`: `${` at the start, or else a `}` that ends the text. */
const interpolationPunctuation: Matcher = (text, from) => {
  if (from === 0 && text.startsWith("${")) return { index: 0, length: 2 };
  const last = text.length - 1;
  return last >= from && text.charCodeAt(last) === 0x7d ? { index: last, length: 1 } : null;
};

/** `[\s\S]+` */
const rest: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

// ---------------------------------------------------------------------------------- class names

/**
 * `(\b(?:enum|interface|struct|type)\s+)(?:C\.)?\w+` (lookbehind): at a word start, a keyword
 * (they start with different letters), space, then `C.` and a word, or else a word (`C.` with no
 * word after it gives `C`). `\s+` gives back nothing a word could start with.
 */
const className: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const first = text.charCodeAt(s);
    if (!isWord(first)) continue;
    if (s === 0 || !isWord(text.charCodeAt(s - 1))) {
      const kw =
        first === 0x65
          ? "enum"
          : first === 0x69
            ? "interface"
            : first === 0x73
              ? "struct"
              : first === 0x74
                ? "type"
                : undefined;
      if (kw && text.startsWith(kw, s) && isSpace(at(text, s + kw.length))) {
        const q = skipSpace(text, s + kw.length);
        if (at(text, q) === 0x43 && at(text, q + 1) === 0x2e && isWord(at(text, q + 2)))
          return { index: q, length: wordEnd(text, q + 3) - q };
        const e = wordEnd(text, q);
        if (e > q) return { index: q, length: e - q };
      }
    }
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

// ------------------------------------------------------------------------------------- keywords

const KEYWORDS = [
  "__global",
  "as",
  "asm",
  "assert",
  "atomic",
  "break",
  "chan",
  "const",
  "continue",
  "defer",
  "else",
  "embed",
  "enum",
  "fn",
  "for",
  // go(?:to)?: the longer one first
  "goto",
  "go",
  "if",
  "import",
  "in",
  "interface",
  "is",
  "lock",
  "match",
  "module",
  "mut",
  "none",
  "or",
  "pub",
  "return",
  "rlock",
  "select",
  "shared",
  "sizeof",
  "static",
  "struct",
  "typeof",
  "type",
  "union",
  "unsafe",
];

/** The words after `$` and `#`, by that character. */
const MARKED: Record<number, readonly string[]> = {
  0x24: ["else", "for", "if"],
  0x23: ["flag", "include"],
};

/** The keywords by first character, in the regex's order. */
const BY_FIRST: Array<string[] | undefined> = [];
for (const w of KEYWORDS) (BY_FIRST[w.charCodeAt(0)] ??= []).push(w);

/** The first of `list` at `i` that ends before a non-word character: its length, or 0. */
function wordFrom(text: string, i: number, list: readonly string[] | undefined): number {
  if (list) {
    for (const w of list) {
      if (text.startsWith(w, i) && !isWord(at(text, i + w.length))) return w.length;
    }
  }
  return 0;
}

/**
 * `(?:\b(?:__global|as|…)|\$(?:else|for|if)|#(?:flag|include))\b`: a word from the list at a word
 * start, or `$`/`#` and one of theirs (no `\b` before the `$` or `#`), with `\b` after (each
 * word ends with a word character). The list's alternatives are tried in order, so `as` failing
 * its `\b` leaves `asm`.
 */
const keyword: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (isWord(c)) {
      if (i === 0 || !isWord(text.charCodeAt(i - 1))) {
        const length = wordFrom(text, i, BY_FIRST[c]);
        if (length > 0) return { index: i, length };
      }
      // past the word: no `\b` inside it
      while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
      continue;
    }
    const length = wordFrom(text, i + 1, MARKED[c]);
    if (length > 0) return { index: i, length: length + 1 };
  }
  return null;
};

// ------------------------------------------------------------------------------------- generics

/** `\w+` */
const wordRun: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    if (isWord(text.charCodeAt(i))) return { index: i, length: wordEnd(text, i + 1) - i };
  }
  return null;
};

/** `^\w+` */
const leadingWord: Matcher = (text, from) => {
  if (from !== 0) return null;
  const e = wordEnd(text, 0);
  return e > 0 ? { index: 0, length: e } : null;
};

/** `<\w+>` at `l` (a `<`): the end, or -1. */
function angleEnd(text: string, l: number): number {
  const e = wordEnd(text, l + 1);
  return e > l + 1 && at(text, e) === 0x3e ? e + 1 : -1;
}

/** `<\w+>` */
const angle: Matcher = (text, from) => {
  for (let l = text.indexOf("<", from); l >= 0; l = text.indexOf("<", l + 1)) {
    const end = angleEnd(text, l);
    if (end >= 0) return { index: l, length: end - l };
  }
  return null;
};

/**
 * `\b\w+\s*<\w+>(?=\()`: from each `<`, back over space and a word, which must start at `from`
 * or later at a `\b`. Every quantifier is greedy and gives back nothing the next part takes, so
 * the word before the space is the only candidate, and `<`s in order give the matches in order.
 */
const genericFunction: Matcher = (text, from) => {
  for (let l = text.indexOf("<", from); l >= 0; l = text.indexOf("<", l + 1)) {
    const end = angleEnd(text, l);
    if (end < 0 || at(text, end) !== 0x28) continue;
    let r = l;
    while (r > from && isSpace(text.charCodeAt(r - 1))) r--;
    const wordEndAt = r;
    while (r > from && isWord(text.charCodeAt(r - 1))) r--;
    if (r === wordEndAt) continue;
    // a word that reaches `from` may continue before it: no `\b` there
    if (r === from && r > 0 && isWord(text.charCodeAt(r - 1))) continue;
    return { index: r, length: end - r };
  }
  return null;
};

/** `<\w+>(?=\s*[\)\{])` */
const generic: Matcher = (text, from) => {
  for (let l = text.indexOf("<", from); l >= 0; l = text.indexOf("<", l + 1)) {
    const end = angleEnd(text, l);
    if (end < 0) continue;
    const c = at(text, skipSpace(text, end));
    if (c === 0x29 || c === 0x7b) return { index: l, length: end - l };
  }
  return null;
};

// -------------------------------------------------------------------------------------- numbers

/** `[a-f\d]` with the `i` flag (ASCII only without `u`). */
function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
}

/** `[01]` */
function isBinary(c: number): boolean {
  return c === 0x30 || c === 0x31;
}

/** `[0-7]` */
function isOctal(c: number): boolean {
  return c >= 0x30 && c <= 0x37;
}

/** `D+(?:_D+)*` at `i` for the digit class `digit`: the end (`i` when there is no digit). */
function groupedEnd(text: string, i: number, digit: (c: number) => boolean): number {
  if (!digit(at(text, i))) return i;
  let k = i + 1;
  for (;;) {
    while (k < text.length && digit(text.charCodeAt(k))) k++;
    if (at(text, k) === 0x5f && digit(at(text, k + 1))) k += 2;
    else return k;
  }
}

/**
 * The number at the word start `s` (a digit), or -1: `0x…`, `0b…`, `0o…` (any case), then
 * decimal, each followed by `\b`. The prefixed forms take only word characters, so giving any
 * back leaves one next: only the whole run can end at a `\b`. A decimal's fraction can be
 * dropped (the `.` is a `\b`): `1.5x` and `1.x` give `1`.
 */
function numberEnd(text: string, s: number): number {
  if (text.charCodeAt(s) === 0x30) {
    const x = at(text, s + 1) | 0x20;
    const digit = x === 0x78 ? isHex : x === 0x62 ? isBinary : x === 0x6f ? isOctal : undefined;
    if (digit) {
      const e = groupedEnd(text, s + 2, digit);
      if (e > s + 2 && !isWord(at(text, e))) return e;
    }
  }
  const r = groupedEnd(text, s, isDigit);
  if (at(text, r) === 0x2e && isDigit(at(text, r + 1))) {
    const f = groupedEnd(text, r + 1, isDigit);
    if (!isWord(at(text, f))) return f;
    return r;
  }
  return isWord(at(text, r)) ? -1 : r;
}

const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    // a word: only its start is a `\b` before a word character
    if (isDigit(c) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      const e = numberEnd(text, i);
      if (e >= 0) return { index: i, length: e - i };
    }
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

// ----------------------------------------------------------------------------------- attributes

const ATTRIBUTES = [
  "deprecated",
  "direct_array_access",
  "flag",
  "inline",
  "live",
  "ref_only",
  "typedef",
  "unsafe_fn",
  "windows_stdcall",
];

/**
 * `(^[\t ]*)\[(?:deprecated|…)\]` (`m` flag, lookbehind; not greedy, so `^` also holds at the
 * fragment's start): a `[` with only tabs and spaces between it and a line start at `from` or
 * later.
 */
const attribute: Matcher = (text, from) => {
  for (let b = text.indexOf("[", from); b >= 0; b = text.indexOf("[", b + 1)) {
    let t = b;
    while (t > from) {
      const c = text.charCodeAt(t - 1);
      if (c === 0x09 || c === 0x20) t--;
      else break;
    }
    if (!isLineStart(text, t)) continue;
    for (const name of ATTRIBUTES) {
      if (text.startsWith(name, b + 1) && at(text, b + 1 + name.length) === 0x5d)
        return { index: b, length: name.length + 2 };
    }
  }
  return null;
};

// ----------------------------------------------------------------------------------- operators

/**
 * `~|\?|[*\/%^!=]=?|\+[=+]?|-[=-]?|\|[=|]?|&(?:=|&|\^=?)?|>(?:>=?|=)?|<(?:<=?|=|-)?|:=|\.\.\.?`
 * at `i`: the length, or 0.
 */
function operatorLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const next = at(text, i + 1);
  switch (c) {
    case 0x7e: // ~
    case 0x3f: // ?
      return 1;
    case 0x2a: // *
    case 0x2f: // /
    case 0x25: // %
    case 0x5e: // ^
    case 0x21: // !
    case 0x3d: // =
      return next === 0x3d ? 2 : 1;
    case 0x2b: // +
    case 0x2d: // -
    case 0x7c: // |
      return next === 0x3d || next === c ? 2 : 1;
    case 0x26: // &
      if (next === 0x3d || next === 0x26) return 2;
      if (next === 0x5e) return at(text, i + 2) === 0x3d ? 3 : 2;
      return 1;
    case 0x3e: // >
      if (next === 0x3e) return at(text, i + 2) === 0x3d ? 3 : 2;
      return next === 0x3d ? 2 : 1;
    case 0x3c: // <
      if (next === 0x3c) return at(text, i + 2) === 0x3d ? 3 : 2;
      return next === 0x3d || next === 0x2d ? 2 : 1;
    case 0x3a: // :
      return next === 0x3d ? 2 : 0;
    case 0x2e: // .
      if (next !== 0x2e) return 0;
      return at(text, i + 2) === 0x2e ? 3 : 2;
    default:
      return 0;
  }
}

const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const length = operatorLength(text, i);
    if (length > 0) return { index: i, length } satisfies Match;
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

const BUILTINS = [
  // any(?:_float|_int)?
  "any_float",
  "any_int",
  "any",
  "bool",
  "byteptr",
  "byte",
  "charptr",
  "f32",
  "f64",
  "i8",
  "i16",
  "i64",
  "i128",
  "int",
  "rune",
  "size_t",
  "string",
  "u16",
  "u32",
  "u64",
  "u128",
  "voidptr",
];

/** V's matchers. */
export const vMatchers = {
  char,
  string,
  interpolation,
  interpolationVariable,
  interpolationPunctuation,
  rest,
  className,
  keyword,
  genericFunction,
  leadingWord,
  angle,
  number,
  attribute,
  generic,
  operator,
  wordRun,
  builtin: words(BUILTINS),
};

const c = clikeMatchers;
const v_ = vMatchers;

/** `generic`'s inside, which `generic-function`'s `generic` shares (prism-v.js). */
const genericInside: Grammar = {
  punctuation: { match: oneOf("<>") },
  "class-name": { match: v_.wordRun },
};

/** The expression of an interpolation: V again (set below, once `v` exists). */
const expression: Pattern = { match: v_.rest };

export const v: Grammar = {
  comment: [
    { match: c.blockComment, greedy: true },
    { match: c.lineComment, greedy: true },
  ],
  char: { match: v_.char, alias: "rune" },
  string: {
    match: v_.string,
    greedy: true,
    alias: "quoted-string",
    inside: {
      interpolation: {
        match: v_.interpolation,
        inside: {
          "interpolation-variable": { match: v_.interpolationVariable, alias: "variable" },
          "interpolation-punctuation": {
            match: v_.interpolationPunctuation,
            alias: "punctuation",
          },
          "interpolation-expression": expression,
        },
      },
    },
  },
  "class-name": { match: v_.className },
  keyword: { match: v_.keyword },
  boolean: { match: c.boolean },
  "generic-function": {
    match: v_.genericFunction,
    inside: {
      function: { match: v_.leadingWord },
      generic: { match: v_.angle, inside: genericInside },
    },
  },
  function: { match: c.function },
  number: { match: v_.number },
  attribute: {
    match: v_.attribute,
    alias: "annotation",
    inside: {
      punctuation: { match: oneOf("[]") },
      keyword: { match: v_.wordRun },
    },
  },
  generic: { match: v_.generic, inside: genericInside },
  operator: { match: v_.operator },
  punctuation: { match: c.punctuation },
  builtin: { match: v_.builtin },
};

expression.inside = v;

export const definition: LanguageDefinition = { prism: "v", grammar: v };
