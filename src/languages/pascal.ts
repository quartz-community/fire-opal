// Pascal as Obsidian has it: prism-pascal.js (alias objectpascal). Token types in Obsidian's
// order. The `i` flag is used without `u`: case folds only ASCII letters onto each other.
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

/** `[a-f\d]` (i flag) */
const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/** The smaller of two positions, -1 meaning none. */
const first = (a: number, b: number) => (a < 0 ? b : b < 0 ? a : Math.min(a, b));

/**
 * `\{\$[\s\S]*?\}`: the first `{$` with a `}` after it. If the first `{$` has none, no later one
 * has either.
 */
const directive: Matcher = (text, from) => {
  const s = nextOccurrence(text, "{$", from);
  if (s < 0) return null;
  const close = nextOccurrence(text, "}", s + 2);
  return close < 0 ? null : { index: s, length: close + 1 - s };
};

/**
 * `\(\*[\s\S]*?\*\)|\{[\s\S]*?\}|\/\/.*`: each alternative has its own first character, so the
 * leftmost match is the leftmost of each kind's first that succeeds (a block whose first opener
 * has no close has none for any later opener).
 */
const comment: Matcher = (text, from) => {
  let best: Match | null = null;
  const take = (index: number, end: number) => {
    if (!best || index < best.index) best = { index, length: end - index };
  };
  const paren = nextOccurrence(text, "(*", from);
  if (paren >= 0) {
    const close = nextOccurrence(text, "*)", paren + 2);
    if (close >= 0) take(paren, close + 2);
  }
  const brace = nextOccurrence(text, "{", from);
  if (brace >= 0) {
    const close = nextOccurrence(text, "}", brace + 1);
    if (close >= 0) take(brace, close + 1);
  }
  const line = nextOccurrence(text, "//", from);
  if (line >= 0) take(line, nextLineEnd(text, line + 2));
  return best;
};

/**
 * `'(?:''|[^'\r\n])*'(?!')` at the quote `i`: the end, or -1. The loop takes doubled quotes, so
 * it stops at a single `'` (the close, never followed by another), a CR or LF, or the end; giving
 * iterations back finds no other close (each quote inside is the first of a pair). Where the
 * scan from a position ends doesn't depend on the opener, so it is memoized.
 */
function quotedEnd(text: string, i: number): number {
  return memoized(memo(text, "pascal-quoted"), i + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === 0x27) return text.charCodeAt(k + 1) === 0x27 ? k + 2 : { done: k + 1 };
    if (c === 0x0a || c === 0x0d) return { done: -1 };
    return k + 1;
  });
}

/** `#[&$%]?[a-f\d]+` at `i` (i flag): the end, or -1. */
function charCodeEnd(text: string, i: number): number {
  let k = i + 1;
  const c = at(text, k);
  if (c === 0x26 || c === 0x24 || c === 0x25) k++;
  const start = k;
  while (k < text.length && isHex(text.charCodeAt(k))) k++;
  // without the `[&$%]`, the hex digits would have to start at that same character: no
  return k > start ? k : -1;
}

/** One unit of `(?:'…'(?!')|#[&$%]?[a-f\d]+)` at `i`: the end, or -1. */
function unitEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c === 0x27) return quotedEnd(text, i);
  if (c === 0x23) return charCodeEnd(text, i);
  return -1;
}

/** `(?:'(?:''|[^'\r\n])*'(?!')|#[&$%]?[a-f\d]+)+|\^[a-z]` (i flag) */
const string: Matcher = (text, from) => {
  // the next quote, `#` and `^`, by lookup (the pattern is greedy: searched after every match)
  let quote = nextOccurrence(text, "'", from);
  let hash = nextOccurrence(text, "#", from);
  let caret = nextOccurrence(text, "^", from);
  for (;;) {
    const s = first(first(quote, hash), caret);
    if (s < 0) return null;
    if (s === caret) {
      const n = lower(at(text, s + 1));
      if (n >= 0x61 && n <= 0x7a) return { index: s, length: 2 };
      caret = nextOccurrence(text, "^", s + 1);
      continue;
    }
    let end = unitEnd(text, s);
    if (end >= 0) {
      for (let e = unitEnd(text, end); e >= 0; e = unitEnd(text, end)) end = e;
      return { index: s, length: end - s };
    }
    if (s === quote) quote = nextOccurrence(text, "'", s + 1);
    else hash = nextOccurrence(text, "#", s + 1);
  }
};

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

