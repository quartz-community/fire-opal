// Visual Basic as Obsidian has it: prism-visual-basic.js (aliases vb, vba; no other component
// changes it, no hook). Token types in Obsidian's order. `directive` and `string` are greedy.
import { at, isDigit, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

const CR = 0x0d;
const LF = 0x0a;
const UNDERSCORE = 0x5f;
const HASH = 0x23;

/** `\w`, by table */
const WORD = new Uint8Array(128);
for (let c = 0; c < 128; c++) WORD[c] = isWord(c) ? 1 : 0;
/** Whether the character at `i` (in the text) is a `\w`. */
function isWordAt(text: string, i: number): boolean {
  const c = text.charCodeAt(i);
  return c < 0x80 && WORD[c] === 1;
}

/** `["“”]` */
const isQuote = (c: number) => c === 0x22 || c === 0x201c || c === 0x201d;
/** `[ \t]` */
const isBlank = (c: number) => c === 0x20 || c === 0x09;

/** The end of a `(?:\r\n?|\n)` at `i`, or -1. */
function lineBreakEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c === CR) return at(text, i + 1) === LF ? i + 2 : i + 1;
  return c === LF ? i + 1 : -1;
}

/** `[ \t]*` at `i`: the end. */
function blanksEnd(text: string, i: number): number {
  while (i < text.length && isBlank(text.charCodeAt(i))) i++;
  return i;
}

/**
 * Where a scan memoized on the text `text` is a fragment of (`located`) ends in the fragment:
 * a scan that runs to the end of the text, stopped by nothing but what it reads, ends at the
 * fragment's end wherever the longer text's scan goes on past it.
 */
function clamp(e: number, offset: number, length: number): number {
  return Math.min(e - offset, length);
}

/** The next `\r` or `\n` at or after `from`, or -1. */
function nextBreak(text: string, from: number): number {
  const n = nextOccurrence(text, "\n", from);
  const r = nextOccurrence(text, "\r", from);
  return r < 0 ? n : n < 0 ? r : Math.min(n, r);
}

/**
 * `(?:[^\r\n_]|_(?:\r\n?|\n)?)*` from `i`: the end. The loop never has to give back (nothing
 * follows it), so it runs to the first `\r` or `\n` that no `_` takes: a `_` takes the line break
 * right after it (`\r\n` whole). U+2028 and U+2029 are comment characters. The scan jumps from
 * line break to line break (the character before `i` is the comment's opener, never a `_`), and
 * where it ends doesn't depend on where it started: memoized on the text this one is a fragment
 * of.
 */
function commentBodyEnd(text: string, i: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "vb-comment"), i + offset, (k) => {
    const p = nextBreak(root, k);
    if (p < 0) return { done: root.length };
    if (p === k || root.charCodeAt(p - 1) !== UNDERSCORE) return { done: p };
    return lineBreakEnd(root, p);
  });
  return clamp(e, offset, text.length);
}

/** `(?:['‘’]|REM\b)` at `s` (i flag): the length, or 0. */
function commentStart(text: string, s: number): number {
  const c = text.charCodeAt(s);
  if (c === 0x27 || c === 0x2018 || c === 0x2019) return 1;
  if (lower(c) === 0x72 && startsWithI(text, "rem", s) && !isWord(at(text, s + 3))) return 3;
  return 0;
}

/** `(?:['‘’]|REM\b)(?:[^\r\n_]|_(?:\r\n?|\n)?)*` (i flag; no `\b` before `REM`) */
const comment: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    // only a quote or an `r` can start one
    if (c !== 0x27 && c !== 0x2018 && c !== 0x2019 && (c | 0x20) !== 0x72) continue;
    const n = commentStart(text, s);
    if (n) return { index: s, length: commentBodyEnd(text, s + n) - s };
  }
  return null;
};

/** `^REM` (i flag), inside a comment */
const commentKeyword: Matcher = (text, from) =>
  from === 0 && startsWithI(text, "rem", 0) ? { index: 0, length: 3 } : null;

