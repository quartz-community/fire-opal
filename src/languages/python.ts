// Python as Obsidian has it: prism-python.js (no other component changes it). Token types in
// Obsidian's order. An f-string's interpolation is tokenized with Python itself (`rest`).
import {
  at,
  isBoundary,
  isDigit,
  isLineStart,
  isLineTerminator,
  isSpace,
  isWord,
} from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { literal, oneOf } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** `(^|[^\\])#.*` (greedy): a `#` at the start, or after a character other than a backslash. */
const comment: Matcher = (text, from) => {
  // the match starts at the character before the `#` (or at 0, `^`), which must be `from` or later
  for (
    let q = nextOccurrence(text, "#", from === 0 ? 0 : from + 1);
    q >= 0;
    q = nextOccurrence(text, "#", q + 1)
  ) {
    if (q > 0 && text.charCodeAt(q - 1) === 0x5c) continue;
    return { index: q, length: nextLineEnd(text, q + 1) - q };
  }
  return null;
};

/**
 * The body of a one-line string after its opening quote `q` at `k`:
 * `(?:\\.|(?!Q)[^\\\r\n])*Q`. The position of the closing quote, or -1. A backslash takes the
 * next character unless it ends a line (`.`); a line break other than \r and \n is part of the
 * body. Where a scan ends doesn't depend on where it started: memoized per quote.
 */
function lineBodyClose(text: string, k: number, q: number): number {
  const n = text.length;
  return memoized(memo(text, q === 0x22 ? "python-dq" : "python-sq"), k, (i) => {
    if (i >= n) return { done: -1 };
    const c = text.charCodeAt(i);
    if (c === 0x5c) {
      if (i + 1 >= n || isLineTerminator(text.charCodeAt(i + 1))) return { done: -1 };
      return i + 2;
    }
    if (c === q) return { done: i };
    if (c === 0x0a || c === 0x0d) return { done: -1 };
    return i + 1;
  });
}

/** `("|')(?:\\.|(?!\1)[^\\\r\n])*\1` at `p`: the end, or -1. */
function lineStringEnd(text: string, p: number): number {
  const q = at(text, p);
  if (q !== 0x22 && q !== 0x27) return -1;
  const close = lineBodyClose(text, p + 1, q);
  return close < 0 ? -1 : close + 1;
}

/** `("""|''')[\s\S]*?\1` at `p`: the end, or -1. */
function tripleStringEnd(text: string, p: number): number {
  const q = at(text, p);
  if (q !== 0x22 && q !== 0x27) return -1;
  if (at(text, p + 1) !== q || at(text, p + 2) !== q) return -1;
  const close = nextOccurrence(text, q === 0x22 ? '"""' : "'''", p + 3);
  return close < 0 ? -1 : close + 3;
}

/** A triple string, else a one-line string, at `p`: the f-string's body. */
function fBodyEnd(text: string, p: number): number {
  const end = tripleStringEnd(text, p);
  return end >= 0 ? end : lineStringEnd(text, p);
}

/**
 * A prefixed string: `tryAt(s)` gives the end of a match starting at `s`, or -1. A match needs a
 * quote at its start or one or two characters after it, so the search jumps from quote to quote.
 */
function prefixedSearch(tryAt: (text: string, s: number) => number): Matcher {
  return (text, from) => {
    let dq = -2;
    let sq = -2;
    for (let s = from; s < text.length;) {
      if (dq < s && dq !== -1) dq = nextOccurrence(text, '"', s);
      if (sq < s && sq !== -1) sq = nextOccurrence(text, "'", s);
      const q = dq < 0 ? sq : sq < 0 ? dq : Math.min(dq, sq);
      if (q < 0) return null;
      for (s = Math.max(s, q - 2); s <= q; s++) {
        const end = tryAt(text, s);
        if (end >= 0) return { index: s, length: end - s };
      }
    }
    return null;
  };
}

