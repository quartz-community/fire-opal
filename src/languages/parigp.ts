// PARI/GP as Obsidian has it: prism-parigp.js (no other component changes it, no hook). Token
// types in Obsidian's order. PARI/GP ignores spaces, so most patterns allow ` *` (U+0020 only)
// between their characters.
import { at, isBoundary, isDigit, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, memoized, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const SPACE = 0x20;

/** The end of the ` *` that starts at `i`. */
function spaces(text: string, i: number): number {
  while (i < text.length && text.charCodeAt(i) === SPACE) i++;
  return i;
}

/** `\/\*[\s\S]*?\*\/|\\\\.*`: a block comment (it needs its `*\/`) or `\\` to the line's end. */
const comment: Matcher = (text, from) => {
  const line = nextOccurrence(text, "\\\\", from);
  const block = nextOccurrence(text, "/*", from);
  // the first `/*` is the only one that can close: a later one sees fewer `*\/` after it
  if (block >= 0 && (line < 0 || block < line)) {
    const close = nextBlockClose(text, block + 2);
    if (close >= 0) return { index: block, length: close + 2 - block };
  }
  if (line < 0) return null;
  return { index: line, length: nextLineEnd(text, line + 2) - line };
};

/**
 * The body of a string from `k` (after its `"`): the end after the closing `"`, or, where it
 * fails (a `\r`/`\n`, a `\` before a line terminator or the end, the end), -(that position + 1).
 * `[^"\\\r\n]` takes U+2028/U+2029, `\\.` doesn't.
 */
function stringEnd(text: string, k: number): number {
  return memoized(memo(text, "parigp-string"), k, (j) => {
    if (j >= text.length) return { done: -(j + 1) };
    const c = text.charCodeAt(j);
    if (c === 0x22) return { done: j + 1 };
    if (c === 0x0a || c === 0x0d) return { done: -(j + 1) };
    if (c === 0x5c) {
      if (j + 1 >= text.length || isLineTerminator(text.charCodeAt(j + 1)))
        return { done: -(j + 1) };
      return j + 2;
    }
    return j + 1;
  });
}

/**
 * `"(?:[^"\\\r\n]|\\.)*"` (greedy). The loop has no choices (a `"` inside is only ever the
 * escaped half of `\"`), so a failed string fails at the same place from every quote it passed:
 * the next start is the first `"` after that place.
 */
const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0;) {
    const end = stringEnd(text, q + 1);
    if (end >= 0) return { index: q, length: end - q };
    q = nextOccurrence(text, '"', -end - 1);
  }
  return null;
};

const KEYWORDS = [
  "breakpoint",
  "break",
  "dbg_down",
  "dbg_err",
  "dbg_up",
  "dbg_x",
  "forcomposite",
  "fordiv",
  "forell",
  "forpart",
  "forprime",
  "forstep",
  "forsubgroup",
  "forvec",
  "for",
  "iferr",
  "if",
  "local",
  "my",
  "next",
  "return",
  "until",
  "while",
];

// the keywords by first letter, in the regex's order
const KEYWORDS_BY_FIRST: Array<string[] | undefined> = [];
for (const k of KEYWORDS) (KEYWORDS_BY_FIRST[k.charCodeAt(0)] ??= []).push(k);

/**
 * The end of `keyword` with ` *` between its letters (`b *r *e *a *k`) at `i`, or -1. Each ` *`
 * is followed by a letter, so it takes all the spaces.
 */
function spacedWordEnd(text: string, i: number, keyword: string): number {
  let j = i;
  for (let k = 0; k < keyword.length; k++) {
    if (k > 0) j = spaces(text, j);
    if (j >= text.length || text.charCodeAt(j) !== keyword.charCodeAt(k)) return -1;
    j++;
  }
  return j;
}

/** `\b(?:b *r *e *a *k *p *o *i *n *t|b *r *e *a *k|…|w *h *i *l *e)\b` */
const keyword: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    if (!isWord(text.charCodeAt(i))) continue;
    // a word: only its start can be a boundary before a letter
    if (!isWord(at(text, i - 1))) {
      const candidates = KEYWORDS_BY_FIRST[text.charCodeAt(i)];
      if (candidates) {
        for (const k of candidates) {
          const end = spacedWordEnd(text, i, k);
          if (end >= 0 && isBoundary(text, end)) return { index: i, length: end - i };
        }
      }
    }
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

/**
 * `\b\w(?:[\w ]*\w)?(?= *\()`: at a word start, the run of `[\w ]` after it must be followed by
 * `(` (the lookahead's spaces are the run's last ones); the name ends at the run's last word
 * character. Every word start in the run shares that run's end, so a run without `(` is skipped.
 */
