// Stan as Obsidian has it: prism-stan.js. Token types in Obsidian's order.
import { at, isDigit, isLineStart, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { literal, oneOf, words } from "../core/match";
import { memo, memoized, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

const isAsciiLetter = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);

/** The end of the `\w` run that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/**
 * Calls `at(start, end)` for each `\w` run from `from` on (a `\b` holds only at a run's start,
 * among the positions a word pattern can start at); the first match wins.
 */
function eachWord(
  text: string,
  from: number,
  at: (start: number, end: number) => Match | null,
): Match | null {
  const n = text.length;
  let i = from;
  // inside a run at `from`: no `\b` there, go past it
  if (i > 0 && i < n && isWord(text.charCodeAt(i - 1))) i = wordEnd(text, i);
  while (i < n) {
    if (!isWord(text.charCodeAt(i))) {
      i++;
      continue;
    }
    const end = wordEnd(text, i);
    const m = at(i, end);
    if (m) return m;
    i = end;
  }
  return null;
}

/** `\/\/.*|\/\*[\s\S]*?\*\/|#(?!include).*` */
const comment: Matcher = (text, from) => {
  const next = (q: number) => {
    let best = Infinity;
    for (const o of ["//", "/*", "#"]) {
      const i = nextOccurrence(text, o, q);
      if (i >= 0 && i < best) best = i;
    }
    return best;
  };
  for (let q = next(from); q !== Infinity; q = next(q + 1)) {
    if (text.charCodeAt(q) === 0x23) {
      if (text.startsWith("include", q + 1)) continue;
      return { index: q, length: nextLineEnd(text, q + 1) - q };
    }
    if (text.charCodeAt(q + 1) === 0x2f) return { index: q, length: nextLineEnd(text, q + 2) - q };
    const close = nextBlockClose(text, q + 2);
    if (close >= 0) return { index: q, length: close + 2 - q };
  }
  return null;
};

/** `[\x20\x21\x23-\x5B\x5D-\x7E]`: printable ASCII but `"` and `\`. */
const isStringChar = (c: number) => c >= 0x20 && c <= 0x7e && c !== 0x22 && c !== 0x5c;

/** `"[\x20\x21\x23-\x5B\x5D-\x7E]*"` (greedy) */
const string: Matcher = (text, from) => {
  const handle = memo(text, "stan-string");
  for (let q = nextOccurrence(text, '"', from); q >= 0;) {
    // the end of the body: where it ends doesn't depend on where it started
    const k = memoized(handle, q + 1, (k) =>
      k < text.length && isStringChar(text.charCodeAt(k)) ? k + 1 : { done: k },
    );
    if (text.charCodeAt(k) === 0x22) return { index: q, length: k + 1 - q };
    // the character at `k` is no `"`
    q = nextOccurrence(text, '"', k + 1);
  }
  return null;
};

/** `^([ \t]*)#include\b.*` (m flag) */
const directive: Matcher = (text, from) => {
  for (let k = nextOccurrence(text, "#include", from); k >= 0;) {
    const after = k + 8;
    if (!isWord(at(text, after))) {
      let p = k;
      while (p > from && (text.charCodeAt(p - 1) === 0x20 || text.charCodeAt(p - 1) === 0x09)) p--;
      if (isLineStart(text, p)) return { index: k, length: nextLineEnd(text, after) - k };
    }
    k = nextOccurrence(text, "#include", k + 1);
  }
  return null;
};

const HIGHER_ORDER = [
  "algebra_solver",
  "algebra_solver_newton",
  "integrate_1d",
  "integrate_ode",
  "integrate_ode_bdf",
  "integrate_ode_rk45",
  "map_rect",
  ...["adams", "bdf", "ckrk", "rk45"].flatMap((s) => [`ode_${s}`, `ode_${s}_tol`]),
  "ode_adjoint_tol_ctl",
  "reduce_sum",
  "reduce_sum_static",
];
const HIGHER_ORDER_SET = new Set(HIGHER_ORDER);

/**
 * A word before the character `x` (after spaces), the word starting at `from` or later: jumps
 * from one `x` to the next and reads back (each word before an `x` belongs to one `x`, so they
 * come in the regex's order). `accept(start, end, x)` gives the match, or null.
 */
function wordBefore(
  x: string,
  accept: (text: string, start: number, end: number, at: number) => Match | null,
): Matcher {
  return (text, from) => {
    for (let q = nextOccurrence(text, x, from); q >= 0; q = nextOccurrence(text, x, q + 1)) {
      let end = q;
      while (end > from && isSpace(text.charCodeAt(end - 1))) end--;
      let start = end;
      while (start > from && isWord(text.charCodeAt(start - 1))) start--;
      // no word, or one that starts before `from`
      if (start === end || (start > 0 && isWord(text.charCodeAt(start - 1)))) continue;
      const m = accept(text, start, end, q);
      if (m) return m;
    }
    return null;
  };
}

/** `(\b(?:HIGHER_ORDER)\b\s*\(\s*)[a-zA-Z]\w*` (lookbehind) */
const functionArg = wordBefore("(", (text, start, end, q) => {
  if (end - start < 7 || !HIGHER_ORDER_SET.has(text.slice(start, end))) return null;
  const k = skipSpace(text, q + 1);
  if (!isAsciiLetter(at(text, k))) return null;
  return { index: k, length: wordEnd(text, k + 1) - k };
});

const CONSTRAINED = new Set(["int", "matrix", "real", "row_vector", "vector"]);

/** `(\b(?:int|matrix|real|row_vector|vector)\s*)<[^<>]*>` (lookbehind) */
const constraint = wordBefore("<", (text, start, end, k) => {
  if (end - start < 3 || end - start > 10 || !CONSTRAINED.has(text.slice(start, end))) return null;
  const lt = nextOccurrence(text, "<", k + 1);
  const gt = nextOccurrence(text, ">", k + 1);
  if (gt < 0 || (lt >= 0 && lt < gt)) return null;
  return { index: k, length: gt + 1 - k };
});

/** `(?=\s*(?:>$|,\s*\w+\s*=))` at `p` */
function expressionEnds(text: string, p: number): boolean {
  const r = skipSpace(text, p);
  const c = at(text, r);
  if (c === 0x3e) return r + 1 === text.length;
  if (c !== 0x2c) return false;
  const t = skipSpace(text, r + 1);
  const u = wordEnd(text, t);
  return u > t && at(text, skipSpace(text, u)) === 0x3d;
}

/** `(=\s*)\S(?:\S|\s+(?!\s))*?(?=\s*(?:>$|,\s*\w+\s*=))` (lookbehind) */
const expression: Matcher = (text, from) => {
  for (let e = text.indexOf("=", from); e >= 0; e = text.indexOf("=", e + 1)) {
    const k = skipSpace(text, e + 1);
    if (k >= text.length) continue;
    // the lazy loop: one non-space, or a whole run of spaces, at a time
    for (let p = k + 1; ;) {
      if (expressionEnds(text, p)) return { index: k, length: p - k };
      if (p >= text.length) break;
      p = isSpace(text.charCodeAt(p)) ? skipSpace(text, p) : p + 1;
    }
  }
  return null;
};

/** `\b[a-z]\w*(?=\s*X)` (i flag): a word before `X` (after spaces). */
const letterWordBefore = (x: string) =>
  wordBefore(x, (text, start, end) =>
    isAsciiLetter(text.charCodeAt(start)) ? { index: start, length: end - start } : null,
  );

/** `^<|>$|,` */
const constraintPunctuation: Matcher = (text, from) => {
  const last = text.length - 1;
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if ((c === 0x3c && i === 0) || (c === 0x3e && i === last) || c === 0x2c)
      return { index: i, length: 1 };
  }
  return null;
};

