// Bison as Obsidian has it: prism-bison.js (`Prism.languages.extend('c', {})`, then `bison`
// inserted before `comment`). The effective grammar is `scripts/dump-grammar.ts bison 3`. Token
// types in Obsidian's order.
//
// Two grammars from C, as in Prism:
// - the top level is C as it was when prism-bison.js ran (a copy made by `extend`): without the
//   types prism-opencl.js and prism-cilkc.js insert into C later. `extend` clones C's circular
//   reference too, so a macro's `expression` is Bison again (not C).
// - the `c` token's inside (`{…}` and `%{…%}` blocks) has `rest: Prism.languages.c`, merged when
//   first tokenized: C as it is in the end (`c` from c.ts, opencl and cilk included).
// C's matchers are reused (`cMatchers`); no shared file changed.
import { at, isDigit, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { located, memo, memoized, nextOccurrence } from "../core/textindex";
import { c as cGrammar, cMatchers as c } from "./c";
import type { LanguageDefinition } from "./definition";

const DOLLAR = 0x24;
const PERCENT = 0x25;
const COLON = 0x3a;
const LT = 0x3c;
const GT = 0x3e;
const QUESTION = 0x3f;
const AT = 0x40;
const LBRACE = 0x7b;
const RBRACE = 0x7d;

/** The end of the run of word characters that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** A scan end `e` on the text `text` is a fragment of (at `offset`): in the fragment, or -1. */
function inFragment(e: number, offset: number, length: number): number {
  return e >= 0 && e <= offset + length ? e - offset : -1;
}

// ---------------------------------------------------------------------------------------- bison

/**
 * `^(?:[^%]|%(?!%))*%%[\s\S]*?%%` (not greedy, no flags): from the start of the text (`^`
 * without `m`, so only with `from` 0) to the second `%%`. The loop takes every character up to
 * the first `%%` (a `%` before `%` is the only thing it refuses), and giving characters back
 * finds no earlier `%%`; the lazy part stops at the next `%%` after it (`%%%%` is one match, `%%%`
 * none).
 */
const bison: Matcher = (text, from) => {
  if (from !== 0) return null;
  const p = nextOccurrence(text, "%%", 0);
  if (p < 0) return null;
  const q = nextOccurrence(text, "%%", p + 2);
  return q < 0 ? null : { index: 0, length: q + 2 };
};

// ------------------------------------------------------------------------------------ c blocks

/**
 * `\{(?:\{[^}]*\}|[^{}])*\}` at the `{` at `b`: the end, or -1. Each unit is decided by its first
 * character: a `{` takes everything to the next `}` (none: the loop stops), any character but a
 * brace is one unit, and a `}` closes. Giving units back never puts a `}` next, so a loop that
 * stops at anything but `}` fails. From one brace to the next (lookups), memoized on the text
 * this one is a fragment of: the pattern isn't greedy, and every match leaves a new fragment.
 */
function braceBlockEnd(text: string, b: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "bison-brace-block"), b + 1 + offset, (k) => {
    const open = nextOccurrence(root, "{", k);
    const close = nextOccurrence(root, "}", k);
    if (close < 0) return { done: -1 };
    if (open < 0 || close < open) return { done: close + 1 };
    // a nested group: to the next `}` after its `{` (the `}` found is after it)
    return close + 1;
  });
  return inFragment(e, offset, text.length);
}

/**
 * The first `{` at `k` or later where a block could start: one that starts a block in the text
 * this one is a fragment of (a `%{` with a `%}` after it, or a closed brace block). A block in the
 * fragment is one there too, so the `{`s skipped start none here either. Memoized on that text:
 * after a rematch (a greedy string or comment swallowing what came after it, as `"{/*"` repeated
 * does, once per unit) the pattern runs again on the rest of the text, and would try every `{`
 * in it again.
 */
function candidateBrace(text: string, k: number): number {
  const [root, offset] = located(text);
  const b = memoized(memo(root, "bison-block-start"), k + offset, (j) => {
    const open = nextOccurrence(root, "{", j);
    if (open < 0) return { done: -1 };
    if (at(root, open - 1) === PERCENT && nextOccurrence(root, "%}", open + 1) >= 0)
      return { done: open };
    return braceBlockEnd(root, open) >= 0 ? { done: open } : open + 1;
  });
  return b >= 0 && b < offset + text.length ? b - offset : -1;
}

