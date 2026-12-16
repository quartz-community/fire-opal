// Sass (the indented syntax) as Obsidian has it: prism-sass.js, which extends CSS as Obsidian has
// it (css-extras is loaded first, so its `variable`, `operator`, `hexcode`, `color`, `entity`,
// `unit`, `number` and `function` are in the copy), replaces `comment`, drops `atrule`,
// `property` and `important`, adds whole-line patterns (`atrule-line`, `variable-line`,
// `property-line`) and replaces `selector`. No other component changes it, and it has no hook.
// Token types in Obsidian's order.
//
// The whole-line patterns (`comment`, `atrule-line`, `variable-line`, `property-line`,
// `selector`) are greedy and anchored with `^` and the `m` flag: their candidates are line starts
// (the text's start, or after `\n`, `\r`, U+2028 or U+2029), and their match at a line start
// doesn't depend on where the search began. In a long text each keeps a table of the line starts
// where it matches (one pass, made on first use) and the matches it computed, so a search (Prism
// searches again after every match, and on every rematch) is a binary search.
import { at, isBoundary, isLineStart, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, nextLineEnd } from "../core/textindex";
import { css, cssMatchers } from "./css";
import type { LanguageDefinition } from "./definition";

const SPACE = 0x20;
const TAB = 0x09;
const CR = 0x0d;
const LF = 0x0a;
const COMMA = 0x2c;
const COLON = 0x3a;

/** `[ \t]` */
const isBlank = (c: number) => c === SPACE || c === TAB;

/** The end of the `[ \t]*` that starts at `i`. */
function skipBlanks(text: string, i: number): number {
  while (i < text.length && isBlank(text.charCodeAt(i))) i++;
  return i;
}

/** The first line start (`^` with `m`) at `i` or later, or -1. */
function lineStartFrom(text: string, i: number): number {
  if (i > text.length) return -1;
  if (isLineStart(text, i)) return i;
  const e = nextLineEnd(text, i);
  return e < text.length ? e + 1 : -1;
}

/** The end of the `.*` that starts at `i` (`.+` if `e > i`). */
const restOfLine = (text: string, i: number) => nextLineEnd(text, i);

/** The first value in `sorted` at or after `from`, or -1. */
function firstFrom(sorted: Int32Array, from: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < from) lo = mid + 1;
    else hi = mid;
  }
  return lo < sorted.length ? sorted[lo]! : -1;
}

interface LineTables {
  /** The line starts where the pattern matches, ascending. */
  starts: Int32Array;
  /** The matches computed so far, by line start. */
  matches: Map<number, Match>;
}

const tables = new WeakMap<Map<number, number>, LineTables>();

/**
 * A pattern anchored at line starts: `matches(text, p)` says whether it matches at line start `p`
 * (a quick test), `at(text, p)` gives the match there. The leftmost line start at `from` or
 * later that matches.
 */
function atLineStarts(
  name: string,
  matches: (text: string, p: number) => boolean,
  atLine: (text: string, p: number) => Match,
): Matcher {
  return (text, from) => {
    const m = memo(text, name)();
    if (!m) {
      for (let p = lineStartFrom(text, from); p >= 0; p = lineStartFrom(text, p + 1)) {
        if (matches(text, p)) return atLine(text, p);
      }
      return null;
    }
    let t = tables.get(m);
    if (!t) {
      const found: number[] = [];
      for (let p = 0; ;) {
        if (matches(text, p)) found.push(p);
        let e = p;
        while (e < text.length && !isLineTerminator(text.charCodeAt(e))) e++;
        if (e >= text.length) break;
        p = e + 1;
      }
      t = { starts: Int32Array.from(found), matches: new Map() };
      tables.set(m, t);
    }
    const p = firstFrom(t.starts, from);
    if (p < 0) return null;
    let match = t.matches.get(p);
    if (!match) {
      match = atLine(text, p);
      t.matches.set(p, match);
    }
    return { index: match.index, length: match.length };
  };
}

