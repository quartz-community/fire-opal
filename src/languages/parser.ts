// Parser (Parser3) as Obsidian has it: prism-parser.js, which extends markup (a deep copy, with
// `style`, `script` and the `style`/`on…` attributes already in it) with `keyword`, `variable`,
// `function`, `escape` and `punctuation` after markup's types, inserts `parser-comment` and the
// greedy `expression` before `keyword`, and inserts expression, keyword, variable, function,
// escape and `parser-punctuation` into the copy's attribute values (before their punctuation).
// Token types in Obsidian's order (`scripts/dump-grammar.ts parser 3`). The copy's doctype has
// the copy (parser) as its internal subset's grammar; markup's own objects are left alone.
import { at, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { doctypeInside, markup } from "./markup";

const CARET = 0x5e; // ^
const AT = 0x40; // @
const DOLLAR = 0x24; // $
const DOT = 0x2e; // .
const COLON = 0x3a; // :
const HASH = 0x23; // #
const CLOSE = 0x29; // )
const DQUOTE = 0x22;
const SQUOTE = 0x27;

/** The end of the run of `\w` that starts at `i` (`i` itself when there is none). */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/**
 * Prism's `(^|[^^])` before a core that starts at `q` with `lastIndex = from`: the core at the
 * start of the text, or after a character other than `^` that the match may include (at `from`
 * or later).
 */
function lookbehindOk(text: string, from: number, q: number): boolean {
  if (q === 0) return from === 0;
  return q - 1 >= from && text.charCodeAt(q - 1) !== CARET;
}

/**
 * `(^|[^^])\B` before a core that starts with a non-word character at `q`: as
 * {@link lookbehindOk}, and the character before it (if any) is no word character either.
 */
function lookbehindNoWord(text: string, from: number, q: number): boolean {
  if (q === 0) return from === 0;
  const c = text.charCodeAt(q - 1);
  return q - 1 >= from && c !== CARET && !isWord(c);
}

/**
 * `(?:(?:\.|::?)\w+)*(?:\.|::?)?` at `k`: the end. `::` is tried before `:`, and a `::` not
 * followed by a word character gives back to `:`, which then is followed by `:` (no word): the
 * repetition stops, and the optional separator takes what is left.
 */
function memberTail(text: string, k: number): number {
  for (;;) {
    const c = at(text, k);
    let w = -1;
    if (c === DOT) w = k + 1;
    else if (c === COLON) w = at(text, k + 1) === COLON ? k + 2 : k + 1;
    if (w < 0 || w >= text.length || !isWord(text.charCodeAt(w))) break;
    k = wordEnd(text, w + 1);
  }
  const c = at(text, k);
  if (c === DOT) return k + 1;
  if (c === COLON) return at(text, k + 1) === COLON ? k + 2 : k + 1;
  return k;
}

// ------------------------------------------------------------------------------- parser-comment

/** `(\s)#.*` (the space is the lookbehind). */
const parserComment: Matcher = (text, from) => {
  for (let q = from + 1; q < text.length; q++) {
    if (text.charCodeAt(q) !== HASH || !isSpace(text.charCodeAt(q - 1))) continue;
    return { index: q, length: nextLineEnd(text, q) - q };
  }
  return null;
};

// ----------------------------------------------------------------------------------- expression

/** The next `(` or `)` at `k` or later, or -1. */
function nextParen(text: string, k: number): number {
  const a = nextOccurrence(text, "(", k);
  const b = nextOccurrence(text, ")", k);
  return a < 0 ? b : b < 0 ? a : Math.min(a, b);
}

/** `[^()]*\)` at `k` (the innermost level): the end, or -1. */
function level3(text: string, k: number): number {
  const p = nextParen(text, k);
  return p >= 0 && text.charCodeAt(p) === CLOSE ? p + 1 : -1;
}

/**
 * `(?:[^()]|\(INNER\))*\)` at `k`: the end, or -1. The alternatives exclude each other and an
 * iteration given back leaves a `(` or a non-parenthesis where the `\)` has to be, so the first
 * failure is the end: an inner group that fails (too deep, unclosed) fails this level too.
 * Where a level ends from a position doesn't depend on where it started: memoized.
 */
function level(text: string, k: number, name: string, inner: (k: number) => number): number {
  return memoized(memo(text, name), k, (j) => {
    const p = nextParen(text, j);
    if (p < 0) return { done: -1 };
    if (text.charCodeAt(p) === CLOSE) return { done: p + 1 };
    const e = inner(p + 1);
    return e < 0 ? { done: -1 } : e;
  });
}

/** `(^|[^^])\((?:[^()]|\((?:[^()]|\((?:[^()])*\))*\))*\)` (greedy) */
const expression: Matcher = (text, from) => {
  const two = (k: number) => level(text, k, "expression-2", (j) => level3(text, j));
  for (
    let q = nextOccurrence(text, "(", from === 0 ? 0 : from + 1);
    q >= 0;
    q = nextOccurrence(text, "(", q + 1)
  ) {
    if (!lookbehindOk(text, from, q)) continue;
    const end = level(text, q + 1, "expression-1", two);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

// ------------------------------------------------------------------- keyword, variable, function

const CARET_KEYWORDS = ["case", "eval", "for", "if", "switch", "throw"];
// `GET(?:_DEFAULT)?` tries `GET_DEFAULT` first
const AT_KEYWORDS = ["BASE", "CLASS", "GET_DEFAULT", "GET", "OPTIONS", "SET_DEFAULT", "USE"];

/** `\^(?:case|…)\b|@(?:BASE|…)\b` at `q`: the end, or -1. */
function keywordEnd(text: string, q: number): number {
  const c = text.charCodeAt(q);
  const list = c === CARET ? CARET_KEYWORDS : c === AT ? AT_KEYWORDS : undefined;
  if (!list) return -1;
  for (const w of list) {
    const e = q + 1 + w.length;
    if (text.startsWith(w, q + 1) && !isWord(at(text, e))) return e;
  }
  return -1;
}

/** `(^|[^^])(?:\^(?:case|eval|for|if|switch|throw)\b|@(?:BASE|CLASS|GET(?:_DEFAULT)?|…)\b)` */
const keyword: Matcher = (text, from) => {
  for (let q = from === 0 ? 0 : from + 1; q < text.length; q++) {
    const c = text.charCodeAt(q);
    if (c !== CARET && c !== AT) continue;
    if (!lookbehindOk(text, from, q)) continue;
    const end = keywordEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** `(^|[^^])\B\$(?:\w+|(?=[.{]))(?:(?:\.|::?)\w+)*(?:\.|::?)?` */
const variable: Matcher = (text, from) => {
  for (let q = from === 0 ? 0 : from + 1; q < text.length; q++) {
    if (text.charCodeAt(q) !== DOLLAR || !lookbehindNoWord(text, from, q)) continue;
    const w = wordEnd(text, q + 1);
    if (w === q + 1) {
      const c = at(text, q + 1);
      if (c !== DOT && c !== 0x7b) continue;
    }
    return { index: q, length: memberTail(text, w) - q };
  }
  return null;
};

/** `(^|[^^])\B[@^]\w+(?:(?:\.|::?)\w+)*(?:\.|::?)?` */
const func: Matcher = (text, from) => {
  for (let q = from === 0 ? 0 : from + 1; q < text.length; q++) {
    const c = text.charCodeAt(q);
    if (c !== CARET && c !== AT) continue;
    if (!lookbehindNoWord(text, from, q)) continue;
    const w = wordEnd(text, q + 1);
    if (w === q + 1) continue;
    return { index: q, length: memberTail(text, w) - q };
  }
  return null;
};

/** `\.|:+` */
const memberPunctuation: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === DOT) return { index: i, length: 1 };
    if (c === COLON) {
      let e = i + 1;
      while (e < text.length && text.charCodeAt(e) === COLON) e++;
      return { index: i, length: e - i };
    }
  }
  return null;
};

/** `(^@)(?:GET_|SET_)` */
const accessorKeyword: Matcher = (text, from) =>
  from === 0 &&
  text.charCodeAt(0) === AT &&
  (text.startsWith("GET_", 1) || text.startsWith("SET_", 1))
    ? { index: 1, length: 4 }
    : null;

// --------------------------------------------------------------------------------------- escape

/** `[\da-f]` (i flag: ASCII only) */
function isHex(c: number): boolean {
  return (c >= 0x30 && c <= 0x39) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);
}

/** `[$^;@()\[\]{}"':]` */
function isEscaped(c: number): boolean {
  switch (c) {
    case 0x24:
    case 0x5e:
    case 0x3b:
    case 0x40:
    case 0x28:
    case 0x29:
    case 0x5b:
    case 0x5d:
    case 0x7b:
    case 0x7d:
    case 0x22:
    case 0x27:
    case 0x3a:
      return true;
    default:
      return false;
  }
}

/** `\^(?:[$^;@()\[\]{}"':]|#[a-f\d]*)` (i flag) */
const escape: Matcher = (text, from) => {
  for (let q = from; q < text.length - 1; q++) {
    if (text.charCodeAt(q) !== CARET) continue;
    const c = text.charCodeAt(q + 1);
    if (isEscaped(c)) return { index: q, length: 2 };
    if (c === HASH) {
      let e = q + 2;
      while (e < text.length && isHex(text.charCodeAt(e))) e++;
      return { index: q, length: e - q };
    }
  }
  return null;
};

// ---------------------------------------------------------------------------------- punctuation

/** `[\[\](){};]` */
const punctuation: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    switch (text.charCodeAt(i)) {
      case 0x5b:
      case 0x5d:
      case 0x28:
      case 0x29:
      case 0x7b:
      case 0x7d:
      case 0x3b:
        return { index: i, length: 1 };
    }
  }
  return null;
};

