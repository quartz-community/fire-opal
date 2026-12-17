// Magma as Obsidian has it: prism-magma.js (nothing changes it). Token types in Obsidian's order.
import { at, isDigit, isLineStart, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import type { LanguageDefinition } from "./definition";
import { memo, memoized, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";

const CR = 0x0d;
const LF = 0x0a;

/**
 * `(?:\r(?:\n|(?!\n))|\n)` at `i`: the end of the line break, or -1. (`\r\n` can't give back its
 * `\n`: a lone `\r` needs no `\n` after it.)
 */
function lineBreakEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c === LF) return i + 1;
  if (c === CR) return at(text, i + 1) === LF ? i + 2 : i + 1;
  return -1;
}

/**
 * The output after a `>` line at line start `s` (`^(>.*NL)(?!>)(?:.+|NL(?!>).*)(?:NL(?!>).*)*`,
 * m flag): the token's start and end (the `>` line is the lookbehind), or null. `.*` stops at
 * any line terminator, a line break (NL) is only `\r\n`, `\r` or `\n`, so at U+2028 the output
 * ends (and a `>` line ending in one has none). No quantifier has a choice that matters.
 */
function outputAt(text: string, s: number): [number, number] | null {
  if (at(text, s) !== 0x3e) return null;
  const p = lineBreakEnd(text, nextLineEnd(text, s + 1));
  if (p < 0 || at(text, p) === 0x3e) return null;
  let q: number;
  const c = at(text, p);
  if (c >= 0 && !isLineTerminator(c)) q = nextLineEnd(text, p);
  else {
    const p2 = lineBreakEnd(text, p);
    if (p2 < 0 || at(text, p2) === 0x3e) return null;
    q = nextLineEnd(text, p2);
  }
  for (;;) {
    const n = lineBreakEnd(text, q);
    if (n < 0 || at(text, n) === 0x3e) break;
    q = nextLineEnd(text, n);
  }
  return [p, q];
}

/** The next line start after the one at `k`, or -1. */
function nextLineStart(text: string, k: number): number {
  const e = nextLineEnd(text, k);
  return e >= text.length ? -1 : e + 1;
}

/**
 * `output`: greedy, searched again from every fragment's start in the whole text (and after
 * each comment that swallows one, from before it), so a search without a match would scan to the
 * end each time. In a long text, every output is listed once (in the text's memo: key `-1` the
 * count, `i` the i-th output's `>` line, `-i - 2` its end) and looked up; a per-line-start memo
 * cost more (an entry for every line).
 */
const output: Matcher = (text, from) => {
  const m = memo(text, "magma-output")();
  if (!m) {
    for (let k = isLineStart(text, from) ? from : nextLineStart(text, from); k >= 0;) {
      const found = outputAt(text, k);
      if (found) return { index: found[0], length: found[1] - found[0] };
      k = nextLineStart(text, k);
    }
    return null;
  }
  let count = m.get(-1);
  if (count === undefined) {
    count = 0;
    for (let k = 0; k < text.length; k++) {
      if (text.charCodeAt(k) !== 0x3e || !isLineStart(text, k)) continue;
      const found = outputAt(text, k);
      if (!found) continue;
      m.set(count, k);
      m.set(-count - 2, found[1]);
      count++;
    }
    m.set(-1, count);
  }
  // the first `>` line at or after `from` (it is a line start, as `from`'s next one is)
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (m.get(mid)! < from) lo = mid + 1;
    else hi = mid;
  }
  if (lo >= count) return null;
  const s = m.get(lo)!;
  const p = lineBreakEnd(text, nextLineEnd(text, s + 1));
  return { index: p, length: m.get(-lo - 2)! - p };
};

/** `\/\/.*|\/\*[\s\S]*?\*\/` (greedy): a line comment, or a block comment with its `*\/`. */
const comment: Matcher = (text, from) => {
  let line = nextOccurrence(text, "//", from);
  // once a `/*` has no `*/` after it, no later one has
  let block = nextOccurrence(text, "/*", from);
  for (;;) {
    if (line < 0 && block < 0) return null;
    if (line >= 0 && (block < 0 || line <= block))
      return { index: line, length: nextLineEnd(text, line + 2) - line };
    const close = nextBlockClose(text, block + 2);
    if (close >= 0) return { index: block, length: close + 2 - block };
    block = -1;
  }
};

/**
 * `"(?:[^\r\n\\"]|\\.)*"` from the `"` at `q`: the end, or -1. U+2028 is part of a string, but
 * not after a backslash (`.`). Memoized: the scan's end doesn't depend on where it started.
 */
function stringEnd(text: string, q: number): number {
  return memoized(memo(text, "magma-string"), q + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === 0x22) return { done: k + 1 };
    if (c === CR || c === LF) return { done: -1 };
    if (c === 0x5c) {
      const n = at(text, k + 1);
      return n < 0 || isLineTerminator(n) ? { done: -1 } : k + 2;
    }
    return k + 1;
  });
}

/** `(^|[^\\"])"…"` (greedy): the lookbehind is the text's start or a character at `from` or later. */
const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    if (q === 0) {
      if (from !== 0) continue;
    } else {
      if (q - 1 < from) continue;
      const b = text.charCodeAt(q - 1);
      if (b === 0x5c || b === 0x22) continue;
    }
    const end = stringEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

