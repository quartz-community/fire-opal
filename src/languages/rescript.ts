// ReScript as Obsidian has it: prism-rescript.js (no other component changes it, no hook). Token
// types in Obsidian's order (`scripts/dump-grammar.ts rescript 3`): `comment`, `char`,
// `template-string` (inserted before `string`), `string` (all four greedy), `class-name`,
// `function`, `number` (`i` flag), `boolean`, `attr-value`, `constant`, `tag`, `keyword`,
// `operator`, `punctuation`. A template string is JavaScript's (the same regexes): its
// interpolation is ReScript again (`rest`), with `interpolation-punctuation` aliased `tag`.
import { at, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { jsMatchers as js } from "./javascript";

const SLASH = 0x2f;
const STAR = 0x2a;
const BACKSLASH = 0x5c;
const QUOTE = 0x27;
const DQUOTE = 0x22;
const DOT = 0x2e;
const CR = 0x0d;
const LF = 0x0a;

/** `[a-z]` */
function isLower(c: number): boolean {
  return c >= 0x61 && c <= 0x7a;
}

/** `[A-Z]` */
function isUpper(c: number): boolean {
  return c >= 0x41 && c <= 0x5a;
}

/** `[a-zA-Z]` */
function isLetter(c: number): boolean {
  return isLower(c) || isUpper(c);
}

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return isUpper(c) ? c + 0x20 : c;
}

/** `[\da-f]` (`i` flag) */
function isHex(c: number): boolean {
  const l = lower(c);
  return isDigit(c) || (l >= 0x61 && l <= 0x66);
}

/** The end of the `\w*` run from `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the run of characters `ok` accepts from `i`. */
function runEnd(text: string, i: number, ok: (c: number) => boolean): number {
  while (i < text.length && ok(text.charCodeAt(i))) i++;
  return i;
}

/** The first of `needles` at or after `from`, by lookup: its position, or -1. */
function nextOf(text: string, needles: readonly string[], from: number): number {
  let best = -1;
  for (const n of needles) {
    const i = nextOccurrence(text, n, from);
    if (i >= 0 && (best < 0 || i < best)) best = i;
  }
  return best;
}

// ----------------------------------------------------------------------- comments and strings

/**
 * `\/\/.*|\/\*[\s\S]*?(?:\*\/|$)` (greedy, no `m`): a line comment, or a block comment to its
 * `*\/` or (unclosed) to the end of the text. Every `//` or `/*` starts one.
 */
const comment: Matcher = (text, from) => {
  const q = nextOf(text, ["//", "/*"], from);
  if (q < 0) return null;
  if (text.charCodeAt(q + 1) === SLASH) return { index: q, length: nextLineEnd(text, q + 2) - q };
  const close = nextBlockClose(text, q + 2);
  return { index: q, length: (close < 0 ? text.length : close + 2) - q };
};

/**
 * `'(?:[^\r\n\\]|\\(?:.|\w+))'` (greedy): one character but a line break or `\`, or `\` and one
 * character but a line terminator, or `\` and a word (only its whole run can be followed by `'`).
 */
const char: Matcher = (text, from) => {
  for (let p = nextOccurrence(text, "'", from); p >= 0; p = nextOccurrence(text, "'", p + 1)) {
    const c = at(text, p + 1);
    if (c < 0 || c === CR || c === LF) continue;
    if (c !== BACKSLASH) {
      if (at(text, p + 2) === QUOTE) return { index: p, length: 3 };
      continue;
    }
    const d = at(text, p + 2);
    if (d < 0) continue;
    if (!isLineTerminator(d) && at(text, p + 3) === QUOTE) return { index: p, length: 4 };
    if (isWord(d)) {
      const e = wordEnd(text, p + 3);
      if (at(text, e) === QUOTE) return { index: p, length: e + 1 - p };
    }
  }
  return null;
};

/**
 * The items of a brace group from `i` on: `[^{}]` and `{` + `inner(text, at)` (the end of a
 * nested group at `at`, or -1), until a `}`: its position, or -1 (the text ends, or a nested
 * group doesn't close; giving items back leaves no `}` either). Where it stops doesn't depend on
 * where the group started (scans from different openers meet at a nested group's end), so long
 * scans are remembered, one memo per level.
 */
