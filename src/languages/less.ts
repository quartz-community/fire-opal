// Less as Obsidian has it: prism-less.js, an extension of CSS as prism-css-extras.js leaves it
// (Obsidian loads css-extras before Less). Token types in Obsidian's order: comment, atrule, url,
// selector, string, variable, mixin-usage, property, important, operator, hexcode, color, entity,
// unit, number, function, punctuation. Where Less's copy of CSS has CSS's regex, CSS's pattern is
// reused (`url`, `string`, `important`, `hexcode`, `color`, `entity`, `unit`, `number`,
// `function`, `punctuation`, and the block comment).
import { at, isDigit, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { literal, oneOf } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import { css, cssMatchers } from "./css";
import type { LanguageDefinition } from "./definition";

const AT = 0x40;
const OPEN_PAREN = 0x28;
const CLOSE_PAREN = 0x29;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const SEMICOLON = 0x3b;

function is(text: string, i: number, c: number): boolean {
  return i >= 0 && i < text.length && text.charCodeAt(i) === c;
}

/** `[\w-]` */
const isWordOrDash = (c: number) => c === 0x2d || isWord(c);

/** `[\w-]+` at `i`: the end, or -1. */
function dashWordsEnd(text: string, i: number): number {
  let k = i;
  while (k < text.length && isWordOrDash(text.charCodeAt(k))) k++;
  return k > i ? k : -1;
}

/** `@\{[\w-]+\}` at `i` (an interpolation): the end, or -1. */
function interpolationEnd(text: string, i: number): number {
  if (!is(text, i, AT) || !is(text, i + 1, OPEN_BRACE)) return -1;
  const e = dashWordsEnd(text, i + 2);
  return e >= 0 && is(text, e, CLOSE_BRACE) ? e + 1 : -1;
}

/**
 * `\((?:[^(){}]|\([^(){}]*\))*\)` at `i` (a `(`): the end, or -1. The two units start with
 * different characters and neither is a `)`, so the first `)` the units can't take closes it:
 * giving units back never puts a `)` next.
 */
function parensEnd(text: string, i: number): number {
  let k = i + 1;
  for (;;) {
    const c = at(text, k);
    if (c < 0 || c === OPEN_BRACE || c === CLOSE_BRACE) return -1;
    if (c === CLOSE_PAREN) return k + 1;
    if (c === OPEN_PAREN) {
      let m = k + 1;
      for (;;) {
        const d = at(text, m);
        if (d < 0 || d === OPEN_PAREN || d === OPEN_BRACE || d === CLOSE_BRACE) return -1;
        if (d === CLOSE_PAREN) break;
        m++;
      }
      k = m + 1;
    } else k++;
  }
}

/**
 * The end of a lazy loop `(?:…)*?(?=\s*\{)` that starts at `start` in `text` (a fragment Prism
 * gave a pattern that isn't greedy), where `step(root, k)` is one unit of the loop at `k`: the
 * next position, or -1 where no unit fits. The units' first characters decide which one applies,
 * so where the loop from a position ends doesn't depend on where it started: memoized, on the
 * text the fragment is part of (a memo on the fragment dies with it, and each match leaves a new
 * one). There the loop may stop at a `{` past the fragment, or go on past it: in the fragment
 * both are no match (its end has no `{`); an end inside the fragment before a `{` inside it
 * stands (the path there is the same).
 */
function untilBrace(
  text: string,
  name: string,
  start: number,
  step: (root: string, k: number) => number,
): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, name), start + offset, (k) => {
    if (k >= root.length) return { done: -1 };
    const c = root.charCodeAt(k);
    if (c === OPEN_BRACE || (isSpace(c) && is(root, skipSpace(root, k), OPEN_BRACE)))
      return { done: k };
    const next = step(root, k);
    return next < 0 ? { done: -1 } : next;
  });
  if (e < 0) return -1;
  const end = e - offset;
  return end <= text.length && is(text, skipSpace(text, end), OPEN_BRACE) ? end : -1;
}

