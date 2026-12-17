// HPKP (Public-Key-Pins header values) as Obsidian has it: prism-hpkp.js (no other component
// changes it, no hook). Token types in Obsidian's order. No pattern is greedy, so there are no
// rematches.
//
// `directive` is `\b(?:includeSubDomains|max-age|pin-sha256|preload|report-to|report-uri|strict)
// (?=[\s;=]|$)` with `i` (no `u`, no `m`). Case folding without `u` is ASCII-only for these words:
// no non-ASCII character canonicalizes to an ASCII letter (U+017F `ſ` and U+212A KELVIN SIGN fold
// to `S` and `K` only with `u`), and `-` and the digits fold to themselves. No word is a prefix of
// another, so at most one alternative matches at a position and the order doesn't matter. `\b`
// is only before the word (its first character is a letter): the character before isn't `\w`.
// After it: `\s` (U+00A0, U+2028, U+FEFF, …), `;`, `=` or the end of the text (`$` without `m`;
// in a fragment, the fragment's end).
import { isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { literal } from "../core/match";
import type { LanguageDefinition } from "./definition";

const DIRECTIVES = [
  "includesubdomains",
  "max-age",
  "pin-sha256",
  "preload",
  "report-to",
  "report-uri",
  "strict",
];

/** The directives by their first (lower-case) letter. */
const BY_FIRST: Array<string[] | undefined> = [];
for (const w of DIRECTIVES) (BY_FIRST[w.charCodeAt(0)] ??= []).push(w);

/** ASCII lower case (what `i` without `u` folds to, for these words). */
const lower = (c: number) => (c >= 0x41 && c <= 0x5a ? c + 0x20 : c);

/** Whether `text` has `w` (lower case) at `i`, ignoring ASCII case. */
function hasAt(text: string, i: number, w: string): boolean {
  if (i + w.length > text.length) return false;
  for (let k = 0; k < w.length; k++)
    if (lower(text.charCodeAt(i + k)) !== w.charCodeAt(k)) return false;
  return true;
}

/** `(?=[\s;=]|$)` at `i`. */
function endsAt(text: string, i: number): boolean {
  if (i >= text.length) return true;
  const c = text.charCodeAt(i);
  return c === 0x3b || c === 0x3d || isSpace(c);
}

/** `\b(?:includeSubDomains|…|strict)(?=[\s;=]|$)` (i flag) */
const directive: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    // a run of word characters: only its start can be `\b`
    if (i === 0 || !isWord(text.charCodeAt(i - 1))) {
      const candidates = BY_FIRST[lower(c)];
      if (candidates)
        for (const w of candidates)
          if (hasAt(text, i, w) && endsAt(text, i + w.length))
            return { index: i, length: w.length };
    }
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

export const hpkp: Grammar = {
  directive: { match: directive, alias: "property" },
  operator: { match: literal("=") },
  punctuation: { match: literal(";") },
};

export const definition: LanguageDefinition = { prism: "hpkp", grammar: hpkp };
