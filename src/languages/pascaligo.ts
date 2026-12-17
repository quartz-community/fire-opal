// PascaLIGO as Obsidian has it: prism-pascaligo.js. Token types in Obsidian's order. The `i`
// flag is used without `u`: case folds only ASCII letters onto each other. The class names'
// inner grammar holds the very patterns of the top level (comment, keyword, builtin, operator,
// punctuation), as in Prism.
import { at, isDigit, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** An ASCII letter in lower case, anything else as it is. */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** `\w` by code unit (0 past ASCII). */
const WORD = new Uint8Array(65536);
for (let c = 0; c < 128; c++) WORD[c] = isWord(c) ? 1 : 0;

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

/** The end of the `\w*` that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && WORD[text.charCodeAt(i)]) i++;
  return i;
}

/** The end of the `\s*` that starts at `i`. */
function spaceEnd(text: string, i: number): number {
  while (i < text.length && isSpace(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `\(\*[\s\S]+?\*\)|\/\/.*`: the leftmost of the first `(*` that has a close (at least one
 * character after the opener: `(*)` doesn't close itself) and the first `//`. If the first `(*`
 * has no close, no later one has.
 */
const comment: Matcher = (text, from) => {
  let best: Match | null = null;
  const paren = nextOccurrence(text, "(*", from);
  if (paren >= 0) {
    const close = nextOccurrence(text, "*)", paren + 3);
    if (close >= 0) best = { index: paren, length: close + 2 - paren };
  }
  const line = nextOccurrence(text, "//", from);
  if (line >= 0 && (!best || line < best.index))
    best = { index: line, length: nextLineEnd(text, line + 2) - line };
  return best;
};

/**
 * `Q(?:\\[\s\S]|(?!Q)[^\\])*Q` from after the opener `Q` at `k`: the end, or -1. A backslash
 * takes the next character whatever it is (a line break too), so the body runs to the first
 * quote that isn't escaped; a backslash at the end, or the end, is no match (giving loop
 * iterations back only ends on a character that isn't a quote). Doesn't depend on the opener:
 * memoized, one memo per quote.
 */
function quotedEnd(text: string, k: number, q: number): number {
  return memoized(memo(text, `pascaligo-string-${q}`), k, (p) => {
    if (p >= text.length) return { done: -1 };
    const c = text.charCodeAt(p);
    if (c === 0x5c) return p + 1 >= text.length ? { done: -1 } : p + 2;
    if (c === q) return { done: p + 1 };
    return p + 1;
  });
}

/**
 * The first `^` at `k` or later that a letter follows (`\^[a-z]`, i flag), or -1: memoized. The
 * last answer is kept too (keys -1 and -2 of the memo: where it was asked from, the result), and
 * holds for any later start up to that result: the string search asks from ever later positions,
 * and without it each ask walked up to `MEMO_AFTER` unrecorded carets (`^"` repeated).
 */
function caretLetter(text: string, k: number): number {
  const handle = memo(text, "pascaligo-caret");
  const m = handle();
  if (m) {
    const asked = m.get(-1);
    if (asked !== undefined && asked <= k) {
      const known = m.get(-2)!;
      if (known < 0 || known >= k) return known;
    }
  }
  const result = memoized(handle, k, (p) => {
    const s = nextOccurrence(text, "^", p);
    if (s < 0) return { done: -1 };
    const n = lower(at(text, s + 1));
    return n >= 0x61 && n <= 0x7a ? { done: s } : s + 1;
  });
  if (m) {
    m.set(-1, k);
    m.set(-2, result);
  }
  return result;
}

const QUOTES = [0x22, 0x27, 0x60];

/**
 * `(["'`])(?:\\[\s\S]|(?!\1)[^\\])*\1|\^[a-z]` (i flag): per quote, its first opener decides (a
 * later one inside an unclosed string is escaped, and the scan from it is the same); the
 * leftmost of those and the first `^` before a letter.
 */
const string: Matcher = (text, from) => {
  let best = -1;
  let end = -1;
  for (const q of QUOTES) {
    const s = nextOccurrence(text, String.fromCharCode(q), from);
    if (s < 0 || (best >= 0 && s > best)) continue;
    const e = quotedEnd(text, s + 1, q);
    if (e >= 0) {
      best = s;
      end = e;
    }
  }
  const caret = caretLetter(text, from);
  if (caret >= 0 && (best < 0 || caret < best)) {
    best = caret;
    end = caret + 2;
  }
  return best < 0 ? null : { index: best, length: end - best };
};

/**
 * `\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)` at the `(` at `i` (`depth` 1, 2 or 3 levels from
 * the outside): the end, or -1. Balanced parentheses three levels deep; nothing in a loop can be
 * given back to end on a `)`, so the first way through is the only one.
 */
function bracesEnd(text: string, i: number, depth = 1): number {
  for (let k = i + 1; k < text.length;) {
    const c = text.charCodeAt(k);
    if (c === 0x29) return k + 1;
    if (c === 0x28) {
      if (depth === 3) return -1;
      k = bracesEnd(text, k, depth + 1);
      if (k < 0) return -1;
    } else k++;
  }
  return -1;
}

/**
 * The type `(?:\b\w+(?:BRACES)?|BRACES)` at `i`: the end, or -1. The word is taken whole (the
 * `\b` before it is the caller's), and the parentheses right after it if they balance.
 */
function typeEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c === 0x28) return bracesEnd(text, i);
  if (c < 0 || !WORD[c]) return -1;
  const e = wordEnd(text, i);
  if (at(text, e) === 0x28) {
    const b = bracesEnd(text, e);
    if (b >= 0) return b;
  }
  return e;
}

/** `\btype\s+\w+\s+is\s+` (i flag) at `s` (a `t`): where the type starts, or -1. */
function typeIsEnd(text: string, s: number): number {
  if (!startsWithI(text, "type", s)) return -1;
  let k = spaceEnd(text, s + 4);
  if (k === s + 4) return -1;
  const name = wordEnd(text, k);
  if (name === k) return -1;
  k = spaceEnd(text, name);
  if (k === name || !startsWithI(text, "is", k)) return -1;
  const t = spaceEnd(text, k + 2);
  return t === k + 2 ? -1 : t;
}

/** `(\btype\s+\w+\s+is\s+)TYPE` (i flag, lookbehind) */
const typeDeclared: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!WORD[c]) continue;
    if (lower(c) === 0x74 && (s === 0 || !WORD[text.charCodeAt(s - 1)])) {
      const t = typeIsEnd(text, s);
      if (t >= 0) {
        // after the spaces: a word (a `\b` there) or a parenthesis
        const e = typeEnd(text, t);
        if (e >= 0) return { index: t, length: e - t };
      }
    }
    s = wordEnd(text, s) - 1;
  }
  return null;
};

