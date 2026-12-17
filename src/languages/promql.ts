// PromQL as Obsidian has it: prism-promql.js, which no other component changes (no hook, no other
// language inside it). Token types in Obsidian's order.
import { at, isBoundary, isDigit, isLineStart, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { oneOf } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;

/** The end of the run of `\w` that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** ASCII lowercase (the `i` flag without `u` folds ASCII letters only). */
const lower = (c: number) => (c >= 0x41 && c <= 0x5a ? c + 0x20 : c);

/** Whether `text[s, e)` is `word` (lowercase) under ASCII case folding. */
function foldedIs(text: string, s: number, e: number, word: string): boolean {
  if (e - s !== word.length) return false;
  for (let k = 0; k < word.length; k++)
    if (lower(text.charCodeAt(s + k)) !== word.charCodeAt(k)) return false;
  return true;
}

/**
 * `\b(?:a|b|…)\b` with the `i` flag: a whole run of word characters (the `\b` on both sides) that
 * is one of `list` (lowercase) under ASCII folding, so the alternatives' order doesn't matter.
 */
function foldedWords(list: readonly string[]): Matcher {
  const set = new Set(list);
  let longest = 0;
  for (const w of list) longest = Math.max(longest, w.length);
  return (text, from) => {
    for (let s = from; s < text.length; s++) {
      if (!isWord(text.charCodeAt(s))) continue;
      const e = wordEnd(text, s + 1);
      // a run that started before `from` has no `\b` at `from`
      if (isBoundary(text, s) && e - s <= longest) {
        let w = "";
        for (let k = s; k < e; k++) w += String.fromCharCode(lower(text.charCodeAt(k)));
        if (set.has(w)) return { index: s, length: e - s };
      }
      s = e - 1;
    }
    return null;
  };
}

// ---------------------------------------------------------------------------------------------
// comment

/** `(^[ \t]*)#.*` (m flag): a `#` with only spaces and tabs between it and a line start. */
const comment: Matcher = (text, from) => {
  for (let h = nextOccurrence(text, "#", from); h >= 0; h = nextOccurrence(text, "#", h + 1)) {
    let p = h;
    while (p > from && (text.charCodeAt(p - 1) === 0x20 || text.charCodeAt(p - 1) === 0x09)) p--;
    // the lookbehind (`^` and the spaces) starts at `from` or later
    if (isLineStart(text, p)) return { index: h, length: nextLineEnd(text, h + 1) - h };
  }
  return null;
};

// ---------------------------------------------------------------------------------------------
// vector-match

const VECTOR_MATCHING = ["on", "ignoring", "group_right", "group_left", "by", "without"];

/**
 * `((?:on|ignoring|group_right|group_left|by|without)\s*)\([^)]*\)` (no `\b`: `won(` has one):
 * the `(` decides, as the keyword ends where the spaces before it start. The keywords end
 * differently, so at most one ends there; it has to start at `from` or later.
 */
const vectorMatch: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "(", from); q >= 0; q = nextOccurrence(text, "(", q + 1)) {
    let e = q;
    while (e > from && isSpace(text.charCodeAt(e - 1))) e--;
    let found = false;
    for (const w of VECTOR_MATCHING) {
      if (e - w.length >= from && text.startsWith(w, e - w.length)) {
        found = true;
        break;
      }
    }
    if (!found) continue;
    const close = nextOccurrence(text, ")", q + 1);
    // no `)` after this `(`: none after a later one either
    if (close < 0) return null;
    return { index: q, length: close + 1 - q };
  }
  return null;
};

/**
 * `\b[^,]+\b`: from a `\b` (not before a `,`), the run up to the next `,` given back to its last
 * `\b`. Every start in a run has the same last `\b`: a start without one ends the run's chances.
 */
const labelKeyList: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (text.charCodeAt(s) === 0x2c || !isBoundary(text, s)) continue;
    let runEnd = text.indexOf(",", s + 1);
    if (runEnd < 0) runEnd = text.length;
    for (let e = runEnd; e > s; e--) if (isBoundary(text, e)) return { index: s, length: e - s };
    s = runEnd;
  }
  return null;
};

