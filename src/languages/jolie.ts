// Jolie as Obsidian has it: prism-jolie.js, `Prism.languages.extend('clike', …)` with
// `aggregates`, `redirects` and `property` inserted before `keyword`. Token types in Obsidian's
// order (`scripts/dump-grammar.ts jolie`). The comments are clike's.
import { at, isDigit, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { literal, oneOf, words } from "../core/match";
import { memo, memoized, nextOccurrence } from "../core/textindex";
import { clikeMatchers } from "./clike";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;

function is(text: string, i: number, c: string): boolean {
  return i < text.length && text.charCodeAt(i) === c.charCodeAt(0);
}

/** `\w*` at `i`: its end. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `[ \t]*` at `i`: its end. */
function skipBlanks(text: string, i: number): number {
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (c !== 0x20 && c !== 0x09) break;
    i++;
  }
  return i;
}

// -------------------------------------------------------------------------------------- strings

/**
 * `"(?:\\[\s\S]|[^"\\])*"` at the quote `q`: the end, or -1. A backslash takes any next
 * character; line breaks don't end it. Where the body from a position ends doesn't depend on
 * where the string started, so long scans are remembered.
 */
function stringEnd(text: string, q: number): number {
  return memoized(memo(text, "jolie-string"), q + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === BACKSLASH) return k + 1 >= text.length ? { done: -1 } : k + 2;
    return c === 0x22 ? { done: k + 1 } : k + 1;
  });
}

/** `(^|[^\\])"(?:\\[\s\S]|[^"\\])*"` (greedy): the first quote that starts a closed string. */
const string: Matcher = (text, from) => {
  for (
    let q = nextOccurrence(text, '"', from === 0 ? 0 : from + 1);
    q >= 0;
    q = nextOccurrence(text, '"', q + 1)
  ) {
    if (q > 0 && text.charCodeAt(q - 1) === BACKSLASH) continue;
    const end = stringEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
    // unclosed: every later quote was taken by a backslash before it, which its lookbehind
    // rejects, so none starts a string
    return null;
  }
  return null;
};

// ---------------------------------------------------------------------------------- class names

const CLASS_KEYWORDS = new Set([
  "as",
  "courier",
  "embed",
  "in",
  "inputPort",
  "outputPort",
  "service",
]);

/**
 * `((?:\b(?:as|courier|embed|in|inputPort|outputPort|service)\b|@)[ \t]*)\w+`: the word after one
 * of the keywords (a whole word, `\b` on both sides) or after `@`, past spaces and tabs. Giving
 * back a blank leaves a blank where `\w+` starts, so only the longest `[ \t]*` can match.
 */
const className: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    let after = -1;
    if (c === 0x40) after = s + 1;
    else if (isWord(c)) {
      const e = wordEnd(text, s + 1);
      if (!isWord(at(text, s - 1)) && CLASS_KEYWORDS.has(text.slice(s, e))) after = e;
      // past the word: no `\b` inside it, and no `@`
      s = e - 1;
    }
    if (after < 0) continue;
    const k = skipBlanks(text, after);
    const e = wordEnd(text, k);
    if (e > k) return { index: k, length: e - k };
  }
  return null;
};

// ----------------------------------------------------------------------- aggregates / redirects

/**
 * `\bNAME\s*:\s*` then `(?:ITEM\s*,\s*)*ITEM` (lookbehind), with `item(text, i)` the end of an
 * ITEM at `i` or -1. Each ITEM takes its words whole (a shorter one leaves a word character
 * where the next part needs a space, `=>` or `,`), and the separators' `\s*` give back nothing
 * an ITEM could start with, so the regex's one way through is: as many `ITEM\s*,\s*` as are
 * followed by another ITEM, then that ITEM.
 */
