// Vala as Obsidian has it: prism-vala.js, which extends clike (no other component changes it, no
// hook). Token types in Obsidian's order (`scripts/dump-grammar.ts vala 3`): clike's two comments
// (greedy), `raw-string` and `template-string` (inserted before `string`, greedy), clike's string,
// Vala's four `class-name` patterns (they replace clike's), `regex` (inserted before `keyword`,
// greedy; its source is tokenized as Prism's `regex` language), Vala's `keyword` (`i` flag),
// clike's boolean, Vala's function, number, operator, clike's punctuation, and `constant`.
// A template string's interpolation is Vala again (`rest`).
import { at, isDigit, isLineTerminator, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, memoized, nextOccurrence } from "../core/textindex";
import { clikeMatchers as clike } from "./clike";
import type { LanguageDefinition } from "./definition";
import { jsMatchers as js } from "./javascript";
import { regex as regexLanguage } from "./regex";

const BACKSLASH = 0x5c;
const SLASH = 0x2f;
const DOT = 0x2e;
const STAR = 0x2a;
const QUESTION = 0x3f;
const CR = 0x0d;
const LF = 0x0a;

/** `[A-Z]` (no `i` flag) */
function isUpper(c: number): boolean {
  return c >= 0x41 && c <= 0x5a;
}

/** `[a-zA-Z]` */
function isLetter(c: number): boolean {
  return isUpper(c) || (c >= 0x61 && c <= 0x7a);
}

/** The end of the `\w*` run from `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** Whether a `\b` before the word character at `i` holds (no word character before it). */
function wordStart(text: string, i: number): boolean {
  return i === 0 || !isWord(text.charCodeAt(i - 1));
}

// -------------------------------------------------------------------------------- raw strings

/**
 * `"""[\s\S]*?"""` (greedy): the first `"""` and the next `"""` from three characters on. A
 * later opener finds no close where the first found none (it searches from later), so only the
 * first opener can match.
 */
const rawString: Matcher = (text, from) => {
  const open = nextOccurrence(text, '"""', from);
  if (open < 0) return null;
  const close = nextOccurrence(text, '"""', open + 3);
  return close < 0 ? null : { index: open, length: close + 3 - open };
};

// --------------------------------------------------------------------------- template strings

/** `@"[\s\S]*?"` (greedy): the first `@"` and the next `"`. */
const templateString: Matcher = (text, from) => {
  const open = nextOccurrence(text, '@"', from);
  if (open < 0) return null;
  const close = nextOccurrence(text, '"', open + 2);
  return close < 0 ? null : { index: open, length: close + 1 - open };
};

/**
 * `\$(?:\([^)]*\)|[a-zA-Z]\w*)`: `$(` to the next `)` (line breaks too), or `$` and a name. A
 * `$(` with no `)` after it can't be the first alternative, nor the second (`(` is no letter);
 * once one has found no `)`, no later one will.
 */
const interpolation: Matcher = (text, from) => {
  let close = -2; // the next `)` after the last `$(`; -1: none
  for (let p = text.indexOf("$", from); p >= 0; p = text.indexOf("$", p + 1)) {
    const c = at(text, p + 1);
    if (c === 0x28) {
      if (close === -1) continue;
      if (close < p + 2) close = text.indexOf(")", p + 2);
      if (close >= 0) return { index: p, length: close + 1 - p };
    } else if (isLetter(c)) {
      return { index: p, length: wordEnd(text, p + 2) - p };
    }
  }
  return null;
};

/** `^\$\(?|\)$`: `$` or `$(` at the start, else a `)` at the end. */
const interpolationDelimiter: Matcher = (text, from) => {
  if (from === 0 && at(text, 0) === 0x24) return { index: 0, length: at(text, 1) === 0x28 ? 2 : 1 };
  const last = text.length - 1;
  return last >= from && at(text, last) === 0x29 ? { index: last, length: 1 } : null;
};

// -------------------------------------------------------------------------------- class names

/** The end of `[A-Z]\w*(?:\.\w+)*` at `i` (the `[A-Z]` checked by the caller): its longest end. */
function dottedEnd(text: string, i: number): number {
  let e = wordEnd(text, i + 1);
  while (at(text, e) === DOT && isWord(at(text, e + 1))) e = wordEnd(text, e + 2);
  return e;
}

/**
 * `(?=(?:\?\s+|\*?\s+\*?)\w)` at `e`: `?`, spaces and a word character; or an optional `*`,
 * spaces, an optional `*` and a word character. `\s+` gives back only spaces, where neither `*`
 * nor `\w` can stand.
 */