// ------------------------------------------------------------------------------------- comment

/** `^([ \t]*)\/[\/*]` at line start `p`. */
function commentStarts(text: string, p: number): boolean {
  const i = skipBlanks(text, p);
  const c = at(text, i + 1);
  return at(text, i) === 0x2f && (c === 0x2f || c === 0x2a);
}

/**
 * `^([ \t]*)\/[\/*].*(?:(?:\r?\n|\r)\1[ \t].+)*` (lookbehind) at line start `p`: the first line,
 * then each next line (after `\r\n`, `\n` or `\r`, not U+2028 or U+2029) that has the same indent
 * and at least one more `[ \t]`, and a character after it.
 */
function commentAt(text: string, p: number): Match {
  const i = skipBlanks(text, p);
  const indent = i - p;
  // `\1`: the same indent, character for character
  const indentText = text.slice(p, i);
  let e = restOfLine(text, i + 2);
  for (;;) {
    const c = at(text, e);
    let n: number;
    if (c === CR && at(text, e + 1) === LF) n = e + 2;
    else if (c === CR || c === LF) n = e + 1;
    else break;
    if (!text.startsWith(indentText, n)) break;
    const b = n + indent;
    if (!isBlank(at(text, b))) break;
    const end = restOfLine(text, b + 1);
    if (end === b + 1) break;
    e = end;
  }
  return { index: i, length: e - i };
}

// ------------------------------------------------------------------------- atrule, variable lines

/** `^(?:[ \t]*)[X].+` at line start `p`: the indent, a first character `first` accepts, more. */
function wholeLine(first: (c: number) => boolean) {
  const matches = (text: string, p: number) => {
    const i = skipBlanks(text, p);
    if (i + 1 >= text.length || !first(text.charCodeAt(i))) return false;
    return !isLineTerminator(text.charCodeAt(i + 1));
  };
  const atLine = (text: string, p: number): Match => ({
    index: p,
    length: restOfLine(text, skipBlanks(text, p) + 1) - p,
  });
  return [matches, atLine] as const;
}

/** `(?:@[\w-]+|[+=])` */
const atruleName: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x2b || c === 0x3d) return { index: s, length: 1 };
    if (c === 0x40) {
      let e = s + 1;
      while (e < text.length && isWordOrDash(text.charCodeAt(e))) e++;
      if (e > s + 1) return { index: s, length: e - s };
    }
  }
  return null;
};

// ----------------------------------------------------------------------------------- property

/** `[^:\s]` */
const isPlain = (c: number) => c !== COLON && !isSpace(c);

/** The end of the `[^:\s]*` that starts at `i`. */
function plainEnd(text: string, i: number): number {
  while (i < text.length && isPlain(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `^[ \t]*(?:[^:\s]+ *:.*|:[^:\s].*)` at line start `p`: the end, or -1. `[^:\s]+` stops at a
 * colon or a space and can't give back (a `[^:\s]` is neither ` ` nor `:`), so it is the run up
 * to there, spaces (U+0020 only) and a colon.
 */
function propertyLineEnd(text: string, p: number): number {
  const i = skipBlanks(text, p);
  const e = plainEnd(text, i);
  if (e > i) {
    let s = e;
    while (at(text, s) === SPACE) s++;
    return at(text, s) === COLON ? restOfLine(text, s + 1) : -1;
  }
  if (at(text, i) === COLON && i + 1 < text.length && isPlain(text.charCodeAt(i + 1)))
    return restOfLine(text, i + 2);
  return -1;
}

/** `[^:\s]+(?=\s*:)` */
const propertyName: Matcher = (text, from) => {
  for (let s = from; s < text.length;) {
    if (!isPlain(text.charCodeAt(s))) {
      s++;
      continue;
    }
    const e = plainEnd(text, s);
    let k = e;
    while (k < text.length && isSpace(text.charCodeAt(k))) k++;
    if (at(text, k) === COLON) return { index: s, length: e - s };
    // a start inside the run ends at the same place
    s = e;
  }
  return null;
};

/** `(:)[^:\s]+` (lookbehind) */
const propertyAfterColon: Matcher = (text, from) => {
  for (let s = text.indexOf(":", from); s >= 0; s = text.indexOf(":", s + 1)) {
    const e = plainEnd(text, s + 1);
    if (e > s + 1) return { index: s + 1, length: e - s - 1 };
  }
  return null;
};

// ------------------------------------------------------------------------- variables, operators

/** `[-\w]` */
const isWordOrDash = (c: number) => c === 0x2d || isWord(c);

/** `\$[-\w]+|#\{\$[-\w]+\}` */
const sassVariable: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x24) {
      let e = s + 1;
      while (e < text.length && isWordOrDash(text.charCodeAt(e))) e++;
      if (e > s + 1) return { index: s, length: e - s };
    } else if (c === 0x23 && at(text, s + 1) === 0x7b && at(text, s + 2) === 0x24) {
      let e = s + 3;
      while (e < text.length && isWordOrDash(text.charCodeAt(e))) e++;
      if (e > s + 3 && at(text, e) === 0x7d) return { index: s, length: e + 1 - s };
    }
  }
  return null;
};