// ------------------------------------------------------------------------------------- comment

/** `(^|[^\\])\/\/.*`: a line comment, not after a backslash. */
const lineComment: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "//", from); q >= 0; q = nextOccurrence(text, "//", q + 1)) {
    if (q === 0 ? from !== 0 : q - 1 < from || text.charCodeAt(q - 1) === 0x5c) continue;
    return { index: q, length: nextLineEnd(text, q + 2) - q };
  }
  return null;
};

// ------------------------------------------------------------------------------------- atrule

/** A unit of the at-rule's loop: `\(…\)|[^(){};\s]|\s+(?!\s)` at `k`. */
function atruleUnit(text: string, k: number): number {
  const c = text.charCodeAt(k);
  if (c === OPEN_PAREN) return parensEnd(text, k);
  if (isSpace(c)) return skipSpace(text, k);
  if (c === CLOSE_PAREN || c === OPEN_BRACE || c === CLOSE_BRACE || c === SEMICOLON) return -1;
  return k + 1;
}

/** `@[\w-](?:\(…\)|[^(){};\s]|\s+(?!\s))*?(?=\s*\{)` */
const atrule: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "@", from); q >= 0; q = nextOccurrence(text, "@", q + 1)) {
    if (!isWordOrDash(at(text, q + 1))) continue;
    const end = untilBrace(text, "less-atrule", q + 2, atruleUnit);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

// ----------------------------------------------------------------------------------- selector

/** A unit of the selector's loop: `@\{[\w-]+\}|\(…\)|[^(){};@\s]|\s+(?!\s)` at `k`. */
function selectorUnit(text: string, k: number): number {
  const c = text.charCodeAt(k);
  if (c === AT) return interpolationEnd(text, k);
  return atruleUnit(text, k);
}

/**
 * `(?:@\{[\w-]+\}|[^{};\s@])(?:@\{[\w-]+\}|\(…\)|[^(){};@\s]|\s+(?!\s))*?(?=\s*\{)`: no
 * lookbehind, so any character can start one (a `(` or `)` too, as the first unit). Most starts
 * fail (every character of a declaration is one): the loop from a start that failed fails from
 * every position on its way too, so a later start whose loop begins on that way is no match
 * without a scan (`failed` walks that way along, as far as the starts go).
 */
const selector: Matcher = (text, from) => {
  // a position on the way of a loop that failed (in this text), or -1
  let failed = -1;
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    let first: number;
    if (c === AT) first = interpolationEnd(text, s);
    else if (c === OPEN_BRACE || c === CLOSE_BRACE || c === SEMICOLON || isSpace(c)) continue;
    else first = s + 1;
    if (first < 0) continue;
    // no position on a failed way is at a `{` or at spaces before one: each has a unit
    while (failed >= 0 && failed < first)
      failed = failed < text.length ? selectorUnit(text, failed) : -1;
    if (failed === first) continue;
    const end = untilBrace(text, "less-selector", first, selectorUnit);
    if (end >= 0) return { index: s, length: end - s };
    failed = first;
  }
  return null;
};

/** `@+[\w-]+` */
const selectorVariable: Matcher = (text, from) => {
  for (let s = text.indexOf("@", from); s >= 0; s = text.indexOf("@", s + 1)) {
    let k = s + 1;
    while (is(text, k, AT)) k++;
    const e = dashWordsEnd(text, k);
    if (e >= 0) return { index: s, length: e - s };
    // the `@`s after this one have the same character after them
    s = k - 1;
  }
  return null;
};

// ------------------------------------------------------------------------------------ variable

/** `@[\w-]+\s*:` */
const variableDeclaration: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "@", from); s >= 0; s = nextOccurrence(text, "@", s + 1)) {
    const e = dashWordsEnd(text, s + 1);
    if (e < 0) continue;
    const colon = skipSpace(text, e);
    if (is(text, colon, 0x3a)) return { index: s, length: colon + 1 - s };
  }
  return null;
};