// ------------------------------------------------------------------------ inside an expression

/**
 * `(^|[^^])(["'])(?:(?!\2)[^^]|\^[\s\S])*\2`: an iteration given back leaves a position where
 * the quote can't be (an escaped quote is preceded by its `^`), so the first unescaped quote
 * closes the string, and a `^` at the end or no close is no match. The body's end from a
 * position doesn't depend on where it started: memoized per quote.
 */
const string: Matcher = (text, from) => {
  for (let q = from === 0 ? 0 : from + 1; q < text.length; q++) {
    const quote = text.charCodeAt(q);
    if (quote !== DQUOTE && quote !== SQUOTE) continue;
    if (!lookbehindOk(text, from, q)) continue;
    const end = memoized(memo(text, quote === DQUOTE ? "string-dq" : "string-sq"), q + 1, (k) => {
      if (k >= text.length) return { done: -1 };
      const c = text.charCodeAt(k);
      if (c === quote) return { done: k + 1 };
      if (c === CARET) return k + 1 < text.length ? k + 2 : { done: -1 };
      return k + 1;
    });
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

function isDigit(c: number): boolean {
  return c >= 0x30 && c <= 0x39;
}

function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `\b` at `i` */
function boundary(text: string, i: number): boolean {
  const a = at(text, i - 1);
  const b = at(text, i);
  return (a >= 0 && isWord(a)) !== (b >= 0 && isWord(b));
}

/**
 * `(?:e[+-]?\d+)?\b` at `p` (i flag), in backtracking order: the exponent with its sign, without
 * it, then none. A shorter run of digits ends between two digits, where `\b` fails.
 */
function exponentEnd(text: string, p: number): number {
  const c = at(text, p);
  if (c === 0x65 || c === 0x45) {
    const s = at(text, p + 1);
    if (s === 0x2b || s === 0x2d) {
      const e = digitsEnd(text, p + 2);
      if (e > p + 2 && boundary(text, e)) return e;
    }
    const e = digitsEnd(text, p + 1);
    if (e > p + 1 && boundary(text, e)) return e;
  }
  return boundary(text, p) ? p : -1;
}

/** `0x[a-f\d]+|\d+(?:\.\d*)?(?:e[+-]?\d+)?` then `\b` (i flag), at `s`: the end, or -1. */
function numberEnd(text: string, s: number): number {
  if (text.charCodeAt(s) === 0x30 && (at(text, s + 1) | 0x20) === 0x78) {
    let e = s + 2;
    while (e < text.length && isHex(text.charCodeAt(e))) e++;
    if (e > s + 2 && boundary(text, e)) return e;
  }
  const d = digitsEnd(text, s);
  if (d === s) return -1;
  if (at(text, d) === DOT) {
    // `\.\d*` longest first, then `\.` alone (between `.` and a digit `\b` holds)
    const f = digitsEnd(text, d + 1);
    const e = exponentEnd(text, f);
    if (e >= 0) return e;
    if (f > d + 1) {
      const e1 = exponentEnd(text, d + 1);
      if (e1 >= 0) return e1;
    }
  }
  return exponentEnd(text, d);
}

/** `\b(?:0x[a-f\d]+|\d+(?:\.\d*)?(?:e[+-]?\d+)?)\b` (i flag) */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (isDigit(c) && !isWord(at(text, s - 1))) {
      const end = numberEnd(text, s);
      if (end >= 0) return { index: s, length: end - s };
    }
    // past the word: no `\b` before a digit inside it
    s = wordEnd(text, s + 1) - 1;
  }
  return null;
};

