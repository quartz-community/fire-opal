// Racket as Obsidian has it: prism-racket.js extends Scheme's grammar (`Prism.languages.extend`),
// replacing `lambda-parameter` with one pattern of its own, and inserts `lang` before `string`. No
// other component changes it, no hook. Every other token type is Scheme's, matched by Scheme's
// matchers (`schemeMatchers`). Greedy: `lang`, `string`, `symbol`, `char` and `identifier`.
import { isLineTerminator, isSpace, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { schemeMatchers as s } from "./scheme";

const OPEN_PAREN = 0x28;
const OPEN_BRACKET = 0x5b;

const isOpening = (c: number) => c === OPEN_PAREN || c === OPEN_BRACKET;

/** `[^()\[\]'\s]`: a character of a lambda's parameter. */
const isParameterChar = (c: number) =>
  c !== OPEN_PAREN && c !== 0x29 && c !== OPEN_BRACKET && c !== 0x5d && c !== 0x27 && !isSpace(c);

/**
 * `lang` (greedy, m flag): `^#lang.+`. A `#lang` at the start of the text or of a line, at `from`
 * or later, followed by at least one character of its line; the token runs to the line's end. By
 * lookup: the pattern is greedy (searched again after every match), and `#lang` may be nowhere.
 */
const lang: Matcher = (text, from) => {
  for (
    let p = nextOccurrence(text, "#lang", from);
    p >= 0;
    p = nextOccurrence(text, "#lang", p + 1)
  ) {
    if (p > 0 && !isLineTerminator(text.charCodeAt(p - 1))) continue;
    const b = p + 5;
    if (b >= text.length || isLineTerminator(text.charCodeAt(b))) continue;
    return { index: p, length: nextLineEnd(text, b) - p };
  }
  return null;
};

/**
 * `lambda-parameter` (lookbehind): `([(\[]lambda\s+[(\[])[^()\[\]'\s]+`. Unlike Scheme's patterns,
 * no condition on the character before the bracket. The lookbehind starts at the bracket before
 * `lambda`, which has to be at `from` or later; `\s+` takes every space (the next bracket isn't
 * one), and the name takes every character it can. Each `lambda` in ascending order gives the
 * regex's starts in ascending order. By lookup: in a rematch cascade (see scheme.md) it is tried
 * again after every token, and `lambda` may be nowhere.
 */
const lambdaParameter: Matcher = (text, from) => {
  for (
    let l = nextOccurrence(text, "lambda", from + 1);
    l >= 0;
    l = nextOccurrence(text, "lambda", l + 1)
  ) {
    if (!isOpening(text.charCodeAt(l - 1))) continue;
    const j = skipSpace(text, l + 6);
    if (j === l + 6 || j >= text.length || !isOpening(text.charCodeAt(j))) continue;
    let e = j + 1;
    while (e < text.length && isParameterChar(text.charCodeAt(e))) e++;
    if (e > j + 1) return { index: j + 1, length: e - j - 1 };
  }
  return null;
};

export const racket: Grammar = {
  comment: { match: s.comment },
  lang: { match: lang, greedy: true, alias: "keyword" },
  string: { match: s.string, greedy: true },
  symbol: { match: s.symbol, greedy: true },
  char: { match: s.char, greedy: true },
  "lambda-parameter": { match: lambdaParameter },
  keyword: { match: s.keyword },
  builtin: { match: s.builtin },
  operator: { match: s.operator },
  number: { match: s.number },
  boolean: { match: s.boolean },
  function: { match: s.function },
  identifier: { match: s.identifier, greedy: true },
  punctuation: { match: s.punctuation },
};

export const definition: LanguageDefinition = { prism: "racket", grammar: racket };
