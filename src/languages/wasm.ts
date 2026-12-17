// WebAssembly text format as Obsidian has it: prism-wasm.js (no other component changes it, no
// hook). Token types in Obsidian's order (`scripts/dump-grammar.ts wasm 3`): two `comment`
// patterns (`(; … ;)`, then the greedy `;;` line comment), the greedy `string`, three `keyword`
// patterns (`align=`/`offset=` with an `operator` inside, typed instructions with a
// `punctuation` dot inside, plain keywords), `variable`, `number` and `punctuation`. No flags.
import { at, isBoundary, isDigit, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const QUOTE = 0x22;
const BACKSLASH = 0x5c;

/** The end of the `\w*` run from `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `\b` after a match that ends in a word character: no word character next. */
function wordEndsAt(text: string, i: number): boolean {
  return !isWord(at(text, i));
}

// ------------------------------------------------------------------------------------- comments

/**
 * `\(;[\s\S]*?;\)`: the first `(;`, to the first `;)` after it (lazy; `(;)` is no comment, as
 * the close can't share the opener's `;`). Without a close after the first opener there is none
 * after a later one either.
 */
const blockComment: Matcher = (text, from) => {
  const s = nextOccurrence(text, "(;", from);
  if (s < 0) return null;
  const close = nextOccurrence(text, ";)", s + 2);
  return close < 0 ? null : { index: s, length: close + 2 - s };
};

/** `;;.*` (greedy) */
const lineComment: Matcher = (text, from) => {
  const s = nextOccurrence(text, ";;", from);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 2) - s };
};

// -------------------------------------------------------------------------------------- strings

/**
 * `(?:\\[\s\S]|[^"\\])*"` from `k` (after the opening quote): the position of the closing quote,
 * or -1 (the end of the text, or a backslash as its last character). The units have no choices
 * (a quote is only ever taken as `\"`, and the loop stops at the first quote it can't take), so
 * where the body from a position stops doesn't depend on where the string started: memoized.
 */
function stringClose(text: string, k: number): number {
  return memoized(memo(text, "wasm-string"), k, (i) => {
    if (i >= text.length) return { done: -1 };
    const c = text.charCodeAt(i);
    if (c === QUOTE) return { done: i };
    if (c === BACKSLASH) return i + 1 < text.length ? i + 2 : { done: -1 };
    return i + 1;
  });
}

/**
 * `"(?:\\[\s\S]|[^"\\])*"` (greedy): the first quote's string. If it has no close, the body ran
 * to the end of the text, and every later quote lies inside it as an escaped `\"`: a string from
 * there continues the same units to the same end, so there is no match at all.
 */
const string: Matcher = (text, from) => {
  const q = nextOccurrence(text, '"', from);
  if (q < 0) return null;
  const close = stringClose(text, q + 1);
  return close < 0 ? null : { index: q, length: close + 1 - q };
};

// ------------------------------------------------------------------------------------- keywords

/**
 * `\b(?:align|offset)=`: jumps from `=` to `=`; the word must end right before it and start at a
 * `\b` (at `from` or later). Matches start in the order of their `=`.
 */
const alignOffset: Matcher = (text, from) => {
  for (let q = text.indexOf("=", from); q >= 0; q = text.indexOf("=", q + 1)) {
    for (const w of ["align", "offset"]) {
      const s = q - w.length;
      if (s >= from && text.startsWith(w, s) && isBoundary(text, s))
        return { index: s, length: w.length + 1 };
    }
  }
  return null;
};

/**
 * The instructions after `f32.` (and the other types): every string the alternation
 * `abs|add|…|xor` can match, with `[su]`, `(?:32|64)` and the optional parts expanded. Each ends
 * in a word character, and where one is a prefix of another the longer one continues with a word
 * character, so at most one of them matches with `\b` after it: their order doesn't matter.
 */
const SUFFIXES = (() => {
  const su = (s: string) => [s.replace("#", "s"), s.replace("#", "u")];
  const list = [
    "abs",
    "add",
    "and",
    "ceil",
    "clz",
    "const",
    ...su("convert_#/i32"),
    ...su("convert_#/i64"),
    "copysign",
    "ctz",
    "demote/f64",
    ...su("div_#"),
    "div",
    "eqz",
    "eq",
    ...su("extend_#/i32"),
    "floor",
    ...su("ge_#"),
    "ge",
    ...su("gt_#"),
    "gt",
    ...su("le_#"),
    "le",
    ...su("load8_#"),
    ...su("load16_#"),
    ...su("load32_#"),
    "load",
    ...su("lt_#"),
    "lt",
    "max",
    "min",
    "mul",
    "neg",
    "ne",
    "nearest",
    "or",
    "popcnt",
    "promote/f32",
    "reinterpret/f32",
    "reinterpret/f64",
    "reinterpret/i32",
    "reinterpret/i64",
    ...su("rem_#"),
    "rotl",
    "rotr",
    "shl",
    ...su("shr_#"),
    "sqrt",
    "store8",
    "store16",
    "store32",
    "store",
    "sub",
    ...su("trunc_#/f32"),
    ...su("trunc_#/f64"),
    "trunc",
    "wrap/i64",
    "xor",
  ];
  const byFirst = new Map<number, string[]>();
  for (const w of list) {
    const c = w.charCodeAt(0);
    if (!byFirst.has(c)) byFirst.set(c, []);
    byFirst.get(c)!.push(w);
  }
  return byFirst;
})();

