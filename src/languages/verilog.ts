// Verilog as Obsidian has it: prism-verilog.js (no other component changes it, no hook). Token
// types in Obsidian's order.
import { at, isBoundary, isDigit, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** The end of the `\w*` run at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `\/\/.*|\/\*[\s\S]*?\*\/` (greedy): the leftmost `//` or `/*` that has its `*\/`. A `/*`
 * without a close means no later `/*` has one either, so only line comments are left then.
 */
const comment: Matcher = (text, from) => {
  const line = nextOccurrence(text, "//", from);
  const block = nextOccurrence(text, "/*", from);
  if (block >= 0 && (line < 0 || block < line)) {
    const close = nextBlockClose(text, block + 2);
    if (close >= 0) return { index: block, length: close + 2 - block };
  }
  if (line < 0) return null;
  return { index: line, length: nextLineEnd(text, line + 2) - line };
};

/**
 * The body of `"(?:\\(?:\r\n|[\s\S])|[^"\\\r\n])*"` from `k` (after the opening quote): the end
 * after the closing quote, or -1. No choice is ever given back (a backslash is only taken by the
 * escape, which takes `\r\n` whole), so the result from a position doesn't depend on where the
 * string started: memoized (an escaped quote is tried as an opener again).
 */
function stringEnd(text: string, k: number): number {
  const n = text.length;
  return memoized(memo(text, "verilog-string"), k, (i) => {
    if (i >= n) return { done: -1 };
    const c = text.charCodeAt(i);
    if (c === 0x22) return { done: i + 1 };
    if (c === 0x0a || c === 0x0d) return { done: -1 };
    if (c === 0x5c) {
      if (i + 1 >= n) return { done: -1 };
      return text.charCodeAt(i + 1) === 0x0d && at(text, i + 2) === 0x0a ? i + 3 : i + 2;
    }
    return i + 1;
  });
}

/** The string pattern (greedy): the leftmost `"` that closes. */
const string: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, '"', from); s >= 0; s = nextOccurrence(text, '"', s + 1)) {
    const end = stringEnd(text, s + 1);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/**
 * `\BX\w+\b` for a non-word character X: X with no word character before it (`\B`) and a word
 * after it, taking the whole word (`\b` holds at its end).
 */
function prefixed(prefix: string): Matcher {
  return (text, from) => {
    for (let s = text.indexOf(prefix, from); s >= 0; s = text.indexOf(prefix, s + 1)) {
      if (isWord(at(text, s - 1)) || !isWord(at(text, s + 1))) continue;
      return { index: s, length: wordEnd(text, s + 1) - s };
    }
    return null;
  };
}

/** `\b\w+(?=\()`: a whole word (a shorter one is followed by a word character) before `(`. */
const fn: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    const e = wordEnd(text, s);
    // only the run's start can be a `\b` before a word character
    if (!isWord(at(text, s - 1)) && at(text, e) === 0x28) return { index: s, length: e - s };
    s = e;
  }
  return null;
};

const KEYWORDS = [
  "alias",
  "and",
  "assert",
  "assign",
  "assume",
  "automatic",
  "before",
  "begin",
  "bind",
  "bins",
  "binsof",
  "bit",
  "break",
  "buf",
  "bufif0",
  "bufif1",
  "byte",
  "case",
  "casex",
  "casez",
  "cell",
  "chandle",
  "class",
  "clocking",
  "cmos",
  "config",
  "const",
  "constraint",
  "context",
  "continue",
  "cover",
  "covergroup",
  "coverpoint",
  "cross",
  "deassign",
  "default",
  "defparam",
  "design",
  "disable",
  "dist",
  "do",
  "edge",
  "else",
  "end",
  "endcase",
  "endclass",
  "endclocking",
  "endconfig",
  "endfunction",
  "endgenerate",
  "endgroup",
  "endinterface",
  "endmodule",
  "endpackage",
  "endprimitive",
  "endprogram",
  "endproperty",
  "endsequence",
  "endspecify",
  "endtable",
  "endtask",
  "enum",
  "event",
  "expect",
  "export",
  "extends",
  "extern",
  "final",
  "first_match",
  "for",
  "force",
  "foreach",
  "forever",
  "fork",
  "forkjoin",
  "function",
  "generate",
  "genvar",
  "highz0",
  "highz1",
  "if",
  "iff",
  "ifnone",
  "ignore_bins",
  "illegal_bins",
  "import",
  "incdir",
  "include",
  "initial",
  "inout",
  "input",
  "inside",
  "instance",
  "int",
  "integer",
  "interface",
  "intersect",
  "join",
  "join_any",
  "join_none",
  "large",
  "liblist",
  "library",
  "local",
  "localparam",
  "logic",
  "longint",
  "macromodule",
  "matches",
  "medium",
  "modport",
  "module",
  "nand",
  "negedge",
  "new",
  "nmos",
  "nor",
  "noshowcancelled",
  "not",
  "notif0",
  "notif1",
  "null",
  "or",
  "output",
  "package",
  "packed",
  "parameter",
  "pmos",
  "posedge",
  "primitive",
  "priority",
  "program",
  "property",
  "protected",
  "pull0",
  "pull1",
  "pulldown",
  "pullup",
  "pulsestyle_ondetect",
  "pulsestyle_onevent",
  "pure",
  "rand",
  "randc",
  "randcase",
  "randsequence",
  "rcmos",
  "real",
  "realtime",
  "ref",
  "reg",
  "release",
  "repeat",
  "return",
  "rnmos",
  "rpmos",
  "rtran",
  "rtranif0",
  "rtranif1",
  "scalared",
  "sequence",
  "shortint",
  "shortreal",
  "showcancelled",
  "signed",
  "small",
  "solve",
  "specify",
  "specparam",
  "static",
  "string",
  "strong0",
  "strong1",
  "struct",
  "super",
  "supply0",
  "supply1",
  "table",
  "tagged",
  "task",
  "this",
  "throughout",
  "time",
  "timeprecision",
  "timeunit",
  "tran",
  "tranif0",
  "tranif1",
  "tri",
  "tri0",
  "tri1",
  "triand",
  "trior",
  "trireg",
  "type",
  "typedef",
  "union",
  "unique",
  "unsigned",
  "use",
  "uwire",
  "var",
  "vectored",
  "virtual",
  "void",
  "wait",
  "wait_order",
  "wand",
  "weak0",
  "weak1",
  "while",
  "wildcard",
  "wire",
  "with",
  "within",
  "wor",
  "xnor",
  "xor",
];

