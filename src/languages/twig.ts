// Twig as Obsidian has it: prism-twig.js (no other component changes it). The markup-templating
// hooks apply (Twig has no aliases): each `{#…#}`, `{%…%}` and `{{…}}` becomes a placeholder, the
// code is tokenized as markup, and each tag is put back as a `twig` token of its own, tokenized
// with this grammar (see markup-templating.ts). Token types in Prism's order; none is greedy, so
// every `^` and `$` is the edge of the fragment being matched (the tag, or what is left of it).
import { at, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { located, memo, memoized } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { tokenizeTemplating } from "./markup-templating";

const QUOTE = 0x22;
const HASH = 0x23;
const PERCENT = 0x25;
const APOSTROPHE = 0x27;
const HYPHEN = 0x2d;
const BACKSLASH = 0x5c;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;

/**
 * `^\{#[\s\S]*?#\}$` (no `m`): the whole text, from 0 only. The lazy body stops at each `#}`
 * until one ends the text, so: `{#` at the start, `#}` at the end, the `#` after the opening one.
 */
const comment: Matcher = (text, from) => {
  if (from !== 0 || text.length < 4) return null;
  return text.startsWith("{#") && text.endsWith("#}") ? { index: 0, length: text.length } : null;
};

/**
 * `(^\{%-?\s*)\w+` (lookbehind): from 0 only (the lookbehind starts at `^`). `-?` and `\s*` give
 * back only a `-` or spaces, never a word character, so the name follows all of them.
 */
const tagName: Matcher = (text, from) => {
  if (from !== 0 || !text.startsWith("{%")) return null;
  let s = 2;
  if (at(text, s) === HYPHEN) s++;
  while (s < text.length && isSpace(text.charCodeAt(s))) s++;
  let e = s;
  while (e < text.length && isWord(text.charCodeAt(e))) e++;
  return e > s ? { index: s, length: e - s } : null;
};

/**
 * `^\{[{%]-?|-?[%}]\}$` (no `m`): `{{` or `{%` (and a `-`) at the start of the text, else `%}` or
 * `}}` at its end, from the `-` before it if there is one (the leftmost start).
 */
const delimiter: Matcher = (text, from) => {
  const n = text.length;
  if (from === 0 && text.charCodeAt(0) === OPEN_BRACE) {
    const c = at(text, 1);
    if (c === OPEN_BRACE || c === PERCENT)
      return { index: 0, length: at(text, 2) === HYPHEN ? 3 : 2 };
  }
  if (n < 2 || text.charCodeAt(n - 1) !== CLOSE_BRACE) return null;
  const c = text.charCodeAt(n - 2);
  if (c !== PERCENT && c !== CLOSE_BRACE) return null;
  if (n - 3 >= from && text.charCodeAt(n - 3) === HYPHEN) return { index: n - 3, length: 3 };
  return n - 2 >= from ? { index: n - 2, length: 2 } : null;
};

/**
 * Where `quote`'s string whose body starts at `k` in `root` ends: the closing quote + 1, or -1.
 * `(?:\\.|(?!\1)[^\\\r\n])*\1`: a backslash takes the next character unless it is a line
 * terminator (`.`) or there is none; a CR or LF fails it (U+2028 doesn't). Giving units back
 * leaves a backslash or a character that isn't the quote next, so the first quote the units
 * reach closes it. The body from a position ends the same wherever the string started: memoized.
 */
function stringBody(root: string, k: number, quote: number): number {
  return memoized(
    memo(root, quote === QUOTE ? "twig-string-double" : "twig-string-single"),
    k,
    (i) => {
      if (i >= root.length) return { done: -1 };
      const c = root.charCodeAt(i);
      if (c === quote) return { done: i + 1 };
      if (c === BACKSLASH) {
        if (i + 1 >= root.length || isLineTerminator(root.charCodeAt(i + 1))) return { done: -1 };
        return i + 2;
      }
      return c === 0x0a || c === 0x0d ? { done: -1 } : i + 1;
    },
  );
}

/**
 * `("|')(?:\\.|(?!\1)[^\\\r\n])*\1`: the first quote that opens a closed string. The body is
 * scanned on the text this fragment is part of (fragments keep changing as strings and later
 * tokens cut them): an end inside the fragment stands, one past it is no string here.
 */
const string: Matcher = (text, from) => {
  const n = text.length;
  let root: string | undefined;
  let offset = 0;
  for (let q = from; q < n; q++) {
    const c = text.charCodeAt(q);
    if (c !== QUOTE && c !== APOSTROPHE) continue;
    if (root === undefined) [root, offset] = located(text);
    const e = stringBody(root, q + 1 + offset, c);
    if (e >= 0 && e <= offset + n) return { index: q, length: e - offset - q };
  }
  return null;
};

/** `^['"]|['"]$` (no `m`): a quote at the start, else one at the end. */
const stringPunctuation: Matcher = (text, from) => {
  const n = text.length;
  const isQuote = (c: number) => c === QUOTE || c === APOSTROPHE;
  if (from === 0 && n > 0 && isQuote(text.charCodeAt(0))) return { index: 0, length: 1 };
  return n - 1 >= from && n > 0 && isQuote(text.charCodeAt(n - 1))
    ? { index: n - 1, length: 1 }
    : null;
};

/** `[\dA-Fa-f]` */
function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
}

function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `(?:[Ee][-+]?\d+)?` at `i`: the end. */
function exponentEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c !== 0x45 && c !== 0x65) return i;
  let k = i + 1;
  const s = at(text, k);
  if (s === 0x2b || s === 0x2d) k++;
  return isDigit(at(text, k)) ? digitsEnd(text, k) : i;
}

