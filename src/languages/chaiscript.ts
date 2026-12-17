// ChaiScript as Obsidian has it: prism-chaiscript.js, which extends clike (no other component
// changes it). Token types in Obsidian's order (`scripts/dump-grammar.ts chaiscript 3`): clike's
// comments, `string-interpolation` (inserted before `string`: greedy, double-quoted, with `${…}`
// interpolations whose expression is ChaiScript again), the single-quoted `string`, two
// `class-name` patterns, `keyword`, clike's `boolean` and `function`, `number` (C++'s greedy
// number pattern, the same object, and `Infinity`/`NaN`), `parameter-type` (inserted before
// `operator`), `operator` and clike's `punctuation`.
import { at, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { words } from "../core/match";
import { memo, memoized, nextOccurrence } from "../core/textindex";
import { clikeMatchers } from "./clike";
import { cppMatchers } from "./cpp";
import type { LanguageDefinition } from "./definition";

const LF = 0x0a;
const CR = 0x0d;
const DQUOTE = 0x22;
const DOLLAR = 0x24;
const SQUOTE = 0x27;
const BACKSLASH = 0x5c;
const BACKTICK = 0x60;
const LBRACE = 0x7b;
const RBRACE = 0x7d;

// -------------------------------------------------------------------------------------- braces

/**
 * `(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}` from `i` (just after `${`): the end of the closing `}`,
 * or -1. Every choice is forced (a `{` opens a level, a `}` closes one, anything else is a
 * character of the level), so backtracking can't change the outcome: a `{` at the third level or
 * the end of the text fails. Remembered by its start: it may scan to the end of the text.
 */
function braceEnd(text: string, i: number): number {
  const m = memo(text, "chaiscript-brace")();
  const known = m?.get(i);
  if (known !== undefined) return known;
  let depth = 1;
  let result = -1;
  for (let k = i; k < text.length; k++) {
    const c = text.charCodeAt(k);
    if (c === LBRACE) {
      if (++depth > 3) break;
    } else if (c === RBRACE) {
      if (--depth === 0) {
        result = k + 1;
        break;
      }
    }
  }
  m?.set(i, result);
  return result;
}

// -------------------------------------------------------------------------------------- strings

/**
 * `(?:[^"$\\]|\\[\s\S]|\$(?!\{)|\$\{…\})*"` from `i`: the end of the closing quote, or -1. Each
 * character has one way to be taken (a backslash takes the next character, `${` a brace group, a
 * `$` before anything else itself), and no alternative starts with `"`, so giving iterations back
 * never finds a quote: a failed step fails the string. Line breaks are characters of the body.
 */
function interpolatedEnd(text: string, i: number): number {
  return memoized(memo(text, "chaiscript-dq"), i, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === DQUOTE) return { done: k + 1 };
    if (c === BACKSLASH) return k + 1 < text.length ? k + 2 : { done: -1 };
    if (c === DOLLAR && at(text, k + 1) === LBRACE) {
      const end = braceEnd(text, k + 2);
      return end < 0 ? { done: -1 } : end;
    }
    return k + 1;
  });
}

/** `(?:[^'\\]|\\[\s\S])*'` from `i`: the end of the closing quote, or -1. */
function singleQuotedEnd(text: string, i: number): number {
  return memoized(memo(text, "chaiscript-sq"), i, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === SQUOTE) return { done: k + 1 };
    if (c === BACKSLASH) return k + 1 < text.length ? k + 2 : { done: -1 };
    return k + 1;
  });
}

/**
 * `(^|[^\\])<quote>body` (greedy, lookbehind): the first quote at the start of the text, or after
 * a character that isn't a backslash at `from` or later, whose body closes. Quotes by lookup.
 */
function quoted(quote: string, bodyEnd: (text: string, i: number) => number): Matcher {
  return (text, from) => {
    for (
      let q = nextOccurrence(text, quote, from === 0 ? 0 : from + 1);
      q >= 0;
      q = nextOccurrence(text, quote, q + 1)
    ) {
      if (q > 0 && text.charCodeAt(q - 1) === BACKSLASH) continue;
      const end = bodyEnd(text, q + 1);
      if (end >= 0) return { index: q, length: end - q };
    }
    return null;
  };
}

