// Mata (Stata's matrix language) as Obsidian has it: prism-mata.js (no other component changes
// it, no hook). Token types in Obsidian's order. Stata's `mata` blocks are tokenized with this
// grammar (`prism-stata.js`: `inside: Prism.languages.mata`), so the grammar and its matchers
// are exported for Stata to reuse.
import { at, isBoundary, isDigit, isWord, skipSpace, wordAt } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const is = (text: string, i: number, c: number) =>
  i >= 0 && i < text.length && text.charCodeAt(i) === c;

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
const lower = (c: number) => (c >= 0x41 && c <= 0x5a ? c + 0x20 : c);

/** `\w+` / `\w*` at `i`: the end. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/**
 * The body of `/\*(?:[^*\/]|\*(?!\/)|\/(?!\*)|\/\*(?:[^*]|\*(?!\/))*\*\/)*\*\/` from `k` (after
 * the opening `/*`): the end of the comment, or -1. A `/*` inside opens one nested comment that
 * ends at its first `*\/`; the outer one then needs its own. Every character takes exactly one
 * alternative, so there is no backtracking: the first of `*\/` (the end) and `/*` (a nested
 * comment, which must close) decides each step.
 */
function blockEnd(text: string, k: number): number {
  return memoized(memo(text, "mata-block"), k, (p) => {
    const close = nextOccurrence(text, "*/", p);
    if (close < 0) return { done: -1 };
    const open = nextOccurrence(text, "/*", p);
    if (open < 0 || close < open) return { done: close + 2 };
    const inner = nextOccurrence(text, "*/", open + 2);
    return inner < 0 ? { done: -1 } : inner + 2;
  });
}

/** `\/\/.*|\/\*(?:…)*\*\/`: a line comment, or a block comment with one level of nesting. */
const comment: Matcher = (text, from) => {
  const next = (q: number) => {
    const a = nextOccurrence(text, "//", q);
    const b = nextOccurrence(text, "/*", q);
    return a < 0 ? b : b < 0 ? a : Math.min(a, b);
  };
  for (let q = next(from); q >= 0; q = next(q + 1)) {
    if (text.charCodeAt(q + 1) === 0x2f) return { index: q, length: nextLineEnd(text, q + 2) - q };
    const end = blockEnd(text, q + 2);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** `[’`']`: a compound string's closing quote. */
const isCloser = (c: number) => c === 0x2019 || c === 0x60 || c === 0x27;
/** `[‘`']`: a compound string's opening quote. */
const isOpener = (c: number) => c === 0x2018 || c === 0x60 || c === 0x27;

/**
 * `.*?"[’`']` from `k`: the first `"` followed by a closing quote, with no line terminator
 * before it; the position of that `"`, or -1. Its end doesn't depend on where the scan started.
 */
function compoundClose(text: string, k: number): number {
  return memoized(memo(text, "mata-compound"), k, (p) => {
    const q = nextOccurrence(text, '"', p);
    if (q < 0 || q >= nextLineEnd(text, p)) return { done: -1 };
    return isCloser(at(text, q + 1)) ? { done: q } : q + 1;
  });
}

/** `"[^"\r\n]*"|[‘`']".*?"[’`']` */
const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    // the compound string opens one character before its `"`
    if (q - 1 >= from && isOpener(text.charCodeAt(q - 1))) {
      const close = compoundClose(text, q + 1);
      if (close >= 0) return { index: q - 1, length: close + 3 - q };
    }
    const close = nextOccurrence(text, '"', q + 1);
    if (close < 0) continue;
    const n = nextOccurrence(text, "\n", q + 1);
    const r = nextOccurrence(text, "\r", q + 1);
    if ((n < 0 || n > close) && (r < 0 || r > close)) return { index: q, length: close + 1 - q };
  }
  return null;
};

/** The first word start (a `\w` with no `\w` before it) at or after `i`, or -1. */
function nextWordStart(text: string, i: number): number {
  // a word that began before `i`: its rest is no word start
  if (i > 0 && isWord(at(text, i - 1))) i = wordEnd(text, i);
  for (const n = text.length; i < n; i++) if (isWord(text.charCodeAt(i))) return i;
  return -1;
}

/** `(\b(?:class|extends|struct)\s+)\w+(?=\s*(?:\{|\bextends\b))` */
const className: Matcher = (text, from) => {
  for (let s = nextWordStart(text, from); s >= 0; s = nextWordStart(text, s + 1)) {
    const c = text.charCodeAt(s);
    const w =
      c === 0x63 && text.startsWith("class", s)
        ? "class"
        : c === 0x65 && text.startsWith("extends", s)
          ? "extends"
          : c === 0x73 && text.startsWith("struct", s)
            ? "struct"
            : undefined;
    if (!w) continue;
    const k = skipSpace(text, s + w.length);
    if (k === s + w.length) continue;
    const e = wordEnd(text, k);
    if (e === k) continue;
    const f = skipSpace(text, e);
    if (is(text, f, 0x7b) || wordAt(text, f, "extends")) return { index: k, length: e - k };
  }
  return null;
};

