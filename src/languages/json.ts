// prism-json.js
import { at, isBoundary, isDigit, isLineTerminator, lineEnd, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { nextBlockClose, nextLineEnd } from "../core/textindex";
import { afterStartOrAt, literal, oneOf, words } from "../core/match";

const QUOTE = 0x22;
const BACKSLASH = 0x5c;

/** `"(?:\\.|[^\\"\r\n])*"` at `i`: the end after the closing quote, or -1. */
function quoted(text: string, i: number): number {
  if (at(text, i) !== QUOTE) return -1;
  let k = i + 1;
  while (k < text.length) {
    const c = text.charCodeAt(k);
    if (c === BACKSLASH) {
      if (k + 1 < text.length && !isLineTerminator(text.charCodeAt(k + 1))) {
        k += 2;
        continue;
      }
      break;
    }
    if (c === QUOTE || c === 0x0a || c === 0x0d) break;
    k++;
  }
  return at(text, k) === QUOTE ? k + 1 : -1;
}

/** Whether `\s*:` follows `i`. */
function colonAfter(text: string, i: number): boolean {
  return at(text, skipSpace(text, i)) === 0x3a;
}

const notBackslash = (c: number) => c !== BACKSLASH;

/** `(^|[^\\])"(?:\\.|[^\\"\r\n])*"(?=\s*:)` */
const property = afterStartOrAt('"', notBackslash, (text, i) => {
  const end = quoted(text, i);
  return end >= 0 && colonAfter(text, end) ? end : -1;
});

/** `(^|[^\\])"(?:\\.|[^\\"\r\n])*"(?!\s*:)` */
const string = afterStartOrAt('"', notBackslash, (text, i) => {
  const end = quoted(text, i);
  return end >= 0 && !colonAfter(text, end) ? end : -1;
});

/** `\/\/.*|\/\*[\s\S]*?(?:\*\/|$)` */
const comment: Matcher = (text, from) => {
  for (let i = text.indexOf("/", from); i >= 0; i = text.indexOf("/", i + 1)) {
    const next = at(text, i + 1);
    if (next === 0x2f) return { index: i, length: nextLineEnd(text, i + 2) - i };
    if (next === 0x2a) {
      const close = nextBlockClose(text, i + 2);
      return { index: i, length: (close < 0 ? text.length : close + 2) - i };
    }
  }
  return null;
};

function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `\d+(?:\.\d+)?(?:e[+-]?\d+)?\b` (i flag) at `i`, with the regex's backtracking: the end, or -1. */
function numberRest(text: string, i: number): number {
  const intEnd = digitsEnd(text, i);
  for (let n = intEnd; n > i; n--) {
    const fracEnds: number[] = [];
    if (at(text, n) === 0x2e && isDigit(at(text, n + 1))) {
      for (let f = digitsEnd(text, n + 1); f > n + 1; f--) fracEnds.push(f);
    }
    fracEnds.push(n);
    for (const p of fracEnds) {
      const expEnds: number[] = [];
      const e = at(text, p);
      if (e === 0x65 || e === 0x45) {
        let q = p + 1;
        const sign = at(text, q);
        if (sign === 0x2b || sign === 0x2d) q++;
        for (let r = digitsEnd(text, q); r > q; r--) expEnds.push(r);
      }
      expEnds.push(p);
      for (const end of expEnds) if (isBoundary(text, end)) return end;
    }
  }
  return -1;
}

/** `-?\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b` (i flag) */
const number: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x2d) {
      if (isDigit(at(text, i + 1))) {
        const end = numberRest(text, i + 1);
        if (end >= 0) return { index: i, length: end - i };
      }
    } else if (c >= 0x30 && c <= 0x39 && isBoundary(text, i)) {
      const end = numberRest(text, i);
      if (end >= 0) return { index: i, length: end - i };
    }
  }
  return null;
};

export const json: Grammar = {
  property: { match: property, greedy: true },
  string: { match: string, greedy: true },
  comment: { match: comment, greedy: true },
  number: { match: number },
  punctuation: { match: oneOf("{}[],") },
  operator: { match: literal(":") },
  boolean: { match: words(["false", "true"]) },
  null: { match: words(["null"]), alias: "keyword" },
};
