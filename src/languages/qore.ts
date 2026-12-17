// Qore as Obsidian has it: prism-qore.js, which extends clike (no other component changes it, no
// hook). Token types in Obsidian's order (`scripts/dump-grammar.ts qore 3`): Qore's `comment`
// (one pattern, not greedy, `#` too) and `string` (greedy, multi-line), clike's `class-name`
// (with its inner punctuation), Qore's `keyword`, `boolean` (`i` flag), `function`, `number` and
// `operator`, clike's `punctuation`, Qore's `variable` (new, so last).
import { at, isDigit, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { words } from "../core/match";
import { memo, memoized, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import { clike, clikeMatchers as c } from "./clike";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;

// ------------------------------------------------------------------------------------- comment

/** The core of the comment at `q` (`\/\*[\s\S]*?\*\/|(?:\/\/|#).*`): its end, or -1. */
function commentEnd(text: string, q: number): number {
  const ch = text.charCodeAt(q);
  if (ch === 0x23) return nextLineEnd(text, q + 1); // #
  if (ch !== 0x2f) return -1;
  const d = at(text, q + 1);
  if (d === 0x2a) {
    // an unclosed `/*` matches nothing (`//` and `#` can't start at a `/*` either)
    const close = nextBlockClose(text, q + 2);
    return close < 0 ? -1 : close + 2;
  }
  return d === 0x2f ? nextLineEnd(text, q + 2) : -1;
}

/**
 * `(^|[^\\])(?:\/\*[\s\S]*?\*\/|(?:\/\/|#).*)` (not greedy): a comment at the start of the
 * fragment or after any character but a backslash. A match starting at `from` (the lookbehind
 * character) has its core at `from + 1`, or at 0 when `from` is 0 (`^`).
 */
const comment: Matcher = (text, from) => {
  const start = from === 0 ? 0 : from + 1;
  let slash = nextOccurrence(text, "/", start);
  let hash = nextOccurrence(text, "#", start);
  while (slash >= 0 || hash >= 0) {
    const q = slash < 0 ? hash : hash < 0 ? slash : Math.min(slash, hash);
    if (q === 0 || text.charCodeAt(q - 1) !== BACKSLASH) {
      const end = commentEnd(text, q);
      if (end >= 0) return { index: q, length: end - q };
    }
    if (q === slash) slash = nextOccurrence(text, "/", q + 1);
    else hash = nextOccurrence(text, "#", q + 1);
  }
  return null;
};

// -------------------------------------------------------------------------------------- string

/**
 * `("|')(?:\\[\s\S]|(?!\1)[^\\])*\1` at the quote `i`: the end, or -1. Any character but the
 * quote and a backslash (line breaks too); a backslash takes the next character. Giving back an
 * iteration leaves a backslash or another character where `\1` must match, so the string is
 * closed by the first unescaped quote or not at all (a backslash at the end stops the loop).
 */
function stringEnd(text: string, i: number): number {
  const quote = text[i]!;
  // from quote to quote: the next quote closes the string unless an odd run of backslashes
  // (counted from where the scan stands) escapes it. After an escaped quote the scan doesn't
  // depend on where the string started, so those positions are memoized (one quote kind each)
  return memoized(memo(text, quote === '"' ? "qore-string-dq" : "qore-string-sq"), i + 1, (k) => {
    const q = nextOccurrence(text, quote, k);
    if (q < 0) return { done: -1 };
    let b = q;
    while (b > k && text.charCodeAt(b - 1) === BACKSLASH) b--;
    return (q - b) % 2 === 0 ? { done: q + 1 } : q + 1;
  });
}

/** The string pattern (greedy): the first quote that starts a closed string. */
const string: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "'", from);
  while (dq >= 0 || sq >= 0) {
    const i = dq < 0 ? sq : sq < 0 ? dq : Math.min(dq, sq);
    const end = stringEnd(text, i);
    if (end >= 0) return { index: i, length: end - i };
    if (i === dq) dq = nextOccurrence(text, '"', i + 1);
    else sq = nextOccurrence(text, "'", i + 1);
  }
  return null;
};

