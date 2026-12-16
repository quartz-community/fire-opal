// SCSS as Obsidian has it: prism-scss.js, which extends CSS as Obsidian has it (css-extras loads
// first, so the copy has its selector parts, hexcode, color, unit, number and function). Token
// types in Obsidian's order. CSS's patterns are reused where SCSS's copy has the same regex.
import { at, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { memo, memoized, nextBlockClose, nextLineEnd } from "../core/textindex";
import { css } from "./css";
import type { LanguageDefinition } from "./definition";

function is(text: string, i: number, c: string): boolean {
  return i < text.length && text.charCodeAt(i) === c.charCodeAt(0);
}

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

const isLetter = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
/** `[-\w]` */
const isWordOrDash = (c: number) => c === 0x2d || isWord(c);

/** `[-\w]+` at `i`: the end, or -1. */
function dashWordsEnd(text: string, i: number): number {
  let k = i;
  while (k < text.length && isWordOrDash(text.charCodeAt(k))) k++;
  return k > i ? k : -1;
}

/** `#\{\$[-\w]+\}` at `i`: the end, or -1. */
function interpolationEnd(text: string, i: number): number {
  if (!is(text, i, "#") || !is(text, i + 1, "{") || !is(text, i + 2, "$")) return -1;
  const e = dashWordsEnd(text, i + 3);
  return e >= 0 && is(text, e, "}") ? e + 1 : -1;
}

/** `\$[-\w]+` at `i`: the end, or -1. */
function dollarEnd(text: string, i: number): number {
  return is(text, i, "$") ? dashWordsEnd(text, i + 1) : -1;
}

// ------------------------------------------------------------------------------------- comment

/**
 * `(^|[^\\])(?:\/\*[\s\S]*?\*\/|\/\/.*)`: a block comment (needs its `*\/`) or a line comment,
 * not after a backslash.
 */
const comment: Matcher = (text, from) => {
  // the comment's `/` at `q`: at 0 (`^`), or after a character that is at `from` or later
  for (let q = text.indexOf("/", from); q >= 0; q = text.indexOf("/", q + 1)) {
    if (q > 0 && (q - 1 < from || text.charCodeAt(q - 1) === 0x5c)) continue;
    const c = at(text, q + 1);
    if (c === 0x2a) {
      const close = nextBlockClose(text, q + 2);
      if (close >= 0) return { index: q, length: close + 2 - q };
    } else if (c === 0x2f) {
      return { index: q, length: nextLineEnd(text, q + 2) - q };
    }
  }
  return null;
};

// ------------------------------------------------------------------------------------- keyword

const AT_KEYWORDS = [
  "content",
  "debug",
  "each",
  "else",
  "extend",
  "for",
  "forward",
  "function",
  "if",
  "import",
  "include",
  "mixin",
  "return",
  "use",
  "warn",
  "while",
];

/** `@(?:content|…|else(?: if)?|…|while)\b` (i flag) */
const atKeyword: Matcher = (text, from) => {
  for (let s = text.indexOf("@", from); s >= 0; s = text.indexOf("@", s + 1)) {
    for (const w of AT_KEYWORDS) {
      if (!startsWithI(text, w, s + 1)) continue;
      const e = s + 1 + w.length;
      // `else if` first (the group is greedy), then `else`
      if (w === "else" && is(text, e, " ") && startsWithI(text, "if", e + 1)) {
        if (!isWord(at(text, e + 3))) return { index: s, length: e + 3 - s };
      }
      if (!isWord(at(text, e))) return { index: s, length: e - s };
    }
  }
  return null;
};

/** `( )(?:from|through)(?= )` */
const rangeKeyword: Matcher = (text, from) => {
  for (let s = text.indexOf(" ", from); s >= 0; s = text.indexOf(" ", s + 1)) {
    for (const w of ["from", "through"]) {
      if (text.startsWith(w, s + 1) && is(text, s + 1 + w.length, " "))
        return { index: s + 1, length: w.length };
    }
  }
  return null;
};

// -------------------------------------------------------------------------------------- atrule

/**
 * `@[\w-](?:\([^()]+\)|[^()\s]|\s+(?!\s))*?(?=\s+[{;])`: as short as it can be, up to the spaces
 * before a `{` or `;` (not included). Each position has one way on (a `(…)` group, a character,
 * or all the spaces), so the first position where the lookahead holds ends it; a `)` or a `(`
 * without its flat `)` ends it without a match.
 */
const atrule: Matcher = (text, from) => {
  const m = memo(text, "scss-atrule");
  for (let q = text.indexOf("@", from); q >= 0; q = text.indexOf("@", q + 1)) {
    if (!isWordOrDash(at(text, q + 1))) continue;
    // where the at-rule from a position ends doesn't depend on where it started
    const end = memoized(m, q + 2, (k) => {
      if (k >= text.length) return { done: -1 };
      const c = text.charCodeAt(k);
      if (isSpace(c)) {
        const r = skipSpace(text, k);
        if (r < text.length && (text.charCodeAt(r) === 0x7b || text.charCodeAt(r) === 0x3b))
          return { done: k };
        return r >= text.length ? { done: -1 } : r;
      }
      if (c === 0x28) {
        let e = k + 1;
        while (e < text.length && text.charCodeAt(e) !== 0x28 && text.charCodeAt(e) !== 0x29) e++;
        return e > k + 1 && is(text, e, ")") ? e + 1 : { done: -1 };
      }
      return c === 0x29 ? { done: -1 } : k + 1;
    });
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** `@[\w-]+` */
const rule: Matcher = (text, from) => {
  for (let q = text.indexOf("@", from); q >= 0; q = text.indexOf("@", q + 1)) {
    const e = dashWordsEnd(text, q + 1);
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

// ----------------------------------------------------------------------------------------- url

/** `[-a-z]` (i flag) */
const isUrlPrefixChar = (c: number) => c === 0x2d || isLetter(c);

/**
 * `(?:[-a-z]+-)?url(?=\()` (i flag): `url(` with the run of letters and dashes before it when
 * that run ends with `-url(` (the prefix's `[-a-z]+` takes the whole run up to that `-`).
 */
const url: Matcher = (text, from) => {
  for (let c = text.indexOf("(", from + 3); c >= 0; c = text.indexOf("(", c + 1)) {
    const u = c - 3;
    if (!startsWithI(text, "url", u)) continue;
    // the run of `[-a-z]` before it, from `from` on: a match starts at the run's first character
    let s = u;
    while (s > from && isUrlPrefixChar(text.charCodeAt(s - 1))) s--;
    if (s <= u - 2 && is(text, u - 1, "-")) return { index: s, length: c - s };
    return { index: u, length: 3 };
  }
  return null;
};

// ------------------------------------------------------------------------------------ selector

/** `[@;{}()]`: what ends the characters of a selector. */
const isSelectorStop = (c: number) =>
  c === 0x40 || c === 0x3b || c === 0x7b || c === 0x7d || c === 0x28 || c === 0x29;

/** The first `[@;{}()]` at or after `i`, or the end of the text. */
function nextSelectorStop(text: string, i: number): number {
  while (i < text.length && !isSelectorStop(text.charCodeAt(i))) i++;
  return i;
}

/** `\{(?:\}|\s|[^}][^:{}]*[:{][^}])` at `b` (a `{`). */
function blockAhead(text: string, b: number): boolean {
  const c = at(text, b + 1);
  if (c < 0) return false;
  if (c === 0x7d || isSpace(c)) return true;
  let x = b + 2;
  while (x < text.length) {
    const d = text.charCodeAt(x);
    if (d === 0x3a || d === 0x7b || d === 0x7d) break;
    x++;
  }
  if (x >= text.length || text.charCodeAt(x) === 0x7d) return false;
  const d = at(text, x + 1);
  return d >= 0 && d !== 0x7d;
}

/**
 * `(?=\S)[^@;{}()]?(?:[^@;{}()\s]|\s+(?!\s)|#\{\$[-\w]+\})+(?=\s*\{(?:\}|\s|[^}][^:{}]*[:{][^}]))`.
 *
 * The loop takes every character up to the first `[@;{}()]` (spaces included); it can only end
 * there (anywhere before, `\s*\{` doesn't hold, or holds as it does there). There, a `{` with
 * the lookahead's block after it ends the selector; else, if the `{` opens an interpolation
 * (`#{$name}`, the `#` taken as a character first, then backtracked into the interpolation),
 * the loop goes on after it to the next stop. So every start before a stop ends alike.
 */
const selector: Matcher = (text, from) => {
  const m = memo(text, "scss-selector");
  let s = from;
  for (;;) {
    while (s < text.length && (isSpace(text.charCodeAt(s)) || isSelectorStop(text.charCodeAt(s))))
      s++;
    if (s >= text.length) return null;
    const stop = nextSelectorStop(text, s + 1);
    // the end from a stop doesn't depend on where the selector started
    const end = memoized(m, stop, (p) => {
      if (!is(text, p, "{")) return { done: -1 };
      if (blockAhead(text, p)) return { done: p };
      if (!is(text, p - 1, "#")) return { done: -1 };
      const e = interpolationEnd(text, p - 1);
      return e < 0 ? { done: -1 } : nextSelectorStop(text, e);
    });
    if (end >= 0) return { index: s, length: end - s };
    // every start before this stop ends alike
    s = stop + 1;
  }
};

// ------------------------------------------------------------------------------ names, values

/** `\$[-\w]+|#\{\$[-\w]+\}` */
const variable: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x24) {
      const e = dollarEnd(text, s);
      if (e >= 0) return { index: s, length: e - s };
    } else if (c === 0x23) {
      const e = interpolationEnd(text, s);
      if (e >= 0) return { index: s, length: e - s };
    }
  }
  return null;
};

/** One step of `(?:[-\w]|\$[-\w]|#\{\$[-\w]+\})` at `i`: the end, or -1. */
function propertyPartEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c < 0) return -1;
  if (isWordOrDash(c)) return i + 1;
  if (c === 0x24) return isWordOrDash(at(text, i + 1)) ? i + 2 : -1;
  if (c === 0x23) return interpolationEnd(text, i);
  return -1;
}