/** `(?=\s+is\b)` (i flag) at `i`. */
function isFollows(text: string, i: number): boolean {
  const k = spaceEnd(text, i);
  return k > i && startsWithI(text, "is", k) && !WORD[at(text, k + 2) & 0xffff];
}

/**
 * `TYPE(?=\s+is\b)` (i flag): a word at its start (with the parentheses after it, if they
 * balance; giving them back leaves a `(` where the lookahead needs a space) or parentheses.
 */
const typeBeforeIs: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x28) {
      const e = bracesEnd(text, s);
      if (e >= 0 && isFollows(text, e)) return { index: s, length: e - s };
      continue;
    }
    if (!WORD[c]) continue;
    if (s === 0 || !WORD[text.charCodeAt(s - 1)]) {
      const e = typeEnd(text, s);
      if (isFollows(text, e)) return { index: s, length: e - s };
    }
    s = wordEnd(text, s) - 1;
  }
  return null;
};

/** `(:\s*)TYPE` (lookbehind) */
const typeAfterColon: Matcher = (text, from) => {
  for (let s = text.indexOf(":", from); s >= 0; s = text.indexOf(":", s + 1)) {
    const t = spaceEnd(text, s + 1);
    const e = typeEnd(text, t);
    if (e >= 0) return { index: t, length: e - t };
  }
  return null;
};