const stringInterpolation = quoted('"', interpolatedEnd);
const string = quoted("'", singleQuotedEnd);

// -------------------------------------------------------------------------------- interpolation

/**
 * `((?:^|[^\\])(?:\\{2})*)\$\{…\}` (lookbehind; not greedy, so `^` is the fragment's start): a
 * `$` after an even run of backslashes, which starts after a character that isn't one (the
 * lookbehind's start, at `from` or later) or at the start, then a brace group. A `$` has one
 * possible start, and later `$`s have later starts.
 */
const interpolation: Matcher = (text, from) => {
  for (let d = text.indexOf("${", from); d >= 0; d = text.indexOf("${", d + 1)) {
    let k = d;
    while (k > 0 && text.charCodeAt(k - 1) === BACKSLASH) k--;
    if ((d - k) % 2 !== 0) continue;
    if ((k === 0 ? 0 : k - 1) < from) continue;
    const end = braceEnd(text, d + 2);
    if (end >= 0) return { index: d, length: end - d };
  }
  return null;
};

/**
 * `(^\$\{)[\s\S]+(?=\}$)` (lookbehind): from `${` at the start to the last character, a `}`, with
 * at least one character between.
 */
const interpolationExpression: Matcher = (text, from) =>
  from === 0 && text.length >= 4 && text.startsWith("${") && at(text, text.length - 1) === RBRACE
    ? { index: 2, length: text.length - 3 }
    : null;

/** `^\$\{|\}$`: `${` at the start, or else a `}` that ends the text. */
const interpolationPunctuation: Matcher = (text, from) => {
  if (from === 0 && text.startsWith("${")) return { index: 0, length: 2 };
  const last = text.length - 1;
  return last >= from && text.charCodeAt(last) === RBRACE ? { index: last, length: 1 } : null;
};

/** `[\s\S]+` */
const rest: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

// ---------------------------------------------------------------------------------- class names

/** The end of the `\w*` that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `(\b(?:kw…)\s+)\w+` (lookbehind) with `accept` deciding what follows the name: the name after
 * one of `keywords` at a word start (`from` or later). `\s+` gives back nothing a name could start
 * with, and the keywords start with different letters.
 */
function nameAfter(
  keywords: readonly string[],
  accept: (text: string, end: number) => boolean,
): Matcher {
  return (text, from) => {
    const n = text.length;
    for (let s = from; s < n; s++) {
      const first = text.charCodeAt(s);
      if (!isWord(first)) continue;
      if (s === 0 || !isWord(text.charCodeAt(s - 1))) {
        for (const kw of keywords) {
          if (kw.charCodeAt(0) !== first || !text.startsWith(kw, s)) continue;
          const k = s + kw.length;
          if (!isSpace(at(text, k))) break;
          const q = skipSpace(text, k);
          const e = wordEnd(text, q);
          if (e > q && accept(text, e)) return { index: q, length: e - q };
          break;
        }
      }
      while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
    }
    return null;
  };
}

/** `(\bclass\s+)\w+` */
const classAfterClass = nameAfter(["class"], () => true);

/**
 * `(\b(?:attr|def)\s+)\w+(?=\s*::)`: giving back part of the name leaves a word character where
 * `\s*::` would start, so only the whole name can be followed by `::`.
 */
const classBeforeMember = nameAfter(["attr", "def"], (text, e) => {
  const k = skipSpace(text, e);
  return at(text, k) === 0x3a && at(text, k + 1) === 0x3a;
});

// ------------------------------------------------------------------------------- parameter type

/**
 * `([,(]\s*)\w+(?=\s+\w)` (lookbehind): after a `,` or `(` (at `from` or later) and spaces, a word
 * followed by spaces and a word character. Giving back part of the word leaves no space after it,
 * giving back a space leaves no word where the name starts.
 */
