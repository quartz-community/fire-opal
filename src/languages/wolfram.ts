// Wolfram Language as Obsidian has it: prism-wolfram.js (no other component changes it, no hook;
// mathematica, nb and wl are the same grammar). Token types in Obsidian's order. Only `string` is
// greedy, and no pattern has an `inside` grammar.
import { at, isBoundary, isDigit, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { located, memo, memoized, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const BACKTICK = 0x60;
const UNDERSCORE = 0x5f;

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** A memoized end on the text `text` is a fragment of, mapped back: past the fragment is none. */
function inFragment(e: number, offset: number, length: number): number {
  return e >= 0 && e <= offset + length ? e - offset : -1;
}

/** The end of the `\w*` run at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the `\d*` run at `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

// ---------------------------------------------------------------------------------- comment

/**
 * The lazy loop of `\(\*(?:\(\*(?:[^*]|\*(?!\)))*\*\)|(?!\(\*)[\s\S])*?\*\)` from `k` (after the
 * opening `(*`): its end, or -1 (the same regex as AppleScript's comment). The loop tries `*)`
 * before each unit, so the first `*)` it reaches at a unit boundary closes the comment. A `(*`
 * can only be taken as a nested comment (the other unit refuses it), which ends at the first `*)`
 * after its own `(*` (its greedy loop can't pass a `*)`); with none, the comment fails (no unit
 * has another choice). The walk jumps from one `*)` or `(*` to the next.
 *
 * The end from a position doesn't depend on where the comment started: memoized, on the text
 * this one is a fragment of, from the first step: `(*)` repeated fails at every `(*`, each
 * walking a chain of nested comments to the end.
 */
function commentBodyEnd(text: string, k: number): number {
  const [root, offset] = located(text);
  const known = memo(root, "wolfram-comment")();
  const path: number[] = [];
  let p = k + offset;
  let e: number;
  for (;;) {
    if (known) {
      const end = known.get(p);
      if (end !== undefined) {
        e = end;
        break;
      }
      path.push(p);
    }
    const close = nextOccurrence(root, "*)", p);
    if (close < 0) {
      e = -1;
      break;
    }
    const open = nextOccurrence(root, "(*", p);
    if (open < 0 || close < open) {
      e = close + 2;
      break;
    }
    // a nested comment: its `*)` comes after its own `(*`
    const inner = nextOccurrence(root, "*)", open + 2);
    if (inner < 0) {
      e = -1;
      break;
    }
    p = inner + 2;
  }
  if (known) for (const q of path) known.set(q, e);
  return inFragment(e, offset, text.length);
}

/** `comment`: the first `(*` that starts a closed comment (one level of nesting). */
const comment: Matcher = (text, from) => {
  for (let s = text.indexOf("(*", from); s >= 0; s = text.indexOf("(*", s + 2)) {
    const end = commentBodyEnd(text, s + 2);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

// ---------------------------------------------------------------------------------- string

/**
 * `"(?:\\.|[^"\\\r\n])*"` from `k` (after the opening quote): the end, or -1. The units never
 * start with a quote and a backslash only starts `\\.`, so the first unescaped `"` closes it. CR
 * and LF fail it (U+2028 and U+2029 are string characters), as does a backslash before a line
 * terminator (`.`: U+2028 too) or the end. Memoized, on the text this one is a fragment of.
 */
function stringEnd(text: string, k: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "wolfram-string"), k + offset, (p) => {
    if (p >= root.length) return { done: -1 };
    const c = root.charCodeAt(p);
    if (c === QUOTE) return { done: p + 1 };
    if (c === BACKSLASH) {
      if (p + 1 >= root.length || isLineTerminator(root.charCodeAt(p + 1))) return { done: -1 };
      return p + 2;
    }
    return c === 0x0a || c === 0x0d ? { done: -1 } : p + 1;
  });
  return inFragment(e, offset, text.length);
}

/** `string` (greedy): the first `"` that starts a closed string. */
const string: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, '"', from); s >= 0; s = nextOccurrence(text, '"', s + 1)) {
    const end = stringEnd(text, s + 1);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

// ---------------------------------------------------------------------------------- words

/** `\b(?:Abs|AbsArg|…|While)\b`, alternatives in the regex's order. */
const keyword = words([
  "Abs",
  "AbsArg",
  "Accuracy",
  "Block",
  "Do",
  "For",
  "Function",
  "If",
  "Manipulate",
  "Module",
  "Nest",
  "NestList",
  "None",
  "Return",
  "Switch",
  "Table",
  "Which",
  "While",
]);

/**
 * `\b\w+`+\w*`: a whole word (the `\b` puts the start at a word's start, and `\w+` can't stop
 * before a backtick) right before a backtick. The first backtick from `from` with a word before
 * it that starts at `from` or later gives the leftmost match.
 */
const context: Matcher = (text, from) => {
  for (let b = text.indexOf("`", from); b >= 0; b = text.indexOf("`", b + 1)) {
    let s = b;
    while (s > 0 && isWord(text.charCodeAt(s - 1))) s--;
    if (s === b || s < from) continue;
    let e = b + 1;
    while (e < text.length && text.charCodeAt(e) === BACKTICK) e++;
    return { index: s, length: wordEnd(text, e) - s };
  }
  return null;
};

/**
 * `\b\w+_\b`: `\w+` gives back to an `_` with a `\b` after it, which inside a word is only its
 * end: a whole word of two or more characters that ends in `_`.
 */
const blank: Matcher = (text, from) => {
  const n = text.length;
  let i = from;
  // inside a word at `from`: no `\b` until its end
  if (i > 0 && isWord(at(text, i - 1))) i = wordEnd(text, i);
  for (; i < n; i++) {
    if (!isWord(text.charCodeAt(i))) continue;
    const e = wordEnd(text, i);
    if (e - i >= 2 && text.charCodeAt(e - 1) === UNDERSCORE) return { index: i, length: e - i };
    i = e;
  }
  return null;
};

/** `\$\w+` */
const globalVariable: Matcher = (text, from) => {
  for (let s = text.indexOf("$", from); s >= 0; s = text.indexOf("$", s + 1)) {
    if (isWord(at(text, s + 1))) return { index: s, length: wordEnd(text, s + 2) - s };
  }
  return null;
};

/** `\b(?:False|True)\b` */
const boolean = words(["False", "True"]);

// ---------------------------------------------------------------------------------- number

const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/** The end of the `[\da-f]*` run at `i` (i flag). */
function hexEnd(text: string, i: number): number {
  while (i < text.length && isHex(text.charCodeAt(i))) i++;
  return i;
}

/** `j?\b` at `p` (i flag): the end, or -1. */
function jTail(text: string, p: number): number {
  if (lower(at(text, p)) === 0x6a && isBoundary(text, p + 1)) return p + 1;
  return isBoundary(text, p) ? p : -1;
}

/**
 * `(?:e[+-]?\d+)?j?\b` at `p` (i flag): the end, or -1. The exponent's digits are taken whole:
 * giving one back leaves a digit at the next position (no `j`, no `\b` between two digits).
 */
function tail(text: string, p: number): number {
  if (lower(at(text, p)) === 0x65) {
    let k = p + 1;
    const c = at(text, k);
    if (c === 0x2b || c === 0x2d) k++;
    if (isDigit(at(text, k))) {
      const end = jTail(text, digitsEnd(text, k));
      if (end >= 0) return end;
    }
  }
  return jTail(text, p);
}

/**
 * `(?:\d|0x[\da-f])[\da-f]*(?:\.\d*)?` and then the tail, from `p1` (after the first unit): every
 * choice in the regex's order (the hex run longest first, the fraction taken before skipped, its
 * digits longest first). The end, or -1.
 */
function mantissa(text: string, p1: number): number {
  for (let q = hexEnd(text, p1); q >= p1; q--) {
    if (at(text, q) === 0x2e) {
      for (let r = digitsEnd(text, q + 1); r > q; r--) {
        const end = tail(text, r);
        if (end >= 0) return end;
      }
    }
    const end = tail(text, q);
    if (end >= 0) return end;
  }
  return -1;
}

/**
 * `(?:0[bo])?(?:(?:\d|0x[\da-f])[\da-f]*(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?j?\b` (i flag) at `s`:
 * the end, or -1. `0b`/`0o` taken first, then skipped; per choice, the alternatives in order.
 */
function numberAt(text: string, s: number): number {
  const prefixed =
    at(text, s) === 0x30 && (lower(at(text, s + 1)) === 0x62 || lower(at(text, s + 1)) === 0x6f);
  for (const p of prefixed ? [s + 2, s] : [s]) {
    const c = at(text, p);
    if (isDigit(c)) {
      const end = mantissa(text, p + 1);
      if (end >= 0) return end;
    }
    if (c === 0x30 && lower(at(text, p + 1)) === 0x78 && isHex(at(text, p + 2))) {
      const end = mantissa(text, p + 3);
      if (end >= 0) return end;
    }
    if (c === 0x2e) {
      for (let r = digitsEnd(text, p + 1); r > p + 1; r--) {
        const end = tail(text, r);
        if (end >= 0) return end;
      }
    }
  }
  return -1;
}

/**
 * `number`: `(?:\b(?=\d)|\B(?=\.))` puts the start at a digit or `.` with no word character
 * before it.
 */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isDigit(c) && c !== 0x2e) continue;
    if (isWord(at(text, s - 1))) continue;
    const end = numberAt(text, s);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