// the directive names, in the regex's order (`Else` before `ElseIf`: the body takes the `If`
// either way and ends at the same place)
const DIRECTIVES = [
  "const",
  "else",
  "elseif",
  "end",
  "externalchecksum",
  "externalsource",
  "if",
  "region",
];

/**
 * `(?:\b_[ \t]*(?:\r\n?|\n)|.)+` from `i` (the character before `i` is a letter): the end, or -1.
 * Nothing follows the loop, so it takes its first choices to the end: a `_` after a non-word
 * character, blanks and a line break go on to the next line, any other `.` one character (a `_`
 * without its line break too). So the scan jumps from line terminator to line terminator: a `\r`
 * or `\n` after a `_` (in the scan, after a non-word character) and blanks is taken, anything
 * else ends it. Memoized: where it ends doesn't depend on where it started.
 */
function directiveBodyEnd(text: string, i: number): number {
  if (i >= text.length || isLineTerminator(text.charCodeAt(i))) return -1;
  const [root, offset] = located(text);
  const e = memoized(memo(root, "vb-directive"), i + offset, (k) => {
    const p = nextLineEnd(root, k);
    const c = at(root, p);
    if (c !== CR && c !== LF) return { done: p };
    let q = p;
    while (q > k && isBlank(root.charCodeAt(q - 1))) q--;
    if (q === k || root.charCodeAt(q - 1) !== UNDERSCORE || isWord(at(root, q - 2)))
      return { done: p };
    return lineBreakEnd(root, p);
  });
  return clamp(e, offset, text.length);
}

/** `#(?:Const|…|Region)(?:\b_[ \t]*(?:\r\n?|\n)|.)+` (i flag) */
const directive: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "#", from); s >= 0; s = nextOccurrence(text, "#", s + 1)) {
    for (const d of DIRECTIVES) {
      if (!startsWithI(text, d, s + 1)) continue;
      const end = directiveBodyEnd(text, s + 1 + d.length);
      if (end >= 0) return { index: s, length: end - s };
    }
  }
  return null;
};

/**
 * `["“”](?:["“”]{2}|[^"“”])*["“”]C?` at `q` (a quote; i flag): the end, or -1. The loop takes
 * doubled quotes (any two of the three) and everything else, line breaks too, so it stops only at
 * a single quote, which closes the string, or at the end of the text: there the regex gives back
 * the last doubled quote and closes on its first half (then `C?` sees its second half). Without
 * a doubled quote there is no string here, nor at any later quote (it would be a closing or a
 * doubled one). Memoized as SQL's quoted texts: a closing quote's end, or, without one, the last
 * doubled quote found (stored as -(position + 2); a reader keeps its own when that one lies
 * before the position it reads it at).
 */
function stringEnd(text: string, q: number): number {
  const handle = memo(text, "vb-string");
  let m: Map<number, number> | undefined;
  let path: number[] | undefined;
  let k = q + 1;
  let steps = 0;
  let close = -1;
  let lastDoubled = -1;
  for (;;) {
    if (++steps > 64) {
      if (steps === 65) m = handle();
      if (m) {
        const v = m.get(k);
        if (v !== undefined) {
          if (v >= 0) close = v;
          else if (-v - 2 >= k) lastDoubled = -v - 2;
          break;
        }
        (path ??= []).push(k);
      }
    }
    // from quote to quote: everything else is the loop's
    const p = isQuote(at(text, k)) ? k : nextQuote(text, k);
    if (p < 0) break;
    if (isQuote(at(text, p + 1))) {
      lastDoubled = p;
      k = p + 2;
    } else {
      close = p + 1;
      break;
    }
  }
  if (m && path) {
    const v = close >= 0 ? close : -(lastDoubled + 2);
    for (const p of path) m.set(p, v);
  }
  const e = close >= 0 ? close : lastDoubled >= 0 ? lastDoubled + 1 : -1;
  return e >= 0 && lower(at(text, e)) === 0x63 ? e + 1 : e;
}

