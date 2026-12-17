// BNF as Obsidian has it: prism-bnf.js (alias rbnf; no other component changes it, no hook).
// Token types in Obsidian's order: `string`, `definition` (a rule name before `::=`, aliased
// `rule keyword`), `rule`, `operator`. None is greedy, so there are no rematches: each pattern
// runs on the fragments the earlier ones left, and its lookahead stops at the fragment's edge
// (`<a> "x" ::=` has no definition: the string cuts the `::=` off).
//
// The classes exclude `\r`, `\n` (and `\t` for rule names) only: U+2028, U+2029 and other
// whitespace are ordinary characters inside strings and rule names. `\s*` before `::=` is
// JavaScript's `\s` (line breaks included); `:` isn't whitespace, so it never gives back.
import { isSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import type { LanguageDefinition } from "./definition";

/** `[^\r\n<q>]*<q>` after the opening quote at `i`: the end after the closing quote, or -1. */
function quotedEnd(text: string, i: number, q: number): number {
  for (let k = i + 1; k < text.length; k++) {
    const c = text.charCodeAt(k);
    if (c === q) return k + 1;
    if (c === 0x0a || c === 0x0d) return -1;
  }
  return -1;
}

/** `"[^\r\n"]*"|'[^\r\n']*'`: the leftmost quote that closes on its line. */
const string: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c !== 0x22 && c !== 0x27) continue;
    const end = quotedEnd(text, s, c);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/** `<[^<>\r\n\t]+>` at the `<` at `i`: the end after the `>`, or -1. */
function ruleEnd(text: string, i: number): number {
  let k = i + 1;
  for (; k < text.length; k++) {
    const c = text.charCodeAt(k);
    if (c === 0x3c || c === 0x3e || c === 0x0a || c === 0x0d || c === 0x09) break;
  }
  return k > i + 1 && k < text.length && text.charCodeAt(k) === 0x3e ? k + 1 : -1;
}

/** `(?=\s*::=)` at `i` */
function definesAt(text: string, i: number): boolean {
  while (i < text.length && isSpace(text.charCodeAt(i))) i++;
  return text.startsWith("::=", i);
}

/** `<[^<>\r\n\t]+>`, then `follows(end)`: the leftmost. */
function ruleName(follows: (text: string, end: number) => boolean): Matcher {
  return (text, from) => {
    for (let s = text.indexOf("<", from); s >= 0; s = text.indexOf("<", s + 1)) {
      const end = ruleEnd(text, s);
      if (end >= 0 && follows(text, end)) return { index: s, length: end - s };
    }
    return null;
  };
}

/** `^<|>$` (no `m` flag): the `<` at the very start, else the `>` at the very end. */
const angle: Matcher = (text, from) => {
  if (from === 0 && text.charCodeAt(0) === 0x3c) return { index: 0, length: 1 };
  const last = text.length - 1;
  return last >= from && text.charCodeAt(last) === 0x3e ? { index: last, length: 1 } : null;
};

/** `::=|[|()[\]{}*+?]|\.{3}` */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    switch (text.charCodeAt(s)) {
      case 0x3a: // :
        if (text.startsWith("::=", s)) return { index: s, length: 3 };
        break;
      case 0x7c: // |
      case 0x28: // (
      case 0x29: // )
      case 0x5b: // [
      case 0x5d: // ]
      case 0x7b: // {
      case 0x7d: // }
      case 0x2a: // *
      case 0x2b: // +
      case 0x3f: // ?
        return { index: s, length: 1 };
      case 0x2e: // .
        if (text.startsWith("...", s)) return { index: s, length: 3 };
        break;
    }
  }
  return null;
};

export const bnf: Grammar = {
  string: { match: string },
  definition: {
    match: ruleName(definesAt),
    alias: ["rule", "keyword"],
    inside: { punctuation: { match: angle } },
  },
  rule: { match: ruleName(() => true), inside: { punctuation: { match: angle } } },
  operator: { match: operator },
};

export const definition: LanguageDefinition = { prism: "bnf", grammar: bnf };
