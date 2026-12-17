// Wren as Obsidian has it: prism-wren.js. Token types in Obsidian's order. A string's
// interpolation `%( … )` is Wren again (the grammar is inside itself).
import { at, isBoundary, isDigit, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const SLASH = 0x2f;
const STAR = 0x2a;
const BACKSLASH = 0x5c;
const QUOTE = 0x22;
const PERCENT = 0x25;
const OPEN = 0x28;
const CLOSE = 0x29;

/** `\w*` from `i`: the end. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

// ---------------------------------------------------------------------------------------------
// Comments

/**
 * The body of a block comment at nesting `depth` (1 to 3) from `k` (after its `/*`), and its
 * `*\/`: the end, or -1. Each character has one way through the loop (`[^*\/]`, `*` not before
 * `/`, `/` not before `*`, a nested comment at `/*`), and no position it passes starts a `*\/`,
 * so the comment closes at the first `*\/` or nowhere. At depth 3 a `/*` ends it: no match.
 */
function blockBodyEnd(text: string, k: number, depth: number): number {
  return memoized(memo(text, `wren-block-${depth}`), k, (p) => {
    if (p >= text.length) return { done: -1 };
    const c = text.charCodeAt(p);
    const n = at(text, p + 1);
    if (c === STAR && n === SLASH) return { done: p + 2 };
    if (c === SLASH && n === STAR) {
      if (depth === 3) return { done: -1 };
      const e = blockBodyEnd(text, p + 2, depth + 1);
      return e < 0 ? { done: -1 } : e;
    }
    return p + 1;
  });
}

/** `\/\*(?:[^*\/]|\*(?!\/)|\/(?!\*)|<3 levels of nesting>)*\*\/` */
const blockComment: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "/*", from); s >= 0; s = nextOccurrence(text, "/*", s + 1)) {
    const e = blockBodyEnd(text, s + 2, 1);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

/** `(^|[^\\:])\/\/.*` */
const lineComment: Matcher = (text, from) => {
  for (
    let q = nextOccurrence(text, "//", from === 0 ? 0 : from + 1);
    q >= 0;
    q = nextOccurrence(text, "//", q + 1)
  ) {
    if (q > 0) {
      const b = text.charCodeAt(q - 1);
      if (b === BACKSLASH || b === 0x3a) continue;
    }
    return { index: q, length: nextLineEnd(text, q + 2) - q };
  }
  return null;
};

/** `"""[\s\S]*?"""` */
const tripleQuoted: Matcher = (text, from) => {
  const s = nextOccurrence(text, '"""', from);
  if (s < 0) return null;
  const c = nextOccurrence(text, '"""', s + 3);
  return c < 0 ? null : { index: s, length: c + 3 - s };
};

// ---------------------------------------------------------------------------------------------
// Strings and interpolations

/**
 * `\((?:[^()]|\((?:[^()]|\([^)]*\))*\))*\)` at `k` (a `(`), the parentheses nested `depth` deep
 * (1: the outer pair): the end, or -1. One way through: a `)` closes, a `(` opens the next
 * level (at level 3 the first `)` closes, whatever is before it).
 */
function parenEnd(text: string, k: number, depth: number): number {
  if (depth === 3) {
    const c = nextOccurrence(text, ")", k + 1);
    return c < 0 ? -1 : c + 1;
  }
  return memoized(memo(text, `wren-paren-${depth}`), k + 1, (p) => {
    if (p >= text.length) return { done: -1 };
    const c = text.charCodeAt(p);
    if (c === CLOSE) return { done: p + 1 };
    if (c === OPEN) {
      const e = parenEnd(text, p, depth + 1);
      return e < 0 ? { done: -1 } : e;
    }
    return p + 1;
  });
}

/**
 * `(?:[^\\"%]|\\[\s\S]|%(?!\()|%\(…\))*"` from `k` (after the opening quote): the end, or -1.
 * Each character has one way through the loop and none of them starts at a `"` it passed, so
 * the string closes at the first `"` the loop stops at, or nowhere.
 */
function stringEnd(text: string, k: number): number {
  return memoized(memo(text, "wren-string"), k, (p) => {
    if (p >= text.length) return { done: -1 };
    const c = text.charCodeAt(p);
    if (c === QUOTE) return { done: p + 1 };
    if (c === BACKSLASH) return p + 1 < text.length ? p + 2 : { done: -1 };
    if (c === PERCENT && at(text, p + 1) === OPEN) {
      const e = parenEnd(text, p + 1, 1);
      return e < 0 ? { done: -1 } : e;
    }
    return p + 1;
  });
}

/** `(^|[^\\"])"…"` */
const stringLiteral: Matcher = (text, from) => {
  for (
    let q = nextOccurrence(text, '"', from === 0 ? 0 : from + 1);
    q >= 0;
    q = nextOccurrence(text, '"', q + 1)
  ) {
    if (q > 0) {
      const b = text.charCodeAt(q - 1);
      if (b === BACKSLASH || b === QUOTE) continue;
    }
    const e = stringEnd(text, q + 1);
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

/** `((?:^|[^\\])(?:\\{2})*)%\(…\)`: a `%(` after an even number of backslashes. */
const interpolation: Matcher = (text, from) => {
  for (let q = text.indexOf("%(", from); q >= 0; q = text.indexOf("%(", q + 1)) {
    let r = q;
    while (r > 0 && text.charCodeAt(r - 1) === BACKSLASH) r--;
    if ((q - r) % 2 !== 0) continue;
    // the lookbehind starts at the character before the backslashes, or at the start
    if (r === 0 ? from !== 0 : r - 1 < from) continue;
    const e = parenEnd(text, q + 1, 1);
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

/** `^(%\()[\s\S]+(?=\)$)` */
const expression: Matcher = (text, from) =>
  from === 0 && text.startsWith("%(") && text.length >= 4 && text.endsWith(")")
    ? { index: 2, length: text.length - 3 }
    : null;

/** `^%\(|\)$` */
const interpolationPunctuation: Matcher = (text, from) => {
  if (from === 0 && text.startsWith("%(")) return { index: 0, length: 2 };
  const last = text.length - 1;
  return last >= from && text.charCodeAt(last) === CLOSE ? { index: last, length: 1 } : null;
};

/** `[\s\S]+` */
const rest: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

// ---------------------------------------------------------------------------------------------
// The rest

/** `^#!\/.+` */
const hashbang: Matcher = (text, from) => {
  if (from !== 0 || !text.startsWith("#!/")) return null;
  const e = nextLineEnd(text, 3);
  return e > 3 ? { index: 0, length: e } : null;
};

/** `#!?[ \t　]*\w+` */
const attribute: Matcher = (text, from) => {
  for (let s = text.indexOf("#", from); s >= 0; s = text.indexOf("#", s + 1)) {
    let k = s + 1;
    if (at(text, k) === 0x21) k++;
    for (;;) {
      const c = at(text, k);
      if (c === 0x20 || c === 0x09 || c === 0x3000) k++;
      else break;
    }
    const e = wordEnd(text, k);
    if (e > k) return { index: s, length: e - s };
  }
  return null;
};

/** `(\bclass\s+)\w+` */
const classDefinition: Matcher = (text, from) => {
  for (let s = text.indexOf("class", from); s >= 0; s = text.indexOf("class", s + 1)) {
    if (!isBoundary(text, s)) continue;
    let k = s + 5;
    if (!isSpace(at(text, k))) continue;
    k = skipSpace(text, k);
    const e = wordEnd(text, k);
    if (e > k) return { index: k, length: e - k };
  }
  return null;
};

const isUpper = (c: number) => c >= 0x41 && c <= 0x5a;
const isLower = (c: number) => c >= 0x61 && c <= 0x7a;

/**
 * `\b[A-Z]X*\b`: a word that starts with a capital and goes on with `X` to its end (the loop
 * can only give back to a place between two word characters, where there is no `\b`).
 */
function capitalWord(rest: (c: number) => boolean): Matcher {
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      const c = text.charCodeAt(i);
      if (!isWord(c)) continue;
      if (isUpper(c) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
        let e = i + 1;
        while (e < n && rest(text.charCodeAt(e))) e++;
        if (!isWord(at(text, e))) return { index: i, length: e - i };
      }
      // past the word: no `\b` inside it
      while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
    }
    return null;
  };
}

/** `\b[A-Z][a-z\d_]*\b` */
const className = capitalWord((c) => isLower(c) || isDigit(c) || c === 0x5f);
/** `\b[A-Z][A-Z\d_]*\b` */
const constant = capitalWord((c) => isUpper(c) || isDigit(c) || c === 0x5f);

const lower = (c: number) => (isUpper(c) ? c + 0x20 : c);
const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `e[+-]?\d+` (i flag) at `i`: the end, or -1. */
function exponentEnd(text: string, i: number): number {
  if (lower(at(text, i)) !== 0x65) return -1;
  let k = i + 1;
  const s = at(text, k);
  if (s === 0x2b || s === 0x2d) k++;
  const e = digitsEnd(text, k);
  return e > k ? e : -1;
}

/**
 * `\b(?:0x[\da-f]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)\b` (i flag) at `s`: the end, or -1. The second
 * alternative backs off to the first end followed by a non-word character: with the exponent,
 * without it, without the fraction (whose `.` always ends a word).
 */
function numberEnd(text: string, s: number): number {
  if (text.charCodeAt(s) === 0x30 && lower(at(text, s + 1)) === 0x78) {
    let e = s + 2;
    while (e < text.length && isHex(text.charCodeAt(e))) e++;
    if (e > s + 2 && !isWord(at(text, e))) return e;
  }
  const d = digitsEnd(text, s);
  const ends: number[] = [];
  let f = d;
  if (at(text, d) === 0x2e && isDigit(at(text, d + 1))) f = digitsEnd(text, d + 1);
  const x = exponentEnd(text, f);
  if (x >= 0) ends.push(x);
  ends.push(f);
  if (f !== d) ends.push(d);
  for (const e of ends) if (!isWord(at(text, e))) return e;
  return -1;
}

const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    if (isDigit(c) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      const e = numberEnd(text, i);
      if (e >= 0) return { index: i, length: e - i };
    }
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

/** `\b[a-z_]\w*(?=\s*[({])` (i flag) */
const fn: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    const e = wordEnd(text, i);
    if (!isDigit(c) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      const b = at(text, skipSpace(text, e));
      if (b === OPEN || b === 0x7b) return { index: i, length: e - i };
    }
    i = e - 1;
  }
  return null;
};

/** `<<|>>|[=!<>]=?|&&|\|\||[-+*\/%~^&|?:]|\.{2,3}` at `s`: the length, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  if ((c === 0x3c || c === 0x3e) && n === c) return 2;
  if (c === 0x3d || c === 0x21 || c === 0x3c || c === 0x3e) return n === 0x3d ? 2 : 1;
  if ((c === 0x26 || c === 0x7c) && n === c) return 2;
  if ("-+*/%~^&|?:".includes(text[s]!)) return 1;
  if (c === 0x2e && n === 0x2e) return at(text, s + 2) === 0x2e ? 3 : 2;
  return 0;
}

