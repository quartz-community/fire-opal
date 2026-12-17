// Mizar as Obsidian has it: prism-mizar.js (no other component changes it, no hook). Token types
// in Obsidian's order: `comment` (`::.+`), `keyword` (`@proof\b` or a word of the list),
// `parameter` (`\$(?:10|\d)`, alias `variable`), `variable` (`\b\w+(?=:)`), `number`
// (`(?:\b|-)\d+\b`), `operator` (`\.\.\.|->|&|\.?=`), `punctuation` (`\(#|#\)|[,:;\[\](){}]`).
// No pattern is greedy, has a lookbehind, flags or an inside grammar: each runs on the fragments
// the earlier ones left, so `\b`, `(?=:)` and `.+` stop at a fragment's edge.
//
// Every matcher is one left-to-right pass that stops at its first match: as nothing is greedy,
// Prism searches each fragment once per pattern, and so do we (linear in the text).
import { at, isDigit, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import type { LanguageDefinition } from "./definition";

/** `::.+`: the first `::` followed by a character other than a line terminator, to the line end. */
const comment: Matcher = (text, from) => {
  const n = text.length;
  for (let s = text.indexOf("::", from); s >= 0; s = text.indexOf("::", s + 1)) {
    if (s + 2 >= n || isLineTerminator(text.charCodeAt(s + 2))) continue;
    let e = s + 3;
    while (e < n && !isLineTerminator(text.charCodeAt(e))) e++;
    return { index: s, length: e - s };
  }
  return null;
};

// prism-mizar.js's list, its optional endings spelled out (`clusters?`, `iff?`,
// `vocabular(?:ies|y)`, …). Each word is all word characters between two `\b`, so a match is a
// whole word run: which alternative the regex tries first can't change the result.
const KEYWORDS = new Set(
  (
    "according aggregate all and antonym are as associativity assume asymmetry attr be begin " +
    "being by canceled case cases clusters cluster coherence commutativity compatibility " +
    "connectedness consider consistency constructors contradiction correctness def deffunc " +
    "define definitions definition defpred do does end environ equals ex exactly existence for " +
    "from func given hence hereby holds idempotence identity iff if implies involutiveness " +
    "irreflexivity is it let means mode non not notations notation now of or otherwise over per " +
    "pred prefix projectivity proof provided qua reconsider redefine reduce reducibility " +
    "reflexivity registrations registration requirements reserve sch schemes scheme section " +
    "selector set sethood st struct such suppose symmetry synonym take that the then theorems " +
    "theorem thesis thus to transitivity uniqueness vocabularies vocabulary when where with wrt"
  ).split(" "),
);

/** The end of the `\w*` run at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `@proof\b|\b(?:according|…|wrt)\b`: at each start `@proof` first, then a listed word. */
const keyword: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x40) {
      if (text.startsWith("proof", i + 1) && !isWord(at(text, i + 6)))
        return { index: i, length: 6 };
      continue;
    }
    if (!isWord(c)) continue;
    // a word run: only its start has a `\b` before a word character
    const e = wordEnd(text, i);
    if ((i === 0 || !isWord(text.charCodeAt(i - 1))) && KEYWORDS.has(text.slice(i, e)))
      return { index: i, length: e - i };
    i = e - 1;
  }
  return null;
};

/** `\$(?:10|\d)`: `$10` before `$1`. */
const parameter: Matcher = (text, from) => {
  for (let s = text.indexOf("$", from); s >= 0; s = text.indexOf("$", s + 1)) {
    if (!isDigit(at(text, s + 1))) continue;
    return { index: s, length: text.startsWith("10", s + 1) ? 3 : 2 };
  }
  return null;
};

/** `\b\w+(?=:)`: a word run (from its start) right before a `:`. */
const variable: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    if (!isWord(text.charCodeAt(i))) continue;
    const e = wordEnd(text, i);
    // inside a run there is no `\b`; giving characters back leaves a word character next
    if ((i === 0 || !isWord(text.charCodeAt(i - 1))) && at(text, e) === 0x3a)
      return { index: i, length: e - i };
    i = e - 1;
  }
  return null;
};

/** The end of the `\d+\b` at `i`, or -1 (a shorter run is followed by a digit: no `\b`). */
function digitsEnd(text: string, i: number): number {
  if (!isDigit(at(text, i))) return -1;
  let e = i + 1;
  while (e < text.length && isDigit(text.charCodeAt(e))) e++;
  return isWord(at(text, e)) ? -1 : e;
}

/** `(?:\b|-)\d+\b`: digits after a non-word character (or the start), or `-` and digits. */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    let e = -1;
    if (isDigit(c)) {
      if (i === 0 || !isWord(text.charCodeAt(i - 1))) e = digitsEnd(text, i);
    } else if (c === 0x2d) e = digitsEnd(text, i + 1);
    if (e >= 0) return { index: i, length: e - i };
  }
  return null;
};

/** `\.\.\.|->|&|\.?=` */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x26 || c === 0x3d) return { index: i, length: 1 };
    if (c === 0x2e) {
      if (text.startsWith("..", i + 1)) return { index: i, length: 3 };
      if (at(text, i + 1) === 0x3d) return { index: i, length: 2 };
    } else if (c === 0x2d && at(text, i + 1) === 0x3e) return { index: i, length: 2 };
  }
  return null;
};

/** `[,:;\[\](){}]` (ASCII) */
const PUNCTUATION = new Uint8Array(128);
for (const ch of ",:;[](){}") PUNCTUATION[ch.charCodeAt(0)] = 1;

/** `\(#|#\)|[,:;\[\](){}]` */
const punctuation: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x28) return { index: i, length: at(text, i + 1) === 0x23 ? 2 : 1 };
    if (c === 0x23) {
      if (at(text, i + 1) === 0x29) return { index: i, length: 2 };
    } else if (c < 128 && PUNCTUATION[c]) return { index: i, length: 1 };
  }
  return null;
};

export const mizar: Grammar = {
  comment: { match: comment },
  keyword: { match: keyword },
  parameter: { match: parameter, alias: "variable" },
  variable: { match: variable },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: punctuation },
};

export const definition: LanguageDefinition = { prism: "mizar", grammar: mizar };
