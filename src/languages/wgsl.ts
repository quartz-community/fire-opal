// WGSL as Obsidian has it: prism-wgsl.js (no other component changes it, no hook). Token types
// in Obsidian's order. Only `comment` is greedy; every other matcher runs on the fragments
// between tokens (called with `from` 0 by the engine), so plain forward scans are linear there.
import { at, isDigit, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { afterStartOrAt, oneOf, words } from "../core/match";
import { nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const isUpper = (c: number) => c >= 0x41 && c <= 0x5a;
const isLower = (c: number) => c >= 0x61 && c <= 0x7a;
const isLetter = (c: number) => isUpper(c) || isLower(c);
const isAlnum = (c: number) => isLetter(c) || isDigit(c);
const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

/** The end of the run of characters `test` accepts, from `i`. */
function runEnd(text: string, i: number, test: (c: number) => boolean): number {
  while (i < text.length && test(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `\/\/.*|\/\*[\s\S]*?(?:\*\/|$)` (greedy): the leftmost `//` or `/*`. A block comment without
 * its `*\/` runs to the end of the text (`$` without the m flag).
 */
const comment: Matcher = (text, from) => {
  const line = nextOccurrence(text, "//", from);
  const block = nextOccurrence(text, "/*", from);
  if (block >= 0 && (line < 0 || block < line)) {
    const close = nextBlockClose(text, block + 2);
    return { index: block, length: (close < 0 ? text.length : close + 2) - block };
  }
  if (line < 0) return null;
  return { index: line, length: nextLineEnd(text, line + 2) - line };
};

/**
 * `(@)builtin\(.*?\)` (lookbehind): the lazy `.*?` stops at the first `)`, and fails at a line
 * terminator before it. The next `)` and the next line end come from the text index, so a line
 * of unclosed `@builtin(` doesn't rescan the line for each.
 */
const builtinAttribute: Matcher = (text, from) => {
  for (let s = text.indexOf("@builtin(", from); s >= 0; s = text.indexOf("@builtin(", s + 1)) {
    const close = nextOccurrence(text, ")", s + 9);
    if (close >= 0 && close < nextLineEnd(text, s + 9))
      return { index: s + 1, length: close + 1 - (s + 1) };
  }
  return null;
};

/** `^builtin` */
const builtinName: Matcher = (text, from) =>
  from === 0 && text.startsWith("builtin") ? { index: 0, length: 7 } : null;

const BUILTIN_VALUES = [
  "frag_depth",
  "front_facing",
  "global_invocation_id",
  "instance_index",
  "local_invocation_id",
  "local_invocation_index",
  "num_workgroups",
  "position",
  "sample_index",
  "sample_mask",
  "vertex_index",
  "workgroup_id",
];

const ATTRIBUTES = [
  "align",
  "binding",
  "compute",
  "const",
  "fragment",
  "group",
  "id",
  "interpolate",
  "invariant",
  "location",
  "size",
  "vertex",
  "workgroup_size",
];

/** Whether `text` has `word` (lower-case ASCII) at `i`, ASCII case folded (`i` without `u`). */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    let c = text.charCodeAt(i + k);
    if (isUpper(c)) c += 0x20;
    if (c !== word.charCodeAt(k)) return false;
  }
  return true;
}

/** `(@)(?:align|binding|…|workgroup_size)` (i flag, lookbehind): the first alternative that fits. */
const attributes: Matcher = (text, from) => {
  for (let s = text.indexOf("@", from); s >= 0; s = text.indexOf("@", s + 1)) {
    for (const w of ATTRIBUTES)
      if (startsWithI(text, w, s + 1)) return { index: s + 1, length: w.length };
  }
  return null;
};

/** `\b(fn\s+)[_a-zA-Z]\w*(?=[(<])` (lookbehind) */
const functions: Matcher = (text, from) => {
  for (let s = text.indexOf("fn", from); s >= 0; s = text.indexOf("fn", s + 1)) {
    if (isWord(at(text, s - 1))) continue;
    const name = runEnd(text, s + 2, isSpace);
    if (name === s + 2) continue;
    const c = at(text, name);
    if (!(isLetter(c) || c === 0x5f)) continue;
    const end = runEnd(text, name, isWord);
    const next = at(text, end);
    if (next === 0x28 || next === 0x3c) return { index: name, length: end - name };
  }
  return null;
};

const KEYWORDS = [
  "bitcast",
  "break",
  "case",
  "const",
  "continue",
  "continuing",
  "default",
  "discard",
  "else",
  "enable",
  "fallthrough",
  "fn",
  "for",
  "function",
  "if",
  "let",
  "loop",
  "private",
  "return",
  "storage",
  "struct",
  "switch",
  "type",
  "uniform",
  "var",
  "while",
  "workgroup",
];

const BUILTINS = [
  "abs",
  "acos",
  "acosh",
  "all",
  "any",
  "array",
  "asin",
  "asinh",
  "atan",
  "atan2",
  "atanh",
  "atomic",
  "atomicAdd",
  "atomicAnd",
  "atomicCompareExchangeWeak",
  "atomicExchange",
  "atomicLoad",
  "atomicMax",
  "atomicMin",
  "atomicOr",
  "atomicStore",
  "atomicSub",
  "atomicXor",
  "bool",
  "ceil",
  "clamp",
  "cos",
  "cosh",
  "countLeadingZeros",
  "countOneBits",
  "countTrailingZeros",
  "cross",
  "degrees",
  "determinant",
  "distance",
  "dot",
  "dpdx",
  "dpdxCoarse",
  "dpdxFine",
  "dpdy",
  "dpdyCoarse",
  "dpdyFine",
  "exp",
  "exp2",
  "extractBits",
  "f32",
  "f64",
  "faceForward",
  "firstLeadingBit",
  "floor",
  "fma",
  "fract",
  "frexp",
  "fwidth",
  "fwidthCoarse",
  "fwidthFine",
  "i32",
  "i64",
  "insertBits",
  "inverseSqrt",
  "ldexp",
  "length",
  "log",
  "log2",
  // mat[2-4]x[2-4]
  ...["2", "3", "4"].flatMap((a) => ["2", "3", "4"].map((b) => `mat${a}x${b}`)),
  "max",
  "min",
  "mix",
  "modf",
  "normalize",
  "override",
  "pack2x16float",
  "pack2x16snorm",
  "pack2x16unorm",
  "pack4x8snorm",
  "pack4x8unorm",
  "pow",
  "ptr",
  "quantizeToF16",
  "radians",
  "reflect",
  "refract",
  "reverseBits",
  "round",
  "sampler",
  "sampler_comparison",
  "select",
  "shiftLeft",
  "shiftRight",
  "sign",
  "sin",
  "sinh",
  "smoothstep",
  "sqrt",
  "staticAssert",
  "step",
  "storageBarrier",
  "tan",
  "tanh",
  "textureDimensions",
  "textureGather",
  "textureGatherCompare",
  "textureLoad",
  "textureNumLayers",
  "textureNumLevels",
  "textureNumSamples",
  "textureSample",
  "textureSampleBias",
  "textureSampleCompare",
  "textureSampleCompareLevel",
  "textureSampleGrad",
  "textureSampleLevel",
  "textureStore",
  "texture_1d",
  "texture_2d",
  "texture_2d_array",
  "texture_3d",
  "texture_cube",
  "texture_cube_array",
  "texture_depth_2d",
  "texture_depth_2d_array",
  "texture_depth_cube",
  "texture_depth_cube_array",
  "texture_depth_multisampled_2d",
  "texture_multisampled_2d",
  "texture_storage_1d",
  "texture_storage_2d",
  "texture_storage_2d_array",
  "texture_storage_3d",
  "transpose",
  "trunc",
  "u32",
  "u64",
  "unpack2x16float",
  "unpack2x16snorm",
  "unpack2x16unorm",
  "unpack4x8snorm",
  "unpack4x8unorm",
  "vec2",
  "vec3",
  "vec4",
  "workgroupBarrier",
];

/** A lookup table of ASCII characters. */
function table(chars: string): Uint8Array {
  const t = new Uint8Array(128);
  for (const ch of chars) t[ch.charCodeAt(0)] = 1;
  return t;
}

const DIGITS = "0123456789";
const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const LETTERS = UPPER + UPPER.toLowerCase();
/** `\w` */
const WORD = table(LETTERS + DIGITS + "_");

/**
 * A word that starts at a `\b` (a run of `\w` whose first character is not preceded by one) with
 * a character out of `first`:
 * `rest(s)` gives the match's end, or -1. Only a run's start can be a `\b` before a word
 * character, so each run is tried once. The run's end is found only after a failed try: a
 * fragment that starts inside a long word (after a hex number at its start) gets its match
 * without a scan over the rest of the word.
 */
function atWordStart(first: string, rest: (text: string, s: number) => number): Matcher {
  const starts = table(first);
  return (text, from) => {
    const n = text.length;
    for (let s = from; s < n; s++) {
      const c = text.charCodeAt(s);
      if (c >= 128 || !WORD[c]) continue;
      if (starts[c] && (s === 0 || !isWord(text.charCodeAt(s - 1)))) {
        const e = rest(text, s);
        if (e >= 0) return { index: s, length: e - s };
      }
      // past the word
      for (s++; s < n; s++) {
        const d = text.charCodeAt(s);
        if (d >= 128 || !WORD[d]) break;
      }
    }
    return null;
  };
}

/** `\b[_a-z]\w*(?=\()` (i flag): a whole word starting with a letter or `_`, then `(`. */
const functionCalls = atWordStart(LETTERS + "_", (text, s) => {
  const c = text.charCodeAt(s);
  if (!(isLetter(c) || c === 0x5f)) return -1;
  const end = runEnd(text, s, isWord);
  return at(text, end) === 0x28 ? end : -1;
});

/** `\b(?:[A-Z][A-Za-z0-9]*)\b`: a whole word of letters and digits (no `_`) starting upper case. */
const className = atWordStart(UPPER, (text, s) => {
  if (!isUpper(text.charCodeAt(s))) return -1;
  const end = runEnd(text, s, isAlnum);
  return isWord(at(text, end)) ? -1 : end;
});

/** `\b0[xX][0-9a-fA-F]+[iu]?\b(?![.pP])`: the hex digits are never given back usefully. */
const hexInt = atWordStart("0", (text, s) => {
  if (text.charCodeAt(s) !== 0x30) return -1;
  const x = at(text, s + 1);
  if (x !== 0x78 && x !== 0x58) return -1;
  let e = runEnd(text, s + 2, isHex);
  if (e === s + 2) return -1;
  const c = at(text, e);
  if (c === 0x69 || c === 0x75) e++;
  return isWord(at(text, e)) || at(text, e) === 0x2e ? -1 : e;
});

/** `[pP][+-]?\d+[fh]?` at `i`: the end, or -1. */
function hexExponentEnd(text: string, i: number): number {
  const p = at(text, i);
  if (p !== 0x70 && p !== 0x50) return -1;
  let k = i + 1;
  const sign = at(text, k);
  if ((sign === 0x2b || sign === 0x2d) && isDigit(at(text, k + 1))) k++;
  const d = runEnd(text, k, isDigit);
  if (d === k) return -1;
  return fhEnd(text, d);
}

/** `[fh]?` at `i` */
function fhEnd(text: string, i: number): number {
  const c = at(text, i);
  return c === 0x66 || c === 0x68 ? i + 1 : i;
}

/**
 * `\b0[xX][0-9a-fA-F]*(?:\.[0-9a-fA-F]*)?(?:[pP][+-]?\d+[fh]?)?`: nothing at its end is
 * required, so every part is taken as far as it goes.
 */
const hexFloat = atWordStart("0", (text, s) => {
  if (text.charCodeAt(s) !== 0x30) return -1;
  const x = at(text, s + 1);
  if (x !== 0x78 && x !== 0x58) return -1;
  let e = runEnd(text, s + 2, isHex);
  if (at(text, e) === 0x2e) e = runEnd(text, e + 1, isHex);
  const exp = hexExponentEnd(text, e);
  return exp >= 0 ? exp : e;
});

/** `(?:[eE](?:\+|-)?\d+)?[fh]?` at `i`: the end. */
function exponentFhEnd(text: string, i: number): number {
  const e = at(text, i);
  if (e === 0x65 || e === 0x45) {
    let k = i + 1;
    const sign = at(text, k);
    if (sign === 0x2b || sign === 0x2d) k++;
    const d = runEnd(text, k, isDigit);
    if (d > k) return fhEnd(text, d);
  }
  return fhEnd(text, i);
}

/** The start of the digit run that ends at `p`, not before `from`. */
function digitsBack(text: string, p: number, from: number): number {
  while (p > from && isDigit(text.charCodeAt(p - 1))) p--;
  return p;
}

/**
 * `\d*\.\d+(?:[eE](?:\+|-)?\d+)?[fh]?`: no `\b`, so the match starts at the first digit before
 * the first `.` followed by a digit (at `from` at the earliest).
 */
const decimalFloat0: Matcher = (text, from) => {
  for (let p = text.indexOf(".", from); p >= 0; p = text.indexOf(".", p + 1)) {
    if (!isDigit(at(text, p + 1))) continue;
    const s = digitsBack(text, p, from);
    return { index: s, length: exponentFhEnd(text, runEnd(text, p + 1, isDigit)) - s };
  }
  return null;
};

/** `\d+\.\d*(?:[eE](?:\+|-)?\d+)?[fh]?`: the first `.` with a digit before it (from `from`). */
const decimalFloat1: Matcher = (text, from) => {
  for (let p = text.indexOf(".", from + 1); p >= 0; p = text.indexOf(".", p + 1)) {
    if (!isDigit(text.charCodeAt(p - 1))) continue;
    const s = digitsBack(text, p, from);
    return { index: s, length: exponentFhEnd(text, runEnd(text, p + 1, isDigit)) - s };
  }
  return null;
};

/** `\d+[eE](?:\+|-)?\d+[fh]?`: a digit run, an `e`, an optional sign that digits follow. */
const decimalFloat2: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isDigit(text.charCodeAt(s))) continue;
    const e = runEnd(text, s, isDigit);
    const c = at(text, e);
    if (c === 0x65 || c === 0x45) {
      let k = e + 1;
      const sign = at(text, k);
      if ((sign === 0x2b || sign === 0x2d) && isDigit(at(text, k + 1))) k++;
      const d = runEnd(text, k, isDigit);
      if (d > k) return { index: s, length: fhEnd(text, d) - s };
    }
    s = e - 1;
  }
  return null;
};

