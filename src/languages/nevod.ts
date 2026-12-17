// Nevod as Obsidian has it: prism-nevod.js (no other component changes it, no hook). Token types
// in Obsidian's order.
import { at, isDigit, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { literal, oneOf, words } from "../core/match";
import { memo, memoized, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** `[a-zA-Z0-9\-.]`: a character of a name. */
function isN(c: number): boolean {
  return (
    (c >= 0x61 && c <= 0x7a) ||
    (c >= 0x41 && c <= 0x5a) ||
    (c >= 0x30 && c <= 0x39) ||
    c === 0x2d ||
    c === 0x2e
  );
}

/** The end of the `[a-zA-Z0-9\-.]*` that starts at `i`. */
function nameEnd(text: string, i: number): number {
  while (i < text.length && isN(text.charCodeAt(i))) i++;
  return i;
}

function is(text: string, i: number, c: number): boolean {
  return i < text.length && text.charCodeAt(i) === c;
}

const HASH = 0x23;
const LPAREN = 0x28;
const RPAREN = 0x29;
const STAR = 0x2a;
const COMMA = 0x2c;
const DOT = 0x2e;
const COLON = 0x3a;
const SEMI = 0x3b;
const EQUALS = 0x3d;
const AT = 0x40;
const LBRACE = 0x7b;
const TILDE = 0x7e;

/** `\/\/.*|(?:\/\*[\s\S]*?(?:\*\/|$))`: a block comment runs to its `*\/` or the end. */
const comment: Matcher = (text, from) => {
  const line = nextOccurrence(text, "//", from);
  const block = nextOccurrence(text, "/*", from);
  if (line < 0 && block < 0) return null;
  if (block < 0 || (line >= 0 && line < block)) {
    return { index: line, length: nextLineEnd(text, line + 2) - line };
  }
  const close = nextBlockClose(text, block + 2);
  return { index: block, length: (close < 0 ? text.length : close + 2) - block };
};

/**
 * `Q(?:QQ|[^Q])*Q(?!Q)` from the quote at `s`: the closing quote's position, or -1. The loop takes
 * doubled quotes; at the end of the text it gives them back, but a doubled quote's first half
 * fails the `(?!Q)`, so there is no match then. Where the loop ends doesn't depend on where it
 * started: memoized (one memo per quote).
 */
function closingQuote(text: string, s: number, q: string): number {
  const qc = q.charCodeAt(0);
  return memoized(memo(text, q === '"' ? "nevod-string-dq" : "nevod-string-sq"), s + 1, (k) => {
    const p = nextOccurrence(text, q, k);
    if (p < 0) return { done: -1 };
    if (is(text, p + 1, qc)) return p + 2;
    return { done: p };
  });
}

/** `(?:"(?:""|[^"])*"(?!")|'(?:''|[^'])*'(?!'))!?\*?` */
const string: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "'", from);
  while (dq >= 0 || sq >= 0) {
    const double = sq < 0 || (dq >= 0 && dq < sq);
    const s = double ? dq : sq;
    const close = closingQuote(text, s, double ? '"' : "'");
    if (close >= 0) {
      let end = close + 1;
      if (is(text, end, 0x21)) end++;
      if (is(text, end, STAR)) end++;
      return { index: s, length: end - s };
    }
    if (double) dq = nextOccurrence(text, '"', s + 1);
    else sq = nextOccurrence(text, "'", s + 1);
  }
  return null;
};

/** `!$|!\*$|\*$` */
const stringAttrs: Matcher = (text, from) => {
  const n = text.length;
  if (n - 2 >= from && text.charCodeAt(n - 2) === 0x21 && text.charCodeAt(n - 1) === STAR)
    return { index: n - 2, length: 2 };
  if (n - 1 >= from) {
    const c = text.charCodeAt(n - 1);
    if (c === 0x21 || c === STAR) return { index: n - 1, length: 1 };
  }
  return null;
};

/** `(@namespace\s+)[a-zA-Z0-9\-.]+(?=\s*\{)` */
const namespace: Matcher = (text, from) => {
  for (let s = text.indexOf("@namespace", from); s >= 0; s = text.indexOf("@namespace", s + 1)) {
    if (!isSpace(at(text, s + 10))) continue;
    const j = skipSpace(text, s + 11);
    const e = nameEnd(text, j);
    if (e > j && is(text, skipSpace(text, e), LBRACE)) return { index: j, length: e - j };
  }
  return null;
};

/** `(?=\s*=)` at `i` */
const equalsAhead = (text: string, i: number) => is(text, skipSpace(text, i), EQUALS);

/**
 * `\s*\(\s*(?:~\s*)?N+\s*(?:,\s*(?:~\s*)?N*)*\)` at `i`, N = `[a-zA-Z0-9\-.]`: the end, or -1.
 * Spaces, `~`, names, `,` and `)` are disjoint, so the first way through is the only one.
 */