// ---------------------------------------------------------------------------------------------
// context-labels

/** `\{[^{}]*\}` */
const contextLabels: Matcher = (text, from) => {
  let s = text.indexOf("{", from);
  while (s >= 0) {
    let k = s + 1;
    while (k < text.length) {
      const c = text.charCodeAt(k);
      if (c === 0x7b || c === 0x7d) break;
      k++;
    }
    if (k >= text.length) return null;
    if (text.charCodeAt(k) === 0x7d) return { index: s, length: k + 1 - s };
    s = k; // another `{`: the next candidate
  }
  return null;
};

/** `\b[a-z_]\w*(?=\s*(?:=|![=~]))` (no `i` flag) */
const labelKey: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const e = wordEnd(text, s + 1);
    if (((c >= 0x61 && c <= 0x7a) || c === 0x5f) && isBoundary(text, s)) {
      const k = skipSpace(text, e);
      const n = at(text, k);
      if (n === 0x3d || (n === 0x21 && (at(text, k + 1) === 0x3d || at(text, k + 1) === 0x7e)))
        return { index: s, length: e - s };
    }
    s = e - 1;
  }
  return null;
};

const QUOTES = ['"', "'", "`"];
const QUOTE_MEMO: Record<string, string> = {
  '"': "promql-dq",
  "'": "promql-sq",
  "`": "promql-bq",
};

/**
 * `(?:\\[\s\S]|(?!Q)[^\\])*Q` from `k` (after an opening quote `Q`): the end after the closing
 * quote, or -1. Deterministic: a backslash takes the next character (none at the end: no
 * match), the first unescaped `Q` closes. Memoized on the whole text, one memo per quote.
 */
function quotedEnd(text: string, k: number, quote: string): number {
  const q = quote.charCodeAt(0);
  const [root, offset] = located(text);
  const end = memoized(memo(root, QUOTE_MEMO[quote]!), k + offset, (p) => {
    if (p >= root.length) return { done: -1 };
    const c = root.charCodeAt(p);
    if (c === q) return { done: p + 1 };
    if (c === BACKSLASH) return p + 1 < root.length ? p + 2 : { done: -1 };
    return p + 1;
  });
  return end < 0 || end - offset > text.length ? -1 : end - offset;
}

/** `(["'`])(?:\\[\s\S]|(?!\1)[^\\])*\1` (greedy) */
const labelValue: Matcher = (text, from) => {
  // the next quote of each kind; a kind whose string doesn't close is done (every later quote
  // of it was escaped on the way, so its string runs on the same path)
  const next = QUOTES.map((q) => nextOccurrence(text, q, from));
  for (;;) {
    let best = -1;
    for (let i = 0; i < 3; i++) if (next[i]! >= 0 && (best < 0 || next[i]! < next[best]!)) best = i;
    if (best < 0) return null;
    const s = next[best]!;
    const end = quotedEnd(text, s + 1, QUOTES[best]!);
    if (end >= 0) return { index: s, length: end - s };
    next[best] = -1;
  }
};

/** `\{|\}|=~?|![=~]|,` */
const labelPunctuation: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x7b || c === 0x7d || c === 0x2c) return { index: s, length: 1 };
    if (c === 0x3d) return { index: s, length: at(text, s + 1) === 0x7e ? 2 : 1 };
    if (c === 0x21) {
      const n = at(text, s + 1);
      if (n === 0x3d || n === 0x7e) return { index: s, length: 2 };
    }
  }
  return null;
};

// ---------------------------------------------------------------------------------------------
// context-range

/** `[\w\s:]` */
const isRangeChar = (c: number) => isWord(c) || isSpace(c) || c === 0x3a;

/** `\[[\w\s:]+\]` */
const bracketRange: Matcher = (text, from) => {
  for (let s = text.indexOf("[", from); s >= 0; s = text.indexOf("[", s + 1)) {
    let k = s + 1;
    while (k < text.length && isRangeChar(text.charCodeAt(k))) k++;
    if (k > s + 1 && at(text, k) === 0x5d) return { index: s, length: k + 1 - s };
    // the run holds no `[`: the next one is at `k` or later
    if (k >= text.length) return null;
    s = k - 1;
  }
  return null;
};

