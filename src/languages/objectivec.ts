// Objective-C as Obsidian has it: prism-objectivec.js (`Prism.languages.extend('c', …)`: `string`,
// `keyword` and `operator` replaced, `class-name` deleted). The copy of C is made after prism-c.js
// and prism-cilkc.js ran (so it has `parallel-keyword`), before prism-opencl.js inserted its host
// API into C (so it has none of it). The effective grammar is `scripts/dump-grammar.ts objectivec
// 3`. Token types in Obsidian's order.
//
// `extend` clones C deeply, and the clone of C's macro has its expression tokenized as the clone:
// a macro's expression is Objective-C (with `@"…"` strings and `@` keywords), while the macro's
// own `string` is still C's (no `@`). C's matchers are reused (`cMatchers`).
import { at, isBoundary, isWord } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { nextOccurrence } from "../core/textindex";
import { cMatchers as c } from "./c";
import { quotedEnd } from "./clike";
import type { LanguageDefinition } from "./definition";

const AT = 0x40;

// -------------------------------------------------------------------------------------- strings

/**
 * `@?"(?:\\(?:\r\n|[\s\S])|[^"\\\r\n])*"` (greedy): C's string body (`quotedEnd`, memoized per
 * quote kind), with an optional `@` before the quote. A start at an `@` needs a quote right after
 * it (giving the `@` back leaves the match to start at the quote, one later), so the match starts
 * at the `@` before a quote whose string is closed, if it is at `from` or later. Jumps from quote
 * to quote by lookup (a greedy pattern is searched again after every match).
 */
const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    const end = quotedEnd(text, q);
    if (end < 0) continue;
    const s = q > from && text.charCodeAt(q - 1) === AT ? q - 1 : q;
    return { index: s, length: end - s };
  }
  return null;
};

// ------------------------------------------------------------------------------------- keywords

const KEYWORDS = [
  "asm",
  "auto",
  "break",
  "case",
  "char",
  "const",
  "continue",
  "default",
  "do",
  "double",
  "else",
  "enum",
  "extern",
  "float",
  "for",
  "goto",
  "if",
  "in",
  "inline",
  "int",
  "long",
  "register",
  "return",
  "self",
  "short",
  "signed",
  "sizeof",
  "static",
  "struct",
  "super",
  "switch",
  "typedef",
  "typeof",
  "union",
  "unsigned",
  "void",
  "volatile",
  "while",
];

/** The `@` keywords, without their `@`, in the regex's order. */
const AT_KEYWORDS = [
  "interface",
  "end",
  "implementation",
  "protocol",
  "class",
  "public",
  "protected",
  "private",
  "property",
  "try",
  "catch",
  "finally",
  "throw",
  "synthesize",
  "dynamic",
  "selector",
];

/** The plain keywords by first character, in order. */
const BY_FIRST = new Map<number, string[]>();
for (const w of KEYWORDS) {
  const list = BY_FIRST.get(w.charCodeAt(0));
  if (list) list.push(w);
  else BY_FIRST.set(w.charCodeAt(0), [w]);
}

/** `(?:@interface|…|@selector)\b` at the `@` at `i`: the length, or 0. No `\b` before the `@`. */
function atKeywordLength(text: string, i: number): number {
  for (const w of AT_KEYWORDS) {
    if (text.startsWith(w, i + 1) && isBoundary(text, i + 1 + w.length)) return w.length + 1;
  }
  return 0;
}

/** `\b(?:asm|…|while)\b` at the word start `i`: the length, or 0. */
function plainKeywordLength(text: string, i: number): number {
  const candidates = BY_FIRST.get(text.charCodeAt(i));
  if (candidates) {
    for (const w of candidates) {
      if (text.startsWith(w, i) && isBoundary(text, i + w.length)) return w.length;
    }
  }
  return 0;
}

/**
 * `\b(?:asm|…|while)\b|(?:@interface|…|@selector)\b`. The first alternative starts at a word
 * start, the second at an `@` (no `\b` before it: `x@end` has it), so at one position at most one
 * of them can match. One pass, left to right: an `@`, or a word (only its start can be a `\b`;
 * the rest of it is skipped).
 */
const keyword: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const ch = text.charCodeAt(i);
    if (ch === AT) {
      const length = atKeywordLength(text, i);
      if (length > 0) return { index: i, length };
      continue;
    }
    if (!isWord(ch)) continue;
    if (i === 0 || !isWord(text.charCodeAt(i - 1))) {
      const length = plainKeywordLength(text, i);
      if (length > 0) return { index: i, length };
    }
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

// ------------------------------------------------------------------------------------ operators

/** `-[->]?|\+\+?|!=?|<<?=?|>>?=?|==?|&&?|\|\|?|[~^%?*\/@]` at `i`: the length, or 0. */
function operatorLength(text: string, i: number): number {
  const ch = text.charCodeAt(i);
  const d = at(text, i + 1);
  switch (ch) {
    case 0x2d: // -
      return d === 0x2d || d === 0x3e ? 2 : 1;
    case 0x2b: // +
    case 0x26: // &
    case 0x7c: // |
      return d === ch ? 2 : 1;
    case 0x21: // !
    case 0x3d: // =
      return d === 0x3d ? 2 : 1;
    case 0x3c: // <
    case 0x3e: {
      // >: the same character again, then `=`, each optional
      let k = i + 1;
      if (d === ch) k++;
      if (at(text, k) === 0x3d) k++;
      return k - i;
    }
    case 0x7e: // ~
    case 0x5e: // ^
    case 0x25: // %
    case 0x3f: // ?
    case 0x2a: // *
    case 0x2f: // /
    case AT:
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

/** Objective-C's own matchers (the rest are C's). */
export const objectivecMatchers = { string, keyword, operator };

const commentPattern: Pattern = { match: c.comment, greedy: true };
const charPattern: Pattern = { match: c.char, greedy: true };
const expressionPattern: Pattern = { match: c.expression };

export const objectivec: Grammar = {
  comment: commentPattern,
  char: charPattern,
  macro: {
    match: c.macro,
    greedy: true,
    alias: "property",
    inside: {
      // the macro's string is C's, without `@`
      string: [{ match: c.includePath }, { match: c.string, greedy: true }],
      char: charPattern,
      comment: commentPattern,
      "macro-name": [{ match: c.macroName }, { match: c.macroFunctionName, alias: "function" }],
      directive: { match: c.directive, alias: "keyword" },
      "directive-hash": { match: c.directiveHash },
      punctuation: { match: c.macroPunctuation },
      expression: expressionPattern,
    },
  },
  string: { match: string, greedy: true },
  keyword: { match: keyword },
  constant: { match: c.constant },
  "parallel-keyword": { match: c.parallelKeyword, alias: "keyword" },
  function: { match: c.function },
  number: { match: c.number },
  operator: { match: operator },
  punctuation: { match: c.punctuation },
};

// a macro's expression is Objective-C again (the clone of C refers to the clone)
expressionPattern.inside = objectivec;

export const definition: LanguageDefinition = { prism: "objectivec", grammar: objectivec };