const alwaysWord = words(["always", "always_comb", "always_ff", "always_latch"]);

/** `\b(?:always|always_comb|always_ff|always_latch)\b(?: *@)?`: the `@` only after spaces (U+0020). */
const important: Matcher = (text, from) => {
  const m = alwaysWord(text, from);
  if (!m) return null;
  let k = m.index + m.length;
  while (k < text.length && text.charCodeAt(k) === 0x20) k++;
  return at(text, k) === 0x40 ? { index: m.index, length: k + 1 - m.index } : m;
};

/** `[odbh]` (i flag, ASCII folding only). */
const isBase = (c: number) => {
  const l = c | 0x20;
  return (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a)
    ? l === 0x6f || l === 0x64 || l === 0x62 || l === 0x68
    : false;
};

/** `[\da-fzx_?]` (i flag). */
const isBasedDigit = (c: number) => {
  if (isDigit(c) || c === 0x5f || c === 0x3f) return true;
  if (!((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a))) return false;
  const l = c | 0x20;
  return (l >= 0x61 && l <= 0x66) || l === 0x7a || l === 0x78;
};

/** The end of the `\d*` run at `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `'[odbh] ?[\da-fzx_?]+` at `q` (the quote): the end, or -1. */
function basedEnd(text: string, q: number): number {
  if (at(text, q) !== 0x27 || !isBase(at(text, q + 1))) return -1;
  let k = q + 2;
  // ` ?` is given back only if a digit follows it: a space is no digit, so then there is none
  if (at(text, k) === 0x20) k++;
  if (!isBasedDigit(at(text, k))) return -1;
  while (k < text.length && isBasedDigit(text.charCodeAt(k))) k++;
  return k;
}

/** `\b(?:\d*[._])?\d+(?:e[-+]?\d+)?` (i flag) at `s`, where `\b` holds: the end, or -1. */
function decimalEnd(text: string, s: number): number {
  let k = digitsEnd(text, s);
  const sep = at(text, k);
  let e = -1;
  if ((sep === 0x2e || sep === 0x5f) && isDigit(at(text, k + 1))) e = digitsEnd(text, k + 1);
  else if (k > s) e = k;
  if (e < 0) return -1;
  // the exponent, if whole
  if ((at(text, e) | 0x20) === 0x65) {
    let x = e + 1;
    const sign = at(text, x);
    if (sign === 0x2d || sign === 0x2b) x++;
    if (isDigit(at(text, x))) return digitsEnd(text, x);
  }
  return e;
}

/** `\B##?\d+|(?:\b\d+)?'[odbh] ?[\da-fzx_?]+|\b(?:\d*[._])?\d+(?:e[-+]?\d+)?` (i flag) */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x23) {
      // `\B` before `#`: no word character before it
      if (isWord(at(text, s - 1))) continue;
      const k = at(text, s + 1) === 0x23 ? s + 2 : s + 1;
      if (isDigit(at(text, k))) return { index: s, length: digitsEnd(text, k) - s };
      continue;
    }
    if (c === 0x27) {
      const end = basedEnd(text, s);
      if (end >= 0) return { index: s, length: end - s };
      continue;
    }
    if (!(isDigit(c) || c === 0x2e || c === 0x5f) || !isBoundary(text, s)) continue;
    if (isDigit(c)) {
      const end = basedEnd(text, digitsEnd(text, s));
      if (end >= 0) return { index: s, length: end - s };
    }
    const end = decimalEnd(text, s);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

const OPERATOR = new Uint8Array(128);
for (const ch of "-+{}^~%*/?=!<>&|") OPERATOR[ch.charCodeAt(0)] = 1;
const isOperator = (c: number) => c < 128 && OPERATOR[c] === 1;

/** `[-+{}^~%*\/?=!<>&|]+` */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isOperator(text.charCodeAt(s))) continue;
    let e = s + 1;
    while (e < text.length && isOperator(text.charCodeAt(e))) e++;
    return { index: s, length: e - s };
  }
  return null;
};

export const verilog: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true },
  "kernel-function": { match: prefixed("$"), alias: "property" },
  constant: { match: prefixed("`") },
  function: { match: fn },
  keyword: { match: words(KEYWORDS) },
  important: { match: important },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("[];(),.:") },
};

export const definition: LanguageDefinition = { prism: "verilog", grammar: verilog };