/** `\bend\s*[;[]` (i flag) at `p`. */
function asmCloseAt(text: string, p: number): boolean {
  if (p > 0 && isWord(text.charCodeAt(p - 1))) return false;
  if (!startsWithI(text, "end", p)) return false;
  let k = p + 3;
  while (k < text.length && isSpace(text.charCodeAt(k))) k++;
  const c = at(text, k);
  return c === 0x3b || c === 0x5b;
}

/**
 * The first position at `k` or later where `(?=\bend\s*[;[])` holds, or -1: from an `e` to the
 * next, memoized (it doesn't depend on where the search started).
 */
function asmClose(text: string, k: number): number {
  return memoized(memo(text, "pascal-asm-close"), k, (p) => {
    while (p < text.length && lower(text.charCodeAt(p)) !== 0x65) p++;
    if (p >= text.length) return { done: -1 };
    return asmCloseAt(text, p) ? { done: p } : p + 1;
  });
}

/**
 * `(\basm\b)[\s\S]+?(?=\bend\s*[;[])` (i flag, lookbehind): after the first `asm` (a whole word)
 * at `from` or later, up to the first `end` that closes it. The character after `asm` isn't a
 * word character, so the close can't start right there and `+?` always holds. If the first
 * `asm` has no close, no later one has.
 */
const asm: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!WORD[text.charCodeAt(s)]) continue;
    // a word: only its start can be a boundary
    let e = s + 1;
    while (e < n && WORD[text.charCodeAt(e)]) e++;
    const whole = e - s === 3 && (s === 0 || !WORD[text.charCodeAt(s - 1)]);
    if (!whole || !startsWithI(text, "asm", s)) {
      s = e;
      continue;
    }
    const close = asmClose(text, s + 3);
    return close < 0 ? null : { index: s + 3, length: close - s - 3 };
  }
  return null;
};

/**
 * `(^|[^&])\b(?:words)\b` (lookbehind; `fold`: i flag): a whole word in `list`, at the start of
 * the text or after a character other than `&` (at `from` or later).
 */
function wordsAfter(list: readonly string[], fold: boolean): Matcher {
  // the words by first letter (all lower case ASCII), compared without making strings
  const byFirst: Array<string[] | undefined> = [];
  for (const w of list) (byFirst[w.charCodeAt(0)] ??= []).push(w);
  const same = (text: string, s: number, w: string) => {
    for (let k = 1; k < w.length; k++) {
      const c = text.charCodeAt(s + k);
      if ((fold ? lower(c) : c) !== w.charCodeAt(k)) return false;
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
      const candidates = byFirst[fold ? lower(c) : c];
      if (!candidates || (s > 0 && text.charCodeAt(s - 1) === 0x26)) continue;
      for (const w of candidates) {
        if (w.length === i - s && same(text, s, w)) return { index: s, length: i - s };
      }
    }
    return null;
  };
}

const TURBO_PASCAL = [
  "absolute",
  "array",
  "asm",
  "begin",
  "case",
  "const",
  "constructor",
  "destructor",
  "do",
  "downto",
  "else",
  "end",
  "file",
  "for",
  "function",
  "goto",
  "if",
  "implementation",
  "inherited",
  "inline",
  "interface",
  "label",
  "nil",
  "object",
  "of",
  "operator",
  "packed",
  "procedure",
  "program",
  "record",
  "reintroduce",
  "repeat",
  "self",
  "set",
  "string",
  "then",
  "to",
  "type",
  "unit",
  "until",
  "uses",
  "var",
  "while",
  "with",
];
const FREE_PASCAL = ["dispose", "exit", "false", "new", "true"];
const OBJECT_PASCAL = [
  "class",
  "dispinterface",
  "except",
  "exports",
  "finalization",
  "finally",
  "initialization",
  "inline",
  "library",
  "on",
  "out",
  "packed",
  "property",
  "raise",
  "resourcestring",
  "threadvar",
  "try",
];
const MODIFIERS = [
  "absolute",
  "abstract",
  "alias",
  "assembler",
  "bitpacked",
  "break",
  "cdecl",
  "continue",
  "cppdecl",
  "cvar",
  "default",
  "deprecated",
  "dynamic",
  "enumerator",
  "experimental",
  "export",
  "external",
  "far",
  "far16",
  "forward",
  "generic",
  "helper",
  "implements",
  "index",
  "interrupt",
  "iochecks",
  "local",
  "message",
  "name",
  "near",
  "nodefault",
  "noreturn",
  "nostackframe",
  "oldfpccall",
  "otherwise",
  "overload",
  "override",
  "pascal",
  "platform",
  "private",
  "protected",
  "public",
  "published",
  "read",
  "register",
  "reintroduce",
  "result",
  "safecall",
  "saveregisters",
  "softfloat",
  "specialize",
  "static",
  "stdcall",
  "stored",
  "strict",
  "unaligned",
  "unimplemented",
  "varargs",
  "virtual",
  "write",
];
/** Without the i flag: only in lower case. */
const WORD_OPERATORS = [
  "and",
  "as",
  "div",
  "exclude",
  "in",
  "include",
  "is",
  "mod",
  "not",
  "or",
  "shl",
  "shr",
  "xor",
];