function itemsEnd(
  text: string,
  i: number,
  name: string,
  inner: (text: string, at: number) => number,
): number {
  return memoized(memo(text, name), i, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === 0x7d) return { done: k };
    if (c === 0x7b) {
      const end = inner(text, k);
      return end < 0 ? { done: -1 } : end;
    }
    return k + 1;
  });
}

/** `\{[^}]*\}` at `i`: the end, or -1. */
function braceGroup3(text: string, i: number): number {
  const close = nextOccurrence(text, "}", i + 1);
  return close < 0 ? -1 : close + 1;
}

/** `\{(?:[^{}]|\{[^}]*\})*\}` at `i`: the end, or -1. */
function braceGroup2(text: string, i: number): number {
  const close = itemsEnd(text, i + 1, "rescript-brace2", braceGroup3);
  return close < 0 ? -1 : close + 1;
}

/**
 * `\$\{(?:[^{}]|\{(?:[^{}]|\{[^}]*\})*\})+\}` at `i` (JavaScript's `interpolationEnd`, with its
 * scans remembered: unclosed groups whose inner groups close would otherwise scan to the end of
 * the text from every backtick). The end, or -1.
 */
function interpolationEnd(text: string, i: number): number {
  if (at(text, i) !== 0x24 || at(text, i + 1) !== 0x7b) return -1;
  const close = itemsEnd(text, i + 2, "rescript-interpolation", braceGroup2);
  return close > i + 2 ? close + 1 : -1;
}

/** `` `(?:\\[\s\S]|\$\{…\}|(?!\$\{)[^\\`])*` `` at `i`: a template string. The end, or -1. */
function templateEnd(text: string, i: number): number {
  return memoized(memo(text, "rescript-template"), i + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === BACKSLASH) return k + 1 < text.length ? k + 2 : { done: -1 };
    if (c === 0x60) return { done: k + 1 };
    if (c === 0x24 && at(text, k + 1) === 0x7b) {
      const end = interpolationEnd(text, k);
      return end < 0 ? { done: -1 } : end;
    }
    return k + 1;
  });
}

/**
 * `` `(?:\\[\s\S]|\$\{…\}|(?!\$\{)[^\\`])*` `` (greedy): JavaScript's template string, found by
 * lookup (a greedy pattern is searched again after every match).
 */
const templateString: Matcher = (text, from) => {
  for (let i = nextOccurrence(text, "`", from); i >= 0; i = nextOccurrence(text, "`", i + 1)) {
    const end = templateEnd(text, i);
    if (end >= 0) return { index: i, length: end - i };
  }
  return null;
};

/**
 * `"(?:\\(?:\r\n|[\s\S])|[^\\\r\n"])*"` at `i`: the end, or -1. An unescaped \r or \n ends it
 * without a match (U+2028 doesn't). Where the body from a position ends doesn't depend on where
 * the string started, so long scans are remembered.
 */
function stringEnd(text: string, i: number): number {
  return memoized(memo(text, "rescript-string"), i + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === DQUOTE) return { done: k + 1 };
    if (c === CR || c === LF) return { done: -1 };
    if (c === BACKSLASH) {
      if (k + 1 >= text.length) return { done: -1 };
      return text.charCodeAt(k + 1) === CR && at(text, k + 2) === LF ? k + 3 : k + 2;
    }
    return k + 1;
  });
}

/** The string pattern (greedy): the first `"` whose body closes. */
const string: Matcher = (text, from) => {
  for (let i = nextOccurrence(text, '"', from); i >= 0; i = nextOccurrence(text, '"', i + 1)) {
    const end = stringEnd(text, i);
    if (end >= 0) return { index: i, length: end - i };
  }
  return null;
};

// ---------------------------------------------------------------------------------- names

/** `\b[A-Z]\w*|@[a-z.]*|#[A-Za-z]\w*|#\d` */
const className: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x40) {
      return { index: i, length: runEnd(text, i + 1, (d) => isLower(d) || d === DOT) - i };
    }
    if (c === 0x23) {
      const d = at(text, i + 1);
      if (isLetter(d)) return { index: i, length: wordEnd(text, i + 2) - i };
      if (isDigit(d)) return { index: i, length: 2 };
      continue;
    }
    if (!isWord(c)) continue;
    const e = wordEnd(text, i + 1);
    // `\b` holds only at the run's start
    if (isUpper(c) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      return { index: i, length: e - i };
    }
    i = e - 1;
  }
  return null;
};

