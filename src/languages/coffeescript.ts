// CoffeeScript as Obsidian has it: prism-coffeescript.js extends JavaScript as it is when it
// loads (before js-extras, jsdoc and js-templates change JavaScript: no method, imports, known
// class names, tagged templates; one keyword pattern of its own). It replaces `comment`, `string`
// and `keyword`, adds block comments, block regexes, inline JavaScript, block strings, object
// properties and `@members`, and deletes `template-string`. Its `parameter` patterns are
// tokenized with CoffeeScript itself (Prism's `extend` clones JavaScript's self-reference);
// inline JavaScript's script is Obsidian's JavaScript.
import { at, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { javascript, jsMatchers as js } from "./javascript";

const BACKSLASH = 0x5c;
const OPEN_BRACE = 0x7b;
const COLON = 0x3a;

/** An end found in the whole text, for the fragment at `offset`: inside it, or no match. */
function inFragment(e: number, offset: number, length: number): number {
  return e >= 0 && e <= offset + length ? e - offset : -1;
}

/**
 * The first `open…close` at or after `from` (`###[\s\S]+?###`, `\/{3}[\s\S]*?\/{3}`, `'''…'''`):
 * the first `open`, closed by the first `close` at least `min` characters after it. Without one,
 * no later `open` has one either (its close would have to come later still).
 */
function delimited(open: string, min: number): Matcher {
  return (text, from) => {
    const s = nextOccurrence(text, open, from);
    if (s < 0) return null;
    const e = nextOccurrence(text, open, s + min);
    return e < 0 ? null : { index: s, length: e + open.length - s };
  };
}

/**
 * `Q(?:\\[\s\S]|[^\\Q])*Q` for the quote `Q`: the first `Q` from `from` and the first unescaped
 * `Q` after it. A quote with no close fails every later quote too: each later quote was escaped
 * in its scan, which then went on from just after it, where the later quote's scan starts. The
 * units have no choices and no `Q`, so giving them back can't end it earlier: memoized, on the
 * text the fragment is part of (the inline JavaScript pattern isn't greedy).
 */
function quoted(quote: string, name: string): Matcher {
  const q = quote.charCodeAt(0);
  return (text, from) => {
    const s = nextOccurrence(text, quote, from);
    if (s < 0) return null;
    const [root, offset] = located(text);
    const e = memoized(memo(root, name), s + 1 + offset, (k) => {
      if (k >= root.length) return { done: -1 };
      const c = root.charCodeAt(k);
      if (c === BACKSLASH) return k + 1 < root.length ? k + 2 : { done: -1 };
      return c === q ? { done: k + 1 } : k + 1;
    });
    const end = inFragment(e, offset, text.length);
    return end < 0 ? null : { index: s, length: end - s };
  };
}

/** `#(?!\{).+`: a `#` not before `{`, to the end of its line (at least one character). */
const comment: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "#", from); s >= 0; s = nextOccurrence(text, "#", s + 1)) {
    const c = at(text, s + 1);
    if (c < 0 || c === OPEN_BRACE || isLineTerminator(c)) continue;
    return { index: s, length: nextLineEnd(text, s + 2) - s };
  }
  return null;
};

/**
 * `#\{[^}]+\}`: a `#{` and the first `}` after it, with something between. Without a `}` after
 * it, no later `#{` has one.
 */
const interpolation: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "#{", from); s >= 0; s = nextOccurrence(text, "#{", s + 1)) {
    const e = nextOccurrence(text, "}", s + 2);
    if (e < 0) return null;
    if (e > s + 2) return { index: s, length: e + 1 - s };
  }
  return null;
};

/** `^`|`$`: the first or the last backtick. */
const delimiter: Matcher = (text, from) => {
  if (from === 0 && text.charCodeAt(0) === 0x60) return { index: 0, length: 1 };
  const last = text.length - 1;
  return last >= from && text.charCodeAt(last) === 0x60 ? { index: last, length: 1 } : null;
};

/** `[\s\S]+` */
const everything: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

/**
 * `(?!\d)\w+(?=\s*:(?!:))`: a word (from its first character that isn't a digit) before a colon
 * that isn't `::`. Giving back part of the word leaves a word character before the colon, so the
 * whole run is the only candidate, and every start in the run has the same end.
 */