/** `@@?[\w-]+` */
const variableUsage: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "@", from); s >= 0; s = nextOccurrence(text, "@", s + 1)) {
    if (is(text, s + 1, AT)) {
      const e = dashWordsEnd(text, s + 2);
      if (e >= 0) return { index: s, length: e - s };
      continue;
    }
    const e = dashWordsEnd(text, s + 1);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

// --------------------------------------------------------------------------------- mixin-usage

/** The first `(` or `;` at `k` or after it, or -1. */
function nextCallOrEnd(text: string, k: number): number {
  const p = nextOccurrence(text, "(", k);
  const s = nextOccurrence(text, ";", k);
  return p < 0 ? s : s < 0 ? p : Math.min(p, s);
}

/**
 * `([{;]\s*)[.#](?!\d)[\w-].*?(?=[(;])`: after a `{` or `;` and spaces, a `.` or `#`, a `[\w-]`
 * that isn't a digit, then up to the first `(` or `;` on the line (the lazy `.*?` stops at the
 * first one; a line terminator first is no match).
 */
const mixinUsage: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c !== OPEN_BRACE && c !== SEMICOLON) continue;
    const p = skipSpace(text, s + 1);
    const d = at(text, p);
    if (d !== 0x2e && d !== 0x23) continue;
    const n = at(text, p + 1);
    if (n < 0 || isDigit(n) || !isWordOrDash(n)) continue;
    const e = nextCallOrEnd(text, p + 2);
    if (e >= 0 && nextLineEnd(text, p + 2) >= e) return { index: p, length: e - p };
  }
  return null;
};

// ------------------------------------------------------------------------------------ property

/**
 * `(?:@\{[\w-]+\}|[\w-])+(?:\+_?)?(?=\s*:)`: the whole run of names and interpolations (giving
 * one back puts a `@` or `[\w-]` next, which neither `+` nor the lookahead takes), then `+_`,
 * `+` or nothing, the first one followed by spaces and a `:`. A start inside the run ends where
 * the run does (or, inside an interpolation, at its `}`), so it fails too.
 */
const property: Matcher = (text, from) => {
  const unit = (k: number) =>
    isWordOrDash(at(text, k)) ? k + 1 : at(text, k) === AT ? interpolationEnd(text, k) : -1;
  for (let s = from; s < text.length; s++) {
    let e = unit(s);
    if (e < 0) continue;
    for (let n = unit(e); n >= 0; n = unit(e)) e = n;
    const colon = (k: number) => is(text, skipSpace(text, k), 0x3a);
    if (is(text, e, 0x2b)) {
      if (is(text, e + 1, 0x5f) && colon(e + 2)) return { index: s, length: e + 2 - s };
      if (colon(e + 1)) return { index: s, length: e + 1 - s };
    }
    if (colon(e)) return { index: s, length: e - s };
    s = e - 1;
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

export const less: Grammar = {
  comment: [{ match: cssMatchers.comment }, { match: lineComment }],
  atrule: { match: atrule, inside: { punctuation: { match: oneOf(":()") } } },
  url: css.url,
  selector: { match: selector, inside: { variable: { match: selectorVariable } } },
  string: css.string,
  variable: [
    { match: variableDeclaration, inside: { punctuation: { match: literal(":") } } },
    { match: variableUsage },
  ],
  "mixin-usage": { match: mixinUsage, alias: "function" },
  property: { match: property },
  important: css.important,
  operator: { match: oneOf("+-*/") },
  hexcode: css.hexcode,
  color: css.color,
  entity: css.entity,
  unit: css.unit,
  number: css.number,
  function: css.function,
  punctuation: css.punctuation,
};

export const definition: LanguageDefinition = { prism: "less", grammar: less };