function listAfter(name: string, item: (text: string, i: number) => number): Matcher {
  return (text, from) => {
    for (let s = text.indexOf(name, from); s >= 0; s = text.indexOf(name, s + 1)) {
      if (isWord(at(text, s - 1))) continue;
      const colon = skipSpace(text, s + name.length);
      if (!is(text, colon, ":")) continue;
      const start = skipSpace(text, colon + 1);
      let end = item(text, start);
      if (end < 0) continue;
      for (;;) {
        const comma = skipSpace(text, end);
        if (!is(text, comma, ",")) break;
        const next = item(text, skipSpace(text, comma + 1));
        if (next < 0) break;
        end = next;
      }
      return { index: start, length: end - start };
    }
    return null;
  };
}

/** `\w+(?:\s+with\s+\w+)?` at `i`: its end, or -1. */
function aggregateEnd(text: string, i: number): number {
  const e = wordEnd(text, i);
  if (e === i) return -1;
  // `(?:\s+with\s+\w+)?`: the spaces are taken whole (a `w` is no space)
  const w = skipSpace(text, e);
  if (w === e || !text.startsWith("with", w)) return e;
  const k = skipSpace(text, w + 4);
  if (k === w + 4) return e;
  const end = wordEnd(text, k);
  return end > k ? end : e;
}

/** `\w+\s*=>\s*\w+` at `i`: its end, or -1. */
function redirectEnd(text: string, i: number): number {
  const e = wordEnd(text, i);
  if (e === i) return -1;
  const k = skipSpace(text, e);
  if (!text.startsWith("=>", k)) return -1;
  const w = skipSpace(text, k + 2);
  const end = wordEnd(text, w);
  return end > w ? end : -1;
}

/** `\w+` */
const word: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    if (isWord(text.charCodeAt(i))) return { index: i, length: wordEnd(text, i + 1) - i };
  }
  return null;
};

// ------------------------------------------------------------------------------------ properties

const PROPERTIES = new Set([
  "Aggregates",
  "Interfaces",
  "interfaces",
  "Java",
  "Javascript",
  "Jolie",
  "Location",
  "location",
  "OneWay",
  "Protocol",
  "protocol",
  "Redirects",
  "RequestResponse",
]);

/**
 * `\b(?:Aggregates|[Ii]nterfaces|Java|Javascript|Jolie|[Ll]ocation|OneWay|[Pp]rotocol|Redirects|RequestResponse)\b(?=[ \t]*:)`:
 * a whole word out of the list, then a colon after spaces and tabs.
 */
const property: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    const e = wordEnd(text, s + 1);
    if (
      !isWord(at(text, s - 1)) &&
      PROPERTIES.has(text.slice(s, e)) &&
      is(text, skipBlanks(text, e), ":")
    )
      return { index: s, length: e - s };
    s = e - 1;
  }
  return null;
};

// ------------------------------------------------------------------------------------ functions

/** `[a-z_]` (i flag, ASCII only) */
const isNameStart = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;

/**
 * `\b[a-z_]\w*(?=[ \t]*[@(])` (i flag): a whole word that starts with a letter or `_` (giving
 * back part of it leaves a word character where the lookahead needs a blank, `@` or `(`).
 */
const functionName: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const e = wordEnd(text, s + 1);
    if (isNameStart(c) && !isWord(at(text, s - 1))) {
      const k = skipBlanks(text, e);
      if (is(text, k, "@") || is(text, k, "(")) return { index: s, length: e - s };
    }
    s = e - 1;
  }
  return null;
};

// -------------------------------------------------------------------------------------- numbers

/** `\d*` at `i`: its end. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `(?:e[+-]?\d+)?l?` (i flag) at `i`: its end. */
function suffixEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c === 0x65 || c === 0x45) {
    let k = i + 1;
    if (is(text, k, "+") || is(text, k, "-")) k++;
    if (isDigit(at(text, k))) i = digitsEnd(text, k + 1);
  }
  const l = at(text, i);
  return l === 0x6c || l === 0x4c ? i + 1 : i;
}