// ------------------------------------------------------------------------------------- boolean

/**
 * `\b(?:false|true)\b` with the `i` flag (ASCII folding only, no `u`): both are word characters
 * only, so a match is a whole word run, compared case-insensitively.
 */
const boolean: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    const atStart = s === 0 || !isWord(text.charCodeAt(s - 1));
    let e = s + 1;
    while (e < n && isWord(text.charCodeAt(e))) e++;
    if (atStart && (foldedIs(text, s, e, "true") || foldedIs(text, s, e, "false")))
      return { index: s, length: e - s };
    s = e;
  }
  return null;
};

/** Whether `text[s, e)` is the lowercase ASCII `word`, ASCII letters folded. */
function foldedIs(text: string, s: number, e: number, word: string): boolean {
  if (e - s !== word.length) return false;
  // `| 0x20` maps only A-Z onto a-z
  for (let k = 0; k < word.length; k++)
    if ((text.charCodeAt(s + k) | 0x20) !== word.charCodeAt(k)) return false;
  return true;
}

// ------------------------------------------------------------------------------------ function

/**
 * `\$?\b(?!\d)\w+(?=\()`: a word not starting with a digit, followed by `(`, with the `$` before
 * it if there is one. Giving back part of the word leaves a word character before the `(`, so the
 * whole word run is the only candidate, and its start must be a `\b`. At a `$`, the `$` path is
 * the only one (without it, `\b\w` can't start at a `$`). From one `(` to the next: the word
 * before each, in order.
 */
const functionName: Matcher = (text, from) => {
  for (let p = text.indexOf("(", from); p >= 0; p = text.indexOf("(", p + 1)) {
    let r = p;
    while (r > from && isWord(text.charCodeAt(r - 1))) r--;
    if (r === p || isDigit(text.charCodeAt(r))) continue;
    // a word that reaches `from` may continue before it: no `\b` there
    if (r === from && r > 0 && isWord(text.charCodeAt(r - 1))) continue;
    if (r > from && text.charCodeAt(r - 1) === 0x24) return { index: r - 1, length: p - r + 1 };
    return { index: r, length: p - r };
  }
  return null;
};

// -------------------------------------------------------------------------------------- number

/** `[\da-f]` with the `i` flag. */
function isHex(ch: number): boolean {
  return isDigit(ch) || (ch >= 0x41 && ch <= 0x46) || (ch >= 0x61 && ch <= 0x66);
}

/** `[\da-fp\-]` with the `i` flag. */
function isHexRun(ch: number): boolean {
  return isHex(ch) || ch === 0x70 || ch === 0x50 || ch === 0x2d;
}

/** `\d+` at `i`: its end. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** Whether `ch` is `x` with the `i` flag folding (`x` lowercase). */
function isLetter(ch: number, x: string): boolean {
  const lower = x.charCodeAt(0);
  return ch === lower || ch === lower - 0x20;
}

/**
 * `[\da-fp\-]+\b` at `d`: the run is greedy and gives back until a `\b` follows (the run mixes
 * word characters and `-`): the end of the longest prefix with a `\b` after it, or -1.
 */
function hexRunEnd(text: string, d: number): number {
  let e = d;
  while (e < text.length && isHexRun(text.charCodeAt(e))) e++;
  for (let k = e; k > d; k--) if (isWord(text.charCodeAt(k - 1)) !== isWord(at(text, k))) return k;
  return -1;
}

/**
 * `(?:e\d+)?[df]\b` at `k` (`i` flag): the end, or -1. Both `\d+` are followed by something that
 * isn't a digit, so they give nothing back; without the exponent an `e` stands where `[df]` must.
 */
function suffixEnd(text: string, k: number): number {
  let ch = at(text, k);
  if (isLetter(ch, "e") && isDigit(at(text, k + 1))) {
    k = digitsEnd(text, k + 1);
    ch = at(text, k);
  }
  return (isLetter(ch, "d") || isLetter(ch, "f")) && !isWord(at(text, k + 1)) ? k + 1 : -1;
}