const property: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    let e = s;
    let first = -1;
    for (; e < n; e++) {
      const c = text.charCodeAt(e);
      if (!isWord(c)) break;
      if (first < 0 && !isDigit(c)) first = e;
    }
    if (first >= 0) {
      let k = e;
      while (k < n && isSpace(text.charCodeAt(k))) k++;
      if (at(text, k) === COLON && at(text, k + 1) !== COLON)
        return { index: first, length: e - first };
    }
    s = e;
  }
  return null;
};

/** `@(?!\d)\w+` */
const classMember: Matcher = (text, from) => {
  for (let s = text.indexOf("@", from); s >= 0; s = text.indexOf("@", s + 1)) {
    const c = at(text, s + 1);
    if (c < 0 || !isWord(c) || isDigit(c)) continue;
    let e = s + 2;
    while (e < text.length && isWord(text.charCodeAt(e))) e++;
    return { index: s, length: e - s };
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

const interpolationGrammar: Grammar = {
  interpolation: { match: interpolation, alias: "variable" },
};

export const coffeescript: Grammar = {};

Object.assign(coffeescript, {
  "multiline-comment": { match: delimited("###", 4), alias: "comment" },
  "block-regex": {
    match: delimited("///", 3),
    alias: "regex",
    inside: {
      comment: { match: comment },
      interpolation: { match: interpolation, alias: "variable" },
    },
  },
  comment: { match: comment },
  hashbang: { match: js.hashbang, greedy: true, alias: "comment" },
  "string-property": { match: js.stringProperty, greedy: true, alias: "property" },
  "inline-javascript": {
    match: quoted("`", "coffee-inline-js"),
    inside: {
      delimiter: { match: delimiter, alias: "punctuation" },
      script: { match: everything, alias: "language-javascript", inside: javascript },
    },
  },
  "multiline-string": [
    { match: delimited("'''", 3), greedy: true, alias: "string" },
    { match: delimited('"""', 3), greedy: true, alias: "string", inside: interpolationGrammar },
  ],
  string: [
    { match: quoted("'", "coffee-single"), greedy: true },
    { match: quoted('"', "coffee-double"), greedy: true, inside: interpolationGrammar },
  ],
  "class-name": [
    { match: js.classNameAfterKeyword, inside: { punctuation: { match: oneOf(".\\") } } },
    { match: js.classNameBeforePrototype },
  ],
  regex: {
    match: js.regex,
    greedy: true,
    inside: {
      "regex-source": { match: js.regexSource, alias: "language-regex" },
      "regex-delimiter": { match: js.regexDelimiter },
      "regex-flags": { match: js.regexFlags },
    },
  },
  "function-variable": { match: js.functionVariable, alias: "function" },
  parameter: [
    { match: js.parameterOfFunction, inside: coffeescript },
    { match: js.parameterBeforeArrow, inside: coffeescript },
    { match: js.parameterOfArrow, inside: coffeescript },
    { match: js.parameterOfMethod, inside: coffeescript },
  ],
  constant: { match: js.constant },
  property: { match: property },
  keyword: {
    match: words([
      "and",
      "break",
      "by",
      "catch",
      "class",
      "continue",
      "debugger",
      "delete",
      "do",
      "each",
      "else",
      "extend",
      "extends",
      "false",
      "finally",
      "for",
      "if",
      "in",
      "instanceof",
      "is",
      "isnt",
      "let",
      "loop",
      "namespace",
      "new",
      "no",
      "not",
      "null",
      "of",
      "off",
      "on",
      "or",
      "own",
      "return",
      "super",
      "switch",
      "then",
      "this",
      "throw",
      "true",
      "try",
      "typeof",
      "undefined",
      "unless",
      "until",
      "when",
      "while",
      "window",
      "with",
      "yes",
      "yield",
    ]),
  },
  boolean: { match: words(["false", "true"]) },
  function: { match: js.called },
  number: { match: js.number },
  "literal-property": { match: js.literalProperty, alias: "property" },
  operator: { match: js.operator },
  punctuation: { match: oneOf("{}[];(),.:") },
  "class-member": { match: classMember, alias: "variable" },
} satisfies Grammar);

export const definition: LanguageDefinition = { prism: "coffeescript", grammar: coffeescript };