function typeFollows(text: string, e: number): boolean {
  const c = at(text, e);
  const p = c === QUESTION || c === STAR ? e + 1 : e;
  if (!isSpace(at(text, p))) return false;
  const q = skipSpace(text, p);
  if (c !== QUESTION && at(text, q) === STAR) return isWord(at(text, q + 1));
  return isWord(at(text, q));
}

/**
 * `\b[A-Z]\w*(?:\.\w+)*\b(?=(?:\?\s+|\*?\s+\*?)\w)`: a type before a name (`Foo bar`,
 * `Foo? bar`, `Foo* bar`). `\w*` and `\w+` take whole words (a `\b` can't fall inside one), so the
 * ends the regex tries are the ends of the dotted parts, longest first; every end but the last
 * has a `.` after it, where the lookahead fails. So only the whole chain can match, and when it
 * doesn't, nothing that starts in the chain does (each part's chain ends at the same place).
 */
const classNameBeforeName: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (!isUpper(c) || !wordStart(text, s)) {
      s = wordEnd(text, s) - 1;
      continue;
    }
    const e = dottedEnd(text, s);
    if (typeFollows(text, e)) return { index: s, length: e - s };
    s = e - 1;
  }
  return null;
};

/** `(\[)[A-Z]\w*(?:\.\w+)*\b` (lookbehind): a name after `[` (an attribute). */
const classNameAfterBracket: Matcher = (text, from) => {
  for (let p = text.indexOf("[", from); p >= 0; p = text.indexOf("[", p + 1)) {
    if (isUpper(at(text, p + 1))) return { index: p + 1, length: dottedEnd(text, p + 1) - p - 1 };
  }
  return null;
};

/** The dotted name `[A-Z]…` at `q`, as a match, or null. */
function dottedAt(text: string, q: number): Match | null {
  return isUpper(at(text, q)) ? { index: q, length: dottedEnd(text, q) - q } : null;
}

/** `\s+` at `k` and what follows: the position after the spaces, or -1 without one. */
function afterSpaces(text: string, k: number): number {
  return isSpace(at(text, k)) ? skipSpace(text, k) : -1;
}

/**
 * `(\b(?:class|interface)\s+[A-Z]\w*(?:\.\w+)*\s*:\s*)[A-Z]\w*(?:\.\w+)*\b` (lookbehind): the
 * base after `class Foo :`. The first name must be followed by `\s*:`, which only its whole
 * chain is (a part's end has a `.` after it); the spaces give back nothing a `:` or a name could
 * start with.
 */
const classNameBase: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if ((c === 0x63 || c === 0x69) && wordStart(text, s)) {
      const kw = text.startsWith("class", s) ? 5 : text.startsWith("interface", s) ? 9 : 0;
      const q = kw ? afterSpaces(text, s + kw) : -1;
      if (q >= 0 && isUpper(at(text, q))) {
        const k = skipSpace(text, dottedEnd(text, q));
        if (at(text, k) === 0x3a) {
          const m = dottedAt(text, skipSpace(text, k + 1));
          if (m) return m;
        }
      }
    }
    s = wordEnd(text, s) - 1;
  }
  return null;
};

const DECLARATION_KEYWORDS = ["class", "enum", "interface", "new", "struct"];

/**
 * `((?:\b(?:class|enum|interface|new|struct)\s+)|(?:catch\s+\())[A-Z]\w*(?:\.\w+)*\b`
 * (lookbehind): the name after a keyword at a word start, or after `catch (` anywhere (no `\b`
 * before `catch`: `xcatch (Foo` has one). No keyword is a prefix of another or of `catch`, so at
 * most one alternative applies at a position.
 */
const classNameDeclared: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    // c(lass|atch), e(num), i(nterface), n(ew), s(truct)
    if (c !== 0x63 && c !== 0x65 && c !== 0x69 && c !== 0x6e && c !== 0x73) continue;
    if (wordStart(text, s)) {
      for (const kw of DECLARATION_KEYWORDS) {
        if (!text.startsWith(kw, s)) continue;
        const q = afterSpaces(text, s + kw.length);
        const m = q >= 0 ? dottedAt(text, q) : null;
        if (m) return m;
        break;
      }
    }
    if (c === 0x63 && text.startsWith("catch", s)) {
      const q = afterSpaces(text, s + 5);
      if (q >= 0 && at(text, q) === 0x28) {
        const m = dottedAt(text, q + 1);
        if (m) return m;
      }
    }
  }
  return null;
};

// -------------------------------------------------------------------------------------- regex