// ---------------------------------------------------------------------------------- operator

/**
 * The operator's alternatives at `s`, in the regex's order: the length, or 0. `\[\/-+%=\]=?` is
 * no character class (its brackets are escaped): `[/`, then `-+` (one or more `-`), `%=]` and an
 * optional `=`, so `[/-%=]` is an operator and `[/-+%=]` is not.
 */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  switch (c) {
    case 0x2f: // /. /@ //= // /= /
      if (n === 0x2e || n === 0x40) return 2;
      if (n === 0x2f) return at(text, s + 2) === 0x3d ? 3 : 2;
      return n === 0x3d ? 2 : 1;
    case 0x3b: // ;
    case 0x2b: // +
    case 0x26: // &
    case 0x7e: // ~
      return 1;
    case 0x3d: // =. =!= === == =
      if (n === 0x2e) return 2;
      if (n === 0x21) return at(text, s + 2) === 0x3d ? 3 : 1;
      if (n === 0x3d) return at(text, s + 2) === 0x3d ? 3 : 2;
      return 1;
    case 0x5e: // ^= ^:= ^
      if (n === 0x3d) return 2;
      if (n === 0x3a && at(text, s + 2) === 0x3d) return 3;
      return 1;
    case 0x3a: // := :>
      return n === 0x3d || n === 0x3e ? 2 : 0;
    case 0x3c: // << <| <- <= <> <
      return n === 0x3c || n === 0x7c || n === 0x2d || n === 0x3d || n === 0x3e ? 2 : 1;
    case 0x3e: // >> >= >
      return n === 0x3e || n === 0x3d ? 2 : 1;
    case 0x7c: // |> |-> |
      if (n === 0x3e) return 2;
      if (n === 0x2d && at(text, s + 2) === 0x3e) return 3;
      return 1;
    case 0x2d: // -> -
      return n === 0x3e ? 2 : 1;
    case 0x40: // @@@ @@ @
      if (n !== 0x40) return 1;
      return at(text, s + 2) === 0x40 ? 3 : 2;
    case 0x5b: {
      // `[/`, one or more `-`, `%=]`, and an optional `=`
      if (n !== 0x2f || at(text, s + 2) !== 0x2d) return 0;
      let k = s + 3;
      while (at(text, k) === 0x2d) k++;
      if (!text.startsWith("%=]", k)) return 0;
      return (at(text, k + 3) === 0x3d ? k + 4 : k + 3) - s;
    }
    case 0x21: // !=
      return n === 0x3d ? 2 : 0;
    case 0x2a: {
      // \*\*?=?
      let k = s + 1;
      if (at(text, k) === 0x2a) k++;
      if (at(text, k) === 0x3d) k++;
      return k - s;
    }
    default:
      return 0;
  }
}

const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const length = operatorLength(text, s);
    if (length) return { index: s, length };
  }
  return null;
};

export const wolfram: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  keyword: { match: keyword },
  context: { match: context, alias: "class-name" },
  blank: { match: blank, alias: "regex" },
  "global-variable": { match: globalVariable, alias: "variable" },
  boolean: { match: boolean },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("{}[];(),.:") },
};

export const definition: LanguageDefinition = { prism: "wolfram", grammar: wolfram };
