// Squirrel as Obsidian has it: prism-squirrel.js, which extends clike (no other component changes
// it, and it has no hook). Token types in Obsidian's order (`scripts/dump-grammar.ts squirrel 3`):
// clike's block comment and Squirrel's line comment (`//` or `#`), `char` (greedy, inserted
// before `string`), `string` (greedy: `@"…"` verbatim or `"…"`), `class-name`, `keyword`,
// clike's `boolean` and `function`, Squirrel's `number`, `attribute-punctuation` (alias
// `important`), `lambda` (alias `operator`), `operator` and `punctuation`.
import { at, isDigit, isLineTerminator, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import { clikeMatchers } from "./clike";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const QUOTE = 0x22;
const APOSTROPHE = 0x27;
const AT = 0x40;
const COLON = 0x3a;
const DOT = 0x2e;
const HASH = 0x23;

/** `[0-9a-fA-F]` */
function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
}

/** The end of the `\w*` run from `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** The first position a `(^|[^…])core` regex can have its core at, searching from `from`. */
function firstCore(from: number): number {
  return from === 0 ? 0 : from + 1;
}

// ------------------------------------------------------------------------------------- comments

/**
 * `(^|[^\\])\/\*[\s\S]*?(?:\*\/|$)` (greedy, clike's): a block comment, to the end of the text
 * if unclosed (no `m` flag). clike's matcher, with the `/*` found by lookup (greedy).
 */
const blockComment: Matcher = (text, from) => {
  for (
    let q = nextOccurrence(text, "/*", firstCore(from));
    q >= 0;
    q = nextOccurrence(text, "/*", q + 1)
  ) {
    if (q > 0 && text.charCodeAt(q - 1) === BACKSLASH) continue;
    const close = nextBlockClose(text, q + 2);
    return { index: q, length: (close < 0 ? text.length : close + 2) - q };
  }
  return null;
};

/**
 * `(^|[^\\:])(?:\/\/|#).*` (greedy): `//` or `#` after a character that is neither `\` nor `:`
 * (or at the start of the text), to the next line terminator. The starts are the `#`s and `//`s
 * in order (a `//` rejected after a `:` may be followed by another: `://` has none, `:///` one).
 */
const lineComment: Matcher = (text, from) => {
  const start = firstCore(from);
  let hash = nextOccurrence(text, "#", start);
  let slashes = nextOccurrence(text, "//", start);
  for (;;) {
    let q: number;
    if (hash < 0 && slashes < 0) return null;
    if (slashes < 0 || (hash >= 0 && hash < slashes)) {
      q = hash;
      hash = nextOccurrence(text, "#", q + 1);
    } else {
      q = slashes;
      slashes = nextOccurrence(text, "//", q + 1);
    }
    if (q > 0) {
      const c = text.charCodeAt(q - 1);
      if (c === BACKSLASH || c === COLON) continue;
    }
    const body = q + (text.charCodeAt(q) === HASH ? 1 : 2);
    return { index: q, length: nextLineEnd(text, body) - q };
  }
};

// ----------------------------------------------------------------------------------------- char

/**
 * `'(?:[^\\']|\\(?:[xuU][0-9a-fA-F]{0,8}|[\s\S]))'` at the `'` at `q`: its end, or -1. One unit:
 * a character that is neither `\` nor `'` (line breaks too), or an escape. After `\x`, `\u`,
 * `\U` the hex digits are taken greedily, up to 8; giving one back leaves a hex digit where the
 * closing `'` is needed, and the `[\s\S]` alternative needs it right after the letter: so the
 * only close is right after the whole run (of at most 8).
 */
function charEnd(text: string, q: number): number {
  const c = at(text, q + 1);
  if (c < 0 || c === APOSTROPHE) return -1;
  if (c !== BACKSLASH) return at(text, q + 2) === APOSTROPHE ? q + 3 : -1;
  const d = at(text, q + 2);
  if (d < 0) return -1;
  let k = q + 3;
  if (d === 0x78 || d === 0x75 || d === 0x55) {
    // x, u, U
    while (k < q + 11 && isHex(at(text, k))) k++;
  }
  return at(text, k) === APOSTROPHE ? k + 1 : -1;
}