/**
 * `\[(?:[^\]\\\r\n]|\\.)*\]` at `i` (its `[`): the end, or -1. The first `]` that isn't escaped
 * closes it; a backslash before a line terminator (or the end), a \r or a \n fails it.
 */
function regexClassEnd(text: string, i: number): number {
  return memoized(memo(text, "vala-regex-class"), i + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === 0x5d) return { done: k + 1 };
    if (c === BACKSLASH) {
      return k + 1 < text.length && !isLineTerminator(text.charCodeAt(k + 1))
        ? k + 2
        : { done: -1 };
    }
    return c === CR || c === LF ? { done: -1 } : k + 1;
  });
}

/**
 * `(?:\[…\]|\\.|[^/\\\[\r\n])+` from `i` and the `/` after it: the position of that `/`, or -1.
 * Each item is decided by its first character, so the items, and where they stop, don't depend
 * on where the run started; an item never starts with `/`, so the run's end is the only `/` the
 * regex can close at.
 */
function regexBodyClose(text: string, i: number): number {
  return memoized(memo(text, "vala-regex-body"), i, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === SLASH) return { done: k };
    if (c === 0x5b) {
      const e = regexClassEnd(text, k);
      return e < 0 ? { done: -1 } : e;
    }
    if (c === BACKSLASH) {
      return k + 1 < text.length && !isLineTerminator(text.charCodeAt(k + 1))
        ? k + 2
        : { done: -1 };
    }
    return c === CR || c === LF ? { done: -1 } : k + 1;
  });
}

/** `[\r\n,.;})\]]` */
function isRegexFollower(c: number): boolean {
  return (
    c === CR ||
    c === LF ||
    c === 0x2c ||
    c === DOT ||
    c === 0x3b ||
    c === 0x7d ||
    c === 0x29 ||
    c === 0x5d
  );
}

/**
 * `(?=\s*(?:$|[\r\n,.;})\]]))` at `e`: the spaces, then the end or a follower; `\s*` gives back
 * its spaces one by one, so a \r or \n among them is a follower too.
 */
function regexFollows(text: string, e: number): boolean {
  const ok = memoized(memo(text, "vala-regex-follows"), e, (k) => {
    if (k >= text.length) return { done: 1 };
    const c = text.charCodeAt(k);
    if (c === CR || c === LF) return { done: 1 };
    if (isSpace(c)) return k + 1;
    return { done: isRegexFollower(c) ? 1 : 0 };
  });
  return ok === 1;
}

/** `[imsx]` */
function isRegexFlag(c: number): boolean {
  return c === 0x69 || c === 0x6d || c === 0x73 || c === 0x78;
}

/**
 * The regex literal at `q` (its `/`): the end, or -1. `[imsx]{0,4}` gives back flags only to
 * leave a flag where the lookahead must see a space, the end or a follower: only all of them can
 * match.
 */
function regexEnd(text: string, q: number): number {
  const close = regexBodyClose(text, q + 1);
  if (close <= q + 1) return -1;
  let e = close + 1;
  while (e < close + 5 && isRegexFlag(at(text, e))) e++;
  return regexFollows(text, e) ? e : -1;
}

/**
 * `\/(?:\[(?:[^\]\\\r\n]|\\.)*\]|\\.|[^/\\\[\r\n])+\/[imsx]{0,4}(?=\s*(?:$|[\r\n,.;})\]]))`
 * (greedy). No lookbehind: whether a `/` starts one doesn't depend on where the search started,
 * so the first such `/` from a position is remembered.
 */
const regex: Matcher = (text, from) => {
  const q = memoized(memo(text, "vala-regex"), from, (k) => {
    if (k >= text.length) return { done: -1 };
    if (text.charCodeAt(k) !== SLASH) {
      const next = nextOccurrence(text, "/", k);
      return next < 0 ? { done: -1 } : next;
    }
    return regexEnd(text, k) >= 0 ? { done: k } : k + 1;
  });
  return q < 0 ? null : { index: q, length: regexEnd(text, q) - q };
};

/** `^\/` */
const regexDelimiter: Matcher = (text, from) =>
  from === 0 && at(text, 0) === SLASH ? { index: 0, length: 1 } : null;

// ------------------------------------------------------------------------------------ keyword