const WORD_OPERATORS = ["def", "eq", "ge", "gt", "in", "is", "le", "lt", "ne"];

/**
 * `[~+*\/\\%]|!(?:\|\|?|=)?|&&?|\|\|?|==|<[<=]?|>[>=]?|-[fd]?|\b(?:def|eq|ge|gt|in|is|le|lt|
 * ne)\b` at `i`: the length, or 0.
 */
function operatorAt(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const d = at(text, i + 1);
  switch (c) {
    case 0x7e: // ~
    case 0x2b: // +
    case 0x2a: // *
    case 0x2f: // /
    case 0x5c: // \
    case 0x25: // %
      return 1;
    case 0x21: // !
      if (d === 0x7c) return at(text, i + 2) === 0x7c ? 3 : 2;
      return d === 0x3d ? 2 : 1;
    case 0x26: // &
      return d === 0x26 ? 2 : 1;
    case 0x7c: // |
      return d === 0x7c ? 2 : 1;
    case 0x3d: // =
      return d === 0x3d ? 2 : 0;
    case 0x3c: // <
      return d === 0x3c || d === 0x3d ? 2 : 1;
    case 0x3e: // >
      return d === 0x3e || d === 0x3d ? 2 : 1;
    case 0x2d: // -
      return d === 0x66 || d === 0x64 ? 2 : 1;
  }
  return 0;
}