/**
 * The number at the word start `s` (a digit) after `\b`:
 * `0b[01]+|0x(?:[\da-f]*\.)?[\da-fp\-]+|(?:\d+(?:\.\d+)?|\.\d+)(?:e\d+)?[df]|(?:\d+(?:\.\d+)?|\.\d+)`
 * then `\b` (`i` flag), alternatives in order. The end, or -1.
 */
function numberAt(text: string, s: number): number {
  const x = at(text, s + 1);
  if (text.charCodeAt(s) === 0x30) {
    if (isLetter(x, "b")) {
      // `[01]+` gives back only `[01]`s, which leave no `\b`
      let k = s + 2;
      while (k < text.length && (text.charCodeAt(k) === 0x30 || text.charCodeAt(k) === 0x31)) k++;
      if (k > s + 2 && !isWord(at(text, k))) return k;
    } else if (isLetter(x, "x")) {
      // `(?:[\da-f]*\.)?`: the hex run must end at a `.` (the run can't take it back)
      let h = s + 2;
      while (h < text.length && isHex(text.charCodeAt(h))) h++;
      if (at(text, h) === 0x2e) {
        const e = hexRunEnd(text, h + 1);
        if (e >= 0) return e;
      }
      const e = hexRunEnd(text, s + 2);
      if (e >= 0) return e;
    }
  }
  // `\d+(?:\.\d+)?`: digits give nothing back; with the fraction first, then without (where a
  // `.` follows, which only the last alternative's `\b` accepts)
  const k = digitsEnd(text, s + 1);
  const f = at(text, k) === 0x2e && isDigit(at(text, k + 1)) ? digitsEnd(text, k + 2) : -1;
  const suffix = suffixEnd(text, f >= 0 ? f : k);
  if (suffix >= 0) return suffix;
  if (f >= 0 && !isWord(at(text, f))) return f;
  return isWord(at(text, k)) ? -1 : k;
}

/**
 * The number pattern: at a word start that is a digit, or at a `.` with a word character before
 * it (the `\b` there) and a digit after it (`\.\d+`, then the suffix or a `\b`). No `\b` inside a
 * word: a word whose start doesn't match is skipped whole.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const ch = text.charCodeAt(i);
    if (isWord(ch)) {
      const start = i;
      while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
      if (!isDigit(ch) || (start > 0 && isWord(text.charCodeAt(start - 1)))) continue;
      const end = numberAt(text, start);
      if (end >= 0) return { index: start, length: end - start };
      continue;
    }
    if (ch === 0x2e && i > 0 && isWord(text.charCodeAt(i - 1)) && isDigit(at(text, i + 1))) {
      const k = digitsEnd(text, i + 2);
      const suffix = suffixEnd(text, k);
      if (suffix >= 0) return { index: i, length: suffix - i };
      if (!isWord(at(text, k))) return { index: i, length: k - i };
    }
  }
  return null;
};

// ------------------------------------------------------------------------------------ operator

/**
 * `\+[+=]?|-[-=]?|[!=](?:==?|~)?|>>?=?|<(?:=>?|<=?)?|&[&=]?|\|[|=]?|[*\/%^]=?|[~?]` at `i`: the
 * end, or -1.
 */
function operatorEnd(text: string, i: number): number {
  if (i >= text.length) return -1;
  const ch = text.charCodeAt(i);
  const d = at(text, i + 1);
  switch (ch) {
    case 0x2b: // +
      return d === 0x2b || d === 0x3d ? i + 2 : i + 1;
    case 0x2d: // -
      return d === 0x2d || d === 0x3d ? i + 2 : i + 1;
    case 0x21: // !
    case 0x3d: // =
      if (d === 0x3d) return at(text, i + 2) === 0x3d ? i + 3 : i + 2;
      return d === 0x7e ? i + 2 : i + 1;
    case 0x3e: {
      // >
      let k = d === 0x3e ? i + 2 : i + 1;
      if (at(text, k) === 0x3d) k++;
      return k;
    }
    case 0x3c: // <
      if (d === 0x3d) return at(text, i + 2) === 0x3e ? i + 3 : i + 2;
      if (d === 0x3c) return at(text, i + 2) === 0x3d ? i + 3 : i + 2;
      return i + 1;
    case 0x26: // &
      return d === 0x26 || d === 0x3d ? i + 2 : i + 1;
    case 0x7c: // |
      return d === 0x7c || d === 0x3d ? i + 2 : i + 1;
    case 0x2a: // *
    case 0x2f: // /
    case 0x25: // %
    case 0x5e: // ^
      return d === 0x3d ? i + 2 : i + 1;
    case 0x7e: // ~
    case 0x3f: // ?
      return i + 1;
    default:
      return -1;
  }
}