function patternFieldsEnd(text: string, i: number): number {
  let j = skipSpace(text, i);
  if (!is(text, j, LPAREN)) return -1;
  j = skipSpace(text, j + 1);
  if (is(text, j, TILDE)) j = skipSpace(text, j + 1);
  const e = nameEnd(text, j);
  if (e === j) return -1;
  j = skipSpace(text, e);
  while (is(text, j, COMMA)) {
    j = skipSpace(text, j + 1);
    if (is(text, j, TILDE)) j = skipSpace(text, j + 1);
    j = nameEnd(text, j);
  }
  return is(text, j, RPAREN) ? j + 1 : -1;
}

/** `#?N+(?:fields)?(?=\s*=)` at `s`: the end, or -1. */
function patternRest(text: string, s: number): number {
  const k = is(text, s, HASH) ? s + 1 : s;
  const e = nameEnd(text, k);
  if (e === k) return -1;
  const g = patternFieldsEnd(text, e);
  if (g >= 0 && equalsAhead(text, g)) return g;
  return equalsAhead(text, e) ? e : -1;
}

/** `(@pattern\s+)?#?N+(?:…)?(?=\s*=)` */
const pattern: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === AT) {
      if (text.startsWith("@pattern", s) && isSpace(at(text, s + 8))) {
        const j = skipSpace(text, s + 9);
        const e = patternRest(text, j);
        if (e >= 0) return { index: j, length: e - j };
      }
    } else if (c === HASH) {
      const e = patternRest(text, s);
      if (e >= 0) return { index: s, length: e - s };
    } else if (isN(c)) {
      // every start inside the name gives the same end
      const e = patternRest(text, s);
      if (e >= 0) return { index: s, length: e - s };
      s = nameEnd(text, s) - 1;
    }
  }
  return null;
};

/** `^#?N+` */
const patternName: Matcher = (text, from) => {
  if (from !== 0) return null;
  const k = is(text, 0, HASH) ? 1 : 0;
  const e = nameEnd(text, k);
  return e > k ? { index: 0, length: e } : null;
};

/** `\(.*\)`: from a `(` to the last `)` on its line. */
const fields: Matcher = (text, from) => {
  for (let s = text.indexOf("(", from); s >= 0;) {
    const end = nextLineEnd(text, s + 1);
    const r = text.lastIndexOf(")", end - 1);
    if (r > s) return { index: s, length: r + 1 - s };
    s = text.indexOf("(", end);
  }
  return null;
};

/** `(?=\s*;)` at `i` */
const semicolonAhead = (text: string, i: number) => is(text, skipSpace(text, i), SEMI);

/** `N+(?:\.\*)?(?=\s*;)` at `k`: the end, or -1. N+ gives back a final `.` to `\.\*`. */
function searchRest(text: string, k: number): number {
  const e = nameEnd(text, k);
  if (e === k) return -1;
  if (semicolonAhead(text, e)) return e;
  if (
    e - 1 > k &&
    text.charCodeAt(e - 1) === DOT &&
    is(text, e, STAR) &&
    semicolonAhead(text, e + 1)
  )
    return e + 1;
  return -1;
}

/** `(@search\s+|#)N+(?:\.\*)?(?=\s*;)` */
const search: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === AT) {
      if (text.startsWith("@search", s) && isSpace(at(text, s + 7))) {
        const j = skipSpace(text, s + 8);
        const e = searchRest(text, j);
        if (e >= 0) return { index: j, length: e - j };
      }
    } else if (c === HASH) {
      const e = searchRest(text, s + 1);
      if (e >= 0) return { index: s + 1, length: e - s - 1 };
    }
  }
  return null;
};

const KEYWORDS = [
  "having",
  "inside",
  "namespace",
  "outside",
  "pattern",
  "require",
  "search",
  "where",
];

/** `@(?:having|…|where)\b` */
const keyword: Matcher = (text, from) => {
  for (let s = text.indexOf("@", from); s >= 0; s = text.indexOf("@", s + 1)) {
    for (const k of KEYWORDS) {
      if (text.startsWith(k, s + 1) && !isWord(at(text, s + 1 + k.length)))
        return { index: s, length: k.length + 1 };
    }
  }
  return null;
};

const STANDARD = words([
  "Alpha",
  "AlphaNum",
  "Any",
  "Blank",
  "End",
  "LineBreak",
  "Num",
  "NumAlpha",
  "Punct",
  "Space",
  "Start",
  "Symbol",
  "Word",
  "WordBreak",
]);

/** `[a-zA-Z0-9\-.,\s+]` */
const isAttrChar = (c: number) => isN(c) || c === COMMA || c === 0x2b || isSpace(c);

/** `\b(?:Alpha|…|WordBreak)\b(?:\([a-zA-Z0-9\-.,\s+]*\))?` */
const standardPattern: Matcher = (text, from) => {
  const m = STANDARD(text, from);
  if (!m) return null;
  const e = m.index + m.length;
  if (is(text, e, LPAREN)) {
    let k = e + 1;
    while (k < text.length && isAttrChar(text.charCodeAt(k))) k++;
    if (is(text, k, RPAREN)) return { index: m.index, length: k + 1 - m.index };
  }
  return m;
};

