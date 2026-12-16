// MATLAB as Obsidian has it: prism-matlab.js (no other component changes it, no hook). Token
// types in Obsidian's order.
import { at, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { words } from "../core/match";
import { memo, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** `%\{[\s\S]*?\}%`: a block comment, closed by the first `}%` after its `%{`. */
const blockComment: Matcher = (text, from) => {
  const s = nextOccurrence(text, "%{", from);
  if (s < 0) return null;
  // no `}%` after this `%{`: none after a later one either
  const close = nextOccurrence(text, "}%", s + 2);
  return close < 0 ? null : { index: s, length: close + 2 - s };
};

/** `%.+`: a `%` with at least one character before the line ends. */
const lineComment: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "%", from); s >= 0; s = nextOccurrence(text, "%", s + 1)) {
    if (s + 1 < text.length && !isLineTerminator(text.charCodeAt(s + 1)))
      return { index: s, length: nextLineEnd(text, s + 1) - s };
  }
  return null;
};

/**
 * `(?:''|[^'\r\n])*'` after the opening quote at `i`: the end, or -1. The loop takes doubled
 * quotes; where the line (or text) ends without a closing quote, the regex gives the last
 * doubled quote back and closes on its first half (no doubled quote: no match).
 */
function stringEnd(text: string, i: number): number {
  // The scan from a position doesn't depend on where the string started, so long scans are
  // remembered (from the 65th step on): a closing quote's end, or, without one, the last
  // doubled quote found (stored as -(position + 2); one before the position it is read at isn't
  // on that reader's way, and it keeps its own).
  const handle = memo(text, "matlab-string");
  let m: Map<number, number> | undefined;
  let path: number[] | undefined;
  let k = i + 1;
  let steps = 0;
  let close = -1;
  let lastDoubled = -1;
  for (;;) {
    if (++steps > 64) {
      if (steps === 65) m = handle();
      if (m) {
        const v = m.get(k);
        if (v !== undefined) {
          if (v >= 0) close = v;
          else if (-v - 2 >= k) lastDoubled = -v - 2;
          break;
        }
        (path ??= []).push(k);
      }
    }
    if (k >= text.length) break;
    const c = text.charCodeAt(k);
    if (c === 0x27) {
      if (at(text, k + 1) === 0x27) {
        lastDoubled = k;
        k += 2;
      } else {
        close = k + 1;
        break;
      }
    } else if (c === 0x0a || c === 0x0d) break;
    else k++;
  }
  if (m && path) {
    const v = close >= 0 ? close : -(lastDoubled + 2);
    for (const p of path) m.set(p, v);
  }
  return close >= 0 ? close : lastDoubled >= 0 ? lastDoubled + 1 : -1;
}

/** `\B'(?:''|[^'\r\n])*'`: a quote with no word character before it (else it is a transpose). */
const string: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "'", from); s >= 0; s = nextOccurrence(text, "'", s + 1)) {
    if (isWord(at(text, s - 1))) continue;
    const end = stringEnd(text, s);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/** The end of the digits from `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `(?:[eE][+-]?\d+)?(?:[ij])?` at `i`: the end. */
function numberTail(text: string, i: number): number {
  const c = at(text, i);
  if (c === 0x65 || c === 0x45) {
    let k = i + 1;
    const sign = at(text, k);
    if (sign === 0x2b || sign === 0x2d) k++;
    const e = digitsEnd(text, k);
    if (e > k) i = e;
  }
  const d = at(text, i);
  return d === 0x69 || d === 0x6a ? i + 1 : i;
}

/** `(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:[eE][+-]?\d+)?(?:[ij])?|\b[ij]\b` */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (isWord(c)) {
      // a word: only its start can be a `\b` (also at `from`, inside a word: none there)
      if (!isWord(at(text, s - 1))) {
        if (isDigit(c)) {
          let e = digitsEnd(text, s + 1);
          if (at(text, e) === 0x2e) e = digitsEnd(text, e + 1);
          return { index: s, length: numberTail(text, e) - s };
        }
        if ((c === 0x69 || c === 0x6a) && !isWord(at(text, s + 1))) return { index: s, length: 1 };
      }
      while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
    } else if (c === 0x2e && !isWord(at(text, s - 1)) && isDigit(at(text, s + 1))) {
      // `\B\.`: no word character before the dot (the dot is none)
      return { index: s, length: numberTail(text, digitsEnd(text, s + 2)) - s };
    }
  }
  return null;
};

const keyword = words([
  "NaN",
  "break",
  "case",
  "catch",
  "continue",
  "else",
  "elseif",
  "end",
  "for",
  "function",
  "if",
  "inf",
  "otherwise",
  "parfor",
  "pause",
  "pi",
  "return",
  "switch",
  "try",
  "while",
]);

/**
 * `\b(?!\d)\w+(?=\s*\()`: a whole word (giving characters back leaves a word character before the
 * lookahead) that doesn't start with a digit, before `(`.
 */
const fn: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    let e = s + 1;
    while (e < n && isWord(text.charCodeAt(e))) e++;
    if (!isDigit(c) && !isWord(at(text, s - 1))) {
      let k = e;
      while (k < n && isSpace(text.charCodeAt(k))) k++;
      if (at(text, k) === 0x28) return { index: s, length: e - s };
    }
    s = e - 1;
  }
  return null;
};

/** `[*^\/\\']` */
const isProduct = (c: number) => c === 0x2a || c === 0x5e || c === 0x2f || c === 0x5c || c === 0x27;

/** `\.?[*^\/\\']|[+\-:@]|[<>=~]=?|&&?|\|\|?` */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x2e) {
      if (isProduct(at(text, s + 1))) return { index: s, length: 2 };
    } else if (isProduct(c) || c === 0x2b || c === 0x2d || c === 0x3a || c === 0x40) {
      return { index: s, length: 1 };
    } else if (c === 0x3c || c === 0x3e || c === 0x3d || c === 0x7e) {
      return { index: s, length: at(text, s + 1) === 0x3d ? 2 : 1 };
    } else if (c === 0x26 || c === 0x7c) {
      return { index: s, length: at(text, s + 1) === c ? 2 : 1 };
    }
  }
  return null;
};

/** `\.{3}|[.,;\[\](){}!]` */
const punctuation: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x2e) return { index: s, length: text.startsWith("...", s) ? 3 : 1 };
    if (
      c === 0x2c ||
      c === 0x3b ||
      c === 0x5b ||
      c === 0x5d ||
      c === 0x28 ||
      c === 0x29 ||
      c === 0x7b ||
      c === 0x7d ||
      c === 0x21
    )
      return { index: s, length: 1 };
  }
  return null;
};

export const matlab: Grammar = {
  comment: [{ match: blockComment }, { match: lineComment }],
  string: { match: string, greedy: true },
  number: { match: number },
  keyword: { match: keyword },
  function: { match: fn },
  operator: { match: operator },
  punctuation: { match: punctuation },
};

export const definition: LanguageDefinition = { prism: "matlab", grammar: matlab };