/** `(^|[^\\"'])'…'` (greedy): the first `'` after an allowed character that starts a char. */
const char: Matcher = (text, from) => {
  for (
    let q = nextOccurrence(text, "'", firstCore(from));
    q >= 0;
    q = nextOccurrence(text, "'", q + 1)
  ) {
    if (q > 0) {
      const c = text.charCodeAt(q - 1);
      if (c === BACKSLASH || c === QUOTE || c === APOSTROPHE) continue;
    }
    const end = charEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

// -------------------------------------------------------------------------------------- strings

/**
 * `(?:[^\\\r\n"]|\\.)*"` from `k` (after the opening `"`): the end of the string (after its
 * closing quote), or -1. A `\` takes the next character unless it is a line terminator (`.`);
 * `\r` and `\n` end the string unclosed, U+2028 and U+2029 are ordinary characters. Giving a
 * unit back puts a `\` or a non-quote where the close is needed, so the greedy path is the only
 * one: the scan from a position doesn't depend on where the string started (memoized).
 */
function quotedEnd(text: string, k: number): number {
  return memoized(memo(text, "squirrel-string"), k, (i) => {
    if (i >= text.length) return { done: -1 };
    const c = text.charCodeAt(i);
    if (c === QUOTE) return { done: i + 1 };
    if (c === BACKSLASH) {
      const d = at(text, i + 1);
      return d < 0 || isLineTerminator(d) ? { done: -1 } : i + 2;
    }
    return c === 0x0a || c === 0x0d ? { done: -1 } : i + 1;
  });
}

/**
 * `(?:[^"]|"")*"(?!")` from `k` (after `@"`): the end of the verbatim string, or -1. The loop
 * takes `""` pairs, so it stops at the first `"` not followed by another (an odd run of quotes
 * closes at its last one), and there the close holds. At the end of the text, giving back a pair
 * leaves `"` + `"` (the lookahead fails) and giving back a character leaves no quote: no string.
 * Line breaks are fine. Memoized: the step from a position is fixed.
 */
function verbatimEnd(text: string, k: number): number {
  return memoized(memo(text, "squirrel-verbatim"), k, (i) => {
    if (i >= text.length) return { done: -1 };
    if (text.charCodeAt(i) !== QUOTE) return i + 1;
    return at(text, i + 1) === QUOTE ? i + 2 : { done: i + 1 };
  });
}

/** `[^\\"'@]` */
function stringLookbehind(c: number): boolean {
  return c !== BACKSLASH && c !== QUOTE && c !== APOSTROPHE && c !== AT;
}

/**
 * `(^|[^\\"'@])(?:@"(?:[^"]|"")*"(?!")|"(?:[^\\\r\n"]|\\.)*")` (greedy). Every start has a `"`:
 * the core is the `@` before it (verbatim) or the quote itself; a quote after `@` can only be
 * verbatim (`@` fails the lookbehind of a quote).
 */
const string: Matcher = (text, from) => {
  for (
    let p = nextOccurrence(text, '"', firstCore(from));
    p >= 0;
    p = nextOccurrence(text, '"', p + 1)
  ) {
    if (p > 0 && text.charCodeAt(p - 1) === AT) {
      const c = p - 1;
      const ok = c === 0 ? from === 0 : c - 1 >= from && stringLookbehind(text.charCodeAt(c - 1));
      if (!ok) continue;
      const end = verbatimEnd(text, p + 1);
      if (end >= 0) return { index: c, length: end - c };
      continue;
    }
    if (p > 0 && !stringLookbehind(text.charCodeAt(p - 1))) continue;
    const end = quotedEnd(text, p + 1);
    if (end >= 0) return { index: p, length: end - p };
  }
  return null;
};

// ---------------------------------------------------------------------------------- class names

const CLASS_KEYWORDS = ["class", "enum", "extends", "instanceof"];

/**
 * `(\b(?:class|enum|extends|instanceof)\s+)\w+(?:\.\w+)*`: the name after a keyword that starts a
 * word (`\b` before it: may look before `from`). No keyword is a prefix of another, so at most one
 * applies at a start; `\s+` gives back only spaces, where `\w` fails; the name is the longest
 * (nothing follows it).
 */
const className: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const first = text.charCodeAt(s);
    if (!isWord(first)) continue;
    const atStart = s === 0 || !isWord(text.charCodeAt(s - 1));
    // c(lass), e(num|xtends), i(nstanceof)
    if (atStart && (first === 0x63 || first === 0x65 || first === 0x69)) {
      const m = afterClassKeyword(text, s);
      if (m) return m;
    }
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

/** The class name after a keyword that starts at the word start `s`, if any. */
function afterClassKeyword(text: string, s: number): Match | null {
  for (const kw of CLASS_KEYWORDS) {
    if (!text.startsWith(kw, s)) continue;
    const k = s + kw.length;
    if (!isSpace(at(text, k))) return null;
    const q = skipSpace(text, k);
    let e = wordEnd(text, q);
    if (e === q) return null;
    while (at(text, e) === DOT && isWord(at(text, e + 1))) e = wordEnd(text, e + 1);
    return { index: q, length: e - q };
  }
  return null;
}

// -------------------------------------------------------------------------------------- numbers

/**
 * `\b(?:0x[0-9a-fA-F]+|\d+(?:\.(?:\d+|[eE][+-]?\d+))?)\b` (case-sensitive `0x`). A match starts
 * at a word's first character, a digit. Hex: the whole hex run, then the word must end (giving
 * a digit back leaves a word character next). Otherwise the word's digits, which must be all of
 * it; then a fraction (`.` + digits) or an exponent without digits before it (`.e5`, `.E-2`),
 * kept only if the word ends after it, else the integer alone (a `.` follows it: `\b`). So
 * `1.5e3` is `1`, `1.5x` is `1`, `1e5` none.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    const s = i;
    const e = wordEnd(text, s);
    i = e - 1;
    if (!isDigit(c) || (s > 0 && isWord(text.charCodeAt(s - 1)))) continue;
    if (c === 0x30 && at(text, s + 1) === 0x78) {
      let k = s + 2;
      while (k < n && isHex(text.charCodeAt(k))) k++;
      if (k > s + 2 && k === e) return { index: s, length: e - s };
    }
    let d = s + 1;
    while (d < n && isDigit(text.charCodeAt(d))) d++;
    if (d !== e) continue;
    if (at(text, d) === DOT) {
      const f = at(text, d + 1);
      let k = -1;
      if (isDigit(f)) k = wordEnd(text, d + 1);
      else if (f === 0x65 || f === 0x45) {
        let x = d + 2;
        const sign = at(text, x);
        if (sign === 0x2b || sign === 0x2d) x++;
        if (isDigit(at(text, x))) k = wordEnd(text, x);
      }
      // the fraction's or exponent's digits must end the word
      if (k >= 0 && isAllDigitsTo(text, d + 1, k)) return { index: s, length: k - s };
    }
    return { index: s, length: d - s };
  }
  return null;
};

/**
 * Whether the word part after the `.` (from `i`, up to the word's end `e`) is `\d+` or
 * `[eE][+-]?\d+`: its digits reach the end of the word.
 */
function isAllDigitsTo(text: string, i: number, e: number): boolean {
  let k = i;
  const c = text.charCodeAt(k);
  if (c === 0x65 || c === 0x45) {
    k++;
    const sign = at(text, k);
    // the sign isn't a word character: the word after it starts at k + 1
    if (sign === 0x2b || sign === 0x2d) k++;
  }
  while (k < e && isDigit(text.charCodeAt(k))) k++;
  return k === e;
}

// ----------------------------------------------------------------------------------- operators

/** `<\/|\/>`: the first `</` or `/>` (one `/` can't start both: they're in `/` order). */
const attributePunctuation: Matcher = (text, from) => {
  for (let p = text.indexOf("/", from); p >= 0; p = text.indexOf("/", p + 1)) {
    if (p - 1 >= from && text.charCodeAt(p - 1) === 0x3c) return { index: p - 1, length: 2 };
    if (at(text, p + 1) === 0x3e) return { index: p, length: 2 };
  }
  return null;
};

/** `@(?=\()` */
const lambda: Matcher = (text, from) => {
  for (let p = text.indexOf("@", from); p >= 0; p = text.indexOf("@", p + 1)) {
    if (at(text, p + 1) === 0x28) return { index: p, length: 1 };
  }
  return null;
};

/**
 * `\+\+|--|<=>|<[-<]|>>>?|&&?|\|\|?|[-+*\/%!=<>]=?|[~^]|::?` at `i`: the length, or 0. The
 * alternatives in order: `<<=` is `<<`, `>>=` is `>>`, `&=` is `&`, `^=` is `^`.
 */
function operatorLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const next = at(text, i + 1);
  switch (c) {
    case 0x2b: // +
    case 0x2d: // -
      return next === c || next === 0x3d ? 2 : 1;
    case 0x3c: // <
      if (next === 0x3d) return at(text, i + 2) === 0x3e ? 3 : 2;
      return next === 0x2d || next === 0x3c ? 2 : 1;
    case 0x3e: // >
      if (next === 0x3e) return at(text, i + 2) === 0x3e ? 3 : 2;
      return next === 0x3d ? 2 : 1;
    case 0x26: // &
    case 0x7c: // |
    case 0x3a: // :
      return next === c ? 2 : 1;
    case 0x2a: // *
    case 0x2f: // /
    case 0x25: // %
    case 0x21: // !
    case 0x3d: // =
      return next === 0x3d ? 2 : 1;
    case 0x7e: // ~
    case 0x5e: // ^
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
  "__FILE__",
  "__LINE__",
  "base",
  "break",
  "case",
  "catch",
  "class",
  "clone",
  "const",
  "constructor",
  "continue",
  "default",
  "delete",
  "else",
  "enum",
  "extends",
  "for",
  "foreach",
  "function",
  "if",
  "in",
  "instanceof",
  "local",
  "null",
  "resume",
  "return",
  "static",
  "switch",
  "this",
  "throw",
  "try",
  "typeof",
  "while",
  "yield",
];

export const squirrel: Grammar = {
  comment: [
    { match: blockComment, greedy: true },
    { match: lineComment, greedy: true },
  ],
  char: { match: char, greedy: true },
  string: { match: string, greedy: true },
  "class-name": {
    match: className,
    inside: { punctuation: { match: oneOf(".") } },
  },
  keyword: { match: words(KEYWORDS) },
  boolean: { match: clikeMatchers.boolean },
  function: { match: clikeMatchers.function },
  number: { match: number },
  "attribute-punctuation": { match: attributePunctuation, alias: "important" },
  lambda: { match: lambda, alias: "operator" },
  operator: { match: operator },
  punctuation: { match: oneOf("(){}[],;.") },
};

export const definition: LanguageDefinition = { prism: "squirrel", grammar: squirrel };