/**
 * `[a-zA-Z]\w*(?=X)` (no `\b`): the first letter of a word run whose end is followed by `X`
 * (`\w*` gives back only word characters, which aren't `X`). With `dotted`, also `(\.)[a-z]\w*`
 * (the token without the dot).
 */
function nameBefore(follow: number, dotted: boolean): Matcher {
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      const c = text.charCodeAt(i);
      if (c === DOT) {
        if (dotted && isLower(at(text, i + 1))) {
          return { index: i + 1, length: wordEnd(text, i + 2) - i - 1 };
        }
        continue;
      }
      if (!isWord(c)) continue;
      const e = wordEnd(text, i + 1);
      if (at(text, e) === follow) {
        for (let p = i; p < e; p++) {
          if (isLetter(text.charCodeAt(p))) return { index: p, length: e - p };
        }
      }
      i = e - 1;
    }
    return null;
  };
}

/** `\d*` from `i`: its end. */
function digitsEnd(text: string, i: number): number {
  return runEnd(text, i, isDigit);
}

/** `(?:X[+-]?\d+)?` at `e` (`i` flag, `x` the lower-case letter): its end. */
function exponent(text: string, e: number, x: number): number {
  if (lower(at(text, e)) !== x) return e;
  let k = e + 1;
  const s = at(text, k);
  if (s === 0x2b || s === 0x2d) k++;
  return isDigit(at(text, k)) ? digitsEnd(text, k + 1) : e;
}

/** `[ful]{0,4}` (`i` flag) at `e`: its end. */
function suffix(text: string, e: number): number {
  for (let k = 0; k < 4; k++) {
    const l = lower(at(text, e));
    if (l !== 0x66 && l !== 0x75 && l !== 0x6c) break;
    e++;
  }
  return e;
}

/**
 * `(?:\b0x(?:[\da-f]+(?:\.[\da-f]*)?|\.[\da-f]+)(?:p[+-]?\d+)?|(?:\b\d+(?:\.\d*)?|\B\.\d+)
 * (?:e[+-]?\d+)?)[ful]{0,4}` (`i` flag). Nothing after it can fail, so every part is longest.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    const wordBefore = i > 0 && isWord(text.charCodeAt(i - 1));
    if (c === DOT) {
      if (!wordBefore && isDigit(at(text, i + 1))) {
        const e = suffix(text, exponent(text, digitsEnd(text, i + 2), 0x65));
        return { index: i, length: e - i };
      }
      continue;
    }
    if (!isWord(c)) continue;
    if (!isDigit(c) || wordBefore) {
      i = wordEnd(text, i + 1) - 1;
      continue;
    }
    if (c === 0x30 && lower(at(text, i + 1)) === 0x78) {
      const k = i + 2;
      let e = runEnd(text, k, isHex);
      if (e > k) {
        if (at(text, e) === DOT) e = runEnd(text, e + 1, isHex);
      } else if (at(text, k) === DOT && isHex(at(text, k + 1))) {
        e = runEnd(text, k + 2, isHex);
      } else e = -1;
      if (e >= 0) {
        e = suffix(text, exponent(text, e, 0x70));
        return { index: i, length: e - i };
      }
    }
    let e = digitsEnd(text, i + 1);
    if (at(text, e) === DOT) e = digitsEnd(text, e + 1);
    e = suffix(text, exponent(text, e, 0x65));
    return { index: i, length: e - i };
  }
  return null;
};

/**
 * `(\btype\s+)[a-z]\w*`: after `type` at a word start and all of its spaces (`\s+` gives back
 * only spaces, which aren't `[a-z]`). The lookbehind starts at `from` or later.
 */
const constant: Matcher = (text, from) => {
  for (
    let i = nextOccurrence(text, "type", from);
    i >= 0;
    i = nextOccurrence(text, "type", i + 1)
  ) {
    if (i > 0 && isWord(text.charCodeAt(i - 1))) continue;
    let k = i + 4;
    const start = k;
    while (k < text.length && isSpace(text.charCodeAt(k))) k++;
    if (k > start && isLower(at(text, k))) return { index: k, length: wordEnd(text, k + 1) - k };
  }
  return null;
};