const PROGRAM_BLOCKS = new Set([
  "functions",
  "generated",
  "model",
  "parameters",
  "quantities",
  "transformed",
]);

const BLOCK_FIRST = "fgmpqt";

/** `\bdata(?=\s*\{)|\b(?:functions|generated|model|parameters|quantities|transformed)\b` */
const programBlock: Matcher = (text, from) =>
  eachWord(text, from, (start, end) => {
    if (end - start === 4 && text.startsWith("data", start)) {
      if (at(text, skipSpace(text, end)) === 0x7b) return { index: start, length: 4 };
      return null;
    }
    const n = end - start;
    return n >= 5 &&
      n <= 11 &&
      BLOCK_FIRST.includes(text[start]!) &&
      PROGRAM_BLOCKS.has(text.slice(start, end))
      ? { index: start, length: n }
      : null;
  });

/** `\d+(?:_\d+)*` at `k`: its end, or -1. */
function digits(text: string, k: number): number {
  if (!isDigit(at(text, k))) return -1;
  k++;
  for (;;) {
    while (isDigit(at(text, k))) k++;
    if (text.charCodeAt(k) === 0x5f && isDigit(at(text, k + 1))) k += 2;
    else return k;
  }
}

/**
 * `(?:E[+-]?\d+(?:_\d+)*)?i?(?!\w)` (i flag) at `k`: its end, or -1. Giving an exponent or the
 * `i` back leaves a word character next, so only the longest choice can hold.
 */