/** `(?:f|fr|rf)(?:("""|''')[\s\S]*?\1|("|')(?:\\.|(?!\2)[^\\\r\n])*\2)` (i flag) */
const fString = prefixedSearch((text, s) => {
  const c = lower(at(text, s));
  const d = lower(at(text, s + 1));
  if (c === 0x66) {
    const end = fBodyEnd(text, s + 1);
    if (end >= 0) return end;
    if (d === 0x72) return fBodyEnd(text, s + 2);
  } else if (c === 0x72 && d === 0x66) return fBodyEnd(text, s + 2);
  return -1;
});

/** `(?:[rub]|br|rb)?` + `body` at `s` (i flag): the prefix alternatives in the regex's order. */
function withPrefix(
  body: (text: string, p: number) => number,
): (text: string, s: number) => number {
  return (text, s) => {
    const c = lower(at(text, s));
    if (c === 0x72 || c === 0x75 || c === 0x62) {
      const end = body(text, s + 1);
      if (end >= 0) return end;
      const d = lower(at(text, s + 1));
      if ((c === 0x62 && d === 0x72) || (c === 0x72 && d === 0x62)) {
        const end2 = body(text, s + 2);
        if (end2 >= 0) return end2;
      }
    }
    return body(text, s);
  };
}

/** `(?:[rub]|br|rb)?("""|''')[\s\S]*?\1` (i flag) */
const tripleString = prefixedSearch(withPrefix(tripleStringEnd));

/** `(?:[rub]|br|rb)?("|')(?:\\.|(?!\1)[^\\\r\n])*\1` (i flag) */
const string = prefixedSearch(withPrefix(lineStringEnd));

/** `(?:\{\{)*` doesn't backtrack usefully: an opening `{` is the last of an odd run of them. */
function interpolationEnd(text: string, q: number): number {
  // `(?:[^{}]|\{(?!\{)(?:[^{}]|\{(?!\{)[^{}]+\})+\})+\}` after the `{` at q: each level stops at
  // a `}` or at a `{` it can't open; the loops can't give back to a `}`
  const n = text.length;
  /** `\{(?!\{)[^{}]+\}` at k: the end, or -1. */
  const inner = (k: number): number => {
    let i = k + 1;
    if (at(text, i) === 0x7b) return -1;
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c === 0x7b || c === 0x7d) break;
      i++;
    }
    return i > k + 1 && at(text, i) === 0x7d ? i + 1 : -1;
  };
  /** `\{(?!\{)(?:[^{}]|inner)+\}` at k: the end, or -1. */
  const middle = (k: number): number => {
    let i = k + 1;
    if (at(text, i) === 0x7b) return -1;
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c === 0x7d) break;
      if (c === 0x7b) {
        const e = inner(i);
        if (e < 0) break;
        i = e;
      } else i++;
    }
    return i > k + 1 && at(text, i) === 0x7d ? i + 1 : -1;
  };
  let i = q + 1;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c === 0x7d) break;
    if (c === 0x7b) {
      const e = middle(i);
      if (e < 0) break;
      i = e;
    } else i++;
  }
  return i > q + 1 && at(text, i) === 0x7d ? i + 1 : -1;
}

/**
 * `((?:^|[^{])(?:\{\{)*)\{(?!\{)(?:[^{}]|\{(?!\{)(?:[^{}]|\{(?!\{)(?:[^{}])+\})+\})+\}`: the
 * lookbehind starts at the character before a run of `{` (or at the text's start), and the run
 * must be odd: its last `{` opens.
 */
const interpolation: Matcher = (text, from) => {
  for (let p = text.indexOf("{", from); p >= 0;) {
    let r = p;
    while (r < text.length && text.charCodeAt(r) === 0x7b) r++;
    // a run of `{` from p to r (maximal on the left only if p isn't preceded by `{`)
    const startOk = p === 0 ? from === 0 : p - 1 >= from && text.charCodeAt(p - 1) !== 0x7b;
    if (startOk && (r - p) % 2 === 1) {
      const end = interpolationEnd(text, r - 1);
      if (end >= 0) return { index: r - 1, length: end - r + 1 };
    }
    p = text.indexOf("{", r);
  }
  return null;
};

