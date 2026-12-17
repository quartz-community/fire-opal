// G-code as Obsidian has it: prism-gcode.js (no other component changes it, no hook). Token
// types in Obsidian's order. Only `string` is greedy, so the one rematch is of `comment` on what
// a string leaves.
import { at, isDigit, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const QUOTE = 0x22;
const CLOSE = 0x29;
const DOT = 0x2e;

/**
 * The lazy `.*?\)\B` of a parenthesized comment whose body starts at `k` in `text`: the end
 * after the first `)` that has no word character after it, before the line ends; or -1. The
 * lazy loop stops at the first such `)` (giving back never helps: `.` takes every other
 * character), and a line terminator fails it.
 *
 * Where the scan from a position ends doesn't depend on where it started, so it is memoized on
 * the text `text` is a fragment of (fragments change after every match: `comment` isn't greedy),
 * one character per step (a step that jumped to the next `)` would leave the way to it
 * unrecorded, and every `(` of a long line without one would scan to its end again). There,
 * only a `)` that is the fragment's last character sees something else after it (the
 * fragment's end, where `\B` holds after a `)`): an end the whole text gives inside the fragment
 * stands; otherwise the fragment's last `)` closes it if the line reaches it. (Fragments end
 * where a comment or a string starts, never before a word character, so the two agree in
 * practice.)
 */
function parenEnd(text: string, k: number): number {
  const [root, offset] = located(text);
  const n = root.length;
  const e = memoized(memo(root, "gcode-paren"), k + offset, (p) => {
    if (p >= n) return { done: -1 };
    const c = root.charCodeAt(p);
    if (c === CLOSE) return isWord(at(root, p + 1)) ? p + 1 : { done: p + 1 };
    return isLineTerminator(c) ? { done: -1 } : p + 1;
  });
  if (e >= 0 && e - offset <= text.length) return e - offset;
  const last = text.length - 1;
  if (last >= k && text.charCodeAt(last) === CLOSE && nextLineEnd(text, k) > last)
    return text.length;
  return -1;
}

/**
 * `;.*|\B\(.*?\)\B`: the first `(` before the first `;` that opens a closed comment, or the
 * `;`. Both found by lookup: the pattern runs again after every match, and a `;` that doesn't
 * occur would make every search scan to the end.
 */
const comment: Matcher = (text, from) => {
  const semicolon = nextOccurrence(text, ";", from);
  const limit = semicolon < 0 ? text.length : semicolon;
  for (
    let q = nextOccurrence(text, "(", from);
    q >= 0 && q < limit;
    q = nextOccurrence(text, "(", q + 1)
  ) {
    // `\B` before a `(`: no word character before it
    if (isWord(at(text, q - 1))) continue;
    const end = parenEnd(text, q + 1);
    if (end >= 0) return { index: q, length: end - q };
  }
  if (semicolon < 0) return null;
  return { index: semicolon, length: nextLineEnd(text, semicolon + 1) - semicolon };
};

/**
 * The end of the string whose loop starts at `k` (after its opening quote), or -1. The loop
 * takes `""` pairs and every other character, and stops at a quote not followed by another,
 * which closes it. Without one (every quote after the opening pairs up), the regex gives the
 * last `""` back and closes on its first half; without any quote after the opening there is no
 * match. Memoized: the scan's result (the closing quote's end, or -(p + 2) where p is the end of
 * the last pair, after which no quote follows) doesn't depend on where it started.
 */
function stringEnd(text: string, k: number): number {
  const v = memoized(memo(text, "gcode-string"), k, (p) => {
    const q = nextOccurrence(text, '"', p);
    if (q < 0) return { done: -(p + 2) };
    return at(text, q + 1) === QUOTE ? q + 2 : { done: q + 1 };
  });
  if (v >= 0) return v;
  const p = -v - 2;
  // no quote from `p` on: the last pair (if any after the opening) ends at `p`
  return p > k ? p - 1 : -1;
}

/** `"(?:""|[^"])*"` (greedy) */
const string: Matcher = (text, from) => {
  const q = nextOccurrence(text, '"', from);
  if (q < 0) return null;
  // a quote after this one makes a match here; without one there is none later either
  const end = stringEnd(text, q + 1);
  return end < 0 ? null : { index: q, length: end - q };
};

/** The end of `\d+` from `i` (at least one digit), or -1. */
function digitsEnd(text: string, i: number): number {
  let e = i;
  while (e < text.length && isDigit(text.charCodeAt(e))) e++;
  return e > i ? e : -1;
}

/**
 * `\b[GM]\d+(?:\.\d+)?\b`: the fraction is tried first and kept if a non-word character follows
 * it; giving its digits back leaves a digit next (no `\b`), so it is dropped, and the `.` after
 * the integer digits is a boundary (`G1.5a` gives `G1`). Giving integer digits back never helps.
 */
const keyword: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if ((c === 0x47 || c === 0x4d) && !isWord(at(text, s - 1))) {
      const e = digitsEnd(text, s + 1);
      if (e >= 0) {
        if (at(text, e) === DOT) {
          const f = digitsEnd(text, e + 1);
          if (f >= 0 && !isWord(at(text, f))) return { index: s, length: f - s };
        }
        if (!isWord(at(text, e))) return { index: s, length: e - s };
      }
    }
    // past the word: no other position in it has a `\b` before it
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

/** `\b[A-Z]`: an upper-case ASCII letter that starts a word. */
const property: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (c >= 0x41 && c <= 0x5a && !isWord(at(text, s - 1))) return { index: s, length: 1 };
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

/** `(\*)\d+` (lookbehind): the digits after a `*` at `from` or later. */
const checksum: Matcher = (text, from) => {
  for (let q = text.indexOf("*", from); q >= 0; q = text.indexOf("*", q + 1)) {
    const e = digitsEnd(text, q + 1);
    if (e >= 0) return { index: q + 1, length: e - q - 1 };
  }
  return null;
};

export const gcode: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  keyword: { match: keyword },
  property: { match: property },
  checksum: { match: checksum, alias: "number" },
  punctuation: { match: oneOf(":*") },
};

export const definition: LanguageDefinition = { prism: "gcode", grammar: gcode };