/** `[smhdwy]` with the `i` flag */
function isUnit(c: number): boolean {
  const l = lower(c);
  return l === 0x73 || l === 0x6d || l === 0x68 || l === 0x64 || l === 0x77 || l === 0x79;
}

/**
 * `\b(?:\d+(?:[smhdwy]|ms))+\b` (i flag): at a word's start (a digit), or none in that word.
 * The regex takes units as long as it can: `\d+` gives nothing back usefully (a unit can't follow
 * a digit it gave back), `m` alone before an `s` is tried first but then neither another unit
 * (no digit) nor the `\b` (between `m` and `s`) can follow, and stopping before another unit
 * leaves a digit after the end (no `\b`). So: the longest run of units, then a `\b`, or nothing.
 */
const rangeDuration: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (isDigit(c) && isBoundary(text, s)) {
      let p = s;
      for (;;) {
        const d = digitsEnd(text, p);
        if (d === p) break;
        const u = at(text, d);
        if (lower(u) === 0x6d && lower(at(text, d + 1)) === 0x73) p = d + 2;
        else if (u >= 0 && isUnit(u)) p = d + 1;
        else break;
      }
      if (p > s && !isWord(at(text, p))) return { index: s, length: p - s };
    }
    s = wordEnd(text, s + 1) - 1;
  }
  return null;
};

/** `(\boffset\s+)\w+` */
const offsetRange: Matcher = (text, from) => {
  for (let s = text.indexOf("offset", from); s >= 0; s = text.indexOf("offset", s + 1)) {
    if (!isBoundary(text, s) || !isSpace(at(text, s + 6))) continue;
    const q = skipSpace(text, s + 7);
    if (q < text.length && isWord(text.charCodeAt(q)))
      return { index: q, length: wordEnd(text, q + 1) - q };
  }
  return null;
};

const rangeDurationPattern: Pattern = { match: rangeDuration, alias: "number" };

// ---------------------------------------------------------------------------------------------
// keyword, function, number, operator

/** `\b[a-z_]\w*(?=\s*\()` (i flag) */
const fn: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const e = wordEnd(text, s + 1);
    if (!isDigit(c) && isBoundary(text, s) && at(text, skipSpace(text, e)) === 0x28)
      return { index: s, length: e - s };
    s = e - 1;
  }
  return null;
};

/** `\b` after a digit: no word character follows. */
const endsWord = (text: string, i: number) => !isWord(at(text, i));

/**
 * `(?:e[-+]?\d+)?\b` (i flag) after a number's digits at `p`: the end, or -1. Giving back a digit
 * leaves a digit after it (no `\b`), so only whole runs count.
 */
function exponentThenBoundary(text: string, p: number): number {
  if (lower(at(text, p)) === 0x65) {
    let k = p + 1;
    const c = at(text, k);
    if (c === 0x2b || c === 0x2d) k++;
    if (isDigit(at(text, k))) {
      const e = digitsEnd(text, k + 1);
      if (endsWord(text, e)) return e;
    }
  }
  return isBoundary(text, p) ? p : -1;
}

/**
 * `(?:\b\d+(?:\.\d+)?|\B\.\d+)(?:e[-+]?\d+)?\b|\b(?:0x[0-9a-f]+|nan|inf)\b` (i flag) at `q`:
 * the end, or -1. Digit runs are taken whole (giving one back leaves a digit: no `\b`, no `.`,
 * no `e`), the fraction is given back as a whole (`1.5x` is `1`).
 */