/** `[^:(){}]` */
const isSpecChar = (c: number) =>
  c !== 0x3a && c !== 0x28 && c !== 0x29 && c !== 0x7b && c !== 0x7d;

/** `(:)[^:(){}]+(?=\}$)`: the text ends with `}`, after a run of format characters after `:`. */
const formatSpec: Matcher = (text, from) => {
  const e = text.length - 1;
  if (e < 0 || text.charCodeAt(e) !== 0x7d) return null;
  let k = e;
  while (k > 0 && isSpecChar(text.charCodeAt(k - 1))) k--;
  if (k === e || k - 1 < from || at(text, k - 1) !== 0x3a) return null;
  return { index: k, length: e - k };
};

/** `![sra](?=[:}]$)` */
const conversionOption: Matcher = (text, from) => {
  const s = text.length - 3;
  if (s < from) return null;
  const last = text.charCodeAt(s + 2);
  const c = text.charCodeAt(s + 1);
  if (text.charCodeAt(s) !== 0x21 || (last !== 0x3a && last !== 0x7d)) return null;
  return c === 0x73 || c === 0x72 || c === 0x61 ? { index: s, length: 2 } : null;
};

/** `[\s\S]+` */
const rest: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

const isNameStart = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;

/** `((?:^|\s)def[ \t]+)[a-zA-Z_]\w*(?=\s*\()` */
const fn: Matcher = (text, from) => {
  for (let d = text.indexOf("def", from); d >= 0; d = text.indexOf("def", d + 1)) {
    if (d === 0 ? from !== 0 : d - 1 < from || !isSpace(text.charCodeAt(d - 1))) continue;
    let k = d + 3;
    while (k < text.length && (text.charCodeAt(k) === 0x20 || text.charCodeAt(k) === 0x09)) k++;
    if (k === d + 3 || !isNameStart(at(text, k))) continue;
    let e = k + 1;
    while (e < text.length && isWord(text.charCodeAt(e))) e++;
    let p = e;
    while (p < text.length && isSpace(text.charCodeAt(p))) p++;
    if (at(text, p) === 0x28) return { index: k, length: e - k };
  }
  return null;
};

/** `(\bclass\s+)\w+` (i flag) */
const className: Matcher = (text, from) => {
  for (let s = from; s + 5 < text.length; s++) {
    if (lower(text.charCodeAt(s)) !== 0x63 || !isBoundary(text, s)) continue;
    if (
      lower(text.charCodeAt(s + 1)) !== 0x6c ||
      lower(text.charCodeAt(s + 2)) !== 0x61 ||
      lower(text.charCodeAt(s + 3)) !== 0x73 ||
      lower(text.charCodeAt(s + 4)) !== 0x73
    )
      continue;
    let k = s + 5;
    while (k < text.length && isSpace(text.charCodeAt(k))) k++;
    if (k === s + 5 || !isWord(at(text, k))) continue;
    let e = k + 1;
    while (e < text.length && isWord(text.charCodeAt(e))) e++;
    return { index: k, length: e - k };
  }
  return null;
};

/** `(^[\t ]*)@\w+(?:\.\w+)*` (m flag): an `@` with only tabs and spaces before it on its line. */
const decorator: Matcher = (text, from) => {
  for (let q = text.indexOf("@", from); q >= 0; q = text.indexOf("@", q + 1)) {
    let l = q;
    while (l > 0 && (text.charCodeAt(l - 1) === 0x20 || text.charCodeAt(l - 1) === 0x09)) l--;
    if (l < from || !isLineStart(text, l) || !isWord(at(text, q + 1))) continue;
    let e = q + 2;
    for (;;) {
      while (e < text.length && isWord(text.charCodeAt(e))) e++;
      if (at(text, e) === 0x2e && isWord(at(text, e + 1))) e += 2;
      else break;
    }
    return { index: q, length: e - q };
  }
  return null;
};

/** `\w` for ASCII. */
const WORD = new Uint8Array(128);
for (let c = 0; c < 128; c++) WORD[c] = isWord(c) ? 1 : 0;

