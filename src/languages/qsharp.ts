// Q# as Obsidian has it: prism-qsharp.js, clike extended (`boolean` and `function` are clike's
// matchers), with `range` before `number` and `interpolation-string` before `string`. Token types
// in the order of Obsidian's effective grammar (`npx tsx scripts/dump-grammar.ts qsharp 3`).
// Interpolated strings hold Q# itself (`expression`), so the grammar is inside itself.
import { at, isBoundary, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { literal, oneOf, words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import { clikeMatchers as clike } from "./clike";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const QUOTE = 0x22;
const OPEN = 0x7b; // {
const CLOSE = 0x7d; // }

/** prism-qsharp.js's keyword lists, word for word. */
export const KEYWORD_KINDS = {
  type: "Adj BigInt Bool Ctl Double false Int One Pauli PauliI PauliX PauliY PauliZ Qubit Range Result String true Unit Zero",
  other:
    "Adjoint adjoint apply as auto body borrow borrowing Controlled controlled distribute elif else fail fixup for function if in internal intrinsic invert is let mutable namespace new newtype open operation repeat return self set until use using while within",
};

/** `\b(?:Adj|BigInt|…|within)\b`: the first word of the list (in order) at a word boundary. */
const keyword = words(`${KEYWORD_KINDS.type} ${KEYWORD_KINDS.other}`.split(" "));

// ------------------------------------------------------------------------------------- comments

/**
 * `\/\/.*` (not greedy): to the next line terminator (by lookup: a string that swallows the
 * comment leaves the rest of its line, where the comment is searched for again).
 */
const comment: Matcher = (text, from) => {
  const i = text.indexOf("//", from);
  return i < 0 ? null : { index: i, length: nextLineEnd(text, i + 2) - i };
};

// -------------------------------------------------------------------------------------- strings

/**
 * The body of `"(?:\\.|[^\\"])*"` from `k` (after the opening quote): the end of the string, or
 * -1. A backslash takes the next character unless it is a line terminator (`.`), which ends the
 * string unclosed; anything else but `"` (line breaks too) is part of the string. Giving back
 * can't end the string elsewhere: every element starts with a character other than `"`.
 */
function stringEnd(text: string, k: number): number {
  // from one backslash to the next by lookup: the end is the first quote before the next
  // backslash. Memoized at the steps (the end from a position is the end from any position the
  // scan passes), for strings whose body is scanned again (Prism's rematches)
  return memoized(memo(text, "qsharp-string"), k, (j) => {
    const q = nextOccurrence(text, '"', j);
    if (q < 0) return { done: -1 };
    const b = nextOccurrence(text, "\\", j);
    if (b < 0 || b > q) return { done: q + 1 };
    return b + 1 < text.length && !isLineTerminator(text.charCodeAt(b + 1)) ? b + 2 : { done: -1 };
  });
}

/**
 * `(^|[^$\\])"(?:\\.|[^\\"])*"` (greedy): a quote at the start of the text or after a character
 * other than `$` and `\` (at `from` or later), whose string closes.
 */
const string: Matcher = (text, from) => {
  for (
    let q = nextOccurrence(text, '"', from === 0 ? 0 : from + 1);
    q >= 0;
    q = nextOccurrence(text, '"', q + 1)
  ) {
    if (q > 0) {
      const b = text.charCodeAt(q - 1);
      if (b === 0x24 || b === BACKSLASH) continue;
    }
    const end = stringEnd(text, q + 1);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

// -------------------------------------------------------------------------- interpolated strings

const INTERPOLATION_MEMOS = [
  "",
  "qsharp-interp-1",
  "qsharp-interp-2",
  "qsharp-interp-3",
  "qsharp-interp-4",
];

/**
 * `\{(?:[^"{}]|STRING|<<self>>)*\}` nested twice (`nested(…, 2)`): four levels of braces, the
 * fourth holding no `{`. The body from `k` (after the `{` of level `level`): the end after its
 * `}`, or -1. Each element starts with a different character (`"`, `{`, anything but `"{}`) and
 * none with `}`, so the body can end in one place only: a string or brace that doesn't close
 * leaves nothing to give back.
 */
function interpolationEnd(text: string, k: number, level: number): number {
  return memoized(memo(text, INTERPOLATION_MEMOS[level]!), k, (j) => {
    if (j >= text.length) return { done: -1 };
    const c = text.charCodeAt(j);
    if (c === CLOSE) return { done: j + 1 };
    if (c === QUOTE) {
      const e = stringEnd(text, j + 1);
      return e < 0 ? { done: -1 } : e;
    }
    if (c === OPEN) {
      if (level === 4) return { done: -1 };
      const e = interpolationEnd(text, j + 1, level + 1);
      return e < 0 ? { done: -1 } : e;
    }
    return j + 1;
  });
}

/**
 * The body of `\$"(?:\\.|INTERPOLATION|[^\\"{])*"` from `k` (after `$"`): the end, or -1. A
 * backslash takes the next character unless it is a line terminator; a `{` has to start an
 * interpolation that closes. Each element starts with a different character, none with `"`, so
 * there is only one way to end.
 */
function interpolationStringEnd(text: string, k: number): number {
  return memoized(memo(text, "qsharp-istring"), k, (j) => {
    if (j >= text.length) return { done: -1 };
    const c = text.charCodeAt(j);
    if (c === BACKSLASH) {
      return j + 1 < text.length && !isLineTerminator(text.charCodeAt(j + 1))
        ? j + 2
        : { done: -1 };
    }
    if (c === OPEN) {
      const e = interpolationEnd(text, j + 1, 1);
      return e < 0 ? { done: -1 } : e;
    }
    return c === QUOTE ? { done: j + 1 } : j + 1;
  });
}

/** `\$"…"` (greedy): the first `$"` whose string closes. */
const interpolationString: Matcher = (text, from) => {
  const ends = memo(text, "qsharp-istring-at")();
  for (let q = nextOccurrence(text, '$"', from); q >= 0; q = nextOccurrence(text, '$"', q + 1)) {
    let end = ends?.get(q);
    if (end === undefined) {
      end = interpolationStringEnd(text, q + 2);
      ends?.set(q, end);
    }
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** `(?:\\\\)*` at `i`: the end of the pairs of backslashes (a lone last one is left out). */
function backslashPairsEnd(text: string, i: number): number {
  while (text.charCodeAt(i) === BACKSLASH && text.charCodeAt(i + 1) === BACKSLASH) i += 2;
  return i;
}

/**
 * `((?:^|[^\\])(?:\\\\)*)INTERPOLATION`: an interpolation after an even run of backslashes that
 * starts at the text's start or after a character other than `\`. Giving back pairs would leave
 * a `\` where the `{` has to be, so each start has one `{` to try.
 */
const interpolation: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    if (p === 0) {
      const q = backslashPairsEnd(text, 0);
      if (at(text, q) === OPEN) {
        const e = interpolationEnd(text, q + 1, 1);
        if (e >= 0) return { index: q, length: e - q };
      }
    }
    if (text.charCodeAt(p) === BACKSLASH) continue;
    const q = backslashPairsEnd(text, p + 1);
    if (at(text, q) !== OPEN) continue;
    const e = interpolationEnd(text, q + 1, 1);
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

/** `^\{|\}$` (no `m` flag): a `{` that starts the text or a `}` that ends it. */
const interpolationBraces: Matcher = (text, from) => {
  if (from === 0 && at(text, 0) === OPEN) return { index: 0, length: 1 };
  const last = text.length - 1;
  return last >= from && text.charCodeAt(last) === CLOSE ? { index: last, length: 1 } : null;
};

/** `[\s\S]+`: the rest of the text. */
const rest: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

// ---------------------------------------------------------------------------------- class names

/** `\b[A-Za-z_]\w*\b` at `i` (a word start or not): the end of the word, or -1. */
function identifierEnd(text: string, i: number): number {
  const c = at(text, i);
  if (!((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || c === 0x5f)) return -1;
  if (i > 0 && isWord(text.charCodeAt(i - 1))) return -1;
  let k = i + 1;
  while (k < text.length && isWord(text.charCodeAt(k))) k++;
  return k;
}

/** `\s*` at `i`: its end. */
function spaceEnd(text: string, i: number): number {
  while (i < text.length && isSpace(text.charCodeAt(i))) i++;
  return i;
}

/** `(?=\s*(?:;|as\b))` at `i`. */
function beforeSemicolonOrAs(text: string, i: number): boolean {
  const k = spaceEnd(text, i);
  return at(text, k) === 0x3b || (text.startsWith("as", k) && !isWord(at(text, k + 2)));
}

/** `(?=\s*\{)` at `i`. */
function beforeBrace(text: string, i: number): boolean {
  return at(text, spaceEnd(text, i)) === OPEN;
}

/**
 * `QUALIFIED_NAME(?=LOOKAHEAD)` at `i`, QUALIFIED_NAME being
 * `IDENTIFIER(?:\s*\.\s*IDENTIFIER)*`: the segments are taken greedily (each has one way to
 * match: all the spaces before and after its `.`, the whole word). Giving segments back can't
 * help: after each segment but the last comes `\s*\.`, where neither lookahead (`;`, `as`, `{`)
 * holds. The end, or -1.
 */
function qualifiedNameEnd(text: string, i: number, ahead: (text: string, i: number) => boolean) {
  let e = identifierEnd(text, i);
  if (e < 0) return -1;
  for (;;) {
    const d = spaceEnd(text, e);
    if (at(text, d) !== 0x2e) break;
    const s = identifierEnd(text, spaceEnd(text, d + 1));
    if (s < 0) break;
    e = s;
  }
  return ahead(text, e) ? e : -1;
}

/**
 * `(\b(?:KEYWORDS)\s+)QUALIFIED_NAME(?=LOOKAHEAD)`: the name after one of `keywords` (which share
 * no first letter). `\s+` gives back nothing a name could start with.
 */
function nameAfter(
  keywords: readonly string[],
  ahead: (text: string, i: number) => boolean,
): Matcher {
  return (text, from) => {
    const n = text.length;
    for (let s = from; s < n; s++) {
      const first = text.charCodeAt(s);
      if (!isWord(first)) continue;
      // a word: only its start is a `\b` before a word character
      if (s === 0 || !isWord(text.charCodeAt(s - 1))) {
        for (const kw of keywords) {
          if (!text.startsWith(kw, s)) continue;
          const k = s + kw.length;
          if (!isSpace(at(text, k))) break;
          const q = spaceEnd(text, k);
          const e = qualifiedNameEnd(text, q, ahead);
          if (e >= 0) return { index: q, length: e - q };
          break;
        }
      }
      while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
    }
    return null;
  };
}

/** `(\b(?:as|open)\s+)QUALIFIED_NAME(?=\s*(?:;|as\b))` */
const openedName = nameAfter(["as", "open"], beforeSemicolonOrAs);

/** `(\bnamespace\s+)QUALIFIED_NAME(?=\s*\{)` */
const namespaceName = nameAfter(["namespace"], beforeBrace);

// -------------------------------------------------------------------------------------- numbers

/** `[\da-f]` (`i` flag, ASCII only without `u`). */
function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
}

/** `l?\b` after `i`: the end (the `l` taken first), or -1. */
function suffixEnd(text: string, i: number): number {
  const c = at(text, i);
  if ((c === 0x6c || c === 0x4c) && isBoundary(text, i + 1)) return i + 1;
  return isBoundary(text, i) ? i : -1;
}

/** `(?:e[-+]?\d+)?l?\b` after the mantissa ending at `m`: the end, or -1. */
function exponentSuffixEnd(text: string, m: number): number {
  const c = at(text, m);
  if (c === 0x65 || c === 0x45) {
    let k = m + 1;
    const s = at(text, k);
    if (s === 0x2b || s === 0x2d) k++;
    if (isDigit(at(text, k))) {
      while (k < text.length && isDigit(text.charCodeAt(k))) k++;
      // fewer exponent digits leave a digit after them: no `l`, no `\b`
      const e = suffixEnd(text, k);
      if (e >= 0) return e;
    }
  }
  return suffixEnd(text, m);
}

/** `\d+` at `i`: its end. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `0(?:x[\da-f]+|b[01]+|o[0-7]+)l?\b` at `i` (a `0`): the end, or -1. */
function radixEnd(text: string, i: number): number {
  const x = at(text, i + 1) | 0x20;
  const accept =
    x === 0x78
      ? isHex
      : x === 0x62
        ? (c: number) => c === 0x30 || c === 0x31
        : x === 0x6f
          ? (c: number) => c >= 0x30 && c <= 0x37
          : undefined;
  if (!accept || !accept(at(text, i + 2))) return -1;
  let k = i + 3;
  while (k < text.length && accept(text.charCodeAt(k))) k++;
  // fewer digits leave a digit (a word character, no `l`) after them: no `\b`
  return suffixEnd(text, k);
}

/**
 * `(?:\b0(?:x[\da-f]+|b[01]+|o[0-7]+)|(?:\B\.\d+|\b\d+(?:\.\d*)?)(?:e[-+]?\d+)?)l?\b` (`i`
 * flag). At a word start that is a digit: the radix form, then the decimal one with its fraction
 * (all its digits, then none: `1.5x` is `1.`), then without it. Fewer integer digits leave a
 * digit after them, where nothing can follow. At a `.` after a non-word character: `.\d+`.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (isWord(c)) {
      const start = i;
      while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
      if (!isDigit(c) || (start > 0 && isWord(text.charCodeAt(start - 1)))) continue;
      const m = decimalEnd(text, start);
      if (m >= 0) return { index: start, length: m - start };
      continue;
    }
    if (c === 0x2e && isDigit(at(text, i + 1)) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      const e = exponentSuffixEnd(text, digitsEnd(text, i + 2));
      if (e >= 0) return { index: i, length: e - i };
    }
  }
  return null;
};

/** A number at the digit `start` (a word start): its end, or -1. */
function decimalEnd(text: string, start: number): number {
  if (text.charCodeAt(start) === 0x30) {
    const r = radixEnd(text, start);
    if (r >= 0) return r;
  }
  const d = digitsEnd(text, start + 1);
  if (at(text, d) === 0x2e) {
    const f = digitsEnd(text, d + 1);
    const e = exponentSuffixEnd(text, f);
    if (e >= 0) return e;
    // fewer fraction digits leave a digit after a digit (no `\b`) unless there are none
    if (f > d + 1) {
      const e0 = exponentSuffixEnd(text, d + 1);
      if (e0 >= 0) return e0;
    }
  }
  return exponentSuffixEnd(text, d);
}

// ----------------------------------------------------------------------------------- operators

/** `=?` at `k`: its length. */
function eq(text: string, k: number): number {
  return at(text, k) === 0x3d ? 1 : 0;
}

/** `\bword` at `i` (the word starts with a word character: nothing word-like before it). */
function wordOperator(text: string, i: number, word: string): boolean {
  return text.startsWith(word, i) && isBoundary(text, i);
}

/**
 * `\band=|\bor=|\band\b|\bnot\b|\bor\b|<[-=]|[-=]>|>>>=?|<<<=?|\^\^\^=?|\|\|\|=?|&&&=?|w\/=?|~~~|
 * [*\/+\-^=!%]=?` at `i`: the length, or 0. The alternatives in order.
 */
function operatorLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const next = at(text, i + 1);
  switch (c) {
    case 0x61: // a
      if (wordOperator(text, i, "and")) {
        if (at(text, i + 3) === 0x3d) return 4;
        if (isBoundary(text, i + 3)) return 3;
      }
      return 0;
    case 0x6f: // o
      if (wordOperator(text, i, "or")) {
        if (at(text, i + 2) === 0x3d) return 3;
        if (isBoundary(text, i + 2)) return 2;
      }
      return 0;
    case 0x6e: // n
      return wordOperator(text, i, "not") && isBoundary(text, i + 3) ? 3 : 0;
    case 0x77: // w
      return next === 0x2f ? 2 + eq(text, i + 2) : 0;
    case 0x3c: // <
      if (next === 0x2d || next === 0x3d) return 2;
      return text.startsWith("<<<", i) ? 3 + eq(text, i + 3) : 0;
    case 0x3e: // >
      return text.startsWith(">>>", i) ? 3 + eq(text, i + 3) : 0;
    case 0x2d: // -
    case 0x3d: // =
      return next === 0x3e ? 2 : 1 + eq(text, i + 1);
    case 0x5e: // ^
      return text.startsWith("^^^", i) ? 3 + eq(text, i + 3) : 1 + eq(text, i + 1);
    case 0x7c: // |
      return text.startsWith("|||", i) ? 3 + eq(text, i + 3) : 0;
    case 0x26: // &
      return text.startsWith("&&&", i) ? 3 + eq(text, i + 3) : 0;
    case 0x7e: // ~
      return text.startsWith("~~~", i) ? 3 : 0;
    case 0x2a: // *
    case 0x2f: // /
    case 0x2b: // +
    case 0x21: // !
    case 0x25: // %
      return 1 + eq(text, i + 1);
    default:
      return 0;
  }
}

/** Characters an operator can start with (`a`, `o`, `n` only at a word start). */
const OPERATOR_START = new Uint8Array(128);
for (const ch of "aonw<>-=^|&~*/+!%") OPERATOR_START[ch.charCodeAt(0)] = 1;

const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 128 || !OPERATOR_START[c]) continue;
    const length = operatorLength(text, i);
    if (length > 0) return { index: i, length };
  }
  return null;
};

/** `::|[{}[\];(),.:]` */
const singlePunctuation = oneOf("{}[];(),.:");
const punctuation: Matcher = (text, from) => {
  const m: Match | null = singlePunctuation(text, from);
  if (m && text.charCodeAt(m.index) === 0x3a && at(text, m.index + 1) === 0x3a)
    return { index: m.index, length: 2 };
  return m;
};

// -------------------------------------------------------------------------------------- grammar

const typeInside: Grammar = {
  keyword: { match: keyword },
  punctuation: { match: oneOf("<>()?,.:[]") },
};

export const qsharp: Grammar = {};

Object.assign(qsharp, {
  comment: { match: comment },
  "interpolation-string": {
    match: interpolationString,
    greedy: true,
    inside: {
      interpolation: {
        match: interpolation,
        inside: {
          punctuation: { match: interpolationBraces },
          expression: { match: rest, alias: "language-qsharp", inside: qsharp },
        },
      },
      string: { match: rest },
    },
  },
  string: [{ match: string, greedy: true }],
  "class-name": [
    { match: openedName, inside: typeInside },
    { match: namespaceName, inside: typeInside },
  ],
  keyword: { match: keyword },
  boolean: { match: clike.boolean },
  function: { match: clike.function },
  range: { match: literal(".."), alias: "operator" },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: punctuation },
} satisfies Grammar);

export const definition: LanguageDefinition = { prism: "qsharp", grammar: qsharp };