/** `(<)[a-z]\w*|(?:<\/)[a-z]\w*`: after `<` a name (without the `<`), or `</` and a name. */
const tag: Matcher = (text, from) => {
  for (let i = text.indexOf("<", from); i >= 0; i = text.indexOf("<", i + 1)) {
    const c = at(text, i + 1);
    if (isLower(c)) return { index: i + 1, length: wordEnd(text, i + 2) - i - 1 };
    if (c === SLASH && isLower(at(text, i + 2))) {
      return { index: i, length: wordEnd(text, i + 3) - i };
    }
  }
  return null;
};

const keyword = words([
  "and",
  "as",
  "assert",
  "begin",
  "bool",
  "class",
  "constraint",
  "do",
  "done",
  "downto",
  "else",
  "end",
  "exception",
  "external",
  "float",
  "for",
  "fun",
  "function",
  "if",
  "in",
  "include",
  "inherit",
  "initializer",
  "int",
  "lazy",
  "let",
  "method",
  "module",
  "mutable",
  "new",
  "nonrec",
  "object",
  "of",
  "open",
  "or",
  "private",
  "rec",
  "string",
  "switch",
  "then",
  "to",
  "try",
  "type",
  "when",
  "while",
  "with",
]);

const WORD_OPERATORS = ["asr", "land", "lor", "lsl", "lsr", "lxor", "mod"];

/**
 * `\.{3}|:[:=]?|\|>|->|=(?:==?|>)?|<=?|>=?|[|^?'#!~`]|[+\-*\/]\.?|\b(?:asr|…|mod)\b` at `i`: the
 * length, or 0.
 */
function operatorLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const d = at(text, i + 1);
  switch (c) {
    case DOT:
      return d === DOT && at(text, i + 2) === DOT ? 3 : 0;
    case 0x3a: // :
      return d === 0x3a || d === 0x3d ? 2 : 1;
    case 0x7c: // |
      return d === 0x3e ? 2 : 1;
    case 0x2d: // -
      return d === 0x3e || d === DOT ? 2 : 1;
    case 0x3d: // =
      if (d === 0x3d) return at(text, i + 2) === 0x3d ? 3 : 2;
      return d === 0x3e ? 2 : 1;
    case 0x3c: // <
    case 0x3e: // >
      return d === 0x3d ? 2 : 1;
    case 0x5e: // ^
    case 0x3f: // ?
    case QUOTE:
    case 0x23: // #
    case 0x21: // !
    case 0x7e: // ~
    case 0x60: // `
      return 1;
    case 0x2b: // +
    case STAR:
    case SLASH:
      return d === DOT ? 2 : 1;
  }
  return 0;
}

const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (isWord(c)) {
      const e = wordEnd(text, i + 1);
      if (i === 0 || !isWord(text.charCodeAt(i - 1))) {
        for (const w of WORD_OPERATORS) {
          if (w.length === e - i && text.startsWith(w, i)) return { index: i, length: w.length };
        }
      }
      i = e - 1;
      continue;
    }
    const length = operatorLength(text, i);
    if (length) return { index: i, length };
  }
  return null;
};

// ------------------------------------------------------------------------------------ grammar

export const rescript: Grammar = {};

Object.assign(rescript, {
  comment: { match: comment, greedy: true },
  char: { match: char, greedy: true },
  "template-string": {
    match: templateString,
    greedy: true,
    inside: {
      "template-punctuation": { match: js.templatePunctuation, alias: "string" },
      interpolation: {
        match: js.interpolation,
        inside: {
          "interpolation-punctuation": { match: js.interpolationPunctuation, alias: "tag" },
          rest: rescript,
        },
      },
      string: { match: js.everything },
    },
  },
  string: { match: string, greedy: true },
  "class-name": { match: className },
  function: { match: nameBefore(0x28, true) },
  number: { match: number },
  boolean: { match: words(["false", "true"]) },
  "attr-value": { match: nameBefore(0x3d, false) },
  constant: { match: constant },
  tag: { match: tag, inside: { operator: { match: oneOf("<>/") } } },
  keyword: { match: keyword },
  operator: { match: operator },
  punctuation: { match: oneOf("(){}[],;.") },
} satisfies Grammar);

export const definition: LanguageDefinition = { prism: "rescript", grammar: rescript };