/**
 * `\b(?:words)\b`, with `_(?=\s*:)` first when `underscore` is set: the first word (in order)
 * at a word start that is the whole word.
 */
function wordsMatcher(list: readonly string[], underscore = false): Matcher {
  const byFirst: Array<string[] | undefined> = [];
  for (const w of list) (byFirst[w.charCodeAt(0)] ??= []).push(w);
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      const c = text.charCodeAt(i);
      if (c >= 128 || !WORD[c]) continue;
      if (i === 0 || !isWord(text.charCodeAt(i - 1))) {
        if (underscore && c === 0x5f) {
          let k = i + 1;
          while (k < n && isSpace(text.charCodeAt(k))) k++;
          if (at(text, k) === 0x3a) return { index: i, length: 1 };
        }
        const candidates = byFirst[c];
        if (candidates) {
          for (const w of candidates) {
            if (text.startsWith(w, i) && isBoundary(text, i + w.length))
              return { index: i, length: w.length };
          }
        }
      }
      for (i++; i < n; i++) {
        const d = text.charCodeAt(i);
        if (d >= 128 || !WORD[d]) break;
      }
    }
    return null;
  };
}

const KEYWORDS = [
  "and",
  "as",
  "assert",
  "async",
  "await",
  "break",
  "case",
  "class",
  "continue",
  "def",
  "del",
  "elif",
  "else",
  "except",
  "exec",
  "finally",
  "for",
  "from",
  "global",
  "if",
  "import",
  "in",
  "is",
  "lambda",
  "match",
  "nonlocal",
  "not",
  "or",
  "pass",
  "print",
  "raise",
  "return",
  "try",
  "while",
  "with",
  "yield",
];

const BUILTINS = [
  "__import__",
  "abs",
  "all",
  "any",
  "apply",
  "ascii",
  "basestring",
  "bin",
  "bool",
  "buffer",
  "bytearray",
  "bytes",
  "callable",
  "chr",
  "classmethod",
  "cmp",
  "coerce",
  "compile",
  "complex",
  "delattr",
  "dict",
  "dir",
  "divmod",
  "enumerate",
  "eval",
  "execfile",
  "file",
  "filter",
  "float",
  "format",
  "frozenset",
  "getattr",
  "globals",
  "hasattr",
  "hash",
  "help",
  "hex",
  "id",
  "input",
  "int",
  "intern",
  "isinstance",
  "issubclass",
  "iter",
  "len",
  "list",
  "locals",
  "long",
  "map",
  "max",
  "memoryview",
  "min",
  "next",
  "object",
  "oct",
  "open",
  "ord",
  "pow",
  "property",
  "range",
  "raw_input",
  "reduce",
  "reload",
  "repr",
  "reversed",
  "round",
  "set",
  "setattr",
  "slice",
  "sorted",
  "staticmethod",
  "str",
  "sum",
  "super",
  "tuple",
  "type",
  "unichr",
  "unicode",
  "vars",
  "xrange",
  "zip",
];

/** `\d+(?:_\d+)*` at `k`: the end, or -1. */
function digits(text: string, k: number): number {
  if (!isDigit(at(text, k))) return -1;
  for (k++; ;) {
    while (k < text.length && isDigit(text.charCodeAt(k))) k++;
    if (at(text, k) === 0x5f && isDigit(at(text, k + 1))) k += 2;
    else return k;
  }
}

/** `(?:e[+-]?\d+(?:_\d+)*)?j?` (i flag) at `k`: the end. */
function exponentAndJ(text: string, k: number): number {
  if (lower(at(text, k)) === 0x65) {
    const sign = at(text, k + 1);
    const e = digits(text, sign === 0x2b || sign === 0x2d ? k + 2 : k + 1);
    if (e >= 0) k = e;
  }
  return lower(at(text, k)) === 0x6a ? k + 1 : k;
}