const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (isWord(c)) {
      if (!isWord(at(text, i - 1))) {
        for (const w of WORD_OPERATORS) {
          if (text.startsWith(w, i) && !isWord(at(text, i + w.length)))
            return { index: i, length: w.length };
        }
      }
      // past the word: no `\b` inside it, and no operator starts with a word character
      i = wordEnd(text, i + 1) - 1;
      continue;
    }
    const n = operatorAt(text, i);
    if (n > 0) return { index: i, length: n };
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

const memberInside: Grammar = { punctuation: { match: memberPunctuation } };

const keywordPattern: Pattern = { match: keyword };
const variablePattern: Pattern = { match: variable, inside: memberInside };
const functionPattern: Pattern = {
  match: func,
  inside: { keyword: { match: accessorKeyword }, punctuation: { match: memberPunctuation } },
};
const escapePattern: Pattern = { match: escape, alias: "builtin" };
const punctuationPattern: Pattern = { match: punctuation };

const expressionPattern: Pattern = {
  match: expression,
  greedy: true,
  inside: {
    string: { match: string },
    keyword: keywordPattern,
    variable: variablePattern,
    function: functionPattern,
    boolean: { match: words(["false", "true"]) },
    number: { match: number },
    escape: escapePattern,
    operator: { match: operator },
    punctuation: punctuationPattern,
  },
};

type MarkupTagInside = {
  tag: Pattern;
  "special-attr": Pattern[];
  "attr-value": Pattern & { inside: Grammar };
  punctuation: Pattern;
  "attr-name": Pattern;
};
const markupTag = markup.tag as Pattern & { inside: MarkupTagInside };

function createParser(): Grammar {
  const grammar: Grammar = {};
  const inner = markupTag.inside;
  const attrValue = inner["attr-value"];
  Object.assign(grammar, {
    comment: markup.comment,
    prolog: markup.prolog,
    // markup's, but its internal subset is parser here (Prism's copy refers to the copy)
    doctype: { ...(markup.doctype as Pattern), inside: doctypeInside(grammar) },
    style: markup.style,
    script: markup.script,
    cdata: markup.cdata,
    tag: {
      ...markupTag,
      inside: {
        tag: inner.tag,
        "special-attr": inner["special-attr"],
        "attr-value": {
          ...attrValue,
          inside: {
            expression: expressionPattern,
            keyword: keywordPattern,
            variable: variablePattern,
            function: functionPattern,
            escape: escapePattern,
            "parser-punctuation": { match: punctuation, alias: "punctuation" },
            punctuation: attrValue.inside.punctuation,
            entity: attrValue.inside.entity,
          },
        },
        punctuation: inner.punctuation,
        "attr-name": inner["attr-name"],
      },
    },
    entity: markup.entity,
    "parser-comment": { match: parserComment, alias: "comment" },
    expression: expressionPattern,
    keyword: keywordPattern,
    variable: variablePattern,
    function: functionPattern,
    escape: escapePattern,
    punctuation: punctuationPattern,
  } satisfies Grammar);
  return grammar;
}

export const parser = createParser();

export const definition: LanguageDefinition = { prism: "parser", grammar: parser };