/** `(?:[&%]\d+|\$[a-f\d]+)` (i flag) */
const radixNumber: Matcher = (text, from) => {
  for (let s = from; s + 1 < text.length; s++) {
    const c = text.charCodeAt(s);
    const ok = c === 0x24 ? isHex : c === 0x26 || c === 0x25 ? isDigit : undefined;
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

/** `\b\d+(?:\.\d+)?(?:e[+-]?\d+)?` (i flag) */
const decimal: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isDigit(text.charCodeAt(s)) || (s > 0 && isWord(text.charCodeAt(s - 1)))) continue;
    let e = digitsEnd(text, s);
    if (at(text, e) === 0x2e && isDigit(at(text, e + 1))) e = digitsEnd(text, e + 1);
    if (lower(at(text, e)) === 0x65) {
      let k = e + 1;
      const sign = at(text, k);
      if (sign === 0x2b || sign === 0x2d) k++;
      if (isDigit(at(text, k))) e = digitsEnd(text, k);
    }
    return { index: s, length: e - s };
  }
  return null;
};

/** `\.\.|\*\*|:=|<[<=>]?|>[>=]?|[+\-*\/]=?|[@^=]` at `s`: the length, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  switch (c) {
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
    case 0x2d: // -
    case 0x2f: // /
      return n === 0x3d ? 2 : 1;
    case 0x40: // @
    case 0x5e: // ^
    case 0x3d: // =
      return 1;
    default:
      return 0;
  }
}

const symbolOperator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const length = operatorLength(text, s);
    if (length) return { index: s, length };
  }
  return null;
};

/** `\(\.|\.\)|[()\[\]:;,.]` */
const punctuation: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    const n = at(text, s + 1);
    if (c === 0x28) return { index: s, length: n === 0x2e ? 2 : 1 };
    if (c === 0x2e) return { index: s, length: n === 0x29 ? 2 : 1 };
    if (c === 0x29 || c === 0x5b || c === 0x5d || c === 0x3a || c === 0x3b || c === 0x2c)
      return { index: s, length: 1 };
  }
  return null;
};

const directivePattern: Pattern = {
  match: directive,
  greedy: true,
  alias: ["marco", "property"],
};
const commentPattern: Pattern = { match: comment, greedy: true };
const stringPattern: Pattern = { match: string, greedy: true };
const numberPatterns: Pattern[] = [{ match: radixNumber }, { match: decimal }];
const punctuationPattern: Pattern = { match: punctuation };

/** An `asm` block's inside: Pascal without `asm`, `keyword` and `operator` (Prism's `extend`). */
const asmInside: Grammar = {
  directive: directivePattern,
  comment: commentPattern,
  string: stringPattern,
  number: numberPatterns,
  punctuation: punctuationPattern,
};

export const pascal: Grammar = {
  directive: directivePattern,
  comment: commentPattern,
  string: stringPattern,
  asm: { match: asm, greedy: true, inside: asmInside },
  keyword: [
    { match: wordsAfter(TURBO_PASCAL, true) },
    { match: wordsAfter(FREE_PASCAL, true) },
    { match: wordsAfter(OBJECT_PASCAL, true) },
    { match: wordsAfter(MODIFIERS, true) },
  ],
  number: numberPatterns,
  operator: [{ match: symbolOperator }, { match: wordsAfter(WORD_OPERATORS, false) }],
  punctuation: punctuationPattern,
};

export const definition: LanguageDefinition = { prism: "pascal", grammar: pascal };
