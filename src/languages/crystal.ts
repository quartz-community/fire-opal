// Crystal as Obsidian has it: prism-crystal.js, which extends Ruby (no other component changes
// it). Token types in Obsidian's order (`scripts/dump-grammar.ts crystal 3`): Ruby's `comment`,
// then Crystal's `attribute` (`@[…]`), `expansion` (`{{…}}`, `{%…%}`) and `char`, then Ruby's
// literals, `class-name`, `regex-literal`, `variable`, `symbol` and `method-definition`, Crystal's
// `keyword` (two patterns), clike's `boolean`, Ruby's `builtin` and `constant`, Crystal's
// `number`, Ruby's `double-colon`, Crystal's `operator` (`->` and Ruby's) and `punctuation`.
//
// Ruby's matchers are reused as they are. Ruby's grammar objects are not: `extend` clones them,
// and the clone's interpolation `content` (Ruby in Ruby) holds Crystal, so every literal with
// interpolations has its own inside grammar here.
import {
  at,
  isBoundary,
  isDigit,
  isLineTerminator,
  isSpace,
  isWord,
  skipSpace,
} from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { literal, oneOf, words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import { clikeMatchers } from "./clike";
import type { LanguageDefinition } from "./definition";
import { rubyMatchers } from "./ruby";

const BACKSLASH = 0x5c;
const APOSTROPHE = 0x27;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const PERCENT = 0x25;
const CR = 0x0d;
const LF = 0x0a;

// ------------------------------------------------------------------------------------ attribute

/**
 * `attribute`: `@\[.*?\]`. From an `@[`, the first `]` before the end of its line. When the line
 * ends first, every `@[` up to that line end fails too (their first `]` is the same one or later),
 * so the search goes on after it.
 */
const attribute: Matcher = (text, from) => {
  let k = from;
  for (;;) {
    const o = nextOccurrence(text, "@[", k);
    if (o < 0) return null;
    const close = nextOccurrence(text, "]", o + 2);
    if (close < 0) return null;
    const end = nextLineEnd(text, o + 2);
    if (close < end) return { index: o, length: close + 1 - o };
    k = end;
  }
};

/** The attribute's `delimiter`: `^@\[|\]$` */
const attributeDelimiter: Matcher = (text, from) => {
  if (from === 0 && text.startsWith("@[")) return { index: 0, length: 2 };
  const last = text.length - 1;
  return last >= from && text.charCodeAt(last) === 0x5d ? { index: last, length: 1 } : null;
};

/** The attribute's name: `^(\s*)\w+` (lookbehind): a word after spaces at the start. */
const attributeName: Matcher = (text, from) => {
  if (from !== 0) return null;
  const s = skipSpace(text, 0);
  let e = s;
  while (e < text.length && isWord(text.charCodeAt(e))) e++;
  return e > s ? { index: s, length: e - s } : null;
};

/** `args`: `\S(?:[\s\S]*\S)?`: from the first non-space character to the last one. */
const args: Matcher = (text, from) => {
  let s = from;
  while (s < text.length && isSpace(text.charCodeAt(s))) s++;
  if (s >= text.length) return null;
  let e = text.length;
  while (isSpace(text.charCodeAt(e - 1))) e--;
  return { index: s, length: e - s };
};

// ------------------------------------------------------------------------------------ expansion

/**
 * `expansion`: `\{(?:\{.*?\}|%.*?%)\}`. `{{` up to the first `}}` after it, `{%` up to the first
 * `%}` after it, neither across a line end. The two kinds of opener are tried in the order they
 * come; one that fails skips every opener of its kind up to its line end (they fail the same way).
 */
const expansion: Matcher = (text, from) => {
  // the next opener of each kind still to try (-2: not looked up yet)
  let brace = -2;
  let percent = -2;
  let braceFrom = from;
  let percentFrom = from;
  for (;;) {
    if (brace === -2) brace = nextOccurrence(text, "{{", braceFrom);
    if (percent === -2) percent = nextOccurrence(text, "{%", percentFrom);
    if (brace < 0 && percent < 0) return null;
    const isBrace = percent < 0 || (brace >= 0 && brace < percent);
    const o = isBrace ? brace : percent;
    const close = nextOccurrence(text, isBrace ? "}}" : "%}", o + 2);
    const end = nextLineEnd(text, o + 2);
    if (close >= 0 && close < end) return { index: o, length: close + 2 - o };
    // no closer on this line: the same for this kind's openers up to the line end
    if (close < 0) {
      if (isBrace) brace = -1;
      else percent = -1;
    } else if (isBrace) {
      braceFrom = end;
      brace = -2;
    } else {
      percentFrom = end;
      percent = -2;
    }
  }
};

/**
 * The expansion's `content`: `^(\{.)[\s\S]+(?=.\}$)` (lookbehind). Between the first two
 * characters (a `{` and one that isn't a line terminator) and the last two (one that isn't a line
 * terminator and the `}` that ends the text), at least one character.
 */
const expansionContent: Matcher = (text, from) => {
  const n = text.length;
  if (from !== 0 || n < 5 || text.charCodeAt(0) !== OPEN_BRACE) return null;
  if (isLineTerminator(text.charCodeAt(1)) || text.charCodeAt(n - 1) !== CLOSE_BRACE) return null;
  if (isLineTerminator(text.charCodeAt(n - 2))) return null;
  return { index: 2, length: n - 4 };
};

/** The expansion's `delimiter`: `^\{[\{%]|[\}%]\}$` */
const expansionDelimiter: Matcher = (text, from) => {
  if (from === 0 && text.charCodeAt(0) === OPEN_BRACE) {
    const c = at(text, 1);
    if (c === OPEN_BRACE || c === PERCENT) return { index: 0, length: 2 };
  }
  const n = text.length;
  if (n - 2 >= from && text.charCodeAt(n - 1) === CLOSE_BRACE) {
    const c = text.charCodeAt(n - 2);
    if (c === CLOSE_BRACE || c === PERCENT) return { index: n - 2, length: 2 };
  }
  return null;
};

// ----------------------------------------------------------------------------------------- char

/** `[A-Fa-f0-9]` */
function isHex(c: number): boolean {
  return (c >= 0x30 && c <= 0x39) || ((c | 0x20) >= 0x61 && (c | 0x20) <= 0x66);
}

/** The end of the run of hex digits at `k`, at most `max` of them. */
function hexEnd(text: string, k: number, max: number): number {
  const stop = Math.min(text.length, k + max);
  while (k < stop && isHex(text.charCodeAt(k))) k++;
  return k;
}

/**
 * `'(?:[^\\\r\n]{1,2}|\\(?:.|u(?:[A-Fa-f0-9]{1,4}|\{[A-Fa-f0-9]{1,6}\})))'` at `q` (a `'`): the
 * end, or -1. One or two characters other than a backslash, CR and LF (two first; an apostrophe
 * is one of them: `'''`), or a backslash and one character but a line terminator, or `\u` and up
 * to four hex digits, or `\u{` up to six hex digits `}`. Hex digits given back leave a hex digit
 * where the `'` has to be, so only the whole run counts.
 */
function charEnd(text: string, q: number): number {
  const c = at(text, q + 1);
  if (c < 0) return -1;
  if (c !== BACKSLASH) {
    if (c === CR || c === LF) return -1;
    const d = at(text, q + 2);
    if (d >= 0 && d !== BACKSLASH && d !== CR && d !== LF && at(text, q + 3) === APOSTROPHE)
      return q + 4;
    return d === APOSTROPHE ? q + 3 : -1;
  }
  const d = at(text, q + 2);
  if (d >= 0 && !isLineTerminator(d) && at(text, q + 3) === APOSTROPHE) return q + 4;
  if (d !== 0x75) return -1;
  // `u`
  if (at(text, q + 3) === OPEN_BRACE) {
    const e = hexEnd(text, q + 4, 6);
    if (e > q + 4 && at(text, e) === CLOSE_BRACE && at(text, e + 1) === APOSTROPHE) return e + 2;
    return -1;
  }
  const e = hexEnd(text, q + 3, 4);
  return e > q + 3 && at(text, e) === APOSTROPHE ? e + 1 : -1;
}

/**
 * `char` (greedy): the first `'` that starts a char. Prism searches again after every match and
 * in every rematch, and each search passes the same failed starts: where the first match from a
 * position is doesn't depend on where the search started, so it is memoized.
 */
const char: Matcher = (text, from) => {
  let found = -1;
  const q = memoized(memo(text, "crystal-next-char"), from, (k) => {
    const q = nextOccurrence(text, "'", k);
    if (q < 0) return { done: -1 };
    found = charEnd(text, q);
    return found >= 0 ? { done: q } : q + 1;
  });
  if (q < 0) return null;
  if (found < 0) found = charEnd(text, q);
  return { index: q, length: found - q };
};

// -------------------------------------------------------------------------------------- keywords

/**
 * `keyword[1]`: `(\.\s*)(?:is_a|responds_to)\?` (lookbehind). After a `.` (at `from` or later)
 * and whitespace.
 */
const typeQuery: Matcher = (text, from) => {
  for (let d = text.indexOf(".", from); d >= 0; d = text.indexOf(".", d + 1)) {
    const k = skipSpace(text, d + 1);
    if (text.startsWith("is_a?", k)) return { index: k, length: 5 };
    if (text.startsWith("responds_to?", k)) return { index: k, length: 12 };
  }
  return null;
};

// --------------------------------------------------------------------------------------- numbers

/** The end of the run at `k` of characters `test` accepts. */
function runEnd(text: string, k: number, test: (c: number) => boolean): number {
  while (k < text.length && test(text.charCodeAt(k))) k++;
  return k;
}

const isBinaryOrUnderscore = (c: number) => c === 0x30 || c === 0x31 || c === 0x5f;
const isBinary = (c: number) => c === 0x30 || c === 0x31;
const isOctalOrUnderscore = (c: number) => (c >= 0x30 && c <= 0x37) || c === 0x5f;
const isOctal = (c: number) => c >= 0x30 && c <= 0x37;
const isHexOrUnderscore = (c: number) => isHex(c) || c === 0x5f;
const isDigitOrUnderscore = (c: number) => isDigit(c) || c === 0x5f;

/**
 * `(?:_(?:[uif](?:8|16|32|64))?)?\b` at `g`: the end, or -1 (the type suffix's choices in the
 * regex's order, each needing a word boundary after it).
 */
function suffixEnd(text: string, g: number): number {
  if (text.charCodeAt(g) === 0x5f) {
    const t = at(text, g + 1);
    if (t === 0x75 || t === 0x69 || t === 0x66) {
      let e = -1;
      if (at(text, g + 2) === 0x38) e = g + 3;
      else if (
        text.startsWith("16", g + 2) ||
        text.startsWith("32", g + 2) ||
        text.startsWith("64", g + 2)
      )
        e = g + 4;
      if (e >= 0 && isBoundary(text, e)) return e;
    }
    if (isBoundary(text, g + 1)) return g + 1;
  }
  return isBoundary(text, g) ? g : -1;
}

/**
 * `P[S_]*S` after a prefix ending at `k` (`S` the digits, `S_` with `_`), then the suffix: the
 * runs's ends that follow a digit, longest first.
 */
function prefixedEnd(
  text: string,
  k: number,
  withUnderscore: (c: number) => boolean,
  digit: (c: number) => boolean,
): number {
  const r = runEnd(text, k, withUnderscore);
  for (let p = r; p > k; p--) {
    if (!digit(text.charCodeAt(p - 1))) continue;
    const g = suffixEnd(text, p);
    if (g >= 0) return g;
  }
  return -1;
}

/** `(?:[eE][+-]?[\d_]*\d)?` then the suffix, at `f`: the end, or -1. */
function exponentEnd(text: string, f: number): number {
  const c = at(text, f);
  if (c === 0x65 || c === 0x45) {
    let s = f + 1;
    const sign = at(text, s);
    // without the sign, `[\d_]*\d` can't start at a `+` or `-`
    if (sign === 0x2b || sign === 0x2d) s++;
    const g = prefixedEnd(text, s, isDigitOrUnderscore, isDigit);
    if (g >= 0) return g;
  }
  return suffixEnd(text, f);
}

/** `(?:\.[\d_]*\d)?`, the exponent and the suffix, at `e`: the end, or -1. */
function fractionEnd(text: string, e: number): number {
  if (at(text, e) === 0x2e) {
    const r = runEnd(text, e + 1, isDigitOrUnderscore);
    for (let q = r; q > e + 1; q--) {
      if (!isDigit(text.charCodeAt(q - 1))) continue;
      const g = exponentEnd(text, q);
      if (g >= 0) return g;
    }
  }
  return exponentEnd(text, e);
}

/**
 * The number at `i` (a digit at a word start): the end, or -1. The alternatives in order (`0b`,
 * `0o`, `0x`, decimal), each with its quantifiers' choices longest first, until one leaves a word
 * boundary after the suffix.
 */
function numberEnd(text: string, i: number): number {
  if (text.charCodeAt(i) === 0x30) {
    const p = at(text, i + 1);
    let g = -1;
    if (p === 0x62) g = prefixedEnd(text, i + 2, isBinaryOrUnderscore, isBinary);
    else if (p === 0x6f) g = prefixedEnd(text, i + 2, isOctalOrUnderscore, isOctal);
    else if (p === 0x78) g = prefixedEnd(text, i + 2, isHexOrUnderscore, isHex);
    if (g >= 0) return g;
  }
  // `\d(?:[\d_]*\d)?`: the run's ends after a digit, longest first, then the one digit
  const r = runEnd(text, i + 1, isDigitOrUnderscore);
  for (let p = r; p > i + 1; p--) {
    if (!isDigit(text.charCodeAt(p - 1))) continue;
    const g = fractionEnd(text, p);
    if (g >= 0) return g;
  }
  return fractionEnd(text, i + 1);
}

/** `number`: `\b(?:0b…|0o…|0x…|decimal)(?:_(?:[uif](?:8|16|32|64))?)?\b`, at a word start. */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    if (isDigit(c) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      const e = numberEnd(text, i);
      if (e >= 0) return { index: i, length: e - i };
    }
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

const KEYWORDS = [
  "__DIR__",
  "__END_LINE__",
  "__FILE__",
  "__LINE__",
  "abstract",
  "alias",
  "annotation",
  "as",
  "asm",
  "begin",
  "break",
  "case",
  "class",
  "def",
  "do",
  "else",
  "elsif",
  "end",
  "ensure",
  "enum",
  "extend",
  "for",
  "fun",
  "if",
  "ifdef",
  "include",
  "instance_sizeof",
  "lib",
  "macro",
  "module",
  "next",
  "of",
  "out",
  "pointerof",
  "private",
  "protected",
  "ptr",
  "require",
  "rescue",
  "return",
  "select",
  "self",
  "sizeof",
  "struct",
  "super",
  "then",
  "type",
  "typeof",
  "undef",
  "uninitialized",
  "union",
  "unless",
  "until",
  "when",
  "while",
  "with",
  "yield",
];

/** Crystal's own matchers (the rest are Ruby's). */
export const crystalMatchers = {
  attribute,
  attributeDelimiter,
  attributeName,
  args,
  expansion,
  expansionContent,
  expansionDelimiter,
  char,
  keyword: words(KEYWORDS),
  typeQuery,
  number,
  arrow: literal("->"),
  punctuation: oneOf("(){}[].,;\\"),
};

const r = rubyMatchers;
const c = crystalMatchers;

/** Crystal again, in interpolations, attribute arguments and expansions (set below). */
const content: Pattern = { match: r.interpolationContent };
const attributeArgs: Pattern = { match: c.args };
const expansionInside: Pattern = { match: c.expansionContent };

const interpolationPattern: Pattern = {
  match: r.interpolation,
  inside: {
    content,
    delimiter: { match: r.interpolationDelimiter, alias: "punctuation" },
  },
};

const stringInside: Grammar = {
  interpolation: interpolationPattern,
  string: { match: r.rest },
};

const commandInside: Grammar = {
  interpolation: interpolationPattern,
  command: { match: r.rest, alias: "string" },
};

const regexInside: Grammar = {
  interpolation: interpolationPattern,
  regex: { match: r.rest },
};

export const crystal: Grammar = {
  comment: { match: r.comment, greedy: true },
  attribute: {
    match: c.attribute,
    inside: {
      delimiter: { match: c.attributeDelimiter, alias: "punctuation" },
      attribute: { match: c.attributeName, alias: "class-name" },
      args: attributeArgs,
    },
  },
  expansion: {
    match: c.expansion,
    inside: {
      content: expansionInside,
      delimiter: { match: c.expansionDelimiter, alias: "operator" },
    },
  },
  char: { match: c.char, greedy: true },
  "string-literal": [
    { match: r.percentString, greedy: true, inside: stringInside },
    { match: r.quotedString, greedy: true, inside: stringInside },
    {
      match: r.heredoc,
      alias: "heredoc-string",
      greedy: true,
      inside: {
        delimiter: {
          match: r.heredocDelimiter,
          inside: {
            symbol: { match: r.word },
            punctuation: { match: r.heredocPunctuation },
          },
        },
        interpolation: interpolationPattern,
        string: { match: r.rest },
      },
    },
    {
      match: r.quotedHeredoc,
      alias: "heredoc-string",
      greedy: true,
      inside: {
        delimiter: {
          match: r.quotedHeredocDelimiter,
          inside: {
            symbol: { match: r.word },
            punctuation: { match: r.quotedHeredocPunctuation },
          },
        },
        string: { match: r.rest },
      },
    },
  ],
  "command-literal": [
    { match: r.percentCommand, greedy: true, inside: commandInside },
    { match: r.backtickCommand, greedy: true, inside: commandInside },
  ],
  "class-name": {
    match: r.className,
    inside: { punctuation: { match: clikeMatchers.classNamePunctuation } },
  },
  "regex-literal": [
    { match: r.percentRegex, greedy: true, inside: regexInside },
    { match: r.slashRegex, greedy: true, inside: regexInside },
  ],
  variable: { match: r.variable },
  symbol: [
    { match: r.colonSymbol, greedy: true },
    { match: r.keySymbol, greedy: true },
  ],
  "method-definition": {
    match: r.methodDefinition,
    inside: {
      function: { match: r.lastWordAny },
      keyword: { match: r.selfAtStart },
      "class-name": { match: r.wordAtStart },
      punctuation: { match: literal(".") },
    },
  },
  keyword: [{ match: c.keyword }, { match: c.typeQuery }],
  boolean: { match: clikeMatchers.boolean },
  builtin: { match: r.builtin },
  constant: { match: r.constant },
  number: { match: c.number },
  "double-colon": { match: literal("::"), alias: "punctuation" },
  operator: [{ match: c.arrow }, { match: r.operator }],
  punctuation: { match: c.punctuation },
};

content.inside = crystal;
attributeArgs.inside = crystal;
expansionInside.inside = crystal;

export const definition: LanguageDefinition = { prism: "crystal", grammar: crystal };
