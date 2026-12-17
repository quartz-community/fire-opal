// TAP (Test Anything Protocol) as Obsidian has it: prism-tap.js, with its YAML blocks tokenized
// as YAML. Token types in Obsidian's order.
import { at, isBoundary, isDigit, isLineStart, isLineTerminator } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { yaml } from "./yaml";

/** `[^#{\n\r]*` from `i`: the end. */
function resultEnd(text: string, i: number): number {
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (c === 0x23 || c === 0x7b || c === 0x0a || c === 0x0d) break;
    i++;
  }
  return i;
}

/** `X[^#{\n\r]*` for a literal X: `not ok…` and `ok…`. */
function result(prefix: string): Matcher {
  return (text, from) => {
    const s = text.indexOf(prefix, from);
    return s < 0 ? null : { index: s, length: resultEnd(text, s + prefix.length) - s };
  };
}

/** `pragma [+-][a-z]+` */
const pragma: Matcher = (text, from) => {
  for (let s = text.indexOf("pragma ", from); s >= 0; s = text.indexOf("pragma ", s + 1)) {
    const sign = at(text, s + 7);
    if (sign !== 0x2b && sign !== 0x2d) continue;
    let e = s + 8;
    while (e < text.length && isLower(text.charCodeAt(e))) e++;
    if (e > s + 8) return { index: s, length: e - s };
  }
  return null;
};

const isLower = (c: number) => c >= 0x61 && c <= 0x7a;

/** Whether `text` has `word` (lower case) at `i`, ASCII letters in either case (`i` without `u`). */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    const w = word.charCodeAt(k);
    const c = text.charCodeAt(i + k);
    if (c !== w && !(isLower(w) && c === w - 0x20)) return false;
  }
  return true;
}

/**
 * The first `word` (lower case, `i` flag) at `from` or later, then `rest(end)`: the match's end,
 * or -1. Found by the word's last character that has no case (`!`, a space): one search that
 * stops at its first occurrence, where two searches for a letter's two cases would scan to the
 * end for a case that doesn't occur, on every fragment after a match.
 */
function caseless(word: string, rest: (text: string, end: number) => number): Matcher {
  let o = word.length - 1;
  while (isLower(word.charCodeAt(o))) o--;
  const anchor = word[o];
  return (text, from) => {
    for (let k = text.indexOf(anchor, from + o); k >= 0; k = text.indexOf(anchor, k + 1)) {
      const s = k - o;
      if (startsWithI(text, word, s)) {
        const e = rest(text, s + word.length);
        if (e >= 0) return { index: s, length: e - s };
      }
    }
    return null;
  };
}

/** `\d*` from `i`: the end. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `bail out!.*` (i flag) */
const bailout = caseless("bail out!", (text, e) => nextLineEnd(text, e));

/** `TAP version \d+` (i flag) */
const version = caseless("tap version ", (text, e) =>
  isDigit(at(text, e)) ? digitsEnd(text, e + 1) : -1,
);

/** `\b\d+\.\.\d+(?: +#.*)?` */
const plan: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isDigit(text.charCodeAt(s))) continue;
    // only a run's first digit can follow a \b
    const run = digitsEnd(text, s + 1);
    if (isBoundary(text, s) && at(text, run) === 0x2e && at(text, run + 1) === 0x2e) {
      if (isDigit(at(text, run + 2))) {
        let e = digitsEnd(text, run + 3);
        let k = e;
        while (at(text, k) === 0x20) k++;
        if (k > e && at(text, k) === 0x23) e = nextLineEnd(text, k + 1);
        return { index: s, length: e - s };
      }
    }
    s = run - 1;
  }
  return null;
};

/** `# Subtest(?:: .*)?` (greedy: found by lookup) */
const subtest: Matcher = (text, from) => {
  const s = nextOccurrence(text, "# Subtest", from);
  if (s < 0) return null;
  let e = s + 9;
  if (at(text, e) === 0x3a && at(text, e + 1) === 0x20) e = nextLineEnd(text, e + 2);
  return { index: s, length: e - s };
};

/** `#.*` */
const directive: Matcher = (text, from) => {
  const s = text.indexOf("#", from);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 1) - s };
};

const isBlank = (c: number) => c === 0x20 || c === 0x09;

/**
 * `[\s\S]*?[\r\n][ \t]*\.\.\.$` (m flag) from `i`: the end of the first `...` line, or -1. Its
 * result from a position is the first close at or after it.
 */
function yamlishClose(text: string, i: number): number {
  for (let k = nextLineEnd(text, i); k < text.length; k = nextLineEnd(text, k + 1)) {
    const c = text.charCodeAt(k);
    if (c !== 0x0a && c !== 0x0d) continue;
    let p = k + 1;
    while (p < text.length && isBlank(text.charCodeAt(p))) p++;
    if (
      text.startsWith("...", p) &&
      (p + 3 === text.length || isLineTerminator(text.charCodeAt(p + 3)))
    )
      return p + 3;
  }
  return -1;
}

/**
 * `(^[ \t]*)---[\s\S]*?[\r\n][ \t]*\.\.\.$` (m flag, lookbehind): a `---` with only spaces and
 * tabs before it on its line (from `from` on), to the first `...` line after it. The close is
 * found from the first such `---`: when there is none after it, there is none after a later one.
 */
const yamlish: Matcher = (text, from) => {
  for (let s = text.indexOf("---", from); s >= 0; s = text.indexOf("---", s + 1)) {
    let p = s;
    while (p > from && isBlank(text.charCodeAt(p - 1))) p--;
    if (!isLineStart(text, p)) continue;
    const e = yamlishClose(text, s + 3);
    return e < 0 ? null : { index: s, length: e - s };
  }
  return null;
};

export const tap: Grammar = {
  fail: { match: result("not ok") },
  pass: { match: result("ok") },
  pragma: { match: pragma },
  bailout: { match: bailout },
  version: { match: version },
  plan: { match: plan },
  subtest: { match: subtest, greedy: true },
  punctuation: { match: oneOf("{}") },
  directive: { match: directive },
  yamlish: { match: yamlish, inside: yaml, alias: "language-yaml" },
};

export const definition: LanguageDefinition = { prism: "tap", grammar: tap };
