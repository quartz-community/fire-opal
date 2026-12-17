// Gherkin as Obsidian has it: prism-gherkin.js (no other component changes it). Token types in
// Obsidian's order. No pattern is greedy, so every matcher runs on the text between tokens, once
// per fragment and pattern from the fragment's start (Prism has no rematches here): plain scans
// to the end of a line are linear, and only scans that run past a match (an unclosed string)
// are memoized.
import { at, isLineStart, isLineTerminator, isSpace, lineEnd } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { literal } from "../core/match";
import { located, memo, memoized, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { ATRULE_KEYWORDS, FEATURE_KEYWORDS, SCENARIO_KEYWORDS } from "./gherkin-words";

const CR = 0x0d;
const LF = 0x0a;
const TAB = 0x09;
const SPACE = 0x20;
const PIPE = 0x7c;
const COLON = 0x3a;
const BACKSLASH = 0x5c;

/** The end of the `[ \t]*` that starts at `i`. */
function skipBlanks(text: string, i: number): number {
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (c !== SPACE && c !== TAB) break;
    i++;
  }
  return i;
}

/** The end of the `[^:\r\n]*` that starts at `i`. */
function untilColonOrBreak(text: string, i: number): number {
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (c === COLON || c === CR || c === LF) break;
    i++;
  }
  return i;
}

/** The end of the `[^\r\n]*` that starts at `i`. */
function untilBreak(text: string, i: number): number {
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (c === CR || c === LF) break;
    i++;
  }
  return i;
}

/** Keywords by their first code unit, in the regex's order. */
function byFirst(list: readonly string[]): Map<number, string[]> {
  const map = new Map<number, string[]>();
  for (const w of list) {
    const c = w.charCodeAt(0);
    let l = map.get(c);
    if (!l) map.set(c, (l = []));
    l.push(w);
  }
  return map;
}

/**
 * The alternation `(?:a|b|…)` at `i` followed by what `follows(end)` accepts: the end of the
 * first keyword (in the regex's order) for which it holds, or -1.
 */
function keywordAt(
  table: Map<number, string[]>,
  text: string,
  i: number,
  follows: (end: number) => boolean,
): number {
  if (i >= text.length) return -1;
  const candidates = table.get(text.charCodeAt(i));
  if (candidates) {
    for (const w of candidates) {
      if (text.startsWith(w, i) && follows(i + w.length)) return i + w.length;
    }
  }
  return -1;
}

/** The first line start (`^` with the m flag) at `from` or later, or -1. */
function lineStartFrom(text: string, from: number): number {
  if (isLineStart(text, from)) return from;
  const e = lineEnd(text, from);
  return e < text.length ? e + 1 : -1;
}

/**
 * `(^[ \t]*)X…` (m flag): at the first line start at `from` or later whose blanks are followed by
 * a match of `core` (its end, or -1). The lookbehind starts at the line start, so it must be at
 * `from` or later; no `X` is a blank, so giving blanks back can't help.
 */
function atLineStart(core: (text: string, q: number) => number, minBlanks = 0): Matcher {
  return (text, from) => {
    for (let p = lineStartFrom(text, from); p >= 0 && p < text.length;) {
      const q = skipBlanks(text, p);
      if (q - p >= minBlanks) {
        const end = core(text, q);
        if (end >= 0) return { index: q, length: end - q };
      }
      const e = lineEnd(text, q);
      if (e >= text.length) break;
      p = e + 1;
    }
    return null;
  };
}

// ------------------------------------------------------------------------------------ pystring

/**
 * `("""|''')[\s\S]+?\1`: the first triple quote with a closing one of its kind after at least
 * one character. A triple quote whose close isn't found has no later one of its kind either.
 */
const pystring: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"""', from);
  let sq = nextOccurrence(text, "'''", from);
  while (dq >= 0 || sq >= 0) {
    const useDq = dq >= 0 && (sq < 0 || dq < sq);
    const s = useDq ? dq : sq;
    const delim = useDq ? '"""' : "'''";
    const close = nextOccurrence(text, delim, s + 4);
    if (close >= 0) return { index: s, length: close + 3 - s };
    if (useDq) dq = -1;
    else sq = -1;
  }
  return null;
};

