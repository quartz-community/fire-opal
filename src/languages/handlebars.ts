// Handlebars as Obsidian has it: prism-handlebars.js (no other component changes it). Under its id
// the markup-templating hooks apply: each `{{…}}` / `{{{…}}}` becomes a placeholder, the code is
// tokenized as markup, and each tag is put back as a `handlebars` token of its own (see
// markup-templating.ts). Under the aliases `hbs` and `mustache` the hooks don't apply (they check
// `env.language`): the grammar runs on the whole code. Token types in Prism's order; none is greedy.
import { at, isDigit, isLineTerminator, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { located, memo, memoized } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { tokenizeTemplating } from "./markup-templating";

const QUOTE = 0x22;
const APOSTROPHE = 0x27;
const BACKSLASH = 0x5c;
const OPEN_BRACE = 0x7b;
const TILDE = 0x7e;

/** `\{\{![\s\S]*?\}\}`: the first `{{!` and the first `}}` after it. */
const comment: Matcher = (text, from) => {
  const p = text.indexOf("{{!", from);
  if (p < 0) return null;
  // a later `{{!` can only close at the same `}}` or none
  const close = text.indexOf("}}", p + 3);
  return close < 0 ? null : { index: p, length: close + 2 - p };
};

/**
 * `^\{\{\{?|\}\}\}?$` (no `m`): `{{` or `{{{` at the start of the text, else `}}}` or `}}` at
 * its end (the leftmost start: `}}}` one character before `}}`).
 */
const delimiter: Matcher = (text, from) => {
  const n = text.length;
  if (from === 0 && text.startsWith("{{")) {
    return { index: 0, length: at(text, 2) === OPEN_BRACE ? 3 : 2 };
  }
  if (n - 3 >= from && text.endsWith("}}}")) return { index: n - 3, length: 3 };
  if (n - 2 >= from && text.endsWith("}}")) return { index: n - 2, length: 2 };
  return null;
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
    memo(root, quote === QUOTE ? "handlebars-string-double" : "handlebars-string-single"),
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
 * `(["'])(?:\\.|(?!\1)[^\\\r\n])*\1`: the first quote that opens a closed string. The body is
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

/** `[\dA-Fa-f]` */
function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
}

function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `(?:[Ee][+-]?\d+)?` at `i`: the end. */
function exponentEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c !== 0x45 && c !== 0x65) return i;
  let k = i + 1;
  const s = at(text, k);
  if (s === 0x2b || s === 0x2d) k++;
  return isDigit(at(text, k)) ? digitsEnd(text, k) : i;
}

/**
 * `\b0x[\dA-Fa-f]+\b|(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:[Ee][+-]?\d+)?`: a digit at a word start
 * always matches (`0x` with hex digits up to a non-word character first, else the decimal), as
 * does a `.` with no word character before it and a digit after. Inside a word nothing does.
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
          // giving hex digits back leaves a word character next: no `\b` there
          if (!isWord(at(text, e))) return { index: p, length: e - p };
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

/**
 * `(?=\s*(?:~\s*)?$|\s)` at `e`: a space next, the end, or a `~` with only spaces after it.
 */
function blockFollows(text: string, e: number): boolean {
  const t = skipSpace(text, e);
  if (t === text.length) return true;
  if (t > e) return true; // `\s`
  return text.charCodeAt(t) === TILDE && skipSpace(text, t + 1) === text.length;
}

/**
 * `^(\s*(?:~\s*)?)[#\/]\S+?(?=\s*(?:~\s*)?$|\s)` (lookbehind, no `m`): only from the start of the
 * text. Giving spaces back leaves a space or a `~` next, never `#` or `/`, so the `#` or `/` is
 * after the spaces and the one optional `~` (with its spaces). The lazy `\S+?` takes one non-space,
 * then more up to the first place the lookahead holds.
 */
const block: Matcher = (text, from) => {
  if (from !== 0) return null;
  let s = skipSpace(text, 0);
  if (at(text, s) === TILDE) s = skipSpace(text, s + 1);
  const c = at(text, s);
  if (c !== 0x23 && c !== 0x2f) return null;
  const n = text.length;
  for (let e = s + 1; e < n && !isSpace(text.charCodeAt(e));) {
    e++;
    if (blockFollows(text, e)) return { index: s, length: e - s };
  }
  return null;
};

/** `\[[^\]]+\]`: the first `[` with a `]` after it that isn't right after it. */
const brackets: Matcher = (text, from) => {
  for (let p = text.indexOf("[", from); p >= 0; p = text.indexOf("[", p + 1)) {
    const close = text.indexOf("]", p + 1);
    if (close < 0) return null;
    if (close > p + 1) return { index: p, length: close + 1 - p };
  }
  return null;
};

/** `[\s\S]+` */
const all: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

/** `[^!"#%&'()*+,\/;<=>@\[\\\]^`{|}~\s]+` */
const NOT_VARIABLE = new Uint8Array(128);
for (const ch of "!\"#%&'()*+,/;<=>@[\\]^`{|}~") NOT_VARIABLE[ch.charCodeAt(0)] = 1;
const isVariable = (c: number) => (c < 128 ? !NOT_VARIABLE[c] && !isSpace(c) : !isSpace(c));

const variable: Matcher = (text, from): Match | null => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    if (!isVariable(text.charCodeAt(p))) continue;
    let e = p + 1;
    while (e < n && isVariable(text.charCodeAt(e))) e++;
    return { index: p, length: e - p };
  }
  return null;
};

export const handlebars: Grammar = {
  comment: { match: comment },
  delimiter: { match: delimiter, alias: "punctuation" },
  string: { match: string },
  number: { match: number },
  boolean: { match: words(["false", "true"]) },
  block: { match: block, alias: "keyword" },
  brackets: {
    match: brackets,
    inside: {
      punctuation: { match: oneOf("[]") },
      variable: { match: all },
    },
  },
  punctuation: { match: oneOf("!\"#%&':()*+,./;<=>@[\\]^`{|}~") },
  variable: { match: variable },
};

/**
 * `\{\{\{[\s\S]+?\}\}\}|\{\{[\s\S]+?\}\}` with the `g` flag: at the first `{{`, a triple tag up to
 * the first `}}}` after at least one character, else a double one up to the first `}}` after at
 * least one; a `{{` with no `}}` after it means none after it either. The next `}}}` and `}}` are
 * kept between calls (the starts only grow), so a run of `{{{` without `}}}` stays linear.
 */
export function handlebarsTags(): Matcher {
  let triple = -2;
  let double = -2;
  return (code, from) => {
    const p = code.indexOf("{{", from);
    if (p < 0) return null;
    if (code.charCodeAt(p + 2) === OPEN_BRACE) {
      if (triple !== -1 && triple < p + 4) triple = code.indexOf("}}}", p + 4);
      if (triple >= 0) return { index: p, length: triple + 3 - p };
    }
    if (double !== -1 && double < p + 3) double = code.indexOf("}}", p + 3);
    return double < 0 ? null : { index: p, length: double + 2 - p };
  };
}

export const definition: LanguageDefinition = {
  prism: "handlebars",
  grammar: handlebars,
  tokenize: (text, name) =>
    tokenizeTemplating(text, name, "handlebars", handlebars, handlebarsTags),
};
