// Ada as Obsidian has it: prism-ada.js (no other component changes it, no hook). Token types in
// Obsidian's order. No pattern is greedy, so there are no rematches: every matcher runs on the
// text between the tokens found so far.
import { at, isDigit, isLineTerminator, isWord, lineEnd } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import type { LanguageDefinition } from "./definition";

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

const isLetter = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
/** `[\dA-F]` (i flag) */
const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/** The end of the `\w*` run at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `/--.*\/` */
const comment: Matcher = (text, from) => {
  const s = text.indexOf("--", from);
  return s < 0 ? null : { index: s, length: lineEnd(text, s + 2) - s };
};

/**
 * `"(?:""|[^"\r\f\n])*"`: the loop takes doubled quotes and anything but `"`, `\r`, `\f`, `\n`
 * (U+2028 and U+2029 are string characters). Without a closing quote before such a line break
 * (or the end), the regex gives back the last doubled quote and closes on its first half; with
 * no doubled quote either, there is no string at this quote, nor at any later one on that line
 * (a later quote would have been a doubled or closing one).
 */
const string: Matcher = (text, from) => {
  for (let s = text.indexOf('"', from); s >= 0;) {
    let k = s + 1;
    let lastDoubled = -1;
    for (;;) {
      if (k >= text.length) break;
      const c = text.charCodeAt(k);
      if (c === 0x22) {
        if (at(text, k + 1) === 0x22) {
          lastDoubled = k;
          k += 2;
          continue;
        }
        return { index: s, length: k + 1 - s };
      }
      if (c === 0x0a || c === 0x0d || c === 0x0c) break;
      k++;
    }
    if (lastDoubled >= 0) return { index: s, length: lastDoubled + 1 - s };
    // no quote between `s` and `k`: the next start is past the break
    s = text.indexOf('"', k);
  }
  return null;
};

/** `\d(?:_?\d)*` at `i`: its end (always the longest), or -1. */
function digitsEnd(text: string, i: number, digit: (c: number) => boolean): number {
  if (!digit(at(text, i))) return -1;
  let k = i + 1;
  for (;;) {
    if (digit(at(text, k))) k++;
    else if (at(text, k) === 0x5f && digit(at(text, k + 1))) k += 2;
    else return k;
  }
}

/** `(?:E[+-]?\d(?:_?\d)*)?` at `i` (i flag): its end (`i` without an exponent). */
function exponentEnd(text: string, i: number): number {
  if (lower(at(text, i)) !== 0x65) return i;
  let k = i + 1;
  const c = at(text, k);
  if (c === 0x2b || c === 0x2d) k++;
  const e = digitsEnd(text, k, isDigit);
  return e < 0 ? i : e;
}

/**
 * `\b\d(?:_?\d)*#[\dA-F](?:_?[\dA-F])*(?:\.[\dA-F](?:_?[\dA-F])*)?#(?:E[+-]?\d(?:_?\d)*)?` (i
 * flag), by `#`: the start is the word start of the run of digits and `_` right before a `#`
 * (no quantifier can give back to help: each part is followed by a character it doesn't take).
 */
const basedNumber: Matcher = (text, from) => {
  for (let h = text.indexOf("#", from); h >= 0; h = text.indexOf("#", h + 1)) {
    let s = h;
    while (s > 0 && (isDigit(text.charCodeAt(s - 1)) || text.charCodeAt(s - 1) === 0x5f)) s--;
    // `\b` at the start: no word character before it
    if (s < from || s === h || isWord(at(text, s - 1)) || digitsEnd(text, s, isDigit) !== h)
      continue;
    let k = digitsEnd(text, h + 1, isHex);
    if (k < 0) continue;
    if (at(text, k) === 0x2e) {
      const f = digitsEnd(text, k + 1, isHex);
      if (f >= 0 && at(text, f) === 0x23) k = f;
    }
    if (at(text, k) !== 0x23) continue;
    return { index: s, length: exponentEnd(text, k + 1) - s };
  }
  return null;
};

/**
 * `\b\d(?:_?\d)*(?:\.\d(?:_?\d)*)?(?:E[+-]?\d(?:_?\d)*)?\b` (i flag). Each part ends where the
 * next character is no digit of it, so a shorter part is followed by a word character, which
 * neither the next part nor the final `\b` accepts: the parts are taken whole, and only whether
 * the fraction and the exponent are taken is backtracked (`1.5x` is `1`, `1e5x` no match).
 */
const decimalNumber: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (isDigit(c) && !isWord(at(text, s - 1))) {
      const i = digitsEnd(text, s, isDigit);
      const ends: number[] = [];
      if (at(text, i) === 0x2e) {
        const f = digitsEnd(text, i + 1, isDigit);
        // (without the exponent the fraction is followed by its `E`: no `\b` there either)
        if (f >= 0) ends.push(exponentEnd(text, f));
      }
      ends.push(exponentEnd(text, i), i);
      for (const e of ends) {
        if (!isWord(at(text, e))) return { index: s, length: e - s };
      }
    }
    // the rest of the word has no `\b` before a digit
    s = wordEnd(text, s) - 1;
  }
  return null;
};

