// GLSL as Obsidian has it: prism-glsl.js (`Prism.languages.extend('c', …)` with `keyword`
// replaced). The copy of C is made after prism-c.js and prism-cilkc.js ran (so it has
// `parallel-keyword`), before prism-opencl.js inserted its host API into C (so it has none of
// it). The effective grammar is `scripts/dump-grammar.ts glsl 3`. Token types in Obsidian's order.
//
// `extend` clones C deeply, and the clone of C's macro has its expression tokenized as the clone:
// a macro's expression is GLSL (`#define T vec3` has a `vec3` keyword). C's matchers are reused
// (`cMatchers`); only `keyword` is new.
import { isWord } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { cMatchers as c } from "./c";
import type { LanguageDefinition } from "./definition";
import { GLSL_KEYWORDS } from "./glsl-words";

const KEYWORDS = new Set(GLSL_KEYWORDS);

/** The first characters of the keywords (all ASCII letters). */
const FIRST = new Uint8Array(128);
for (const w of GLSL_KEYWORDS) FIRST[w.charCodeAt(0)] = 1;

/**
 * `\b(?:active|asm|…|[ibdu]?vec[234]|…|writeonly)\b` (no flags): every alternative is made of
 * word characters, so a match starts at a word start and its `\b` after is the word's end: the
 * whole word, if it is one of the 201 words the alternation spells out (`glsl-words.ts`,
 * generated from the regex). `in` is no keyword inside `int2`, `mat2x5` none at all (the regex
 * backs off from `mat2x` to `mat2`, which isn't followed by `\b`). A word that reaches `from`
 * from before has no `\b` at `from`.
 */
const keyword: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const ch = text.charCodeAt(i);
    if (!isWord(ch)) continue;
    let e = i + 1;
    while (e < n && isWord(text.charCodeAt(e))) e++;
    if (FIRST[ch] && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      if (KEYWORDS.has(text.slice(i, e))) return { index: i, length: e - i };
    }
    // past the word: no word start inside it
    i = e - 1;
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

/** GLSL's own matcher (the rest are C's). */
export const glslMatchers = { keyword };

const commentPattern: Pattern = { match: c.comment, greedy: true };
const charPattern: Pattern = { match: c.char, greedy: true };
const stringPattern: Pattern = { match: c.string, greedy: true };
const expressionPattern: Pattern = { match: c.expression };

export const glsl: Grammar = {
  comment: commentPattern,
  char: charPattern,
  macro: {
    match: c.macro,
    greedy: true,
    alias: "property",
    inside: {
      string: [{ match: c.includePath }, stringPattern],
      char: charPattern,
      comment: commentPattern,
      "macro-name": [{ match: c.macroName }, { match: c.macroFunctionName, alias: "function" }],
      directive: { match: c.directive, alias: "keyword" },
      "directive-hash": { match: c.directiveHash },
      punctuation: { match: c.macroPunctuation },
      expression: expressionPattern,
    },
  },
  string: stringPattern,
  "class-name": { match: c.className },
  keyword: { match: keyword },
  constant: { match: c.constant },
  "parallel-keyword": { match: c.parallelKeyword, alias: "keyword" },
  function: { match: c.function },
  number: { match: c.number },
  operator: { match: c.operator },
  punctuation: { match: c.punctuation },
};

// a macro's expression is GLSL again (the clone of C refers to the clone)
expressionPattern.inside = glsl;

export const definition: LanguageDefinition = { prism: "glsl", grammar: glsl };