/**
 * `(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:e[+-]?\d+)?l?` (i flag): digits at a word's start, or a `.`
 * without a word character before it and a digit after it. All that follows is optional, so the
 * greedy path is the one taken.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (isWord(c)) {
      const start = i;
      if (isDigit(c) && !isWord(at(text, start - 1))) {
        let k = digitsEnd(text, start + 1);
        if (is(text, k, ".")) k = digitsEnd(text, k + 1);
        k = suffixEnd(text, k);
        return { index: start, length: k - start };
      }
      // past the word (only once the number failed: a match at the word's start is found
      // again after every match in "3l3l…", and scanning the word each time is quadratic)
      i = wordEnd(text, i + 1) - 1;
      continue;
    }
    if (c === 0x2e && isDigit(at(text, i + 1)) && !isWord(at(text, i - 1))) {
      const k = suffixEnd(text, digitsEnd(text, i + 2));
      return { index: i, length: k - i };
    }
  }
  return null;
};

// ----------------------------------------------------------------------------------- operators

/** `-[-=>]?|\+[+=]?|<[<=]?|[>=*!]=?|&&|\|\||[?\/%^@|]` at `i`: the length, or 0. */
function operatorLength(text: string, i: number): number {
  const next = at(text, i + 1);
  switch (text.charCodeAt(i)) {
    case 0x2d: // -
      return next === 0x2d || next === 0x3d || next === 0x3e ? 2 : 1;
    case 0x2b: // +
      return next === 0x2b || next === 0x3d ? 2 : 1;
    case 0x3c: // <
      return next === 0x3c || next === 0x3d ? 2 : 1;
    case 0x3e: // >
    case 0x3d: // =
    case 0x2a: // *
    case 0x21: // !
      return next === 0x3d ? 2 : 1;
    case 0x26: // &
      return next === 0x26 ? 2 : 0;
    case 0x7c: // |
      return next === 0x7c ? 2 : 1;
    case 0x3f: // ?
    case 0x2f: // /
    case 0x25: // %
    case 0x5e: // ^
    case 0x40: // @
      return 1;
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
  "as",
  "cH",
  "comp",
  "concurrent",
  "constants",
  "courier",
  "cset",
  "csets",
  "default",
  "define",
  "else",
  "embed",
  "embedded",
  "execution",
  "exit",
  "extender",
  "for",
  "foreach",
  "forward",
  "from",
  "global",
  "if",
  "import",
  "in",
  "include",
  "init",
  "inputPort",
  "install",
  "instanceof",
  "interface",
  "is_defined",
  "linkIn",
  "linkOut",
  "main",
  "new",
  "nullProcess",
  "outputPort",
  "over",
  "private",
  "provide",
  "public",
  "scope",
  "sequential",
  "service",
  "single",
  "spawn",
  "synchronized",
  "this",
  "throw",
  "throws",
  "type",
  "undef",
  "until",
  "while",
  "with",
];

const BUILTINS = [
  "Byte",
  "any",
  "bool",
  "char",
  "double",
  "enum",
  "float",
  "int",
  "length",
  "long",
  "ranges",
  "regex",
  "string",
  "undefined",
  "void",
];

const comma = oneOf(",");

export const jolie: Grammar = {
  comment: [
    { match: clikeMatchers.blockComment, greedy: true },
    { match: clikeMatchers.lineComment, greedy: true },
  ],
  string: { match: string, greedy: true },
  "class-name": { match: className },
  aggregates: {
    match: listAfter("Aggregates", aggregateEnd),
    inside: {
      keyword: { match: words(["with"]) },
      "class-name": { match: word },
      punctuation: { match: comma },
    },
  },
  redirects: {
    match: listAfter("Redirects", redirectEnd),
    inside: {
      punctuation: { match: comma },
      "class-name": { match: word },
      operator: { match: literal("=>") },
    },
  },
  property: { match: property },
  keyword: { match: words(KEYWORDS) },
  boolean: { match: clikeMatchers.boolean },
  function: { match: functionName },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("()[]{},;.:") },
  builtin: { match: words(BUILTINS) },
};

export const definition: LanguageDefinition = { prism: "jolie", grammar: jolie };