/**
 * `\b0x[\dA-Fa-f]+|(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:[Ee][-+]?\d+)?`: a digit at a word start always
 * matches (`0x` with hex digits first: no `\b` after them, so `0x1fg` gives `0x1f`; else the
 * decimal), as does a `.` with no word character before it and a digit after. Inside a word
 * nothing does.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    const c = text.charCodeAt(p);
    if (isWord(c)) {
      if (isDigit(c) && !isWord(at(text, p - 1))) {
        if (c === 0x30 && at(text, p + 1) === 0x78 && isHex(at(text, p + 2))) {
          let e = p + 3;
          while (e < n && isHex(text.charCodeAt(e))) e++;
          return { index: p, length: e - p };
        }
        let e = digitsEnd(text, p);
        if (at(text, e) === 0x2e) e = digitsEnd(text, e + 1);
        return { index: p, length: exponentEnd(text, e) - p };
      }
      // the rest of the word: no boundary inside it
      while (p + 1 < n && isWord(text.charCodeAt(p + 1))) p++;
    } else if (c === 0x2e && !isWord(at(text, p - 1)) && isDigit(at(text, p + 1))) {
      return { index: p, length: exponentEnd(text, digitsEnd(text, p + 1)) - p };
    }
  }
  return null;
};

/** The word operators, in the pattern's order (none is a prefix of another). */
const WORD_OPERATORS = [
  "and",
  "b-and",
  "b-or",
  "b-xor",
  "ends with",
  "in",
  "is",
  "matches",
  "not",
  "or",
  "same as",
  "starts with",
];
const OPERATOR_FIRST = new Set(WORD_OPERATORS.map((w) => w.charCodeAt(0)));

/**
 * `(\s)(?:and|b-and|…|starts with)(?=\s)` (lookbehind): after a space at `from` or later, the
 * first operator (in order) with a space after it. The spaces inside `ends with` etc. are ASCII
 * spaces only.
 */
const wordOperator: Matcher = (text, from) => {
  const n = text.length;
  for (let q = from; q + 1 < n; q++) {
    if (!isSpace(text.charCodeAt(q))) continue;
    const s = q + 1;
    if (!OPERATOR_FIRST.has(text.charCodeAt(s))) continue;
    for (const w of WORD_OPERATORS) {
      if (text.startsWith(w, s) && isSpace(at(text, s + w.length)))
        return { index: s, length: w.length };
    }
  }
  return null;
};

/** `[=<>]=?|!=|\*\*?|\/\/?|\?:?|[-+~%|]` */
const symbolOperator: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    const c = text.charCodeAt(p);
    const next = at(text, p + 1);
    switch (c) {
      case 0x3d: // =
      case 0x3c: // <
      case 0x3e: // >
        return { index: p, length: next === 0x3d ? 2 : 1 };
      case 0x21: // !
        if (next === 0x3d) return { index: p, length: 2 };
        break;
      case 0x2a: // *
      case 0x2f: // /
        return { index: p, length: next === c ? 2 : 1 };
      case 0x3f: // ?
        return { index: p, length: next === 0x3a ? 2 : 1 };
      case 0x2d: // -
      case 0x2b: // +
      case 0x7e: // ~
      case 0x25: // %
      case 0x7c: // |
        return { index: p, length: 1 };
    }
  }
  return null;
};

export const twig: Grammar = {
  comment: { match: comment },
  "tag-name": { match: tagName, alias: "keyword" },
  delimiter: { match: delimiter, alias: "punctuation" },
  string: { match: string, inside: { punctuation: { match: stringPunctuation } } },
  keyword: { match: words(["even", "if", "odd"]) },
  boolean: { match: words(["false", "null", "true"]) },
  number: { match: number },
  operator: [{ match: wordOperator }, { match: symbolOperator }],
  punctuation: { match: oneOf("()[]{}:.,") },
};

/** Where the next `#}`, `%}` and `}}` at or after a position are: kept between calls. */
interface Closer {
  needle: string;
  /** -2: not looked for yet; -1: none after the last search start. */
  at: number;
}

/**
 * `\{(?:#[\s\S]*?#|%[\s\S]*?%|\{[\s\S]*?\})\}` with the `g` flag: at the first `{` followed by
 * `#`, `%` or `{`, the tag up to the first `#}`, `%}` or `}}` after those two characters; with no
 * such close, the search goes on at the next `{`. The next close of each kind is kept between
 * calls (the starts only grow), so a run of unclosed opens stays linear.
 */
export function twigTags(): Matcher {
  const comment: Closer = { needle: "#}", at: -2 };
  const statement: Closer = { needle: "%}", at: -2 };
  const expression: Closer = { needle: "}}", at: -2 };
  return (code, from) => {
    for (let p = code.indexOf("{", from); p >= 0; p = code.indexOf("{", p + 1)) {
      const c = at(code, p + 1);
      const closer =
        c === HASH ? comment : c === PERCENT ? statement : c === OPEN_BRACE ? expression : null;
      if (!closer) continue;
      if (closer.at !== -1 && closer.at < p + 2) closer.at = code.indexOf(closer.needle, p + 2);
      if (closer.at >= 0) return { index: p, length: closer.at + 2 - p };
    }
    return null;
  };
}

export const definition: LanguageDefinition = {
  prism: "twig",
  grammar: twig,
  tokenize: (text, name) => tokenizeTemplating(text, name, "twig", twig, twigTags),
};
