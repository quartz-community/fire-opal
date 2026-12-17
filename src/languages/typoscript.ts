// TypoScript as Obsidian has it: prism-typoscript.js (`tsconfig` is an alias). Token types in
// Obsidian's order; no other component changes the grammar.
import { isDigit, isLineTerminator, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { literal, oneOf, words } from "../core/match";
import { memo, memoized, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** prism-typoscript.js's `keywords`, in the regex's order. */
export const KEYWORDS = [
  "ACT",
  "ACTIFSUB",
  "CARRAY",
  "CASE",
  "CLEARGIF",
  "COA",
  "COA_INT",
  "CONSTANTS",
  "CONTENT",
  "CUR",
  "EDITPANEL",
  "EFFECT",
  "EXT",
  "FILE",
  "FLUIDTEMPLATE",
  "FORM",
  "FRAME",
  "FRAMESET",
  "GIFBUILDER",
  "GMENU",
  "GMENU_FOLDOUT",
  "GMENU_LAYERS",
  "GP",
  "HMENU",
  "HRULER",
  "HTML",
  "IENV",
  "IFSUB",
  "IMAGE",
  "IMGMENU",
  "IMGMENUITEM",
  "IMGTEXT",
  "IMG_RESOURCE",
  "INCLUDE_TYPOSCRIPT",
  "JSMENU",
  "JSMENUITEM",
  "LLL",
  "LOAD_REGISTER",
  "NO",
  "PAGE",
  "RECORDS",
  "RESTORE_REGISTER",
  "TEMPLATE",
  "TEXT",
  "TMENU",
  "TMENUITEM",
  "TMENU_LAYERS",
  "USER",
  "USER_INT",
  "_GIFBUILDER",
  "global",
  "globalString",
  "globalVar",
];

/** `\b(?:ACT|…|globalVar)\b` */
const keyword: Matcher = words(KEYWORDS);

/** `(^|[^\\])\/\*[\s\S]*?(?:\*\/|$)` (not greedy): a block comment, closed or to the end. */
const blockComment: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "/*", from); q >= 0; q = nextOccurrence(text, "/*", q + 1)) {
    // the lookbehind character is at `from` or later, and no backslash
    if (q === 0 ? from !== 0 : q - 1 < from || text.charCodeAt(q - 1) === 0x5c) continue;
    const close = nextBlockClose(text, q + 2);
    return { index: q, length: (close < 0 ? text.length : close + 2) - q };
  }
  return null;
};

const isSpaceOrTab = (c: number) => c === 0x20 || c === 0x09;

/**
 * Where the match of `(^|[^\\:= \t]|(?:^|[^= \t])[ \t]+)\/\/` with its `//` at `q` starts, or -1:
 * at the start of the text, at the character before (not `\`, `:`, `=`, a space or a tab), or,
 * after spaces and tabs, at the character before them (not `=`) or the start of the text.
 */
function lineCommentStart(text: string, q: number): number {
  if (q === 0) return 0;
  const c = text.charCodeAt(q - 1);
  if (isSpaceOrTab(c)) {
    let r = q - 1;
    while (r > 0 && isSpaceOrTab(text.charCodeAt(r - 1))) r--;
    if (r === 0) return 0;
    return text.charCodeAt(r - 1) === 0x3d ? -1 : r - 1;
  }
  return c === 0x5c || c === 0x3a || c === 0x3d ? -1 : q - 1;
}

/**
 * The first `//` at `p` or later whose lookbehind holds (wherever the search started): doesn't
 * depend on where the scan started, so remembered by position on the whole text.
 */
function nextLineComment(text: string, p: number): number {
  return memoized(memo(text, "typoscript-line-comment"), p, (k) => {
    const q = nextOccurrence(text, "//", k);
    if (q < 0) return { done: -1 };
    return lineCommentStart(text, q) >= 0 ? { done: q } : q + 1;
  });
}