function numberAt(text: string, q: number): number {
  const c = at(text, q);
  if (c < 0) return -1;
  if (isDigit(c) && isBoundary(text, q)) {
    const d = digitsEnd(text, q + 1);
    if (at(text, d) === 0x2e && isDigit(at(text, d + 1))) {
      const r = exponentThenBoundary(text, digitsEnd(text, d + 2));
      if (r >= 0) return r;
    }
    const r = exponentThenBoundary(text, d);
    if (r >= 0) return r;
  } else if (c === 0x2e && !isBoundary(text, q) && isDigit(at(text, q + 1))) {
    const r = exponentThenBoundary(text, digitsEnd(text, q + 2));
    if (r >= 0) return r;
  }
  if (isWord(c) && isBoundary(text, q)) {
    if (c === 0x30 && lower(at(text, q + 1)) === 0x78) {
      let k = q + 2;
      while (k < text.length) {
        const h = lower(text.charCodeAt(k));
        if (!(isDigit(h) || (h >= 0x61 && h <= 0x66))) break;
        k++;
      }
      if (k > q + 2 && endsWord(text, k)) return k;
    }
    const e = q + 3;
    if (e <= text.length && endsWord(text, e)) {
      if (foldedIs(text, q, e, "nan") || foldedIs(text, q, e, "inf")) return e;
    }
  }
  return -1;
}

/** `[-+]?(?:…)` (i flag): a sign first, then without it (which fails at a sign). */
const number: Matcher = (text, from) => {
  for (let p = from; p < text.length; p++) {
    const c = text.charCodeAt(p);
    if (c === 0x2d || c === 0x2b) {
      const e = numberAt(text, p + 1);
      if (e >= 0) return { index: p, length: e - p };
      continue;
    }
    if (isWord(c)) {
      // inside a word there is no `\b` (and no `\B.`): only its start can match
      if (isBoundary(text, p)) {
        const e = numberAt(text, p);
        if (e >= 0) return { index: p, length: e - p };
      }
      p = wordEnd(text, p + 1) - 1;
      continue;
    }
    if (c === 0x2e) {
      const e = numberAt(text, p);
      if (e >= 0) return { index: p, length: e - p };
    }
  }
  return null;
};

const WORD_OPERATORS = ["and", "or", "unless"];

/** `[\^*\/%+-]|==|!=|<=|<|>=|>|\b(?:and|or|unless)\b` (i flag) */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    switch (c) {
      case 0x5e:
      case 0x2a:
      case 0x2f:
      case 0x25:
      case 0x2b:
      case 0x2d:
        return { index: s, length: 1 };
      case 0x3d:
      case 0x21:
        if (at(text, s + 1) === 0x3d) return { index: s, length: 2 };
        continue;
      case 0x3c:
      case 0x3e:
        return { index: s, length: at(text, s + 1) === 0x3d ? 2 : 1 };
    }
    if (isWord(c)) {
      const e = wordEnd(text, s + 1);
      if (isBoundary(text, s))
        for (const w of WORD_OPERATORS)
          if (foldedIs(text, s, e, w)) return { index: s, length: e - s };
      s = e - 1;
    }
  }
  return null;
};

const KEYWORDS = [
  "sum",
  "min",
  "max",
  "avg",
  "group",
  "stddev",
  "stdvar",
  "count",
  "count_values",
  "bottomk",
  "topk",
  "quantile",
  ...VECTOR_MATCHING,
  "offset",
];

export const promql: Grammar = {
  comment: { match: comment },
  "vector-match": {
    match: vectorMatch,
    inside: {
      "label-key": { match: labelKeyList, alias: "attr-name" },
      punctuation: { match: oneOf("(),") },
    },
  },
  "context-labels": {
    match: contextLabels,
    inside: {
      "label-key": { match: labelKey, alias: "attr-name" },
      "label-value": { match: labelValue, greedy: true, alias: "attr-value" },
      punctuation: { match: labelPunctuation },
    },
  },
  "context-range": [
    {
      match: bracketRange,
      inside: { punctuation: { match: oneOf("[]:") }, "range-duration": rangeDurationPattern },
    },
    { match: offsetRange, inside: { "range-duration": rangeDurationPattern } },
  ],
  keyword: { match: foldedWords(KEYWORDS) },
  function: { match: fn },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("{};()`,.[]") },
};

export const definition: LanguageDefinition = { prism: "promql", grammar: promql };