const ORG = ["colvector", "rowvector", "vector", "matrix", "scalar"];

/** `\b(?:(?:col|row)?vector|matrix|scalar)\b` at `s` (a `\b`): the end, or -1. */
function orgEnd(text: string, s: number): number {
  for (const w of ORG) {
    if (text.startsWith(w, s) && isBoundary(text, s + w.length)) return s + w.length;
  }
  return -1;
}

/** The last alternative's words, by first letter (no two share one's start). */
const TYPE_WORDS: Array<string[] | undefined> = [];
for (const w of [
  "complex",
  "numeric",
  "pointer",
  "real",
  "string",
  "class",
  "struct",
  "transmorphic",
])
  (TYPE_WORDS[w.charCodeAt(0)] ??= []).push(w);
/** The first letters of `void`, `<org>` and the last alternative's words. */
const TYPE_FIRST = new Set([..."vcrmsnpt"].map((c) => c.charCodeAt(0)));

/**
 * `\bvoid\b|<org>|\b(?:complex|numeric|pointer(?:\s*\([^()]*\))?|real|string|(?:class|struct)\s+\w+|transmorphic)(?:\s*<org>)?`
 * with `<org>` = `\b(?:(?:col|row)?vector|matrix|scalar)\b`. The words of the last alternative
 * need no `\b` after them (`realx` gives `real`).
 */
const type: Matcher = (text, from) => {
  for (let s = nextWordStart(text, from); s >= 0; s = nextWordStart(text, s + 1)) {
    const c = text.charCodeAt(s);
    if (!TYPE_FIRST.has(c)) continue;
    if (wordAt(text, s, "void")) return { index: s, length: 4 };
    const org = orgEnd(text, s);
    if (org >= 0) return { index: s, length: org - s };
    const w = TYPE_WORDS[c]?.find((k) => text.startsWith(k, s));
    if (!w) continue;
    let e = s + w.length;
    if (w === "pointer") {
      // `(?:\s*\([^()]*\))?`
      const k = skipSpace(text, e);
      if (is(text, k, 0x28)) {
        const open = nextOccurrence(text, "(", k + 1);
        const close = nextOccurrence(text, ")", k + 1);
        if (close >= 0 && (open < 0 || close < open)) e = close + 1;
      }
    } else if (w === "class" || w === "struct") {
      const k = skipSpace(text, e);
      if (k === e) continue;
      const end = wordEnd(text, k);
      if (end === k) continue;
      e = end;
    }
    // `(?:\s*<org>)?`: the spaces must all be taken (a `\b` comes next)
    const k = skipSpace(text, e);
    if (isBoundary(text, k)) {
      const end = orgEnd(text, k);
      if (end >= 0) e = end;
    }
    return { index: s, length: e - s };
  }
  return null;
};

const typeInside: Grammar = {
  punctuation: { match: oneOf("()") },
  keyword: { match: words(["class", "function", "struct", "void"]) },
};

const keyword = words([
  "break",
  "class",
  "continue",
  "do",
  "else",
  "end",
  "extends",
  "external",
  "final",
  "for",
  "function",
  "goto",
  "if",
  "pragma",
  "private",
  "protected",
  "public",
  "return",
  "static",
  "struct",
  "unset",
  "unused",
  "version",
  "virtual",
  "while",
]);

const constant = words(["NULL"]);

/** `[^\w.]`: a number's or a missing value's lookbehind character. */
const isLead = (c: number) => !isWord(c) && c !== 0x2e;
/** `(?![\w.])` at `i` */
const ends = (text: string, i: number) => i >= text.length || isLead(text.charCodeAt(i));

const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}
function hexEnd(text: string, i: number): number {
  while (i < text.length && isHex(text.charCodeAt(i))) i++;
  return i;
}

/** `i?(?![\w.])` at `e`: the end, or -1. */
function imaginaryEnd(text: string, e: number): number {
  if (lower(at(text, e)) === 0x69) return ends(text, e + 1) ? e + 1 : -1;
  return ends(text, e) ? e : -1;
}

/**
 * `(?:\d+(?:\.\d+)?(?:e[+-]?\d+)?|\d[a-f0-9]*(?:\.[a-f0-9]+)?x[+-]?\d+)i?(?![\w.])` (i flag) at
 * `c`: the end, or -1. Each run must be taken whole (giving one back leaves a word character
 * where none may follow), and each optional part taken when it can be (skipping it leaves a `.`
 * or `e` the rest refuses), so each alternative has one candidate end.
 */
