// Parity tools: seeded random inputs, our tokens in the oracle's canonical form, and pattern-level
// comparison of a matcher with the Prism regex it replaces.
import type { Grammar, Match, Pattern } from "../../src/core/grammar";
import { Token, type TokenStream } from "../../src/core/token";
import { tokenize } from "../../src/core/tokenize";
import { grammarFor, tokenizerFor } from "../../src/languages";
import { type Canonical, oracle, oracleTokens } from "./oracle";

/** A small seeded PRNG (mulberry32), so a failing case can be reproduced from its seed. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A random string made of up to `max` pieces from `pieces`. */
export function randomText(random: () => number, pieces: readonly string[], max: number): string {
  const n = Math.floor(random() * (max + 1));
  let s = "";
  for (let i = 0; i < n; i++) s += pieces[Math.floor(random() * pieces.length)];
  return s;
}

/** Whitespace other than space, tab and \n that JavaScript's `\s` (or `.`'s line terminators) treats specially. */
const OTHER_SPACES = [
  // every other character JavaScript's \s matches (U+0009–U+000D, U+00A0, U+1680, U+2000–U+200A,
  // U+2028, U+2029, U+202F, U+205F, U+3000, U+FEFF), and \r\n
  "\u00a0",
  "\u1680",
  "\u2000",
  "\u2001",
  "\u2002",
  "\u2003",
  "\u2004",
  "\u2005",
  "\u2006",
  "\u2007",
  "\u2008",
  "\u2009",
  "\u200a",
  "\u2028",
  "\u2029",
  "\u202f",
  "\u205f",
  "\u3000",
  "\ufeff",
  "\v",
  "\f",
  "\r\n",
  "\r",
  "\t",
  // and look-alikes \s doesn't match
  "\u200b",
  "\u180e",
  "\u0085",
];

/**
 * `text` with some of its spaces, tabs and line breaks replaced by other whitespace: where a
 * matcher tests `[ \t]` for `\s` (or the other way round), or `\n` for a line terminator.
 */
export function mutateSpaces(random: () => number, text: string): string {
  let out = "";
  for (const ch of text) {
    if ((ch === " " || ch === "\t" || ch === "\n") && random() < 0.3)
      out += OTHER_SPACES[Math.floor(random() * OTHER_SPACES.length)];
    else out += ch;
  }
  return out;
}

export function canonical(stream: TokenStream | string): Canonical[] {
  const items = typeof stream === "string" ? [stream] : stream;
  return items.map((item) => {
    if (typeof item === "string") return item;
    const t = item as Token;
    const alias = t.alias === undefined ? [] : Array.isArray(t.alias) ? t.alias : [t.alias];
    return [t.type, alias, canonical(t.content)];
  });
}

/**
 * Ours and Obsidian's tokens for `code`, as JSON, and whether they agree: with the hooks of the
 * language name (as Quartz runs it), or with the engine alone for a grammar that isn't one.
 */
export function compareLanguage(code: string, grammar: Grammar, prismName: string) {
  const run =
    grammarFor(prismName) === grammar
      ? tokenizerFor(prismName)!
      : (t: string) => tokenize(t, grammar);
  const ours = JSON.stringify(canonical(run(code)));
  const theirs = JSON.stringify(oracleTokens(code, prismName));
  return { same: ours === theirs, ours, theirs };
}

interface PrismPattern {
  pattern?: RegExp;
  lookbehind?: boolean;
}

/** Prism's pattern objects for a token type of a language (in its patterns array order). */
export function prismPatterns(language: string, type: string): PrismPattern[] {
  const value = (oracle().languages[language] as Record<string, unknown>)[type];
  const list = (Array.isArray(value) ? value : [value]) as Array<PrismPattern | RegExp>;
  return list.map((p) => (p instanceof RegExp ? { pattern: p } : p));
}

/** What Prism's regex finds with `lastIndex = from` (Prism's matchPattern, lookbehind removed). */
export function prismMatch(p: PrismPattern, text: string, from: number): Match | null {
  const source = p.pattern!;
  const flags = source.flags.includes("g") ? source.flags : `${source.flags}g`;
  const regex = new RegExp(source.source, flags);
  regex.lastIndex = from;
  const m = regex.exec(text);
  if (!m) return null;
  let index = m.index;
  let length = m[0].length;
  if (p.lookbehind && m[1]) {
    index += m[1].length;
    length -= m[1].length;
  }
  return { index, length };
}

/** Compares our matcher for `language`'s `type` (pattern `j`) with Prism's regex on `text`. */
export function comparePattern(
  ours: Pattern,
  language: string,
  type: string,
  j: number,
  text: string,
  from: number,
) {
  const theirs = prismMatch(prismPatterns(language, type)[j]!, text, from);
  const mine = ours.match(text, from);
  return { same: JSON.stringify(mine) === JSON.stringify(theirs), mine, theirs };
}