/** `^N+` */
const standardPatternName: Matcher = (text, from) => {
  if (from !== 0) return null;
  const e = nameEnd(text, 0);
  return e > 0 ? { index: 0, length: e } : null;
};

/** `N+` */
const name: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (isN(text.charCodeAt(s))) return { index: s, length: nameEnd(text, s + 1) - s };
  }
  return null;
};

/** `\b\d+(?:\s*\+|\s*-\s*\d+)?(?!\w)` at `s` (a digit with no word character before): the end, or -1. */
function quantifierAt(text: string, s: number): number {
  let e = s + 1;
  while (e < text.length && isDigit(text.charCodeAt(e))) e++;
  const j = skipSpace(text, e);
  if (is(text, j, 0x2b) && !isWord(at(text, j + 1))) return j + 1;
  if (is(text, j, 0x2d)) {
    const k = skipSpace(text, j + 1);
    let m = k;
    while (m < text.length && isDigit(text.charCodeAt(m))) m++;
    if (m > k && !isWord(at(text, m))) return m;
  }
  return isWord(at(text, e)) ? -1 : e;
}

const quantifier: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (isDigit(c) && !isWord(at(text, s - 1))) {
      const e = quantifierAt(text, s);
      if (e >= 0) return { index: s, length: e - s };
    }
    // inside a word there is no \b
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

/** `\.{2,3}` */
const span: Matcher = (text, from) => {
  const i = text.indexOf("..", from);
  if (i < 0) return null;
  return { index: i, length: is(text, i + 2, DOT) ? 3 : 2 };
};

/**
 * `([a-zA-Z0-9\-.]+\s*\()\s*N+\s*:\s*N+(?:\s*,\s*N+\s*:\s*N+)*(?=\s*\))`: the fields after the
 * `(`. The classes are disjoint, so the loop's first way through is the only one.
 */
function captureListEnd(text: string, i: number): number {
  // N+\s*:\s*N+ at `j`: the end, or -1
  const pair = (j: number): number => {
    const a = nameEnd(text, j);
    if (a === j) return -1;
    const c = skipSpace(text, a);
    if (!is(text, c, COLON)) return -1;
    const b = skipSpace(text, c + 1);
    const e = nameEnd(text, b);
    return e > b ? e : -1;
  };
  let end = pair(skipSpace(text, i));
  if (end < 0) return -1;
  for (;;) {
    const c = skipSpace(text, end);
    if (!is(text, c, COMMA)) break;
    const e = pair(skipSpace(text, c + 1));
    if (e < 0) break;
    end = e;
  }
  return is(text, skipSpace(text, end), RPAREN) ? end : -1;
}

const fieldCaptureList: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isN(text.charCodeAt(s))) continue;
    const e = nameEnd(text, s);
    const p = skipSpace(text, e);
    if (is(text, p, LPAREN)) {
      const end = captureListEnd(text, p + 1);
      if (end >= 0) return { index: p + 1, length: end - p - 1 };
    }
    s = e - 1;
  }
  return null;
};

/** `N+\s*:` */
const fieldCapture: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isN(text.charCodeAt(s))) continue;
    const e = nameEnd(text, s);
    const p = skipSpace(text, e);
    if (is(text, p, COLON)) return { index: s, length: p + 1 - s };
    s = e - 1;
  }
  return null;
};

const captureInside = (): Grammar => ({
  "field-name": { match: name, alias: "variable" },
  colon: { match: literal(":") },
});

export const nevod: Grammar = {
  comment: { match: comment },
  string: {
    match: string,
    greedy: true,
    inside: { "string-attrs": { match: stringAttrs } },
  },
  namespace: { match: namespace },
  pattern: {
    match: pattern,
    inside: {
      "pattern-name": { match: patternName, alias: "class-name" },
      fields: {
        match: fields,
        inside: {
          "field-name": { match: name, alias: "variable" },
          punctuation: { match: oneOf(",()") },
          operator: { match: literal("~"), alias: "field-hidden-mark" },
        },
      },
    },
  },
  search: { match: search, alias: "function" },
  keyword: { match: keyword },
  "standard-pattern": {
    match: standardPattern,
    inside: {
      "standard-pattern-name": { match: standardPatternName, alias: "builtin" },
      quantifier: { match: quantifier, alias: "number" },
      "standard-pattern-attr": { match: name, alias: "builtin" },
      punctuation: { match: oneOf(",()") },
    },
  },
  quantifier: { match: quantifier, alias: "number" },
  operator: [
    { match: literal("="), alias: "pattern-def" },
    { match: literal("&"), alias: "conjunction" },
    { match: literal("~"), alias: "exception" },
    { match: literal("?"), alias: "optionality" },
    { match: oneOf("[]"), alias: "repetition" },
    { match: oneOf("{}"), alias: "variation" },
    { match: oneOf("+_"), alias: "sequence" },
    { match: span, alias: "span" },
  ],
  "field-capture": [
    { match: fieldCaptureList, inside: captureInside() },
    { match: fieldCapture, inside: captureInside() },
  ],
  punctuation: { match: oneOf(":;,()") },
  name: { match: name },
};

export const definition: LanguageDefinition = { prism: "nevod", grammar: nevod };