// ------------------------------------------------------------------------------- comment, tag

/**
 * `(^[ \t]*)X…` (m flag) for a character X: the first X (by lookup: the search goes past the
 * match) with only blanks before it back to a line start at `from` or later; `rest(text, q)` is
 * the match's end. Blank runs before different X are disjoint, so the backward checks are linear.
 */
function firstOnLine(x: string, rest: (text: string, q: number) => number): Matcher {
  return (text, from) => {
    for (let q = nextOccurrence(text, x, from); q >= 0; q = nextOccurrence(text, x, q + 1)) {
      let p = q;
      while (p > from) {
        const c = text.charCodeAt(p - 1);
        if (c !== SPACE && c !== TAB) break;
        p--;
      }
      if (isLineStart(text, p)) return { index: q, length: rest(text, q) - q };
    }
    return null;
  };
}

/** `(^[ \t]*)#.*` (m flag) */
const comment = firstOnLine("#", (text, q) => lineEnd(text, q + 1));

/** `(^[ \t]*)@\S*` (m flag) */
const tag = firstOnLine("@", (text, q) => {
  let k = q + 1;
  while (k < text.length && !isSpace(text.charCodeAt(k))) k++;
  return k;
});

/**
 * The CR and LF positions of `text`, in order: `next(from)` gives the first at `from` or later
 * (-1: none), for `from` that only grows. Each kind is searched for again only once passed, and
 * by lookup: the search goes past the match, and a kind that doesn't occur (no CR) would cost a
 * scan to the end of every fragment, each a little shorter than the last.
 */
function breaks(text: string): (from: number) => number {
  let lf = -2;
  let cr = -2;
  return (from) => {
    if (lf !== -1 && lf < from) lf = nextOccurrence(text, "\n", from);
    if (cr !== -1 && cr < from) cr = nextOccurrence(text, "\r", from);
    return lf < 0 ? cr : cr < 0 ? lf : Math.min(lf, cr);
  };
}

// ------------------------------------------------------------------------------------ feature

const FEATURE = byFirst(FEATURE_KEYWORDS);

/**
 * `:(?:[^:\r\n]+(?:\r?\n|\r|$))*` at the colon `c`: lines that have no colon (and aren't empty),
 * each with its line break; `$` (no m flag) is the end of the text only.
 */
function featureBodyEnd(text: string, c: number): number {
  let k = c + 1;
  for (;;) {
    const j = untilColonOrBreak(text, k);
    if (j === k) return k;
    if (j >= text.length) return j;
    const ch = text.charCodeAt(j);
    if (ch === COLON) return k;
    k = ch === CR && at(text, j + 1) === LF ? j + 2 : j + 1;
  }
}

/** The feature keyword and its colon at `q` (after the blanks): the colon, or -1. */
function featureColon(text: string, q: number): number {
  const end = keywordAt(FEATURE, text, q, (e) => at(text, e) === COLON);
  return end < 0 ? -1 : end;
}

/**
 * `((?:^|\r?\n|\r)[ \t]*)(?:Ability|…):(?:[^:\r\n]+(?:\r?\n|\r|$))*` (no flags: `^` is the start
 * of the text, and only CR and LF break lines). The lookbehind starts at the start of the text
 * or at a CR or LF at `from` or later.
 */
const feature: Matcher = (text, from) => {
  if (from === 0) {
    const b = skipBlanks(text, 0);
    const colon = featureColon(text, b);
    if (colon >= 0) return { index: b, length: featureBodyEnd(text, colon) - b };
  }
  const next = breaks(text);
  for (let p = next(from); p >= 0; p = next(p + 1)) {
    const q = text.charCodeAt(p) === CR && at(text, p + 1) === LF ? p + 2 : p + 1;
    const b = skipBlanks(text, q);
    const colon = featureColon(text, b);
    if (colon >= 0) return { index: b, length: featureBodyEnd(text, colon) - b };
  }
  return null;
};

