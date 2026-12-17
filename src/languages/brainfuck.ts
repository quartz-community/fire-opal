// Brainfuck as Obsidian has it: prism-brainfuck.js (no other component changes it, no hook).
// Token types in Obsidian's order: `pointer` (`<|>`), `increment` (`\+`), `decrement` (`-`),
// `branching` (`\[|\]`), `operator` (`[.,]`), `comment` (`\S+`). None is greedy, so there are no
// rematches: each pattern runs on the fragments the earlier ones left, and a single-character
// pattern takes the first such character in its fragment.
//
// `comment` is `\S+`: every run of non-whitespace characters (JavaScript's `\s`, U+00A0, U+2028,
// U+FEFF, … included) left between the command tokens. A run stops at whitespace and at the
// fragment's edge, so `a+b` gives the comments `a` and `b`.
import { isSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import type { LanguageDefinition } from "./definition";

/** `\S+`: the first run of non-whitespace characters, as long as it goes. */
const comment: Matcher = (text, from) => {
  const n = text.length;
  let s = from;
  while (s < n && isSpace(text.charCodeAt(s))) s++;
  if (s >= n) return null;
  let e = s + 1;
  while (e < n && !isSpace(text.charCodeAt(e))) e++;
  return { index: s, length: e - s };
};

export const brainfuck: Grammar = {
  pointer: { match: oneOf("<>"), alias: "keyword" },
  increment: { match: oneOf("+"), alias: "inserted" },
  decrement: { match: oneOf("-"), alias: "deleted" },
  branching: { match: oneOf("[]"), alias: "important" },
  operator: { match: oneOf(".,") },
  comment: { match: comment },
};

export const definition: LanguageDefinition = { prism: "brainfuck", grammar: brainfuck };