/** `\b\d+[fh]\b`: a whole word of digits and one `f` or `h`. */
const decimalFloat3 = atWordStart(DIGITS, (text, s) => {
  const e = runEnd(text, s, isDigit);
  if (e === s) return -1;
  const c = at(text, e);
  return (c === 0x66 || c === 0x68) && !isWord(at(text, e + 1)) ? e + 1 : -1;
});

/** `\b\d+[iu]?\b`: a whole word of digits and an optional `i` or `u`. */
const intLiteral = atWordStart(DIGITS, (text, s) => {
  const e = runEnd(text, s, isDigit);
  if (e === s) return -1;
  const c = at(text, e);
  if (!isWord(c)) return e;
  return (c === 0x69 || c === 0x75) && !isWord(at(text, e + 1)) ? e + 1 : -1;
});

/** One operator pattern tried at each position: `length(text, i)` is 0 for no match there. */
function atEach(first: string, length: (text: string, i: number) => number): Matcher {
  const starts = table(first);
  return (text, from) => {
    for (let i = from; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c >= 128 || !starts[c]) continue;
      const n = length(text, i);
      if (n) return { index: i, length: n };
    }
    return null;
  };
}

const C = (s: string) => s.charCodeAt(0);
const [CARET, TILDE, BAR, AMP, LT, GT, BANG, EQ, PLUS, MINUS, STAR, SLASH, PERCENT] = [
  ..."^~|&<>!=+-*/%",
].map(C);