const KEYWORDS = new Set([
  "abstract",
  "as",
  "assert",
  "async",
  "base",
  "bool",
  "break",
  "case",
  "catch",
  "char",
  "class",
  "const",
  "construct",
  "continue",
  "default",
  "delegate",
  "delete",
  "do",
  "double",
  "dynamic",
  "else",
  "ensures",
  "enum",
  "errordomain",
  "extern",
  "finally",
  "float",
  "for",
  "foreach",
  "get",
  "if",
  "in",
  "inline",
  "int",
  "int16",
  "int32",
  "int64",
  "int8",
  "interface",
  "internal",
  "is",
  "lock",
  "long",
  "namespace",
  "new",
  "null",
  "out",
  "override",
  "owned",
  "params",
  "private",
  "protected",
  "public",
  "ref",
  "requires",
  "return",
  "set",
  "short",
  "signal",
  "sizeof",
  "size_t",
  "ssize_t",
  "static",
  "string",
  "struct",
  "switch",
  "this",
  "throw",
  "throws",
  "try",
  "typeof",
  "uchar",
  "uint",
  "uint16",
  "uint32",
  "uint64",
  "uint8",
  "ulong",
  "unichar",
  "unowned",
  "ushort",
  "using",
  "value",
  "var",
  "virtual",
  "void",
  "volatile",
  "weak",
  "while",
  "yield",
]);

/** The longest keyword (`errordomain`). */
const KEYWORD_MAX = 11;

/**
 * `\b(?:abstract|…|yield)\b` (`i` flag, without `u`: ASCII letters only fold). Whatever
 * alternative the regex takes, its closing `\b` is at the end of the word run (every keyword is
 * word characters only), so a match is a whole word that is a keyword in any case.
 */
const keyword: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    const e = wordEnd(text, s + 1);
    if (e - s <= KEYWORD_MAX && wordStart(text, s)) {
      let word = "";
      for (let k = s; k < e; k++) {
        const c = text.charCodeAt(k);
        word += String.fromCharCode(isUpper(c) ? c + 0x20 : c);
      }
      if (KEYWORDS.has(word)) return { index: s, length: e - s };
    }
    s = e - 1;
  }
  return null;
};

// ----------------------------------------------------------------------------------- function

/**
 * `\b\w+(?=\s*\()`: a word, spaces and `(`. Giving back part of the word leaves a word character
 * where a space or `(` must be, so it is the whole word before the spaces before a `(`. From one
 * `(` to the next: the word before each (they come in that order).
 */
const functionName: Matcher = (text, from) => {
  for (let p = text.indexOf("(", from); p >= 0; p = text.indexOf("(", p + 1)) {
    let r = p;
    while (r > from && isSpace(text.charCodeAt(r - 1))) r--;
    let w = r;
    while (w > from && isWord(text.charCodeAt(w - 1))) w--;
    if (w === r) continue;
    // a word that reaches `from` may continue before it: no `\b` there
    if (w === from && w > 0 && isWord(text.charCodeAt(w - 1))) continue;
    return { index: w, length: r - w };
  }
  return null;
};

// ------------------------------------------------------------------------------------- number

/** `[\da-f]` with the `i` flag (ASCII only without `u`). */
function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
}

/** The end of the `\d*` run from `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `(?:e[+-]?\d+)?` (`i` flag) at `i`: its end (`i` when it's absent). */
function exponentEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c !== 0x65 && c !== 0x45) return i;
  let k = i + 1;
  const sign = at(text, k);
  if (sign === 0x2b || sign === 0x2d) k++;
  if (!isDigit(at(text, k))) return i;
  return digitsEnd(text, k + 1);
}

/** `(?:f|u?l?)?` (`i` flag) at `i`: its end. Nothing follows it, so `f` first, else `u?l?`. */
function suffixEnd(text: string, i: number): number {
  const c = at(text, i) | 0x20;
  if (c === 0x66) return i + 1;
  if (c === 0x75) i++;
  return (at(text, i) | 0x20) === 0x6c ? i + 1 : i;
}

