// Building blocks for matchers. A matcher searches like a regex does: it tries each start from
// `from` on and returns the first that matches (leftmost), and at one start it takes the regex's
// first successful choice (greedy quantifiers longest first, alternatives in order).
import { isBoundary, isWord } from "./chars";
import type { Match, Matcher } from "./grammar";

/** Tries `at(i)` for each start `i` from `from` to the end of the text; the first match wins. */
export function search(text: string, from: number, at: (i: number) => Match | null): Match | null {
  for (let i = from; i <= text.length; i++) {
    const m = at(i);
    if (m) return m;
  }
  return null;
}

/** A match of `[set]`: one character out of `chars`. */
export function oneOf(chars: string): Matcher {
  // a table for ASCII, a set for the rest
  const table = new Uint8Array(128);
  const rest = new Set<number>();
  for (const ch of chars) {
    const c = ch.charCodeAt(0);
    if (c < 128) table[c] = 1;
    else rest.add(c);
  }
  return (text, from) => {
    for (let i = from; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c < 128 ? table[c] : rest.has(c)) return { index: i, length: 1 };
    }
    return null;
  };
}

/** A match of `\b(?:a|b|…)\b`: the first of `words` (in order) at a word boundary. */
export function words(list: readonly string[]): Matcher {
  // the words by first character (all of Prism's start with an ASCII letter), in order
  const byFirst: Array<string[] | undefined> = [];
  for (const w of list) (byFirst[w.charCodeAt(0)] ??= []).push(w);
  return (text, from) => {
    for (let i = from; i < text.length; i++) {
      const c = text.charCodeAt(i);
      const candidates = c < 128 ? byFirst[c] : undefined;
      if (candidates && isBoundary(text, i)) {
        for (const w of candidates) {
          if (text.startsWith(w, i) && isBoundary(text, i + w.length))
            return { index: i, length: w.length };
        }
      }
      // no word starts inside a word (`\b`)
      if (isWord(c)) while (i + 1 < text.length && isWord(text.charCodeAt(i + 1))) i++;
    }
    return null;
  };
}

/** A match of a literal string. */
export function literal(s: string): Matcher {
  return (text, from) => {
    const i = text.indexOf(s, from);
    return i < 0 ? null : { index: i, length: s.length };
  };
}

/**
 * Prism's common lookbehind `(^|[^X])core`: `core` at the start of the text, or after one
 * character `allowed` accepts. `core(text, at)` returns the end of a match at `at`, or -1.
 */
export function afterStartOr(
  allowed: (c: number) => boolean,
  core: (text: string, at: number) => number,
): Matcher {
  return (text, from) =>
    search(text, from, (i) => {
      if (i === 0) {
        const end = core(text, 0);
        if (end >= 0) return { index: 0, length: end };
      }
      if (i < text.length && allowed(text.charCodeAt(i))) {
        const end = core(text, i + 1);
        if (end >= 0) return { index: i + 1, length: end - i - 1 };
      }
      return null;
    });
}

/**
 * {@link afterStartOr} for a `core` that can only start with the character `first`: jumps from
 * one `first` to the next instead of trying every position.
 */
export function afterStartOrAt(
  first: string,
  allowed: (c: number) => boolean,
  core: (text: string, at: number) => number,
): Matcher {
  return (text, from) => {
    // a match that starts at `from` (the lookbehind character) has its core at `from + 1`,
    // or at 0 when `from` is 0 (`^`)
    for (
      let q = text.indexOf(first, from === 0 ? 0 : from + 1);
      q >= 0;
      q = text.indexOf(first, q + 1)
    ) {
      if (q === 0) {
        const end = core(text, 0);
        if (end >= 0) return { index: 0, length: end };
        continue;
      }
      if (!allowed(text.charCodeAt(q - 1))) continue;
      const end = core(text, q);
      if (end >= 0) return { index: q, length: end - q };
    }
    return null;
  };
}
