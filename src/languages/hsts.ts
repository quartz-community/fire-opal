// Strict-Transport-Security header values as Obsidian has them: prism-hsts.js (no other
// component changes it, no hook). Token types in Obsidian's order: `directive` (alias
// `property`), `operator`, `punctuation`. No pattern is greedy (no rematches), no pattern has an
// inner grammar; only `directive` has a flag (`i`, without `u`: ASCII-only case folding).
import { isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { literal } from "../core/match";
import type { LanguageDefinition } from "./definition";

const SEMICOLON = 0x3b;
const EQUALS = 0x3d;

/** The directive names, lower case, in the regex's order (no one is a prefix of another). */
const NAMES = ["includesubdomains", "max-age", "preload"];

/** ASCII lower case: `i` without `u` folds no other character to an ASCII letter. */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** Whether `name` (lower case) is at `i`, ignoring ASCII case. */
function nameAt(text: string, i: number, name: string): boolean {
  if (i + name.length > text.length) return false;
  for (let k = 0; k < name.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== name.charCodeAt(k)) return false;
  }
  return true;
}

/** 1 + the index in NAMES of the name a first letter starts (`i`, `m`, `p` in either case). */
const FIRST = new Uint8Array(128);
NAMES.forEach((name, k) => {
  FIRST[name.charCodeAt(0)] = k + 1;
  FIRST[name.charCodeAt(0) - 0x20] = k + 1;
});

/**
 * `\b(?:includeSubDomains|max-age|preload)(?=[\s;=]|$)` (i): a name starting at a word start (its
 * first letter is a `\w`, so `\b` means no `\w` before it, also before `from`), followed by a
 * `\s`, `;`, `=` or the end of the text. At most one name can start at a position (their first
 * letters differ), so the search jumps from one first letter to the next.
 */
const directive: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    const k = c < 128 ? FIRST[c]! : 0;
    if (k === 0 || (i > 0 && isWord(text.charCodeAt(i - 1)))) continue;
    const name = NAMES[k - 1]!;
    if (!nameAt(text, i, name)) continue;
    const e = i + name.length;
    const d = e < n ? text.charCodeAt(e) : -1;
    if (d < 0 || d === SEMICOLON || d === EQUALS || isSpace(d))
      return { index: i, length: name.length };
  }
  return null;
};

export const hsts: Grammar = {
  directive: { match: directive, alias: "property" },
  operator: { match: literal("=") },
  punctuation: { match: literal(";") },
};

export const definition: LanguageDefinition = { prism: "hsts", grammar: hsts };