/** `\b'\w+`: a `'` after a word character, and the word after it. */
const attribute: Matcher = (text, from) => {
  for (let q = text.indexOf("'", from); q >= 0; q = text.indexOf("'", q + 1)) {
    if (!isWord(at(text, q - 1))) continue;
    const e = wordEnd(text, q + 1);
    if (e > q + 1) return { index: q, length: e - q };
  }
  return null;
};

/**
 * `\b(?:a|b|…)\b` (i flag) for words of `\w` characters only: the whole word, if it is one of
 * them in any ASCII case.
 */
function wordsI(list: readonly string[]): Matcher {
  // the words by their first letter (lower case)
  const byFirst: Array<string[] | undefined> = [];
  for (const w of list) (byFirst[w.charCodeAt(0)] ??= []).push(w);
  return (text, from) => {
    for (let s = from; s < text.length; s++) {
      const c = text.charCodeAt(s);
      if (!isWord(c)) continue;
      const e = wordEnd(text, s);
      const candidates = byFirst[lower(c)];
      if (candidates && !isWord(at(text, s - 1))) {
        for (const w of candidates) {
          if (w.length !== e - s) continue;
          let k = 1;
          while (k < w.length && lower(text.charCodeAt(s + k)) === w.charCodeAt(k)) k++;
          if (k === w.length) return { index: s, length: k };
        }
      }
      s = e - 1;
    }
    return null;
  };
}

const keyword = wordsI([
  "abort",
  "abs",
  "abstract",
  "accept",
  "access",
  "aliased",
  "all",
  "and",
  "array",
  "at",
  "begin",
  "body",
  "case",
  "constant",
  "declare",
  "delay",
  "delta",
  "digits",
  "do",
  "else",
  "elsif",
  "end",
  "entry",
  "exception",
  "exit",
  "for",
  "function",
  "generic",
  "goto",
  "if",
  "in",
  "interface",
  "is",
  "limited",
  "loop",
  "mod",
  "new",
  "not",
  "null",
  "of",
  "or",
  "others",
  "out",
  "overriding",
  "package",
  "pragma",
  "private",
  "procedure",
  "protected",
  "raise",
  "range",
  "record",
  "rem",
  "renames",
  "requeue",
  "return",
  "reverse",
  "select",
  "separate",
  "some",
  "subtype",
  "synchronized",
  "tagged",
  "task",
  "terminate",
  "then",
  "type",
  "until",
  "use",
  "when",
  "while",
  "with",
  "xor",
]);

const boolean = wordsI(["false", "true"]);

/** `<[=>]?|>=?|=>?|:=|\/=?|\*\*?|[&+-]` */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    const n = at(text, s + 1);
    switch (c) {
      case 0x3c: // <
        return { index: s, length: n === 0x3d || n === 0x3e ? 2 : 1 };
      case 0x3e: // >
      case 0x2f: // /
        return { index: s, length: n === 0x3d ? 2 : 1 };
      case 0x3d: // =
        return { index: s, length: n === 0x3e ? 2 : 1 };
      case 0x3a: // :
        if (n === 0x3d) return { index: s, length: 2 };
        break;
      case 0x2a: // *
        return { index: s, length: n === 0x2a ? 2 : 1 };
      case 0x26: // &
      case 0x2b: // +
      case 0x2d: // -
        return { index: s, length: 1 };
    }
  }
  return null;
};

/** `\.\.?|[,;():]` */
const punctuation: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x2e) return { index: s, length: at(text, s + 1) === 0x2e ? 2 : 1 };
    if (c === 0x2c || c === 0x3b || c === 0x28 || c === 0x29 || c === 0x3a)
      return { index: s, length: 1 };
  }
  return null;
};

/** `'.'` */
const char: Matcher = (text, from) => {
  for (let q = text.indexOf("'", from); q >= 0; q = text.indexOf("'", q + 1)) {
    const c = at(text, q + 1);
    if (c >= 0 && !isLineTerminator(c) && at(text, q + 2) === 0x27) return { index: q, length: 3 };
  }
  return null;
};

/** `\b[a-z](?:\w)*\b` (i flag): a whole word that starts with an ASCII letter. */
const variable: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const e = wordEnd(text, s);
    if (isLetter(c) && !isWord(at(text, s - 1))) return { index: s, length: e - s };
    s = e - 1;
  }
  return null;
};

export const ada: Grammar = {
  comment: { match: comment },
  string: { match: string },
  number: [{ match: basedNumber }, { match: decimalNumber }],
  attribute: { match: attribute, alias: "attr-name" },
  keyword: { match: keyword },
  boolean: { match: boolean },
  operator: { match: operator },
  punctuation: { match: punctuation },
  char: { match: char },
  variable: { match: variable },
};

export const definition: LanguageDefinition = { prism: "ada", grammar: ada };