/**
 * `(^|[^&])\b(?:words)\b` (i flag, lookbehind): a whole word in `list`, at the start of the text
 * or after a character other than `&` (at `from` or later).
 */
function wordsAfter(list: readonly string[]): Matcher {
  const byFirst: Array<string[] | undefined> = [];
  for (const w of list) (byFirst[w.charCodeAt(0)] ??= []).push(w);
  const same = (text: string, s: number, w: string) => {
    for (let k = 1; k < w.length; k++) {
      if (lower(text.charCodeAt(s + k)) !== w.charCodeAt(k)) return false;
    }
    return true;
  };
  return (text, from) => {
    const n = text.length;
    let i = from;
    // a word that starts at `from` (or before) has its lookbehind character before `from`
    if (from > 0) while (i < n && WORD[text.charCodeAt(i)]) i++;
    for (; i < n; i++) {
      const c = text.charCodeAt(i);
      if (!WORD[c]) continue;
      const s = i;
      for (i++; i < n && WORD[text.charCodeAt(i)];) i++;
      const candidates = byFirst[lower(c)];
      if (!candidates || (s > 0 && text.charCodeAt(s - 1) === 0x26)) continue;
      for (const w of candidates) {
        if (w.length === i - s && same(text, s, w)) return { index: s, length: i - s };
      }
    }
    return null;
  };
}

const KEYWORDS = [
  "begin",
  "block",
  "case",
  "const",
  "else",
  "end",
  "fail",
  "for",
  "from",
  "function",
  "if",
  "is",
  "nil",
  "of",
  "remove",
  "return",
  "skip",
  "then",
  "type",
  "var",
  "while",
  "with",
];
const BUILTINS = ["bool", "int", "list", "map", "nat", "record", "string", "unit"];

/** `\b\w+(?=\s*\()` */
const fn: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!WORD[text.charCodeAt(s)]) continue;
    const e = wordEnd(text, s);
    if ((s === 0 || !WORD[text.charCodeAt(s - 1)]) && at(text, spaceEnd(text, e)) === 0x28)
      return { index: s, length: e - s };
    s = e - 1;
  }
  return null;
};

/** `[a-f\d]` (i flag) */
const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);
const isOctal = (c: number) => c >= 0x30 && c <= 0x37;
const isBinary = (c: number) => c === 0x30 || c === 0x31;

/** `%[01]+|&[0-7]+|\$[a-f\d]+` (i flag) */
const radixNumber: Matcher = (text, from) => {
  for (let s = from; s + 1 < text.length; s++) {
    const c = text.charCodeAt(s);
    const ok = c === 0x25 ? isBinary : c === 0x26 ? isOctal : c === 0x24 ? isHex : undefined;
    if (!ok || !ok(text.charCodeAt(s + 1))) continue;
    let e = s + 2;
    while (e < text.length && ok(text.charCodeAt(e))) e++;
    return { index: s, length: e - s };
  }
  return null;
};

/** `\d+` at `i`: the end. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `\b\d+(?:\.\d+)?(?:e[+-]?\d+)?(?:mtz|n)?` (i flag) */
const decimal: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isDigit(text.charCodeAt(s)) || (s > 0 && WORD[text.charCodeAt(s - 1)])) continue;
    let e = digitsEnd(text, s);
    if (at(text, e) === 0x2e && isDigit(at(text, e + 1))) e = digitsEnd(text, e + 1);
    if (lower(at(text, e)) === 0x65) {
      let k = e + 1;
      const sign = at(text, k);
      if (sign === 0x2b || sign === 0x2d) k++;
      if (isDigit(at(text, k))) e = digitsEnd(text, k);
    }
    if (startsWithI(text, "mtz", e)) e += 3;
    else if (lower(at(text, e)) === 0x6e) e++;
    return { index: s, length: e - s };
  }
  return null;
};

