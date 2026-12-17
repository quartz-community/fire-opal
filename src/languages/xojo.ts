// Xojo as Obsidian has it: prism-xojo.js (no other component changes it, no hook). Token types
// in Obsidian's order.
import { at, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import { lower, number as basicNumber, startsWithI } from "./basic";
import type { LanguageDefinition } from "./definition";

/** The end of `.+` at `i`: at least one character of the line, or -1. */
function restOfLine(text: string, i: number): number {
  return i < text.length && !isLineTerminator(text.charCodeAt(i)) ? nextLineEnd(text, i) : -1;
}

/** The end of `(?:'|\/\/|Rem\b).+` (i flag) at `s`, or -1. */
function commentEnd(text: string, s: number): number {
  const c = text.charCodeAt(s);
  if (c === 0x27) return restOfLine(text, s + 1);
  if (c === 0x2f) return at(text, s + 1) === 0x2f ? restOfLine(text, s + 2) : -1;
  if (startsWithI(text, "rem", s) && !isWord(at(text, s + 3))) return restOfLine(text, s + 3);
  return -1;
}

/** Positions a comment search covers in one step: steps end at multiples of this. */
const CHUNK = 32;

/**
 * `(?:'|\/\/|Rem\b).+` (i flag, greedy): a `'`, `//` or `REM` (no `\b` before it, one after),
 * then at least one character of the line. No lookbehind or anchor, so the first comment at or
 * after a position doesn't depend on where the search began: remembered per chunk boundary
 * (`memoized` records positions after its first 64 steps), so the searches Prism's rematches
 * start again don't each run to the next comment or the end. Chunks, not candidates: a text of
 * `r`s that start no `REM` would otherwise record every position.
 */
const comment: Matcher = (text, from) => {
  const n = text.length;
  const s = memoized(memo(text, "xojo-comment"), from, (k) => {
    const end = Math.min((k | (CHUNK - 1)) + 1, n);
    for (let i = k; i < end; i++) {
      const c = text.charCodeAt(i);
      if ((c === 0x27 || c === 0x2f || c === 0x72 || c === 0x52) && commentEnd(text, i) >= 0)
        return { done: i };
    }
    return end >= n ? { done: -1 } : end;
  });
  return s < 0 ? null : { index: s, length: commentEnd(text, s) - s };
};

/**
 * The end of `"(?:""|[^"])*"` at the quote `i`, or -1. The loop takes doubled quotes and any
 * other character; at the end of the text without a single closing quote, the regex gives
 * iterations back down to the last doubled quote and closes on its first half (none: no match).
 *
 * Not memoized: a failed scan passes no quote (there is none after it), and a match closing on a
 * doubled quote's first half leaves only a rest without quotes (docs/languages/xojo.md, "Growth").
 */
function stringEnd(text: string, i: number): number {
  const n = text.length;
  let lastDoubled = -1;
  for (let k = text.indexOf('"', i + 1); k >= 0; k = text.indexOf('"', k + 2)) {
    if (k + 1 < n && text.charCodeAt(k + 1) === 0x22) lastDoubled = k;
    else return k + 1;
  }
  return lastDoubled >= 0 ? lastDoubled + 1 : -1;
}

/** `"(?:""|[^"])*"` (greedy) */
const string: Matcher = (text, from) => {
  const q = nextOccurrence(text, '"', from);
  if (q < 0) return null;
  const end = stringEnd(text, q);
  // no match from the first quote: there is no quote after it, so none from a later one either
  return end < 0 ? null : { index: q, length: end - q };
};

/** `[a-z\d]` (i flag): ASCII letters and digits. */
const isAlnum = (c: number) => (c >= 0x30 && c <= 0x39) || (lower(c) >= 0x61 && lower(c) <= 0x7a);

/** `&[bchou][a-z\d]+` (i flag) */
const radixNumber: Matcher = (text, from) => {
  for (let s = text.indexOf("&", from); s >= 0; s = text.indexOf("&", s + 1)) {
    const c = lower(at(text, s + 1));
    if (c !== 0x62 && c !== 0x63 && c !== 0x68 && c !== 0x6f && c !== 0x75) continue;
    let e = s + 2;
    while (e < text.length && isAlnum(text.charCodeAt(e))) e++;
    if (e > s + 2) return { index: s, length: e - s };
  }
  return null;
};

/** `#(?:Else|ElseIf|Endif|If|Pragma)\b` (i flag), alternatives in the regex's order. */
const directive: Matcher = (text, from) => {
  for (let s = text.indexOf("#", from); s >= 0; s = text.indexOf("#", s + 1)) {
    for (const w of ["else", "elseif", "endif", "if", "pragma"]) {
      if (startsWithI(text, w, s + 1) && !isWord(at(text, s + 1 + w.length)))
        return { index: s, length: w.length + 1 };
    }
  }
  return null;
};

/**
 * `\b(?:A|B|…)\b` (i flag) for alternatives made of word characters only: at a word's start,
 * the alternative that matches is the whole word (a shorter one is followed by a word
 * character), so a word is a match when it is in `set` (lower case, ASCII folding only).
 */
/**
 * `\b(?:A|B|…)\b` (i flag) for alternatives made of word characters only, at a word's start `s`:
 * the alternative that matches is the whole word (a shorter one is followed by a word
 * character), so a word is a match when it is one of `list` (lower case, ASCII folding only).
 * `e` is the end of the word (its run of word characters).
 */
function wholeWords(list: Iterable<string>): (text: string, s: number, e: number) => boolean {
  // by first letter and length
  const byFirst: Array<Array<string[] | undefined> | undefined> = [];
  for (const w of list) ((byFirst[w.charCodeAt(0)] ??= [])[w.length] ??= []).push(w);
  return (text, s, e) => {
    const candidates = byFirst[lower(text.charCodeAt(s))]?.[e - s];
    if (candidates) for (const w of candidates) if (startsWithI(text, w, s)) return true;
    return false;
  };
}

/** `\w` for ASCII (a table: the word matchers test every character). */
const WORD = new Uint8Array(128);
for (let c = 0; c < 128; c++) WORD[c] = isWord(c) ? 1 : 0;
const word = (c: number) => c < 128 && WORD[c] === 1;

/** The end of the run of word characters at `s`. */
function wordEnd(text: string, s: number, n: number): number {
  let e = s + 1;
  while (e < n && word(text.charCodeAt(e))) e++;
  return e;
}

/** The keyword regex's alternatives (lower case), optional groups spelled out. */
const KEYWORDS = [
  "addhandler",
  "app",
  "array",
  "as",
  "assigns",
  "auto",
  "boolean",
  "break",
  "byref",
  "byval",
  "byte",
  "call",
  "case",
  "catch",
  "cfstringref",
  "cgfloat",
  "class",
  "color",
  "const",
  "continue",
  "cstring",
  "currency",
  "currentmethodname",
  "declare",
  "delegate",
  "dim",
  "do",
  "double",
  "downto",
  "each",
  "else",
  "elseif",
  "end",
  "enumeration",
  "event",
  "exception",
  "exit",
  "extends",
  "false",
  "finally",
  "for",
  "function",
  "get",
  "gettypeinfo",
  "global",
  "goto",
  "if",
  "implements",
  "in",
  "inherits",
  "int",
  "int8",
  "int16",
  "int32",
  "int64",
  "integer",
  "interface",
  "lib",
  "loop",
  "me",
  "module",
  "next",
  "nil",
  "object",
  "optional",
  "ostype",
  "paramarray",
  "private",
  "property",
  "protected",
  "pstring",
  "ptr",
  "raise",
  "raiseevent",
  "redim",
  "removehandler",
  "return",
  "select",
  "selector",
  "self",
  "set",
  "shared",
  "short",
  "single",
  "soft",
  "static",
  "step",
  "string",
  "sub",
  "super",
  "text",
  "then",
  "to",
  "true",
  "try",
  "ubound",
  "uint",
  "uint8",
  "uint16",
  "uint32",
  "uint64",
  "uinteger",
  "until",
  "using",
  "var",
  "variant",
  "wend",
  "while",
  "windowptr",
  "wstring",
];

const keywordAt = wholeWords(KEYWORDS);

/** `\b(?:KEYWORDS)\b` (i flag) */
const keyword: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!word(text.charCodeAt(s))) continue;
    const e = wordEnd(text, s, n);
    // a word: only its start can be a boundary (`from` may be inside one)
    if ((s === 0 || !word(text.charCodeAt(s - 1))) && keywordAt(text, s, e))
      return { index: s, length: e - s };
    s = e; // the character at `e` is no word character
  }
  return null;
};