/** `(?:\^|~|\|(?!\|)|\|\||&&|<<|>>|!)(?!=)`: the alternatives in order, each then `(?!=)`. */
const operator0 = atEach("^~|!&<>", (text, i) => {
  const c = text.charCodeAt(i);
  const n = at(text, i + 1);
  const notEq = (k: number) => at(text, k) !== EQ;
  if (c === CARET || c === TILDE || c === BANG) return notEq(i + 1) ? 1 : 0;
  if (c === BAR) {
    if (n !== BAR && notEq(i + 1)) return 1;
    if (n === BAR && notEq(i + 2)) return 2;
    return 0;
  }
  if ((c === AMP || c === LT || c === GT) && n === c && notEq(i + 2)) return 2;
  return 0;
});

/** `&(?![&=])` */
const operator1 = atEach("&", (text, i) => {
  if (text.charCodeAt(i) !== AMP) return 0;
  const n = at(text, i + 1);
  return n === AMP || n === EQ ? 0 : 1;
});

/** `(?:\+=|-=|\*=|\/=|%=|\^=|&=|\|=|<<=|>>=)` */
const operator2 = atEach("<>+-*/%^&|", (text, i) => {
  const c = text.charCodeAt(i);
  if (c === LT || c === GT) return at(text, i + 1) === c && at(text, i + 2) === EQ ? 3 : 0;
  if (at(text, i + 1) !== EQ) return 0;
  return c === PLUS ||
    c === MINUS ||
    c === STAR ||
    c === SLASH ||
    c === PERCENT ||
    c === CARET ||
    c === AMP ||
    c === BAR
    ? 2
    : 0;
});