const parameterType: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    const c = text.charCodeAt(p);
    if (c !== 0x2c && c !== 0x28) continue;
    const q = skipSpace(text, p + 1);
    const e = wordEnd(text, q);
    if (e === q || !isSpace(at(text, e))) continue;
    if (isWord(at(text, skipSpace(text, e)))) return { index: q, length: e - q };
  }
  return null;
};

// ----------------------------------------------------------------------------------- operators

/**
 * `>>=?|<<=?|\|\||&&|:[:=]?|--|\+\+|[=!<>+\-*\/%|&^]=?|[?~]|`[^`\r\n]{1,4}`` at `i`: the length,
 * or 0.
 */
function operatorLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const d = at(text, i + 1);
  switch (c) {
    case 0x3e: // >
    case 0x3c: // <
      if (d === c) return at(text, i + 2) === 0x3d ? 3 : 2;
      return d === 0x3d ? 2 : 1;
    case 0x7c: // |
    case 0x26: // &
    case 0x2d: // -
    case 0x2b: // +
      if (d === c) return 2;
      return d === 0x3d ? 2 : 1;
    case 0x3a: // :
      return d === 0x3a || d === 0x3d ? 2 : 1;
    case 0x3d: // =
    case 0x21: // !
    case 0x2a: // *
    case 0x2f: // /
    case 0x25: // %
    case 0x5e: // ^
      return d === 0x3d ? 2 : 1;
    case 0x3f: // ?
    case 0x7e: // ~
      return 1;
    case BACKTICK: {
      // `{1,4}` takes what it can; a character it can't take other than a backtick fails
      let k = i + 1;
      while (k < i + 5 && k < text.length) {
        const e = text.charCodeAt(k);
        if (e === BACKTICK || e === LF || e === CR) break;
        k++;
      }
      return k > i + 1 && at(text, k) === BACKTICK ? k + 1 - i : 0;
    }
    default:
      return 0;
  }
}

const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const length = operatorLength(text, i);
    if (length > 0) return { index: i, length };
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

const KEYWORDS = [
  "attr",
  "auto",
  "break",
  "case",
  "catch",
  "class",
  "continue",
  "def",
  "default",
  "else",
  "finally",
  "for",
  "fun",
  "global",
  "if",
  "return",
  "switch",
  "this",
  "try",
  "var",
  "while",
];

/** ChaiScript's matchers. */
export const chaiscriptMatchers = {
  stringInterpolation,
  interpolation,
  interpolationExpression,
  interpolationPunctuation,
  rest,
  string,
  classAfterClass,
  classBeforeMember,
  keyword: words(KEYWORDS),
  infinityNaN: words(["Infinity", "NaN"]),
  parameterType,
  operator,
};

const c = clikeMatchers;
const m = chaiscriptMatchers;

/** The expression of an interpolation: ChaiScript again (set below, once `chaiscript` exists). */
const expression: Pattern = { match: m.interpolationExpression };

export const chaiscript: Grammar = {
  comment: [
    { match: c.blockComment, greedy: true },
    { match: c.lineComment, greedy: true },
  ],
  "string-interpolation": {
    match: m.stringInterpolation,
    greedy: true,
    inside: {
      interpolation: {
        match: m.interpolation,
        inside: {
          "interpolation-expression": expression,
          "interpolation-punctuation": {
            match: m.interpolationPunctuation,
            alias: "punctuation",
          },
        },
      },
      string: { match: m.rest },
    },
  },
  string: { match: m.string, greedy: true },
  "class-name": [{ match: m.classAfterClass }, { match: m.classBeforeMember }],
  keyword: { match: m.keyword },
  boolean: { match: c.boolean },
  function: { match: c.function },
  number: [{ match: cppMatchers.number, greedy: true }, { match: m.infinityNaN }],
  "parameter-type": { match: m.parameterType, alias: "class-name" },
  operator: { match: m.operator },
  punctuation: { match: c.punctuation },
};

expression.inside = chaiscript;

export const definition: LanguageDefinition = { prism: "chaiscript", grammar: chaiscript };