const fn: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    if (!isWord(text.charCodeAt(i))) continue;
    if (isWord(at(text, i - 1))) continue;
    let r = i + 1;
    while (r < n) {
      const c = text.charCodeAt(r);
      if (c === SPACE || isWord(c)) r++;
      else break;
    }
    if (r < n && text.charCodeAt(r) === 0x28) {
      let e = r;
      while (text.charCodeAt(e - 1) === SPACE) e--;
      return { index: i, length: e - i };
    }
    i = r;
  }
  return null;
};

/** `(?: *\d)*` from `i`: its end. */
function digits(text: string, i: number): number {
  for (;;) {
    const j = spaces(text, i);
    if (!isDigit(at(text, j))) return i;
    i = j + 1;
  }
}

/** Whether `\. *\.` matches at `i`. */
function dotDot(text: string, i: number): boolean {
  return at(text, i) === 0x2e && at(text, spaces(text, i + 1)) === 0x2e;
}

/** `(?: *e *(?:[+-] *)?\d(?: *\d)*)?` (i flag) from `i`: its end. */
function exponent(text: string, i: number): number {
  let j = spaces(text, i);
  const c = at(text, j);
  if (c !== 0x65 && c !== 0x45) return i;
  j = spaces(text, j + 1);
  const s = at(text, j);
  if (s === 0x2b || s === 0x2d) j = spaces(text, j + 1);
  if (!isDigit(at(text, j))) return i;
  return digits(text, j + 1);
}

/**
 * `(?:\b\d(?: *\d)*(?: *(?!\. *\.)\.(?: *\d)*)?|\. *\d(?: *\d)*)` and the exponent at `p`: the
 * end, or -1. Everything after the first digit is optional, so nothing is given back.
 */
function numberBody(text: string, p: number): number {
  const c = at(text, p);
  let e: number;
  if (isDigit(c) && isBoundary(text, p)) {
    e = digits(text, p + 1);
    const d = spaces(text, e);
    if (at(text, d) === 0x2e && !dotDot(text, d)) e = digits(text, d + 1);
  } else if (c === 0x2e) {
    const d = spaces(text, p + 1);
    if (!isDigit(at(text, d))) return -1;
    e = digits(text, d + 1);
  } else return -1;
  return exponent(text, e);
}

/**
 * `((?:\. *\. *)?)` + the number (i flag, lookbehind). At a `.` that starts `..`, the number has
 * to follow the `..` (giving back its trailing spaces leaves a space, and without the `..` the
 * `\. *\d` meets the second `.`).
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x2e) {
      const j = spaces(text, s + 1);
      if (at(text, j) === 0x2e) {
        const k = spaces(text, j + 1);
        const end = numberBody(text, k);
        if (end >= 0) return { index: k, length: end - k };
        continue;
      }
    } else if (!isDigit(c)) continue;
    const end = numberBody(text, s);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/** ` *` then one of `chars` at `i`: the end after it, or -1. */
function spacedOneOf(text: string, i: number, chars: string): number {
  const j = spaces(text, i);
  return j < text.length && chars.includes(text[j]!) ? j + 1 : -1;
}

/** `(?: *X)?` for X one of `chars` at `i`: its end. */
function optional(text: string, i: number, chars: string): number {
  const j = spacedOneOf(text, i, chars);
  return j < 0 ? i : j;
}

/** prism-parigp.js's operator alternatives at `s` (one per first character): the end, or -1. */
function operatorEnd(text: string, s: number): number {
  const i = s + 1;
  switch (text[s]) {
    case ".":
      return spacedOneOf(text, i, ".");
    case "*":
    case "/":
    case "!":
      return optional(text, i, "=");
    case "%": {
      // ` *=`, or `(?: *#)?(?: *')*`
      const eq = spacedOneOf(text, i, "=");
      if (eq >= 0) return eq;
      let e = optional(text, i, "#");
      for (let q = spacedOneOf(text, e, "'"); q >= 0; q = spacedOneOf(text, e, "'")) e = q;
      return e;
    }
    case "+":
      return optional(text, i, "+=");
    case "-":
      return optional(text, i, "-=>");
    case "<": {
      const gt = spacedOneOf(text, i, ">");
      if (gt >= 0) return gt;
      return optional(text, optional(text, i, "<"), "=");
    }
    case ">":
      return optional(text, optional(text, i, ">"), "=");
    case "=":
      return optional(text, optional(text, i, "="), "=");
    case "\\":
      return optional(text, optional(text, i, "/"), "=");
    case "&":
      return optional(text, i, "&");
    case "|":
      return spacedOneOf(text, i, "|");
    case "'":
    case "#":
    case "~":
    case "^":
      return i;
    default:
      return -1;
  }
}

const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const end = operatorEnd(text, s);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

export const parigp: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  keyword: { match: keyword },
  function: { match: fn },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("[]{}().,:;|") },
};

export const definition: LanguageDefinition = { prism: "parigp", grammar: parigp };