/** `(^|[^<>=!])=(?![=>])` (lookbehind) */
const operator3 = afterStartOrAt(
  "=",
  (c) => c !== LT && c !== GT && c !== EQ && c !== BANG,
  (text, i) => {
    const n = at(text, i + 1);
    return n === EQ || n === GT ? -1 : i + 1;
  },
);

/** `(?:==|!=|<=|\+\+|--|(^|[^=])>=)` (lookbehind; only the last alternative has the group) */
const operator4: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const n = at(text, i + 1);
    if (
      (n === EQ && (c === EQ || c === BANG || c === LT)) ||
      (c === PLUS && n === PLUS) ||
      (c === MINUS && n === MINUS)
    )
      return { index: i, length: 2 };
    // `^>=` (an empty group: nothing is cut), then `[^=]>=`
    if (i === 0 && c === GT && n === EQ) return { index: 0, length: 2 };
    if (c !== EQ && n === GT && at(text, i + 2) === EQ) return { index: i + 1, length: 2 };
  }
  return null;
};

/** `(?:(?:[+%]|(?:\*(?!\w)))(?!=))|(?:-(?!>))|(?:\/(?!\/))` */
const operator5 = atEach("+%*-/", (text, i) => {
  const c = text.charCodeAt(i);
  const n = at(text, i + 1);
  if (c === PLUS || c === PERCENT) return n === EQ ? 0 : 1;
  if (c === STAR) return n === EQ || isWord(n) ? 0 : 1;
  if (c === MINUS) return n === GT ? 0 : 1;
  if (c === SLASH) return n === SLASH ? 0 : 1;
  return 0;
});