/**
 * `->|=\/=|\.\.|\*\*|:=|<[<=>]?|>[>=]?|[+\-*\/]=?|[@^=|]|\b(?:and|mod|or)\b` at `s`: the length,
 * or 0. The words are in lower case only (no i flag).
 */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  switch (c) {
    case 0x2d: // -
      return n === 0x3e || n === 0x3d ? 2 : 1;
    case 0x3d: // =
      return n === 0x2f && at(text, s + 2) === 0x3d ? 3 : 1;
    case 0x2e: // .
      return n === 0x2e ? 2 : 0;
    case 0x2a: // *
      return n === 0x2a || n === 0x3d ? 2 : 1;
    case 0x3a: // :
      return n === 0x3d ? 2 : 0;
    case 0x3c: // <
      return n === 0x3c || n === 0x3d || n === 0x3e ? 2 : 1;
    case 0x3e: // >
      return n === 0x3e || n === 0x3d ? 2 : 1;
    case 0x2b: // +
    case 0x2f: // /
      return n === 0x3d ? 2 : 1;
    case 0x40: // @
    case 0x5e: // ^
    case 0x7c: // |
      return 1;
  }
  if ((c === 0x61 || c === 0x6d || c === 0x6f) && (s === 0 || !WORD[text.charCodeAt(s - 1)])) {
    for (const w of ["and", "mod", "or"]) {
      if (text.startsWith(w, s) && !WORD[at(text, s + w.length) & 0xffff]) return w.length;
    }
  }
  return 0;
}

const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const length = operatorLength(text, s);
    if (length) return { index: s, length };
  }
  return null;
};

/** `\(\.|\.\)|[()\[\]:;,.{}]` */
const punctuation: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    switch (text.charCodeAt(s)) {
      case 0x28: // (
        return { index: s, length: at(text, s + 1) === 0x2e ? 2 : 1 };
      case 0x2e: // .
        return { index: s, length: at(text, s + 1) === 0x29 ? 2 : 1 };
      case 0x29:
      case 0x5b:
      case 0x5d:
      case 0x3a:
      case 0x3b:
      case 0x2c:
      case 0x7b:
      case 0x7d:
        return { index: s, length: 1 };
    }
  }
  return null;
};

const commentPattern: Pattern = { match: comment };
const keywordPattern: Pattern = { match: wordsAfter(KEYWORDS) };
const builtinPattern: Pattern = { match: wordsAfter(BUILTINS) };
const operatorPattern: Pattern = { match: operator };
const punctuationPattern: Pattern = { match: punctuation };

/** The class names' grammar: the top level's own patterns. */
const classNameInside: Grammar = {
  comment: commentPattern,
  keyword: keywordPattern,
  builtin: builtinPattern,
  operator: operatorPattern,
  punctuation: punctuationPattern,
};

export const pascaligo: Grammar = {
  comment: commentPattern,
  string: { match: string, greedy: true },
  "class-name": [
    { match: typeDeclared, inside: classNameInside },
    { match: typeBeforeIs, inside: classNameInside },
    { match: typeAfterColon, inside: classNameInside },
  ],
  keyword: keywordPattern,
  boolean: { match: wordsAfter(["false", "true"]) },
  builtin: builtinPattern,
  function: { match: fn },
  number: [{ match: radixNumber }, { match: decimal }],
  operator: operatorPattern,
  punctuation: punctuationPattern,
};

export const definition: LanguageDefinition = { prism: "pascaligo", grammar: pascaligo };