/** The next of the three quotes at or after `from`, or -1. */
function nextQuote(text: string, from: number): number {
  let best = -1;
  for (const quote of ['"', "“", "”"]) {
    const i = nextOccurrence(text, quote, from);
    if (i >= 0 && (best < 0 || i < best)) best = i;
  }
  return best;
}

/** `\$?["“”](?:["“”]{2}|[^"“”])*["“”]C?` (i flag) */
const string: Matcher = (text, from) => {
  const q = nextQuote(text, from);
  if (q < 0) return null;
  // the first quote decides: if no string starts at it, none starts at a later one either
  const end = stringEnd(text, q);
  if (end < 0) return null;
  const s = q > from && text.charCodeAt(q - 1) === 0x24 ? q - 1 : q;
  return { index: s, length: end - s };
};

/** `\d+` at `i`: the end (`i` itself without a digit). */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `(?:AM|PM)` at `i` (i flag): the end, or -1. */
function meridiemEnd(text: string, i: number): number {
  const c = lower(at(text, i));
  return (c === 0x61 || c === 0x70) && lower(at(text, i + 1)) === 0x6d ? i + 2 : -1;
}

/** `\d+:\d+(?::\d+)?(?:[ \t]*(?:AM|PM))?` matching all of `[i, j)`. */
function timeIs(text: string, i: number, j: number): boolean {
  let k = digitsEnd(text, i);
  if (k === i || at(text, k) !== 0x3a) return false;
  let e = digitsEnd(text, k + 1);
  if (e === k + 1) return false;
  if (at(text, e) === 0x3a) {
    const f = digitsEnd(text, e + 1);
    if (f > e + 1) e = f;
  }
  if (e === j) return true;
  k = meridiemEnd(text, blanksEnd(text, e));
  return k === j;
}

/** `\d+[ \t]*(?:AM|PM)` matching all of `[i, j)`. */
function hourIs(text: string, i: number, j: number): boolean {
  const k = digitsEnd(text, i);
  return k > i && meridiemEnd(text, blanksEnd(text, k)) === j;
}

/**
 * `\d+([/-])\d+\1\d+(?:[ \t]+(?:\d+[ \t]*(?:AM|PM)|<time>))?` matching all of `[i, j)`. Every
 * `\d+` is followed by a non-digit or the end, so it is taken whole.
 */
function dateIs(text: string, i: number, j: number): boolean {
  let k = digitsEnd(text, i);
  if (k === i) return false;
  const sep = at(text, k);
  if (sep !== 0x2f && sep !== 0x2d) return false;
  let e = digitsEnd(text, k + 1);
  if (e === k + 1 || at(text, e) !== sep) return false;
  k = digitsEnd(text, e + 1);
  if (k === e + 1) return false;
  if (k === j) return true;
  e = blanksEnd(text, k);
  if (e === k) return false;
  return hourIs(text, e, j) || timeIs(text, e, j);
}

/**
 * `#[ \t]*(?:<date>|<hour>|<time>)[ \t]*#` (i flag). Nothing between the `#`s can be a `#`, so a
 * date runs from a `#` to the next one, and the regex's backtracking only decides whether what
 * lies between them is a date: blanks, then one of the three forms (each starts with a digit and
 * ends with a digit or `M`), then blanks.
 */
const date: Matcher = (text, from) => {
  let s = text.indexOf("#", from);
  while (s >= 0) {
    // the next `#`, if only a date's characters come before it
    let e = s + 1;
    for (; e < text.length; e++) {
      const c = text.charCodeAt(e);
      if (c === HASH) break;
      const l = lower(c);
      if (
        !isDigit(c) &&
        !isBlank(c) &&
        c !== 0x3a &&
        c !== 0x2f &&
        c !== 0x2d &&
        l !== 0x61 &&
        l !== 0x70 &&
        l !== 0x6d
      )
        break;
    }
    if (e >= text.length) return null;
    if (text.charCodeAt(e) !== HASH) {
      s = text.indexOf("#", e + 1);
      continue;
    }
    const i = blanksEnd(text, s + 1);
    let j = e;
    while (j > i && isBlank(text.charCodeAt(j - 1))) j--;
    if (j > i && (dateIs(text, i, j) || hourIs(text, i, j) || timeIs(text, i, j)))
      return { index: s, length: e + 1 - s };
    s = e;
  }
  return null;
};

