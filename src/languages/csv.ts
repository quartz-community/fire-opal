// CSV as Obsidian has it: prism-csv.js (no other component changes it, no hook). Token types in
// Obsidian's order. Neither pattern is greedy, so there are no rematches.
//
// `value` is `[^\r\n,"]+|"(?:[^"]|"")*"(?!")`. Only four characters are special: U+2028, U+2029
// and every other line break count as value characters. A quoted value's loop takes `""` pairs
// and every other character (line breaks included) and closes at a quote that isn't followed by
// another: the loop stops only there or at the end of the text, and giving iterations back never
// helps (a given-back character isn't a quote, a given-back `""` is followed by a quote), so a
// quote whose later quotes all pair up has no match and the search moves on to the next
// character.
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, memoized } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const QUOTE = 0x22;
const COMMA = 0x2c;
const LF = 0x0a;
const CR = 0x0d;

/** `[\r\n,"]`: the characters a bare value stops at. */
const isSpecial = (c: number) => c === QUOTE || c === COMMA || c === LF || c === CR;

/**
 * The end of the quoted value whose loop starts at `k` (after its opening quote): after the
 * closing quote, or -1 (no closing quote: the quotes after `k` all pair up). Where a scan from a
 * position ends doesn't depend on where it started, so long scans are memoized.
 */
function quotedEnd(text: string, k: number): number {
  return memoized(memo(text, "csv-quoted"), k, (p) => {
    const q = text.indexOf('"', p);
    if (q < 0) return { done: -1 };
    return text.charCodeAt(q + 1) === QUOTE ? q + 2 : { done: q + 1 };
  });
}

/** `[^\r\n,"]+|"(?:[^"]|"")*"(?!")` */
const value: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isSpecial(c)) {
      let e = s + 1;
      while (e < n && !isSpecial(text.charCodeAt(e))) e++;
      return { index: s, length: e - s };
    }
    if (c === QUOTE) {
      const end = quotedEnd(text, s + 1);
      if (end >= 0) return { index: s, length: end - s };
    }
  }
  return null;
};

export const csv: Grammar = {
  value: { match: value },
  punctuation: { match: oneOf(",") },
};

export const definition: LanguageDefinition = { prism: "csv", grammar: csv };