/** `(^|[^\\:= \t]|(?:^|[^= \t])[ \t]+)\/\/.*` (greedy) */
const lineComment: Matcher = (text, from) => {
  let q = nextLineComment(text, from);
  if (q < 0) return null;
  // its lookbehind starts before `from` (spaces before it, from the start of the text or
  // inside the run): the next one's starts after this `//`'s first slash
  if (lineCommentStart(text, q) < from) {
    q = nextLineComment(text, q + 1);
    if (q < 0) return null;
  }
  return { index: q, length: nextLineEnd(text, q + 2) - q };
};

/** The first `#` at `p` or later not after a quote (remembered by position, as above). */
function nextHashComment(text: string, p: number): number {
  return memoized(memo(text, "typoscript-hash-comment"), p, (k) => {
    const q = nextOccurrence(text, "#", k);
    if (q < 0) return { done: -1 };
    const c = q === 0 ? -1 : text.charCodeAt(q - 1);
    return c === 0x22 || c === 0x27 ? q + 1 : { done: q };
  });
}

/** `(^|[^"'])#.*` (greedy) */
const hashComment: Matcher = (text, from) => {
  let q = nextHashComment(text, from);
  // `#` at `from`: its lookbehind character is before `from` (or it is the start)
  if (q >= 0 && q === from && q > 0) q = nextHashComment(text, q + 1);
  if (q < 0) return null;
  return { index: q, length: nextLineEnd(text, q + 1) - q };
};

/** The end of `"[^"\r\n]*"` or `'[^'\r\n]*'` at `i` (its quote), or -1. */
function lineStringEnd(text: string, i: number): number {
  const q = text[i];
  if (q !== '"' && q !== "'") return -1;
  const close = nextOccurrence(text, q, i + 1);
  if (close < 0) return -1;
  for (const b of ["\n", "\r"]) {
    const at = nextOccurrence(text, b, i + 1);
    if (at >= 0 && at < close) return -1;
  }
  return close + 1;
}

/** `"[^"\r\n]*"|'[^'\r\n]*'`: the first quote whose string closes on its line. */
const lineString: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c !== 0x22 && c !== 0x27) continue;
    const end = lineStringEnd(text, s);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

const INCLUDE = "<INCLUDE_TYPOSCRIPT:";

/** `<INCLUDE_TYPOSCRIPT:\s*source\s*=\s*(?:"[^"\r\n]*"|'[^'\r\n]*')\s*>` */
const includeOld: Matcher = (text, from) => {
  for (
    let q = nextOccurrence(text, INCLUDE, from);
    q >= 0;
    q = nextOccurrence(text, INCLUDE, q + 1)
  ) {
    let k = skipSpace(text, q + INCLUDE.length);
    if (!text.startsWith("source", k)) continue;
    k = skipSpace(text, k + 6);
    if (text.charCodeAt(k) !== 0x3d) continue;
    k = lineStringEnd(text, skipSpace(text, k + 1));
    if (k < 0) continue;
    k = skipSpace(text, k);
    if (text.charCodeAt(k) === 0x3e) return { index: q, length: k + 1 - q };
  }
  return null;
};