const KEYWORDS = [
  "_",
  "adj",
  "and",
  "assert",
  "assert2",
  "assert3",
  "assigned",
  "break",
  "by",
  "case",
  "cat",
  "catch",
  "clear",
  "cmpeq",
  "cmpne",
  "continue",
  "declare",
  "default",
  "delete",
  "diff",
  "div",
  "do",
  "elif",
  "else",
  "end",
  "eq",
  "error",
  "eval",
  "exists",
  "exit",
  "for",
  "forall",
  "forward",
  "fprintf",
  "freeze",
  "function",
  "ge",
  "gt",
  "if",
  "iload",
  "import",
  "in",
  "intrinsic",
  "is",
  "join",
  "le",
  "load",
  "local",
  "lt",
  "meet",
  "mod",
  "ne",
  "not",
  "notadj",
  "notin",
  "notsubset",
  "or",
  "print",
  "printf",
  "procedure",
  "quit",
  "random",
  "read",
  "readi",
  "repeat",
  "require",
  "requirege",
  "requirerange",
  "restore",
  "return",
  "save",
  "sdiff",
  "select",
  "subset",
  "then",
  "time",
  "to",
  "try",
  "until",
  "vprint",
  "vprintf",
  "vtime",
  "when",
  "where",
  "while",
  "xor",
];

/** `[a-z_]` (i flag, no u: ASCII letters only) */
const isNameStart = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;

/**
 * `\b[a-z_]\w*(?=\s*X)` (i flag): a name at a word start, followed by spaces and `X`. `\w*` can't
 * give anything back usefully (a shorter name is followed by a word character), so the whole word.
 */
function nameBefore(x: number): Matcher {
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      const c = text.charCodeAt(i);
      if (!isWord(c)) continue;
      let e = i + 1;
      while (e < n && isWord(text.charCodeAt(e))) e++;
      if (isNameStart(c) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
        let k = e;
        while (k < n && isSpace(text.charCodeAt(k))) k++;
        if (k < n && text.charCodeAt(k) === x) return { index: i, length: e - i };
      }
      i = e - 1;
    }
    return null;
  };
}

/** `\d+` at `i`: the end. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `(?=$|[^\w.]|\.\.)` at `z` (`$`: the end of the fragment). */
function numberFollows(text: string, z: number): boolean {
  if (z >= text.length) return true;
  const c = text.charCodeAt(z);
  if (c === 0x2e) return at(text, z + 1) === 0x2e;
  return !isWord(c);
}

/**
 * The number core at `c`:
 * `(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?(?:_[a-z]?)?(?=$|[^\w.]|\.\.)`: its end, or -1. Every
 * digit run is taken whole (a shorter one is followed by a digit, which nothing after it takes),
 * so the choices are: the fraction or not, the exponent or not, the suffix with a letter, without,
 * or none; in the regex's order.
 */
function numberCore(text: string, c: number): number {
  const mantissas: number[] = [];
  const first = at(text, c);
  if (isDigit(first)) {
    const d = digitsEnd(text, c + 1);
    if (at(text, d) === 0x2e) mantissas.push(digitsEnd(text, d + 1));
    mantissas.push(d);
  } else if (first === 0x2e && isDigit(at(text, c + 1))) {
    mantissas.push(digitsEnd(text, c + 2));
  } else return -1;
  for (const x of mantissas) {
    const ends: number[] = [];
    const e = at(text, x);
    if (e === 0x65 || e === 0x45) {
      const s = at(text, x + 1);
      const k = s === 0x2b || s === 0x2d ? x + 2 : x + 1;
      if (isDigit(at(text, k))) ends.push(digitsEnd(text, k + 1));
    }
    ends.push(x);
    for (const y of ends) {
      if (at(text, y) === 0x5f) {
        const l = at(text, y + 1);
        if (l >= 0x61 && l <= 0x7a && numberFollows(text, y + 2)) return y + 2;
        if (numberFollows(text, y + 1)) return y + 1;
      }
      if (numberFollows(text, y)) return y;
    }
  }
  return -1;
}

/** `(^|[^\w.]|\.\.)` + the number core (lookbehind, not greedy). */
const number: Matcher = (text, from) => {
  for (let m = from; m < text.length; m++) {
    if (m === 0) {
      const end = numberCore(text, 0);
      if (end >= 0) return { index: 0, length: end };
    }
    const c = text.charCodeAt(m);
    if (c === 0x2e) {
      if (at(text, m + 1) === 0x2e) {
        const end = numberCore(text, m + 2);
        if (end >= 0) return { index: m + 2, length: end - m - 2 };
      }
    } else if (!isWord(c)) {
      const end = numberCore(text, m + 1);
      if (end >= 0) return { index: m + 1, length: end - m - 1 };
    }
  }
  return null;
};

const SINGLE = new Uint8Array(128);
for (const ch of "-+*/^~!|#=") SINGLE[ch.charCodeAt(0)] = 1;

/** `->|[-+*\/^~!|#=]|:=|\.\.` */
const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x2d && at(text, i + 1) === 0x3e) return { index: i, length: 2 };
    if (c < 128 && SINGLE[c]) return { index: i, length: 1 };
    if (c === 0x3a && at(text, i + 1) === 0x3d) return { index: i, length: 2 };
    if (c === 0x2e && at(text, i + 1) === 0x2e) return { index: i, length: 2 };
  }
  return null;
};

export const magma: Grammar = {
  output: { match: output, greedy: true },
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true },
  keyword: { match: words(KEYWORDS) },
  boolean: { match: words(["false", "true"]) },
  generator: { match: nameBefore(0x3c), alias: "class-name" },
  function: { match: nameBefore(0x28) },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("()[]{}<>,;.:") },
};

export const definition: LanguageDefinition = { prism: "magma", grammar: magma };