function numberEnd(text: string, c: number): number {
  if (!isDigit(at(text, c))) return -1;
  let e = digitsEnd(text, c);
  if (is(text, e, 0x2e) && isDigit(at(text, e + 1))) e = digitsEnd(text, e + 1);
  if (lower(at(text, e)) === 0x65) {
    let k = e + 1;
    if (is(text, k, 0x2b) || is(text, k, 0x2d)) k++;
    if (isDigit(at(text, k))) e = digitsEnd(text, k);
  }
  const a = imaginaryEnd(text, e);
  if (a >= 0) return a;
  // the hexadecimal form: `1.8x+3`
  e = hexEnd(text, c + 1);
  if (is(text, e, 0x2e) && isHex(at(text, e + 1))) e = hexEnd(text, e + 1);
  if (lower(at(text, e)) !== 0x78) return -1;
  let k = e + 1;
  if (is(text, k, 0x2b) || is(text, k, 0x2d)) k++;
  if (!isDigit(at(text, k))) return -1;
  return imaginaryEnd(text, digitsEnd(text, k));
}

/** `\.[a-z]?(?![\w.])` at `c` (no i flag): the end, or -1. */
function missingEnd(text: string, c: number): number {
  if (!is(text, c, 0x2e)) return -1;
  const n = at(text, c + 1);
  const e = n >= 0x61 && n <= 0x7a ? c + 2 : c + 1;
  return ends(text, e) ? e : -1;
}

/** `(^|[^\w.])(?:<number>)`: a number at the start, or after a character that is no `\w` or `.`. */
const number: Matcher = (text, from) => {
  if (from === 0) {
    const end = numberEnd(text, 0);
    if (end >= 0) return { index: 0, length: end };
  }
  for (let c = from + 1; c < text.length; c++) {
    if (!isDigit(text.charCodeAt(c)) || !isLead(text.charCodeAt(c - 1))) continue;
    const end = numberEnd(text, c);
    if (end >= 0) return { index: c, length: end - c };
  }
  return null;
};

/** `(^|[^\w.])(?:\.[a-z]?)(?![\w.])`: a `.` at the start, or after no `\w` or `.`. */
const missing: Matcher = (text, from) => {
  if (from === 0) {
    const end = missingEnd(text, 0);
    if (end >= 0) return { index: 0, length: end };
  }
  for (let c = text.indexOf(".", from + 1); c >= 0; c = text.indexOf(".", c + 1)) {
    if (!isLead(text.charCodeAt(c - 1))) continue;
    const end = missingEnd(text, c);
    if (end >= 0) return { index: c, length: end - c };
  }
  return null;
};

/** `\b[a-z_]\w*(?=\s*\()` (i flag) */
const fn: Matcher = (text, from) => {
  for (let s = nextWordStart(text, from); s >= 0; s = nextWordStart(text, s + 1)) {
    const c = lower(text.charCodeAt(s));
    if (!((c >= 0x61 && c <= 0x7a) || c === 0x5f)) continue;
    const e = wordEnd(text, s);
    if (is(text, skipSpace(text, e), 0x28)) return { index: s, length: e - s };
  }
  return null;
};

/** `[+\-*\/^<>&|:]` (1) and the other characters an operator can start with (2), by code. */
const OPERATOR_CHAR = new Uint8Array(128);
for (const ch of "+-*/^<>&|:") OPERATOR_CHAR[ch.charCodeAt(0)] = 1;
for (const ch of "!?=\\#`'.") OPERATOR_CHAR[ch.charCodeAt(0)] ||= 2;

/** `:?(?:[!=<>]=|[+\-*\/^<>&|:])` without the colon, at `i`: the length, or 0. */
function operatorTail(text: string, i: number): number {
  const d = at(text, i);
  if ((d === 0x21 || d === 0x3d || d === 0x3c || d === 0x3e) && is(text, i + 1, 0x3d)) return 2;
  return d >= 0 && d < 128 && OPERATOR_CHAR[d] === 1 ? 1 : 0;
}

/** `\.\.|\+\+|--|&&|\|\||:?(?:[!=<>]=|[+\-*\/^<>&|:])|[!?=\\#’`']` at `s`: the length, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  if (c >= 128) return c === 0x2019 ? 1 : 0;
  if (!OPERATOR_CHAR[c]) return 0;
  if (at(text, s + 1) === c && (c === 0x2e || c === 0x2b || c === 0x2d || c === 0x26 || c === 0x7c))
    return 2;
  if (c === 0x3a) {
    const t = operatorTail(text, s + 1);
    if (t) return t + 1;
  }
  const t = operatorTail(text, s);
  if (t) return t;
  // `[!?=\\#’`']` (a lone `.` is none)
  return c === 0x2e ? 0 : 1;
}

const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const length = operatorLength(text, s);
    if (length) return { index: s, length };
  }
  return null;
};

/** Mata's matchers, for Stata's grammar (its `mata` blocks are Mata). */
export const mataMatchers = {
  comment,
  string,
  className,
  type,
  keyword,
  constant,
  number,
  missing,
  fn,
  operator,
};

export const mata: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true },
  "class-name": { match: className },
  type: { match: type, alias: "class-name", inside: typeInside },
  keyword: { match: keyword },
  constant: { match: constant },
  number: { match: number },
  missing: { match: missing, alias: "symbol" },
  function: { match: fn },
  operator: { match: operator },
  punctuation: { match: oneOf("()[]{},;.") },
};

export const definition: LanguageDefinition = { prism: "mata", grammar: mata };