/**
 * `%\{[\s\S]*?%\}|\{(?:\{[^}]*\}|[^{}])*\}` (not greedy): leftmost, a `%{` to the first `%}`
 * after it, else a brace block (one level of nesting). Both start at or right before a `{`: for
 * each `{`, the `%{` that ends there comes first.
 */
const block: Matcher = (text, from) => {
  for (let b = candidateBrace(text, from); b >= 0; b = candidateBrace(text, b + 1)) {
    if (b - 1 >= from && text.charCodeAt(b - 1) === PERCENT) {
      const close = nextOccurrence(text, "%}", b + 1);
      if (close >= 0) return { index: b - 1, length: close + 3 - b };
    }
    const end = braceBlockEnd(text, b);
    if (end >= 0) return { index: b, length: end - b };
  }
  return null;
};

/**
 * `^%?\{|%?\}$` (not greedy, no `m`): `%{` or `{` at the start of the text (`from` 0), else `%}`
 * or `}` at its end (`%}` first: it starts further left).
 */
const delimiter: Matcher = (text, from) => {
  const n = text.length;
  if (from === 0) {
    if (at(text, 0) === LBRACE) return { index: 0, length: 1 };
    if (at(text, 0) === PERCENT && at(text, 1) === LBRACE) return { index: 0, length: 2 };
  }
  if (n === 0 || text.charCodeAt(n - 1) !== RBRACE) return null;
  if (n - 2 >= from && text.charCodeAt(n - 2) === PERCENT) return { index: n - 2, length: 2 };
  return n - 1 >= from ? { index: n - 1, length: 1 } : null;
};

/** `[\w$]` */
function isWordOrDollar(c: number): boolean {
  return c === DOLLAR || isWord(c);
}

/**
 * The `>` that ends the `[^\s>]+` from `i`, or -1 (a space or the end comes first). Memoized on
 * the text this one is a fragment of: `$<$<$<…` would scan to the end from every `<`.
 */
function tagEnd(text: string, i: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "bison-tag"), i + offset, (k) => {
    if (k >= root.length) return { done: -1 };
    const ch = root.charCodeAt(k);
    if (ch === GT) return { done: k };
    return isSpace(ch) ? { done: -1 } : k + 1;
  });
  return e >= 0 && e < offset + text.length ? e - offset : -1;
}

/**
 * `[$@](?:<[^\s>]+>)?[\w$]+`: a `$` or `@`, a type tag in angle brackets if there is one with a
 * name after it, and the name. The tag's `[^\s>]+` stops at the first space or `>` (no other
 * `>` to give back to); without a name after the tag, the tag is skipped, and `<` is no name.
 */
const bisonVariable: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c !== DOLLAR && c !== AT) continue;
    let k = i + 1;
    if (at(text, k) === LT) {
      const e = tagEnd(text, k + 1);
      if (e > k + 1 && isWordOrDollar(at(text, e + 1))) k = e + 1;
    }
    if (!isWordOrDollar(at(text, k))) continue;
    let e = k + 1;
    while (e < n && isWordOrDollar(text.charCodeAt(e))) e++;
    return { index: i, length: e - i };
  }
  return null;
};

/** `<|>` */
const angle: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === LT || c === GT) return { index: i, length: 1 };
  }
  return null;
};

// -------------------------------------------------------------------------------- declarations

/**
 * `\S+(?=:)` (not greedy): in a run of non-space characters, from its start (or `from`) to the
 * last `:` in it (`\S+` gives back to it); a run whose only `:` is its first character has no
 * match (a later start has no `:` after it).
 */
const property: Matcher = (text, from) => {
  const n = text.length;
  let i = from;
  while (i < n) {
    while (i < n && isSpace(text.charCodeAt(i))) i++;
    if (i >= n) break;
    const s = i;
    let colon = -1;
    for (; i < n; i++) {
      const ch = text.charCodeAt(i);
      if (isSpace(ch)) break;
      if (ch === COLON) colon = i;
    }
    if (colon > s) return { index: s, length: colon - s };
  }
  return null;
};