function numberTail(text: string, k: number): number {
  if (lower(at(text, k)) === 0x65) {
    let j = k + 1;
    const c = at(text, j);
    if (c === 0x2b || c === 0x2d) j++;
    const d = digits(text, j);
    if (d >= 0) k = d;
  }
  if (lower(at(text, k)) === 0x69) k++;
  return isWord(at(text, k)) ? -1 : k;
}

/**
 * `(?:\b\d+(?:_\d+)*(?:\.(?:\d+(?:_\d+)*)?)?|\B\.\d+(?:_\d+)*)(?:E[+-]?\d+(?:_\d+)*)?i?(?!\w)`
 * (i flag). When the fraction's tail fails, the regex gives the `.` back: the integer part
 * alone holds, the `.` after it being no word character (`1.5e` is `1`).
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x2e) {
      if (isWord(at(text, s - 1))) continue;
      const f = digits(text, s + 1);
      if (f < 0) continue;
      const end = numberTail(text, f);
      if (end >= 0) return { index: s, length: end - s };
      continue;
    }
    if (!isWord(c)) continue;
    if (isDigit(c) && !isWord(at(text, s - 1))) {
      const int = digits(text, s);
      if (text.charCodeAt(int) === 0x2e) {
        const f = digits(text, int + 1);
        const end = numberTail(text, f >= 0 ? f : int + 1);
        return { index: s, length: (end >= 0 ? end : int) - s };
      }
      const end = numberTail(text, int);
      if (end >= 0) return { index: s, length: end - s };
    }
    // no \b inside a word: past it
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

/** `<-|\.[*\/]=?|\|\|?|&&|[!=<>+\-*\/]=?|['^%~?:]` */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    const n = at(text, s + 1);
    switch (c) {
      case 0x3c: // <
        return { index: s, length: n === 0x2d || n === 0x3d ? 2 : 1 };
      case 0x2e: // .
        if (n === 0x2a || n === 0x2f) return { index: s, length: at(text, s + 2) === 0x3d ? 3 : 2 };
        break;
      case 0x7c: // |
        return { index: s, length: n === 0x7c ? 2 : 1 };
      case 0x26: // &
        if (n === 0x26) return { index: s, length: 2 };
        break;
      case 0x21: // !
      case 0x3d: // =
      case 0x3e: // >
      case 0x2b: // +
      case 0x2d: // -
      case 0x2a: // *
      case 0x2f: // /
        return { index: s, length: n === 0x3d ? 2 : 1 };
      case 0x27: // '
      case 0x5e: // ^
      case 0x25: // %
      case 0x7e: // ~
      case 0x3f: // ?
      case 0x3a: // :
        return { index: s, length: 1 };
    }
  }
  return null;
};

const expressionPattern: Pattern = { match: expression };

export const stan: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  directive: { match: directive, alias: "property" },
  "function-arg": { match: functionArg, alias: "function" },
  constraint: {
    match: constraint,
    inside: {
      expression: expressionPattern,
      property: { match: letterWordBefore("=") },
      operator: { match: literal("=") },
      punctuation: { match: constraintPunctuation },
    },
  },
  keyword: [
    { match: programBlock, alias: "program-block" },
    {
      match: words([
        "array",
        "break",
        "cholesky_factor_corr",
        "cholesky_factor_cov",
        "complex",
        "continue",
        "corr_matrix",
        "cov_matrix",
        "data",
        "else",
        "for",
        "if",
        "in",
        "increment_log_prob",
        "int",
        "matrix",
        "ordered",
        "positive_ordered",
        "print",
        "real",
        "reject",
        "return",
        "row_vector",
        "simplex",
        "target",
        "unit_vector",
        "vector",
        "void",
        "while",
      ]),
    },
    { match: words(HIGHER_ORDER) },
  ],
  function: { match: letterWordBefore("(") },
  number: { match: number },
  boolean: { match: words(["false", "true"]) },
  operator: { match: operator },
  punctuation: { match: oneOf("()[]{},;") },
};

// a constraint's expression is Stan again
expressionPattern.inside = stan;

export const definition: LanguageDefinition = { prism: "stan", grammar: stan };