const TYPES = ["f32", "f64", "i32", "i64"];

/**
 * `\b(?:(?:f32|f64|i32|i64)(?:\.(?:…))?|memory\.(?:grow|size))\b` at `s` (a `\b`): the end, or
 * -1. A type whose instruction doesn't end at a `\b` gives the instruction back: the type alone,
 * if a non-word character (the dot) follows it.
 */
function typedKeywordEnd(text: string, s: number): number {
  for (const t of TYPES) {
    if (!text.startsWith(t, s)) continue;
    const p = s + 3;
    if (at(text, p) === 0x2e) {
      const candidates = SUFFIXES.get(at(text, p + 1));
      if (candidates) {
        for (const w of candidates) {
          if (text.startsWith(w, p + 1) && wordEndsAt(text, p + 1 + w.length))
            return p + 1 + w.length;
        }
      }
    }
    return wordEndsAt(text, p) ? p : -1;
  }
  if (text.startsWith("memory.", s)) {
    for (const w of ["grow", "size"]) {
      if (text.startsWith(w, s + 7) && wordEndsAt(text, s + 11)) return s + 11;
    }
  }
  return -1;
}

/** Leftmost {@link typedKeywordEnd}: only at the start of a word run starting `f`, `i` or `m`. */
const typedKeyword: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if ((c === 0x66 || c === 0x69 || c === 0x6d) && (s === 0 || !isWord(text.charCodeAt(s - 1)))) {
      const end = typedKeywordEnd(text, s);
      if (end >= 0) return { index: s, length: end - s };
    }
    s = wordEnd(text, s) - 1;
  }
  return null;
};

const KEYWORDS = [
  "anyfunc",
  "block",
  "br_if",
  "br_table",
  "br",
  "call_indirect",
  "call",
  "data",
  "drop",
  "elem",
  "else",
  "end",
  "export",
  "func",
  "get_global",
  "get_local",
  "global",
  "if",
  "import",
  "local",
  "loop",
  "memory",
  "module",
  "mut",
  "nop",
  "offset",
  "param",
  "result",
  "return",
  "select",
  "set_global",
  "set_local",
  "start",
  "table",
  "tee_local",
  "then",
  "type",
  "unreachable",
];

// ------------------------------------------------------------------------------------- variable

/** `[\w!#$%&'*+\-./:<=>?@\\^`|~]` */
const VARIABLE_CHAR = new Uint8Array(128);
for (let c = 0; c < 128; c++) VARIABLE_CHAR[c] = isWord(c) ? 1 : 0;
for (const ch of "!#$%&'*+-./:<=>?@\\^`|~") VARIABLE_CHAR[ch.charCodeAt(0)] = 1;
const isVariableChar = (c: number) => c >= 0 && c < 128 && VARIABLE_CHAR[c] === 1;

/** `\$[\w!#$%&'*+\-./:<=>?@\\^`|~]+`: the first `$` with at least one such character after it. */
const variable: Matcher = (text, from) => {
  for (let s = text.indexOf("$", from); s >= 0; s = text.indexOf("$", s + 1)) {
    let e = s + 1;
    while (e < text.length && isVariableChar(text.charCodeAt(e))) e++;
    if (e > s + 1) return { index: s, length: e - s };
  }
  return null;
};

// --------------------------------------------------------------------------------------- number

const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);
/** `[\da-fA-D]`: Prism's class after a hex fraction's first digit (no `E`, `F`). */
const isHexD = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x44);

/**
 * `X(?:_?X)*` at `i` for a class X (greedy; `_?` gives the underscore back when no X follows it,
 * which then ends the loop): the end, or -1 without a first X. A shorter end is followed by `_`
 * or an X, so only this end can be followed by anything else.
 */
function run(text: string, i: number, first: (c: number) => boolean, rest = first): number {
  if (!first(at(text, i))) return -1;
  i++;
  for (;;) {
    if (rest(at(text, i))) i++;
    else if (at(text, i) === 0x5f && rest(at(text, i + 1))) i += 2;
    else return i;
  }
}

/** `[+-]?\d(?:_?\d)*` after `[eE]`/`[pP]` at `i`: the end, or -1. */
function exponent(text: string, i: number): number {
  const c = at(text, i);
  if (c === 0x2b || c === 0x2d) {
    const e = run(text, i + 1, isDigit);
    if (e >= 0) return e;
  }
  return run(text, i, isDigit);
}

