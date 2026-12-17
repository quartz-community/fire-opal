// ActionScript as Obsidian has it: prism-actionscript.js extends JavaScript as it is when it loads
// (before js-extras, jsdoc and js-templates change JavaScript: no doc comments, methods, imports,
// tagged templates, …). It replaces `keyword` and `operator`, deletes `parameter` and
// `literal-property`, and (markup is loaded before it) adds an `xml` literal before `string`,
// with markup inside. Its `class-name.alias = 'function'` sets a property of the array (JavaScript's
// `class-name` has two patterns), which Prism ignores: class names keep no alias.
import { at, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { afterStartOrAt, oneOf, words } from "../core/match";
import type { LanguageDefinition } from "./definition";
import { located, memo, memoized } from "../core/textindex";
import { jsMatchers as js } from "./javascript";
import { markup } from "./markup";

const BACKSLASH = 0x5c;
const DQUOTE = 0x22;
const SQUOTE = 0x27;

/** Maps an end found in the whole text back to the fragment: past the fragment is no match. */
function inFragment(e: number, offset: number, length: number): number {
  return e >= 0 && e <= offset + length ? e - offset : -1;
}

/**
 * `("|')(?:\\[\s\S]|(?!\2)[^\\])*\2` at `q` (a quote): the end, or -1. A unit is an escape (a
 * backslash and any character) or one character that is neither the quote nor a backslash, so
 * the body stops at the first unescaped quote, a backslash at the end, or the end; giving units
 * back never puts the quote next. Where the body from a position ends doesn't depend on where it
 * started: memoized (one memo per quote), on the text this one is a fragment of (the pattern
 * isn't greedy: it runs on fragments, and the earlier greedy patterns keep cutting new ones).
 */
function attrValueEnd(text: string, q: number): number {
  const quote = text.charCodeAt(q);
  const [root, offset] = located(text);
  const name = quote === DQUOTE ? "actionscript-xml-dq" : "actionscript-xml-sq";
  const e = memoized(memo(root, name), q + 1 + offset, (k) => {
    if (k >= root.length) return { done: -1 };
    const c = root.charCodeAt(k);
    if (c === quote) return { done: k + 1 };
    if (c === BACKSLASH) return k + 1 < root.length ? k + 2 : { done: -1 };
    return k + 1;
  });
  return inFragment(e, offset, text.length);
}

/** `[^\s>\/=]` */
function isAttrNameChar(c: number): boolean {
  return c !== 0x3e && c !== 0x2f && c !== 0x3d && !isSpace(c);
}

/**
 * `<\/?\w+(?:\s+[^\s>\/=]+=("|')(?:\\[\s\S]|(?!\2)[^\\])*\2)*\s*\/?>` at `i` (a `<`): the end,
 * or -1. No quantifier has a choice that matters: the name, the spaces and an attribute's name
 * each stop at a character the next part can't start with, and the tail `\s*\/?>` can't start
 * where an attribute starts (with spaces, then a name character), so fewer attributes never help.
 */
function xmlTagEnd(text: string, i: number): number {
  const n = text.length;
  let k = i + 1;
  if (at(text, k) === 0x2f) k++;
  const nameStart = k;
  while (k < n && isWord(text.charCodeAt(k))) k++;
  if (k === nameStart) return -1;
  // attributes
  for (;;) {
    let s = k;
    while (s < n && isSpace(text.charCodeAt(s))) s++;
    if (s === k) break;
    let e = s;
    while (e < n && isAttrNameChar(text.charCodeAt(e))) e++;
    if (e === s || at(text, e) !== 0x3d) break;
    const q = at(text, e + 1);
    if (q !== DQUOTE && q !== SQUOTE) break;
    const end = attrValueEnd(text, e + 1);
    if (end < 0) break;
    k = end;
  }
  while (k < n && isSpace(text.charCodeAt(k))) k++;
  if (at(text, k) === 0x2f) k++;
  return at(text, k) === 0x3e ? k + 1 : -1;
}

/** `(^|[^.])<\/?\w+(?:…)*\s*\/?>`: an XML literal, not after a dot. */
const xmlLiteral: Matcher = afterStartOrAt("<", (c) => c !== 0x2e, xmlTagEnd);

/** `\+\+|--|(?:[+\-*\/%^]|&&?|\|\|?|<<?|>>?>?|[!=]=?)=?|[~?@]` */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    let k: number;
    switch (c) {
      case 0x2b: // +
      case 0x2d: // -
        if (at(text, i + 1) === c) return { index: i, length: 2 };
        k = i + 1;
        break;
      case 0x2a: // *
      case 0x2f: // /
      case 0x25: // %
      case 0x5e: // ^
        k = i + 1;
        break;
      case 0x26: // &
      case 0x7c: // |
      case 0x3c: // <
      case 0x21: // !
      case 0x3d: // =
        // `&&?`, `\|\|?`, `<<?`, `[!=]=?`
        k = i + 1;
        if (at(text, k) === (c === 0x21 ? 0x3d : c)) k++;
        break;
      case 0x3e: // >
        k = i + 1;
        if (at(text, k) === 0x3e) {
          k++;
          if (at(text, k) === 0x3e) k++;
        }
        break;
      case 0x7e: // ~
      case 0x3f: // ?
      case 0x40: // @
        return { index: i, length: 1 };
      default:
        continue;
    }
    if (at(text, k) === 0x3d) k++;
    return { index: i, length: k - i };
  }
  return null;
};

export const actionscript: Grammar = {};

const interpolationGrammar: Grammar = {
  "interpolation-punctuation": { match: js.interpolationPunctuation, alias: "punctuation" },
  rest: actionscript,
};

Object.assign(actionscript, {
  comment: [
    { match: js.blockComment, greedy: true },
    { match: js.lineComment, greedy: true },
  ],
  hashbang: { match: js.hashbang, greedy: true, alias: "comment" },
  "template-string": {
    match: js.template,
    greedy: true,
    inside: {
      "template-punctuation": { match: js.templatePunctuation, alias: "string" },
      interpolation: { match: js.interpolation, inside: interpolationGrammar },
      string: { match: js.everything },
    },
  },
  "string-property": { match: js.stringProperty, greedy: true, alias: "property" },
  xml: { match: xmlLiteral, inside: markup },
  string: { match: js.string, greedy: true },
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
  constant: { match: js.constant },
  keyword: {
    match: words([
      "as",
      "break",
      "case",
      "catch",
      "class",
      "const",
      "default",
      "delete",
      "do",
      "dynamic",
      "each",
      "else",
      "extends",
      "final",
      "finally",
      "for",
      "function",
      "get",
      "if",
      "implements",
      "import",
      "in",
      "include",
      "instanceof",
      "interface",
      "internal",
      "is",
      "namespace",
      "native",
      "new",
      "null",
      "override",
      "package",
      "private",
      "protected",
      "public",
      "return",
      "set",
      "static",
      "super",
      "switch",
      "this",
      "throw",
      "try",
      "typeof",
      "use",
      "var",
      "void",
      "while",
      "with",
    ]),
  },
  boolean: { match: words(["false", "true"]) },
  function: { match: js.called },
  number: { match: js.number },
  operator: { match: operator },
  punctuation: { match: oneOf("{}[];(),.:") },
} satisfies Grammar);

export const definition: LanguageDefinition = { prism: "actionscript", grammar: actionscript };