/** `[\dA-F]` (i flag) */
const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/** `(?:[FRD]|U?[ILS])?` at `i` (i flag): the end. */
function suffixEnd(text: string, i: number): number {
  const c = lower(at(text, i));
  if (c === 0x66 || c === 0x72 || c === 0x64) return i + 1;
  const isILS = (d: number) => d === 0x69 || d === 0x6c || d === 0x73;
  if (c === 0x75 && isILS(lower(at(text, i + 1)))) return i + 2;
  return isILS(c) ? i + 1 : i;
}

/** `(?:E[+-]?\d+)?` at `i` (i flag): the end. */
function exponentEnd(text: string, i: number): number {
  if (lower(at(text, i)) !== 0x65) return i;
  let k = i + 1;
  const c = at(text, k);
  if (c === 0x2b || c === 0x2d) k++;
  const e = digitsEnd(text, k);
  return e > k ? e : i;
}

/**
 * `(?:(?:\b\d+(?:\.\d+)?|\.\d+)(?:E[+-]?\d+)?|&[HO][\dA-F]+)(?:[FRD]|U?[ILS])?` (i flag). Every
 * part after the first is optional and nothing follows them, so each is taken where it can be.
 */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    let e = -1;
    if (c < 0x80 && WORD[c]) {
      // a word: only a digit at its start can start a number (`\b`), nothing inside it
      const start = isDigit(c) && (s === 0 || !isWordAt(text, s - 1));
      if (!start) {
        while (s + 1 < text.length && isWordAt(text, s + 1)) s++;
        continue;
      }
      e = digitsEnd(text, s);
      if (at(text, e) === 0x2e && isDigit(at(text, e + 1))) e = digitsEnd(text, e + 1);
      e = exponentEnd(text, e);
    } else if (c === 0x2e) {
      if (!isDigit(at(text, s + 1))) continue;
      e = exponentEnd(text, digitsEnd(text, s + 1));
    } else if (c === 0x26) {
      const t = lower(at(text, s + 1));
      if ((t !== 0x68 && t !== 0x6f) || !isHex(at(text, s + 2))) continue;
      e = s + 3;
      while (e < text.length && isHex(text.charCodeAt(e))) e++;
    } else continue;
    return { index: s, length: suffixEnd(text, e) - s };
  }
  return null;
};

/**
 * `\b(?:a|b|…)\b` (i flag) for words of letters only: at a word start, the whole `\w` run has to
 * be one of the words (in ASCII lower case; `\w` is ASCII, so is its case folding).
 */
function wordsI(list: readonly string[]): Matcher {
  // the words (lower case) by first letter and length
  const longest = Math.max(...list.map((w) => w.length));
  const byKey: Array<string[] | undefined> = [];
  for (const w of list)
    (byKey[w.toLowerCase().charCodeAt(0) * 32 + w.length] ??= []).push(w.toLowerCase());
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      if (!isWordAt(text, i)) continue;
      let e = i + 1;
      while (e < n && isWordAt(text, e)) e++;
      if (e - i <= longest && (i === 0 || !isWordAt(text, i - 1))) {
        const candidates = byKey[lower(text.charCodeAt(i)) * 32 + e - i];
        if (candidates) {
          for (const w of candidates) {
            if (startsWithI(text, w, i)) return { index: i, length: e - i };
          }
        }
      }
      i = e;
    }
    return null;
  };
}

const BOOLEANS = ["False", "Nothing", "True"];