/**
 * `(?:\b0x[\da-f]+\b|(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:e[+-]?\d+)?)(?:f|u?l?)?` (`i` flag):
 * clike's number and a suffix (`f`, or `u` and `l` each optional). The first two alternatives
 * start at a digit that starts a word, the third at a `.` with no word character before it and a
 * digit after it. Everything after `\d+` is optional and nothing follows, so the greedy path is
 * the one taken. A hex run must end before a non-word character (giving back a hex digit leaves
 * a word character after it), where no suffix can follow.
 *
 * Unlike clike's, a match can end inside a word (`3l3l`: the rest is a new fragment, whose
 * start is a `\b`), so a word is not skipped before it is looked at: that would scan the rest
 * of the word at each match.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (isWord(c)) {
      if (isDigit(c) && wordStart(text, i)) {
        if (c === 0x30) {
          const x = at(text, i + 1);
          if ((x === 0x78 || x === 0x58) && isHex(at(text, i + 2))) {
            let k = i + 3;
            while (k < n && isHex(text.charCodeAt(k))) k++;
            if (!isWord(at(text, k))) return { index: i, length: k - i };
          }
        }
        let k = digitsEnd(text, i + 1);
        if (at(text, k) === DOT) k = digitsEnd(text, k + 1);
        k = suffixEnd(text, exponentEnd(text, k));
        return { index: i, length: k - i };
      }
      // past the word: no `\b` inside it, and its end is no `.`
      i = wordEnd(text, i + 1) - 1;
      continue;
    }
    if (c === DOT && isDigit(at(text, i + 1)) && wordStart(text, i)) {
      const k = suffixEnd(text, exponentEnd(text, digitsEnd(text, i + 2)));
      return { index: i, length: k - i };
    }
  }
  return null;
};

// ----------------------------------------------------------------------------------- operator

/**
 * `\+\+|--|&&|\|\||<<=?|>>=?|=>|->|~|[+\-*\/%&^|=!<>]=?|\?\??|\.\.\.` at `i`: the length, or 0.
 */
function operatorLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const d = at(text, i + 1);
  switch (c) {
    case 0x2b: // +
    case 0x26: // &
    case 0x7c: // |
      return d === c || d === 0x3d ? 2 : 1;
    case 0x2d: // -  (--, ->, -=)
      return d === c || d === 0x3e || d === 0x3d ? 2 : 1;
    case 0x3c: // <
    case 0x3e: // >
      if (d === c) return at(text, i + 2) === 0x3d ? 3 : 2;
      return d === 0x3d ? 2 : 1;
    case 0x3d: // =  (=>, ==)
      return d === 0x3e || d === 0x3d ? 2 : 1;
    case 0x7e: // ~
      return 1;
    case 0x2a: // *
    case 0x2f: // /
    case 0x25: // %
    case 0x5e: // ^
    case 0x21: // !
      return d === 0x3d ? 2 : 1;
    case QUESTION:
      return d === QUESTION ? 2 : 1;
    case DOT:
      return d === DOT && at(text, i + 2) === DOT ? 3 : 0;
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

// ----------------------------------------------------------------------------------- constant

/** `[A-Z0-9_]` */
function isConstantChar(c: number): boolean {
  return isUpper(c) || isDigit(c) || c === 0x5f;
}

/**
 * `\b[A-Z0-9_]+\b`: a whole word of capitals, digits and underscores (a `\b` inside a word run
 * there is none, and every such character is a word character).
 */
const constant: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    const e = wordEnd(text, s + 1);
    if (wordStart(text, s)) {
      let k = s;
      while (k < e && isConstantChar(text.charCodeAt(k))) k++;
      if (k === e) return { index: s, length: e - s };
    }
    s = e - 1;
  }
  return null;
};

// ------------------------------------------------------------------------------------ grammar

/** Vala's own matchers. */
export const valaMatchers = {
  rawString,
  templateString,
  interpolation,
  interpolationDelimiter,
  classNameBeforeName,
  classNameAfterBracket,
  classNameBase,
  classNameDeclared,
  regex,
  regexDelimiter,
  keyword,
  function: functionName,
  number,
  operator,
  constant,
};

export const vala: Grammar = {};

const classNameInside: Grammar = { punctuation: { match: oneOf(".") } };

Object.assign(vala, {
  comment: [
    { match: clike.blockComment, greedy: true },
    { match: clike.lineComment, greedy: true },
  ],
  "raw-string": { match: rawString, greedy: true, alias: "string" },
  "template-string": {
    match: templateString,
    greedy: true,
    inside: {
      interpolation: {
        match: interpolation,
        inside: {
          delimiter: { match: interpolationDelimiter, alias: "punctuation" },
          rest: vala,
        },
      },
      string: { match: js.everything },
    },
  },
  string: { match: clike.string, greedy: true },
  "class-name": [
    { match: classNameBeforeName, inside: classNameInside },
    { match: classNameAfterBracket, inside: classNameInside },
    { match: classNameBase, inside: classNameInside },
    { match: classNameDeclared, inside: classNameInside },
  ],
  regex: {
    match: regex,
    greedy: true,
    inside: {
      "regex-source": { match: js.regexSource, alias: "language-regex", inside: regexLanguage },
      "regex-delimiter": { match: regexDelimiter },
      "regex-flags": { match: js.regexFlags },
    },
  },
  keyword: { match: keyword },
  boolean: { match: clike.boolean },
  function: { match: functionName },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: clike.punctuation },
  constant: { match: constant },
} satisfies Grammar);

export const definition: LanguageDefinition = { prism: "vala", grammar: vala };