const isBinary = (c: number) => c === 0x30 || c === 0x31;
const isOctal = (c: number) => c >= 0x30 && c <= 0x37;
const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/**
 * `\b0(?:b(?:_?[01])+|o(?:_?[0-7])+|x(?:_?[a-f0-9])+)\b|(?:\b\d+(?:_\d+)*(?:\.(?:\d+(?:_\d+)*)?)?
 * |\B\.\d+(?:_\d+)*)(?:e[+-]?\d+(?:_\d+)*)?j?(?!\w)` (i flag). Where the whole decimal is followed
 * by a word character, the regex backs off to before its `.` (if it has one), where `(?!\w)` holds.
 */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (isDigit(c)) {
      if (s > 0 && isWord(text.charCodeAt(s - 1))) continue;
      if (c === 0x30) {
        const base = lower(at(text, s + 1));
        const inBase =
          base === 0x62 ? isBinary : base === 0x6f ? isOctal : base === 0x78 ? isHex : undefined;
        if (inBase) {
          let k = s + 2;
          for (;;) {
            if (at(text, k) === 0x5f && inBase(at(text, k + 1))) k += 2;
            else if (inBase(at(text, k))) k++;
            else break;
          }
          if (k > s + 2 && !isWord(at(text, k))) return { index: s, length: k - s };
        }
      }
      const int = digits(text, s);
      const hasFraction = at(text, int) === 0x2e;
      let end = int;
      if (hasFraction) {
        const f = digits(text, int + 1);
        end = f >= 0 ? f : int + 1;
      }
      end = exponentAndJ(text, end);
      if (!isWord(at(text, end))) return { index: s, length: end - s };
      if (hasFraction) return { index: s, length: int - s };
    } else if (c === 0x2e && isDigit(at(text, s + 1)) && !isWord(at(text, s - 1))) {
      const end = exponentAndJ(text, digits(text, s + 1));
      if (!isWord(at(text, end))) return { index: s, length: end - s };
    }
  }
  return null;
};

/** `[-+%=]=?|!=|:=|\*\*?=?|\/\/?=?|<[<=>]?|>[=>]?|[&|^~]` at `s`: the length, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  switch (c) {
    case 0x2d: // -
    case 0x2b: // +
    case 0x25: // %
    case 0x3d: // =
      return n === 0x3d ? 2 : 1;
    case 0x21: // !
    case 0x3a: // :
      return n === 0x3d ? 2 : 0;
    case 0x2a: // *
    case 0x2f: {
      // / (and *): doubled, then `=`
      const k = n === c ? s + 2 : s + 1;
      return (at(text, k) === 0x3d ? k + 1 : k) - s;
    }
    case 0x3c: // <
      return n === 0x3c || n === 0x3d || n === 0x3e ? 2 : 1;
    case 0x3e: // >
      return n === 0x3d || n === 0x3e ? 2 : 1;
    case 0x26: // &
    case 0x7c: // |
    case 0x5e: // ^
    case 0x7e: // ~
      return 1;
    default:
      return 0;
  }
}

const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const length = operatorLength(text, s);
    if (length) return { index: s, length };
  }
  return null;
};

const interpolationInside: Grammar = {
  "format-spec": { match: formatSpec },
  "conversion-option": { match: conversionOption, alias: "punctuation" },
};

export const python: Grammar = {
  comment: { match: comment, greedy: true },
  "string-interpolation": {
    match: fString,
    greedy: true,
    inside: {
      interpolation: { match: interpolation, inside: interpolationInside },
      string: { match: rest },
    },
  },
  "triple-quoted-string": { match: tripleString, greedy: true, alias: "string" },
  string: { match: string, greedy: true },
  function: { match: fn },
  "class-name": { match: className },
  decorator: {
    match: decorator,
    alias: ["annotation", "punctuation"],
    inside: { punctuation: { match: literal(".") } },
  },
  keyword: { match: wordsMatcher(KEYWORDS, true) },
  builtin: { match: wordsMatcher(BUILTINS) },
  boolean: { match: wordsMatcher(["False", "None", "True"]) },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("{}[];(),.:") },
};

// an interpolation's expression is Python again
interpolationInside.rest = python;

export const definition: LanguageDefinition = { prism: "python", grammar: python };