/** `->` */
const operator6: Matcher = (text, from): Match | null => {
  const i = text.indexOf("->", from);
  return i < 0 ? null : { index: i, length: 2 };
};

export const wgsl: Grammar = {
  comment: { match: comment, greedy: true },
  "builtin-attribute": {
    match: builtinAttribute,
    inside: {
      attribute: { match: builtinName, alias: "attr-name" },
      punctuation: { match: oneOf("(),") },
      "built-in-values": { match: words(BUILTIN_VALUES), alias: "attr-value" },
    },
  },
  attributes: { match: attributes, alias: "attr-name" },
  functions: { match: functions, alias: "function" },
  keyword: { match: words(KEYWORDS) },
  builtin: { match: words(BUILTINS) },
  "function-calls": { match: functionCalls, alias: "function" },
  "class-name": { match: className },
  "bool-literal": { match: words(["false", "true"]), alias: "boolean" },
  "hex-int-literal": { match: hexInt, alias: "number" },
  "hex-float-literal": { match: hexFloat, alias: "number" },
  "decimal-float-literal": [
    { match: decimalFloat0, alias: "number" },
    { match: decimalFloat1, alias: "number" },
    { match: decimalFloat2, alias: "number" },
    { match: decimalFloat3, alias: "number" },
  ],
  "int-literal": { match: intLiteral, alias: "number" },
  operator: [
    { match: operator0 },
    { match: operator1 },
    { match: operator2 },
    { match: operator3 },
    { match: operator4 },
    { match: operator5 },
    { match: operator6 },
  ],
  punctuation: { match: oneOf("@(){}[],;<>:.") },
};

export const definition: LanguageDefinition = { prism: "wgsl", grammar: wgsl };