/** `[+*\/%]|[=!]=|<=?|>=?|\b(?:and|not|or)\b` */
const sassOperator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    switch (c) {
      case 0x2b: // +
      case 0x2a: // *
      case 0x2f: // /
      case 0x25: // %
        return { index: s, length: 1 };
      case 0x3d: // =
      case 0x21: // !
        if (at(text, s + 1) === 0x3d) return { index: s, length: 2 };
        break;
      case 0x3c: // <
      case 0x3e: // >
        return { index: s, length: at(text, s + 1) === 0x3d ? 2 : 1 };
      case 0x61: // a
      case 0x6e: // n
      case 0x6f: // o
        if (!isBoundary(text, s)) break;
        for (const w of ["and", "not", "or"]) {
          if (text.startsWith(w, s) && isBoundary(text, s + w.length))
            return { index: s, length: w.length };
        }
    }
  }
  return null;
};

/** `(\s)-(?=\s)` (lookbehind) */
const spacedMinus: Matcher = (text, from) => {
  for (let s = text.indexOf("-", from + 1); s >= 0; s = text.indexOf("-", s + 1)) {
    if (isSpace(text.charCodeAt(s - 1)) && s + 1 < text.length && isSpace(text.charCodeAt(s + 1)))
      return { index: s, length: 1 };
  }
  return null;
};

// ------------------------------------------------------------------------------------ selector

/** `[^,\r\n]` */
const isSelectorChar = (c: number) => c !== COMMA && c !== CR && c !== LF;