/**
 * `I(?:F)?(?:X)?\b` where `I` and `F` and `X` are runs (`F` and `X` from `frac(i)`/`exp(i)`, -1
 * when absent): the regex's order (fraction and exponent, the fraction alone, the exponent
 * alone, the integer alone), the first end with a `\b` after it.
 */
function withParts(
  text: string,
  intEnd: number,
  frac: (i: number) => number,
  exp: (i: number) => number,
): number {
  const f = frac(intEnd);
  if (f >= 0) {
    const x = exp(f);
    if (x >= 0 && wordEndsAt(text, x)) return x;
    if (wordEndsAt(text, f)) return f;
  }
  const x = exp(intEnd);
  if (x >= 0 && wordEndsAt(text, x)) return x;
  return wordEndsAt(text, intEnd) ? intEnd : -1;
}

/** `\d(?:_?\d)*(?:\.\d(?:_?\d)*)?(?:[eE][+-]?\d(?:_?\d)*)?` then `\b`, at `i`: the end, or -1. */
function decimalEnd(text: string, i: number): number {
  const intEnd = run(text, i, isDigit);
  if (intEnd < 0) return -1;
  return withParts(
    text,
    intEnd,
    (k) => (at(text, k) === 0x2e ? run(text, k + 1, isDigit) : -1),
    (k) => {
      const c = at(text, k);
      return c === 0x65 || c === 0x45 ? exponent(text, k + 1) : -1;
    },
  );
}

/**
 * `0x[\da-fA-F](?:_?[\da-fA-F])*(?:\.[\da-fA-F](?:_?[\da-fA-D])*)?(?:[pP][+-]?\d(?:_?\d)*)?` then
 * `\b`, at `i`: the end, or -1.
 */
function hexEnd(text: string, i: number): number {
  if (!text.startsWith("0x", i)) return -1;
  const intEnd = run(text, i + 2, isHex);
  if (intEnd < 0) return -1;
  return withParts(
    text,
    intEnd,
    (k) => (at(text, k) === 0x2e ? run(text, k + 1, isHex, isHexD) : -1),
    (k) => {
      const c = at(text, k);
      return c === 0x70 || c === 0x50 ? exponent(text, k + 1) : -1;
    },
  );
}

/** `(?:decimal|hex)\b` at `i` */
function numberCoreEnd(text: string, i: number): number {
  const d = decimalEnd(text, i);
  return d >= 0 ? d : hexEnd(text, i);
}

/**
 * The number pattern at `s`, a `\b` before a word character: `\binf\b` and
 * `\bnan(?::0x[\da-fA-F](?:_?[\da-fA-D])*)?\b` (the payload given back when no `\b` follows it:
 * `nan` before the colon), or an unsigned number.
 */
function wordNumberEnd(text: string, s: number): number {
  const c = text.charCodeAt(s);
  if (isDigit(c)) return numberCoreEnd(text, s);
  if (c === 0x69) return text.startsWith("inf", s) && wordEndsAt(text, s + 3) ? s + 3 : -1;
  if (c === 0x6e && text.startsWith("nan", s)) {
    if (text.startsWith(":0x", s + 3)) {
      const e = run(text, s + 6, isHex, isHexD);
      if (e >= 0 && wordEndsAt(text, e)) return e;
    }
    return wordEndsAt(text, s + 3) ? s + 3 : -1;
  }
  return -1;
}

/**
 * `[+-]?\b(?:…)\b|\binf\b|\bnan(?:…)?\b`: leftmost. A sign is taken when a number follows it (a
 * sign is no word character, so `\b` holds after it); otherwise only the start of a word run can
 * start a match.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x2b || c === 0x2d) {
      if (isDigit(at(text, s + 1))) {
        const e = numberCoreEnd(text, s + 1);
        if (e >= 0) return { index: s, length: e - s };
      }
      continue;
    }
    if (!isWord(c)) continue;
    if (s === 0 || !isWord(text.charCodeAt(s - 1))) {
      const e = wordNumberEnd(text, s);
      if (e >= 0) return { index: s, length: e - s };
    }
    s = wordEnd(text, s) - 1;
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

export const wasm: Grammar = {
  comment: [{ match: blockComment }, { match: lineComment, greedy: true }],
  string: { match: string, greedy: true },
  keyword: [
    { match: alignOffset, inside: { operator: { match: oneOf("=") } } },
    { match: typedKeyword, inside: { punctuation: { match: oneOf(".") } } },
    { match: words(KEYWORDS) },
  ],
  variable: { match: variable },
  number: { match: number },
  punctuation: { match: oneOf("()") },
};

export const definition: LanguageDefinition = { prism: "wasm", grammar: wasm };