/** The characters an operator starts with. */
const OPERATOR_START = new Uint8Array(128);
for (const ch of "+-!=><&|*/%^~?") OPERATOR_START[ch.charCodeAt(0)] = 1;

/**
 * `(^|[^.])(?:…)`: an operator at the fragment's start or after any character but `.`. A match
 * starting at `from` (the lookbehind character) has its operator at `from + 1`, or at 0 when
 * `from` is 0 (`^`); every operator character starts an operator.
 */
const operator: Matcher = (text, from) => {
  for (let q = from === 0 ? 0 : from + 1; q < text.length; q++) {
    const ch = text.charCodeAt(q);
    if (ch >= 128 || !OPERATOR_START[ch]) continue;
    if (q > 0 && text.charCodeAt(q - 1) === 0x2e) continue;
    return { index: q, length: operatorEnd(text, q) - q };
  }
  return null;
};

// ------------------------------------------------------------------------------------ variable

/** `\$(?!\d)\w+\b`: `$` and a word not starting with a digit (`\w+` ends at a `\b`). */
const variable: Matcher = (text, from) => {
  for (let p = text.indexOf("$", from); p >= 0; p = text.indexOf("$", p + 1)) {
    const ch = at(text, p + 1);
    if (!isWord(ch) || isDigit(ch)) continue;
    let e = p + 2;
    while (e < text.length && isWord(text.charCodeAt(e))) e++;
    return { index: p, length: e - p };
  }
  return null;
};

// ------------------------------------------------------------------------------------- grammar

const KEYWORDS = [
  "abstract",
  "any",
  "assert",
  "binary",
  "bool",
  "boolean",
  "break",
  "byte",
  "case",
  "catch",
  "char",
  "class",
  "code",
  "const",
  "continue",
  "data",
  "default",
  "do",
  "double",
  "else",
  "enum",
  "extends",
  "final",
  "finally",
  "float",
  "for",
  "goto",
  "hash",
  "if",
  "implements",
  "import",
  "inherits",
  "instanceof",
  "int",
  "interface",
  "long",
  "my",
  "native",
  "new",
  "nothing",
  "null",
  "object",
  "our",
  "own",
  "private",
  "reference",
  "rethrow",
  "return",
  "short",
  "softbool",
  "softdate",
  "softfloat",
  "softint",
  "softlist",
  "softnumber",
  "softstring",
  "static",
  "strictfp",
  "string",
  "sub",
  "super",
  "switch",
  "synchronized",
  "this",
  "throw",
  "throws",
  "transient",
  "try",
  "void",
  "volatile",
  "while",
];

/** Qore's own matchers. */
export const qoreMatchers = {
  comment,
  string,
  keyword: words(KEYWORDS),
  boolean,
  function: functionName,
  number,
  operator,
  variable,
};

const m = qoreMatchers;

export const qore: Grammar = {
  comment: { match: m.comment },
  string: { match: m.string, greedy: true },
  "class-name": clike["class-name"],
  keyword: { match: m.keyword },
  boolean: { match: m.boolean },
  function: { match: m.function },
  number: { match: m.number },
  operator: { match: m.operator },
  punctuation: { match: c.punctuation },
  variable: { match: m.variable },
};

export const definition: LanguageDefinition = { prism: "qore", grammar: qore };