/** `%\w+` */
const keyword: Matcher = (text, from) => {
  for (let p = text.indexOf("%", from); p >= 0; p = text.indexOf("%", p + 1)) {
    if (isWord(at(text, p + 1))) return { index: p, length: wordEnd(text, p + 2) - p };
  }
  return null;
};

/** `[\da-f]` with the `i` flag. */
function isHex(ch: number): boolean {
  return isDigit(ch) || (ch >= 0x41 && ch <= 0x46) || (ch >= 0x61 && ch <= 0x66);
}

/**
 * `(^|[^@])\b(?:0x[\da-f]+|\d+)` (`i`, lookbehind): a digit at a word start, at the start of the
 * text (`^`: `from` 0) or after a character that isn't `@` (at `from` or later). Hex first
 * (`0x` or `0X` and a hex digit), else the digits; no `\b` after (`12ab` is `12`, `0xg` is `0`).
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from === 0 ? 0 : from + 1; i < n; i++) {
    const ch = text.charCodeAt(i);
    if (isWord(ch)) {
      if (isDigit(ch)) {
        const before = i === 0 ? -1 : text.charCodeAt(i - 1);
        if (i === 0 || (!isWord(before) && before !== AT)) return numberAt(text, i);
      }
      // past the word: no `\b` inside it
      i = wordEnd(text, i + 1) - 1;
    }
  }
  return null;
};

function numberAt(text: string, s: number): Match {
  if (text.charCodeAt(s) === 0x30 && (at(text, s + 1) | 0x20) === 0x78 && isHex(at(text, s + 2))) {
    let e = s + 3;
    while (isHex(at(text, e))) e++;
    return { index: s, length: e - s };
  }
  let e = s + 1;
  while (isDigit(at(text, e))) e++;
  return { index: s, length: e - s };
}

/** `%[%?]|[|:;\[\]<>]` */
const punctuation: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    switch (text.charCodeAt(i)) {
      case PERCENT: {
        const d = at(text, i + 1);
        if (d === PERCENT || d === QUESTION) return { index: i, length: 2 };
        break;
      }
      case 0x7c: // |
      case COLON:
      case 0x3b: // ;
      case 0x5b: // [
      case 0x5d: // ]
      case LT:
      case GT:
        return { index: i, length: 1 };
    }
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

/** Bison's own matchers. */
export const bisonMatchers = {
  bison,
  block,
  delimiter,
  bisonVariable,
  angle,
  property,
  keyword,
  number,
  punctuation,
};

const commentPattern: Pattern = { match: c.comment, greedy: true };
const charPattern: Pattern = { match: c.char, greedy: true };
const stringPattern: Pattern = { match: c.string, greedy: true };
const expressionPattern: Pattern = { match: c.expression };

const bisonInside: Grammar = {
  c: {
    match: block,
    inside: {
      delimiter: { match: delimiter, alias: "punctuation" },
      "bison-variable": {
        match: bisonVariable,
        alias: "variable",
        inside: { punctuation: { match: angle } },
      },
      rest: cGrammar,
    },
  },
  comment: commentPattern,
  string: stringPattern,
  property: { match: property },
  keyword: { match: keyword },
  number: { match: number },
  punctuation: { match: punctuation },
};

export const bisonGrammar: Grammar = {
  bison: { match: bison, inside: bisonInside },
  comment: commentPattern,
  char: charPattern,
  macro: {
    match: c.macro,
    greedy: true,
    alias: "property",
    inside: {
      string: [{ match: c.includePath }, stringPattern],
      char: charPattern,
      comment: commentPattern,
      "macro-name": [{ match: c.macroName }, { match: c.macroFunctionName, alias: "function" }],
      directive: { match: c.directive, alias: "keyword" },
      "directive-hash": { match: c.directiveHash },
      punctuation: { match: c.macroPunctuation },
      expression: expressionPattern,
    },
  },
  string: stringPattern,
  "class-name": { match: c.className },
  keyword: { match: c.keyword },
  constant: { match: c.constant },
  function: { match: c.function },
  number: { match: c.number },
  operator: { match: c.operator },
  punctuation: { match: c.punctuation },
};

// a macro's expression is Bison again (`extend` cloned C's reference to itself)
expressionPattern.inside = bisonGrammar;

export const definition: LanguageDefinition = { prism: "bison", grammar: bisonGrammar };