// the keyword regex's alternatives, written out (every one is letters only)
const KEYWORDS = [
  "AddHandler",
  "AddressOf",
  "Alias",
  "And",
  "AndAlso",
  "As",
  "Boolean",
  "ByRef",
  "Byte",
  "ByVal",
  "Call",
  "Case",
  "Catch",
  "CBool",
  "CByte",
  "CChar",
  "CDate",
  "CDbl",
  "CDec",
  "CInt",
  "CLng",
  "CObj",
  "CSByte",
  "CShort",
  "CSng",
  "CStr",
  "CType",
  "CUInt",
  "CULng",
  "CUShort",
  "Char",
  "Class",
  "Const",
  "Continue",
  "Currency",
  "Date",
  "Decimal",
  "Declare",
  "Default",
  "Delegate",
  "Dim",
  "DirectCast",
  "Do",
  "Double",
  "Each",
  "Else",
  "ElseIf",
  "End",
  "EndIf",
  "Enum",
  "Erase",
  "Error",
  "Event",
  "Exit",
  "Finally",
  "For",
  "Friend",
  "Function",
  "Get",
  "GetType",
  "GetXMLNamespace",
  "Global",
  "GoSub",
  "GoTo",
  "Handles",
  "If",
  "Implements",
  "Imports",
  "In",
  "Inherits",
  "Integer",
  "Interface",
  "Is",
  "IsNot",
  "Let",
  "Lib",
  "Like",
  "Long",
  "Loop",
  "Me",
  "Mod",
  "Module",
  "MustInherit",
  "MustOverride",
  "MyBase",
  "MyClass",
  "Namespace",
  "Narrowing",
  "New",
  "Next",
  "Not",
  "NotInheritable",
  "NotOverridable",
  "Object",
  "Of",
  "On",
  "Operator",
  "Option",
  "Optional",
  "Or",
  "OrElse",
  "Out",
  "Overloads",
  "Overridable",
  "Overrides",
  "ParamArray",
  "Partial",
  "Private",
  "Property",
  "Protected",
  "Public",
  "RaiseEvent",
  "ReadOnly",
  "ReDim",
  "RemoveHandler",
  "Resume",
  "Return",
  "SByte",
  "Select",
  "Set",
  "Shadows",
  "Shared",
  "short",
  "Single",
  "Static",
  "Step",
  "Stop",
  "String",
  "Structure",
  "Sub",
  "SyncLock",
  "Then",
  "Throw",
  "To",
  "Try",
  "TryCast",
  "Type",
  "TypeOf",
  "UInteger",
  "ULong",
  "UShort",
  "Until",
  "Using",
  "Variant",
  "Wend",
  "When",
  "While",
  "Widening",
  "With",
  "WithEvents",
  "WriteOnly",
  "Xor",
];

const OPERATOR_TABLE = new Uint8Array(128);
for (const ch of "+-*/\\^<=>&#@$%!") OPERATOR_TABLE[ch.charCodeAt(0)] = 1;

/** `[+\-*\/\\^<=>&#@$%!]|\b_(?=[ \t]*[\r\n])` */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c < 0x80 && OPERATOR_TABLE[c]) return { index: s, length: 1 };
    if (c === UNDERSCORE && !isWord(at(text, s - 1))) {
      const k = blanksEnd(text, s + 1);
      const d = at(text, k);
      if (d === CR || d === LF) return { index: s, length: 1 };
    }
  }
  return null;
};

export const visualBasic: Grammar = {
  comment: { match: comment, inside: { keyword: { match: commentKeyword } } },
  directive: { match: directive, alias: "property", greedy: true },
  string: { match: string, greedy: true },
  date: { match: date, alias: "number" },
  number: { match: number },
  boolean: { match: wordsI(BOOLEANS) },
  keyword: { match: wordsI(KEYWORDS) },
  operator: { match: operator },
  punctuation: { match: oneOf("{}().,:?") },
};

export const definition: LanguageDefinition = { prism: "visual-basic", grammar: visualBasic };