/** The end of the `[^,\r\n]*` that starts at `i`. */
function selectorRunEnd(text: string, i: number): number {
  while (i < text.length && isSelectorChar(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `(?:,[^,\r\n]+|[^,\r\n]*)(?:,[^,\r\n]+)*` at `i`: the run, then each comma with a run after
 * it (the first alternative is the second's run after one more comma: the same end).
 */
function selectorPartEnd(text: string, i: number): number {
  const m = memo(text, "sass-selector-stops")();
  if (m) {
    // the end doesn't depend on where the part starts: the first stop at `i` or later
    let stops = stopTables.get(m);
    if (!stops) {
      stops = selectorStops(text);
      stopTables.set(m, stops);
    }
    const e = firstFrom(stops, i);
    return e < 0 ? text.length : e;
  }
  let e = selectorRunEnd(text, i);
  while (at(text, e) === COMMA && e + 1 < text.length && isSelectorChar(text.charCodeAt(e + 1)))
    e = selectorRunEnd(text, e + 2);
  return e;
}

const stopTables = new WeakMap<Map<number, number>, Int32Array>();

/**
 * Where a selector part stops, ascending: each `\r` and `\n`, and each comma not followed by a
 * `[^,\r\n]`. A selector at every line start of a long line (lines cut by U+2028 or U+2029,
 * which `[^,\r\n]` takes, each start inside an earlier token, so Prism searches again from the
 * next) would otherwise scan to the line's end from each.
 */
function selectorStops(text: string): Int32Array {
  const found: number[] = [];
  for (let q = 0; q < text.length; q++) {
    const c = text.charCodeAt(q);
    if (c === CR || c === LF) found.push(q);
    else if (c === COMMA && (q + 1 >= text.length || !isSelectorChar(text.charCodeAt(q + 1))))
      found.push(q);
  }
  return Int32Array.from(found);
}

/** `^([ \t]*)\S` at line start `p`. */
function selectorStarts(text: string, p: number): boolean {
  const i = skipBlanks(text, p);
  return i < text.length && !isSpace(text.charCodeAt(i));
}

/**
 * `^([ \t]*)\S PART (?:,(?:\r?\n|\r)\1[ \t]+\S PART)*` (lookbehind) at line start `p`: the first
 * line's selector, then each next line, after a comma that ends a line, that has the same indent,
 * one or more `[ \t]` more and a character that isn't a space.
 */
function selectorAt(text: string, p: number): Match {
  const i = skipBlanks(text, p);
  const indent = i - p;
  // `\1`: the same indent, character for character
  const indentText = text.slice(p, i);
  let e = selectorPartEnd(text, i + 1);
  while (at(text, e) === COMMA) {
    const c = at(text, e + 1);
    let n: number;
    if (c === CR && at(text, e + 2) === LF) n = e + 3;
    else if (c === CR || c === LF) n = e + 2;
    else break;
    if (!text.startsWith(indentText, n)) break;
    const b = n + indent;
    if (!isBlank(at(text, b))) break;
    const q = skipBlanks(text, b);
    if (q >= text.length || isSpace(text.charCodeAt(q))) break;
    e = selectorPartEnd(text, q + 1);
  }
  return { index: i, length: e - i };
}

// -------------------------------------------------------------------------------------- grammar

const [atruleLineStarts, atruleLineAt] = wholeLine((c) => c === 0x40 || c === 0x2b || c === 0x3d);
const [variableLineStarts, variableLineAt] = wholeLine((c) => c === 0x24);

const variablePattern: Pattern = { match: sassVariable };
const operatorPatterns: Pattern[] = [{ match: sassOperator }, { match: spacedMinus }];

export const sass: Grammar = {
  comment: {
    match: atLineStarts("sass-comment", commentStarts, commentAt),
    greedy: true,
  },
  "atrule-line": {
    match: atLineStarts("sass-atrule-line", atruleLineStarts, atruleLineAt),
    greedy: true,
    inside: { atrule: { match: atruleName } },
  },
  url: css.url,
  string: css.string,
  variable: css.variable,
  "variable-line": {
    match: atLineStarts("sass-variable-line", variableLineStarts, variableLineAt),
    greedy: true,
    inside: {
      punctuation: { match: oneOf(":") },
      variable: variablePattern,
      operator: operatorPatterns,
    },
  },
  "property-line": {
    match: atLineStarts(
      "sass-property-line",
      (text, p) => propertyLineEnd(text, p) >= 0,
      (text, p) => ({ index: p, length: propertyLineEnd(text, p) - p }),
    ),
    greedy: true,
    inside: {
      property: [{ match: propertyName }, { match: propertyAfterColon }],
      punctuation: { match: oneOf(":") },
      variable: variablePattern,
      operator: operatorPatterns,
      important: { match: cssMatchers.important },
    },
  },
  operator: css.operator,
  hexcode: css.hexcode,
  color: css.color,
  entity: css.entity,
  unit: css.unit,
  number: css.number,
  function: css.function,
  selector: {
    match: atLineStarts("sass-selector", selectorStarts, selectorAt),
    greedy: true,
  },
  punctuation: css.punctuation,
};

export const definition: LanguageDefinition = { prism: "sass", grammar: sass };