/** `(:)[^\r\n]+` (feature's `important`) */
const featureImportant: Matcher = (text, from) => {
  for (let p = text.indexOf(":", from); p >= 0; p = text.indexOf(":", p + 1)) {
    const end = untilBreak(text, p + 1);
    if (end > p + 1) return { index: p + 1, length: end - p - 1 };
  }
  return null;
};

/** `[^:\r\n]+:`: the first run of other characters that a colon ends. */
const keyword: Matcher = (text, from) => {
  for (let s = from; s < text.length;) {
    const c = text.charCodeAt(s);
    if (c === COLON || c === CR || c === LF) {
      s++;
      continue;
    }
    const e = untilColonOrBreak(text, s);
    if (e < text.length && text.charCodeAt(e) === COLON) return { index: s, length: e + 1 - s };
    s = e;
  }
  return null;
};

// ----------------------------------------------------------------------------------- scenario

const SCENARIO = byFirst(SCENARIO_KEYWORDS);

/** `(^[ \t]*)(?:Abstract Scenario|…):[^:\r\n]*` (m flag) */
const scenario = atLineStart((text, q) => {
  const end = keywordAt(SCENARIO, text, q, (e) => at(text, e) === COLON);
  return end < 0 ? -1 : untilColonOrBreak(text, end + 1);
});

/** `(:)[^\r\n]*` (scenario's `important`) */
const scenarioImportant: Matcher = (text, from) => {
  const p = text.indexOf(":", from);
  return p < 0 ? null : { index: p + 1, length: untilBreak(text, p + 1) - p - 1 };
};

// ------------------------------------------------------------------------------------- tables

/**
 * `(?:\r?\n|\r)[ \t]*\|.+\|(?:(?!\|).)*` at `p`: the end of the row, or -1. `.+\|` needs a second
 * pipe on the line at least two characters after the first; the rest runs to the end of the line
 * (`.` stops at every line terminator). Backtracking can only end the row earlier, before a
 * character that is no CR or LF, where no next row can start.
 */
function rowEnd(text: string, p: number): number {
  const c = at(text, p);
  let q: number;
  if (c === LF) q = p + 1;
  else if (c === CR) q = at(text, p + 1) === LF ? p + 2 : p + 1;
  else return -1;
  q = skipBlanks(text, q);
  if (at(text, q) !== PIPE) return -1;
  let k = q + 1;
  let pipe = false;
  while (k < text.length) {
    const d = text.charCodeAt(k);
    if (isLineTerminator(d)) break;
    if (d === PIPE && k >= q + 2) pipe = true;
    k++;
  }
  return pipe ? k : -1;
}

/** `(row)(?:row)+`: the rows after the first (its lookbehind) of the first table. */
const tableBody: Matcher = (text, from) => {
  const next = breaks(text);
  for (let p = next(from); p >= 0; p = next(p + 1)) {
    const head = rowEnd(text, p);
    if (head < 0) continue;
    let end = rowEnd(text, head);
    if (end < 0) {
      // a row from `head` (or from its LF after a CR) fails as a first row too
      p = head;
      continue;
    }
    for (let e = rowEnd(text, end); e >= 0; e = rowEnd(text, end)) end = e;
    return { index: head, length: end - head };
  }
  return null;
};

/** `(?:\r?\n|\r)[ \t]*\|.+\|(?:(?!\|).)*` */
const tableHead: Matcher = (text, from) => {
  const next = breaks(text);
  for (let p = next(from); p >= 0; p = next(p + 1)) {
    const end = rowEnd(text, p);
    if (end >= 0) return { index: p, length: end - p };
  }
  return null;
};

