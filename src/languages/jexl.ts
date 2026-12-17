// JEXL as Obsidian has it: prism-jexl.js (no component changes it). Token types in Obsidian's
// order. No pattern is greedy: each runs on the text between the tokens found before it.
import { at, isDigit, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { located, memo, memoized } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const PIPE = 0x7c;
const DOT = 0x2e;

/**
 * `[a-zA-Zа-яА-Я_À-ÖØ-öø-ÿ$]`: an ASCII letter, a Cyrillic letter
 * of U+0410 to U+044F (not `ё`), `_`, a Latin-1 letter or `$`. No `i` flag: code units as they are.
 */
function isNameStart(c: number): boolean {
  if (c < 0x80)
    return (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f || c === 0x24;
  if (c <= 0xff) return c >= 0xc0 && c !== 0xd7 && c !== 0xf7;
  return c >= 0x410 && c <= 0x44f;
}

/** `[\wа-яА-ЯÀ-ÖØ-öø-ÿ$]`: the start's class and digits. */
function isNamePart(c: number): boolean {
  return isNameStart(c) || isDigit(c);
}

/** The end of the run of `isNamePart` characters at `i`. */
function namePartsEnd(text: string, i: number): number {
  while (i < text.length && isNamePart(text.charCodeAt(i))) i++;
  return i;
}

/**
 * The end of a string's body and closing quote from `k` (after the opening quote `q`), in
 * `text`: `(?:\\[\s\S]|(?!\1)[^\\])*\1`, or -1. The units have no choices (a backslash only
 * starts an escape), so the first unescaped `q` closes it, and giving units back never puts a
 * `q` next; a backslash at the end, or no `q`, fails it. Where it ends from a position doesn't
 * depend on where the string started: memoized, on the text this one is a fragment of (each
 * string token cuts a new fragment), one memo per quote.
 */
function stringEnd(text: string, open: number): number {
  const q = text.charCodeAt(open);
  const [root, offset] = located(text);
  const e = memoized(
    memo(root, q === 0x22 ? "jexl-string-dq" : "jexl-string-sq"),
    open + 1 + offset,
    (k) => {
      if (k >= root.length) return { done: -1 };
      const c = root.charCodeAt(k);
      if (c === q) return { done: k + 1 };
      if (c === BACKSLASH) return k + 1 >= root.length ? { done: -1 } : k + 2;
      return k + 1;
    },
  );
  // an end inside the fragment stands; an end past it (or none) is no match in it
  return e >= 0 && e <= offset + text.length ? e - offset : -1;
}

/** `(["'])(?:\\[\s\S]|(?!\1)[^\\])*\1`: the first quote that starts a closed string. */
const string: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c !== 0x22 && c !== 0x27) continue;
    const end = stringEnd(text, s);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/**
 * `(\|\s*)NAME` (lookbehind): a name after a `|` and spaces. `\s*` takes all of them (giving one
 * back puts a space, no name start, next), the name all its characters.
 */
const transform: Matcher = (text, from) => {
  for (let p = text.indexOf("|", from); p >= 0; p = text.indexOf("|", p + 1)) {
    const s = skipSpace(text, p + 1);
    if (s < text.length && isNameStart(text.charCodeAt(s)))
      return { index: s, length: namePartsEnd(text, s + 1) - s };
  }
  return null;
};

/**
 * `NAME\s*(?=\()`: no `\b`, so a name can start inside a run of name characters (after digits).
 * Giving characters back puts a name character or a space next, never `(`: from any start in a
 * run, the whole run and all spaces after it, then `(`. The first start in a run decides it.
 */
const fn: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isNamePart(c)) continue;
    const e = namePartsEnd(text, s + 1);
    if (!isNameStart(c)) {
      // digits first: the run's first name start (if any) starts the match
      while (s < e && !isNameStart(text.charCodeAt(s))) s++;
      if (s === e) {
        s = e - 1;
        continue;
      }
    }
    const k = skipSpace(text, e);
    if (at(text, k) === 0x28) return { index: s, length: k - s };
    s = e - 1;
  }
  return null;
};

/** The end of the run of digits at `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `\b\d+(?:\.\d+)?\b|\B\.\d+\b`. The first alternative: a digit run at a word start, its
 * fraction if a non-word character follows it, else the run itself if one does (`1.5a` gives
 * `1`). The second: a `.` with no word character before it, digits, and no word character after.
 */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === DOT) {
      if (isWord(at(text, s - 1)) || !isDigit(at(text, s + 1))) continue;
      const e = digitsEnd(text, s + 1);
      if (!isWord(at(text, e))) return { index: s, length: e - s };
      continue;
    }
    if (!isWord(c)) continue;
    // a word: only its start can be a `\b`
    if (isDigit(c) && !isWord(at(text, s - 1))) {
      const e = digitsEnd(text, s + 1);
      if (at(text, e) === DOT && isDigit(at(text, e + 1))) {
        const g = digitsEnd(text, e + 1);
        if (!isWord(at(text, g))) return { index: s, length: g - s };
      }
      if (!isWord(at(text, e))) return { index: s, length: e - s };
    }
    while (s + 1 < text.length && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

/** `[<>!]=?|-|\+|&&|==|\|\|?|\/\/?|[?:*^%]` */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    switch (text.charCodeAt(s)) {
      case 0x3c: // <
      case 0x3e: // >
      case 0x21: // !
        return { index: s, length: at(text, s + 1) === 0x3d ? 2 : 1 };
      case 0x2d: // -
      case 0x2b: // +
      case 0x3f: // ?
      case 0x3a: // :
      case 0x2a: // *
      case 0x5e: // ^
      case 0x25: // %
        return { index: s, length: 1 };
      case 0x26: // &&
        if (at(text, s + 1) === 0x26) return { index: s, length: 2 };
        break;
      case 0x3d: // ==
        if (at(text, s + 1) === 0x3d) return { index: s, length: 2 };
        break;
      case PIPE:
        return { index: s, length: at(text, s + 1) === PIPE ? 2 : 1 };
      case 0x2f: // /
        return { index: s, length: at(text, s + 1) === 0x2f ? 2 : 1 };
    }
  }
  return null;
};

export const jexl: Grammar = {
  string: { match: string },
  transform: { match: transform, alias: "function" },
  function: { match: fn },
  number: { match: number },
  operator: { match: operator },
  boolean: { match: words(["false", "true"]) },
  keyword: { match: words(["in"]) },
  punctuation: { match: oneOf("{}[](),.") },
};

export const definition: LanguageDefinition = { prism: "jexl", grammar: jexl };