/** `@import\s*(?:"[^"\r\n]*"|'[^'\r\n]*')` */
const importNew: Matcher = (text, from) => {
  for (
    let q = nextOccurrence(text, "@import", from);
    q >= 0;
    q = nextOccurrence(text, "@import", q + 1)
  ) {
    const end = lineStringEnd(text, skipSpace(text, q + 7));
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/**
 * `^([^=]*=[< ]?)(?:(?!\]\n).)*` (not greedy, no `m`): from the fragment's first `=` (and a `<`
 * or space after it) to the end of the line, or to a `]` before a `\n`. Possibly empty.
 */
const assignment: Matcher = (text, from) => {
  if (from !== 0) return null;
  const eq = nextOccurrence(text, "=", 0);
  if (eq < 0) return null;
  let p = eq + 1;
  if (p < text.length && (text.charCodeAt(p) === 0x3c || text.charCodeAt(p) === 0x20)) p++;
  let e = nextLineEnd(text, p);
  if (e > p && text.charCodeAt(e - 1) === 0x5d && text.charCodeAt(e) === 0x0a) e--;
  return { index: p, length: e - p };
};

/** `\{\$.*\}`: from `{$` to the line's last `}` after it. */
const constant: Matcher = (text, from) => {
  for (let q = text.indexOf("{$", from); q >= 0;) {
    let e = q + 2;
    while (e < text.length && !isLineTerminator(text.charCodeAt(e))) e++;
    for (let k = e - 1; k >= q + 2; k--) {
      if (text.charCodeAt(k) === 0x7d) return { index: q, length: k + 1 - q };
    }
    q = text.indexOf("{$", e);
  }
  return null;
};

/** `^\d+$` (no `m`): the whole text, digits only. */
const wholeNumber: Matcher = (text, from) => {
  if (from !== 0 || text.length === 0) return null;
  for (let i = 0; i < text.length; i++) if (!isDigit(text.charCodeAt(i))) return null;
  return { index: 0, length: text.length };
};

/** `\b\d+\s*[.{=]` */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isDigit(text.charCodeAt(s))) continue;
    let e = s + 1;
    while (e < n && isDigit(text.charCodeAt(e))) e++;
    // `\b`: a digit is a word character, so no word character before it
    if (s === 0 || !isWord(text.charCodeAt(s - 1))) {
      const k = skipSpace(text, e);
      const c = text.charCodeAt(k);
      if (c === 0x2e || c === 0x7b || c === 0x3d) return { index: s, length: k + 1 - s };
    }
    // no `\b` inside the digits
    s = e - 1;
  }
  return null;
};

const isTagChar = (c: number) => c === 0x2d || c === 0x5c || isWord(c);

/** `\.?[-\w\\]+\.?` */
const tag: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    let b = s;
    if (c === 0x2e) {
      // `\.?` gives the dot back when no name follows it, and the name can't start with one
      if (s + 1 < n && isTagChar(text.charCodeAt(s + 1))) b = s + 1;
      else continue;
    } else if (!isTagChar(c)) continue;
    let e = b + 1;
    while (e < n && isTagChar(text.charCodeAt(e))) e++;
    if (e < n && text.charCodeAt(e) === 0x2e) e++;
    return { index: s, length: e - s };
  }
  return null;
};

/** `[<>]=?|[!=]=?=?|--?|\+\+?|&&?|\|\|?|[?*\/~^%]` at `s`: the length, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = s + 1 < text.length ? text.charCodeAt(s + 1) : -1;
  switch (c) {
    case 0x3c: // <
    case 0x3e: // >
      return n === 0x3d ? 2 : 1;
    case 0x21: // !
    case 0x3d: // =
      if (n !== 0x3d) return 1;
      return s + 2 < text.length && text.charCodeAt(s + 2) === 0x3d ? 3 : 2;
    case 0x2d: // -
    case 0x2b: // +
    case 0x26: // &
    case 0x7c: // |
      return n === c ? 2 : 1;
    case 0x3f: // ?
    case 0x2a: // *
    case 0x2f: // /
    case 0x7e: // ~
    case 0x5e: // ^
    case 0x25: // %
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

export const typoscript: Grammar = {
  comment: [
    { match: blockComment },
    { match: lineComment, greedy: true },
    { match: hashComment, greedy: true },
  ],
  function: [
    {
      match: includeOld,
      inside: {
        string: { match: lineString, inside: { keyword: { match: keyword } } },
        keyword: { match: literal("INCLUDE_TYPOSCRIPT") },
      },
    },
    { match: importNew, inside: { string: { match: lineString } } },
  ],
  string: {
    match: assignment,
    inside: {
      function: { match: constant },
      keyword: { match: keyword },
      number: { match: wholeNumber },
      punctuation: { match: oneOf(",|:") },
    },
  },
  keyword: { match: keyword },
  number: { match: number, inside: { operator: { match: oneOf(".{=") } } },
  tag: { match: tag, inside: { punctuation: { match: literal(".") } } },
  punctuation: { match: oneOf("{}[];(),.:|") },
  operator: { match: operator },
};

export const definition: LanguageDefinition = { prism: "typoscript", grammar: typoscript };