const operatorWordAt = wholeWords([
  "addressof",
  "and",
  "ctype",
  "isa",
  "is",
  "mod",
  "new",
  "not",
  "or",
  "weakaddressof",
  "xor",
]);

/** `<[=>]?|>=?|[+\-*\/\\^=]|\b(?:AddressOf|And|Ctype|IsA?|Mod|New|Not|Or|WeakAddressOf|Xor)\b` (i flag) */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x3c) {
      const d = at(text, s + 1);
      return { index: s, length: d === 0x3d || d === 0x3e ? 2 : 1 };
    }
    if (c === 0x3e) return { index: s, length: at(text, s + 1) === 0x3d ? 2 : 1 };
    if (
      c === 0x2b ||
      c === 0x2d ||
      c === 0x2a ||
      c === 0x2f ||
      c === 0x5c ||
      c === 0x5e ||
      c === 0x3d
    )
      return { index: s, length: 1 };
    if (!word(c)) continue;
    const e = wordEnd(text, s, n);
    // a word: only its start can be a boundary (`from` may be inside one)
    if ((s === 0 || !word(text.charCodeAt(s - 1))) && operatorWordAt(text, s, e))
      return { index: s, length: e - s };
    s = e - 1; // past the word: the next iteration is the character after it
  }
  return null;
};

export const xojo: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true },
  number: [{ match: basicNumber }, { match: radixNumber }],
  directive: { match: directive, alias: "property" },
  keyword: { match: keyword },
  operator: { match: operator },
  punctuation: { match: oneOf(".,;:()") },
};

export const definition: LanguageDefinition = { prism: "xojo", grammar: xojo };