/** `\s*[^\s|][^|]*`: a cell's text, with the white space before it. */
const cell: Matcher = (text, from) => {
  for (let s = from; s < text.length;) {
    let k = s;
    while (k < text.length && isSpace(text.charCodeAt(k))) k++;
    if (k >= text.length) return null;
    if (text.charCodeAt(k) !== PIPE) {
      const e = text.indexOf("|", k + 1);
      return { index: s, length: (e < 0 ? text.length : e) - s };
    }
    s = k + 1;
  }
  return null;
};

// ------------------------------------------------------------------------------------- atrule

const ATRULE = byFirst(ATRULE_KEYWORDS);

/** `(^[ \t]+)(?:'a|…)(?=[ \t])` (m flag) */
const atrule = atLineStart(
  (text, q) =>
    keywordAt(ATRULE, text, q, (e) => {
      const c = at(text, e);
      return c === SPACE || c === TAB;
    }),
  1,
);

// ------------------------------------------------------------------------------------ strings

/**
 * A string's body from `k` (after its opening quote): the end after the closing `quote`, or -1.
 * `\\.` takes any character but a line terminator; a CR or LF ends it, and an escape can't be
 * given back to put a quote next. Where it ends doesn't depend on where it started: memoized on
 * the text this one is a fragment of (a string's match leaves a new fragment after it).
 */
function quotedEnd(text: string, k: number, quote: number, name: string): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, name), k + offset, (i) => {
    if (i >= root.length) return { done: -1 };
    const c = root.charCodeAt(i);
    if (c === quote) return { done: i + 1 };
    if (c === BACKSLASH) {
      if (i + 1 >= root.length || isLineTerminator(root.charCodeAt(i + 1))) return { done: -1 };
      return i + 2;
    }
    return c === CR || c === LF ? { done: -1 } : i + 1;
  });
  return e >= 0 && e <= offset + text.length ? e - offset : -1;
}

/** `"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'` */
const string: Matcher = (text, from) => {
  // by lookup: the search for one kind goes past a match of the other
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "'", from);
  while (dq >= 0 || sq >= 0) {
    if (dq >= 0 && (sq < 0 || dq < sq)) {
      const e = quotedEnd(text, dq + 1, 0x22, "gherkin-double");
      if (e >= 0) return { index: dq, length: e - dq };
      dq = nextOccurrence(text, '"', dq + 1);
    } else {
      const e = quotedEnd(text, sq + 1, 0x27, "gherkin-single");
      if (e >= 0) return { index: sq, length: e - sq };
      sq = nextOccurrence(text, "'", sq + 1);
    }
  }
  return null;
};

// ------------------------------------------------------------------------------------ outline

/** `<[^>]+>`: a `<` with at least one character before the next `>`. */
const outlineMatch: Matcher = (text, from) => {
  let gt = -1;
  for (let s = text.indexOf("<", from); s >= 0; s = text.indexOf("<", s + 1)) {
    if (gt <= s) {
      gt = text.indexOf(">", s + 1);
      if (gt < 0) return null;
    }
    if (gt > s + 1) return { index: s, length: gt + 1 - s };
  }
  return null;
};

const outline = { match: outlineMatch, alias: "variable" };
const pipe = literal("|");

export const gherkin: Grammar = {
  pystring: { match: pystring, alias: "string" },
  comment: { match: comment },
  tag: { match: tag },
  feature: {
    match: feature,
    inside: { important: { match: featureImportant }, keyword: { match: keyword } },
  },
  scenario: {
    match: scenario,
    inside: { important: { match: scenarioImportant }, keyword: { match: keyword } },
  },
  "table-body": {
    match: tableBody,
    inside: {
      outline,
      td: { match: cell, alias: "string" },
      punctuation: { match: pipe },
    },
  },
  "table-head": {
    match: tableHead,
    inside: { th: { match: cell, alias: "variable" }, punctuation: { match: pipe } },
  },
  atrule: { match: atrule },
  string: { match: string, inside: { outline } },
  outline,
};

export const definition: LanguageDefinition = { prism: "gherkin", grammar: gherkin };