/**
 * `(?:[-\w]|\$[-\w]|#\{\$[-\w]+\})+(?=\s*:)`: each position has one way on, and only the last
 * can have `\s*:` after it. A start inside a run that fails ends at the same place (or at an
 * interpolation's `}`), so it fails too.
 */
const property: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    let e = propertyPartEnd(text, s);
    if (e < 0) continue;
    for (let n = propertyPartEnd(text, e); n >= 0; n = propertyPartEnd(text, e)) e = n;
    if (is(text, skipSpace(text, e), ":")) return { index: s, length: e - s };
    s = e;
  }
  return null;
};

/** `%[-\w]+` */
const placeholder: Matcher = (text, from) => {
  for (let s = text.indexOf("%", from); s >= 0; s = text.indexOf("%", s + 1)) {
    const e = dashWordsEnd(text, s + 1);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

/** `&` */
const parent: Matcher = (text, from) => {
  const s = text.indexOf("&", from);
  return s < 0 ? null : { index: s, length: 1 };
};

/** `\b(?:a|b|…)\b` with the i flag. */
function wordsI(list: readonly string[]): Matcher {
  return (text, from) => {
    for (let i = from; i < text.length; i++) {
      if (!isWord(text.charCodeAt(i))) continue;
      if (i === 0 || !isWord(text.charCodeAt(i - 1))) {
        for (const w of list) {
          if (startsWithI(text, w, i) && !isWord(at(text, i + w.length)))
            return { index: i, length: w.length };
        }
      }
      while (i + 1 < text.length && isWord(text.charCodeAt(i + 1))) i++;
    }
    return null;
  };
}

/** `\b(?:a|b|…)\b` */
function wordsExact(list: readonly string[]): Matcher {
  return (text, from) => {
    for (let i = from; i < text.length; i++) {
      if (!isWord(text.charCodeAt(i))) continue;
      if (i === 0 || !isWord(text.charCodeAt(i - 1))) {
        for (const w of list) {
          if (text.startsWith(w, i) && !isWord(at(text, i + w.length)))
            return { index: i, length: w.length };
        }
      }
      while (i + 1 < text.length && isWord(text.charCodeAt(i + 1))) i++;
    }
    return null;
  };
}

/** `\B!(?:default|optional)\b` (i flag) */
const statement: Matcher = (text, from) => {
  for (let s = text.indexOf("!", from); s >= 0; s = text.indexOf("!", s + 1)) {
    if (isWord(at(text, s - 1))) continue;
    for (const w of ["default", "optional"]) {
      if (startsWithI(text, w, s + 1) && !isWord(at(text, s + 1 + w.length)))
        return { index: s, length: 1 + w.length };
    }
  }
  return null;
};

/** `(?:[-+*\/%]|[=!]=|<=?|>=?|and|not|or)` at `q` followed by `\s`: the end, or -1. */
function operatorEnd(text: string, q: number): number {
  const c = at(text, q);
  const spaced = (e: number) => (e < text.length && isSpace(text.charCodeAt(e)) ? e : -1);
  if (c === 0x2d || c === 0x2b || c === 0x2a || c === 0x2f || c === 0x25) return spaced(q + 1);
  if ((c === 0x3d || c === 0x21) && is(text, q + 1, "=")) return spaced(q + 2);
  if (c === 0x3c || c === 0x3e) {
    if (is(text, q + 1, "=")) {
      const e = spaced(q + 2);
      if (e >= 0) return e;
    }
    return spaced(q + 1);
  }
  for (const w of ["and", "not", "or"]) {
    if (text.startsWith(w, q)) return spaced(q + w.length);
  }
  return -1;
}

/** `(\s)(?:[-+*\/%]|[=!]=|<=?|>=?|and|not|or)(?=\s)` */
const operator: Matcher = (text, from) => {
  for (let s = from; s + 2 < text.length; s++) {
    if (!isSpace(text.charCodeAt(s))) continue;
    const e = operatorEnd(text, s + 1);
    if (e >= 0) return { index: s + 1, length: e - s - 1 };
  }
  return null;
};

// ------------------------------------------------------------------------------------- grammar

export const scss: Grammar = {};

const variablePattern = { match: variable };

Object.assign(scss, {
  comment: { match: comment },
  keyword: [{ match: atKeyword }, { match: rangeKeyword }],
  atrule: { match: atrule, inside: { rule: { match: rule }, rest: scss } },
  url: { match: url },
  selector: {
    match: selector,
    inside: {
      parent: { match: parent, alias: "important" },
      placeholder: { match: placeholder },
      variable: variablePattern,
    },
  },
  string: css.string,
  property: { match: property, inside: { variable: variablePattern } },
  variable: variablePattern,
  important: css.important,
  hexcode: css.hexcode,
  color: css.color,
  entity: css.entity,
  unit: css.unit,
  number: css.number,
  "module-modifier": { match: wordsI(["as", "hide", "show", "with"]), alias: "keyword" },
  placeholder: { match: placeholder, alias: "selector" },
  statement: { match: statement, alias: "keyword" },
  boolean: { match: wordsExact(["false", "true"]) },
  null: { match: wordsExact(["null"]), alias: "keyword" },
  operator: { match: operator },
  function: css.function,
  punctuation: css.punctuation,
} satisfies Grammar);

export const definition: LanguageDefinition = { prism: "scss", grammar: scss };