const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const length = operatorLength(text, s);
    if (length) return { index: s, length };
  }
  return null;
};

export const wren: Grammar = {
  comment: [
    { match: blockComment, greedy: true },
    { match: lineComment, greedy: true },
  ],
  "triple-quoted-string": { match: tripleQuoted, greedy: true, alias: "string" },
  "string-literal": { match: stringLiteral, greedy: true },
  hashbang: { match: hashbang, greedy: true, alias: "comment" },
  attribute: { match: attribute, alias: "keyword" },
  "class-name": [{ match: classDefinition }, { match: className }],
  constant: { match: constant },
  null: { match: words(["null"]), alias: "keyword" },
  keyword: {
    match: words([
      "as",
      "break",
      "class",
      "construct",
      "continue",
      "else",
      "for",
      "foreign",
      "if",
      "import",
      "in",
      "is",
      "return",
      "static",
      "super",
      "this",
      "var",
      "while",
    ]),
  },
  boolean: { match: words(["false", "true"]) },
  number: { match: number },
  function: { match: fn },
  operator: { match: operator },
  punctuation: { match: oneOf("[](){}.,;") },
};

(wren["string-literal"] as { inside?: Grammar }).inside = {
  interpolation: {
    match: interpolation,
    inside: {
      expression: { match: expression, inside: wren },
      "interpolation-punctuation": { match: interpolationPunctuation, alias: "punctuation" },
    },
  },
  string: { match: rest },
};

export const definition: LanguageDefinition = { prism: "wren", grammar: wren };
