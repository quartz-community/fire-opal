// MoonScript as Obsidian has it: prism-moonscript.js (no other component changes it, no hook).
// Token types in Obsidian's order. Only the two `string` patterns are greedy; a double-quoted
// string's `#{…}` holds MoonScript again (the grammar is inside itself).
import { at, isBoundary, isDigit, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { located, memo, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const OPEN = 0x5b; // [
const CLOSE = 0x5d; // ]
const EQUALS = 0x3d; // =
const DOT = 0x2e;
const COLON = 0x3a;
const HASH = 0x23;
const LBRACE = 0x7b;
const RBRACE = 0x7d;

/** `[A-Z]` */
const isUpper = (c: number) => c >= 0x41 && c <= 0x5a;

/** `\w*` at `i`: the end. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `\d*` at `i`: the end. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `--.*` */
const comment: Matcher = (text, from) => {
  const q = nextOccurrence(text, "--", from);
  return q < 0 ? null : { index: q, length: nextLineEnd(text, q + 2) - q };
};

/**
 * The closers `]`, `=`×level, `]` of a long text, by level: positions ascending. One pass over
 * the text, where an occurrence table per closer would cost a pass per level. Kept on the text's
 * memo, so it lasts one top-level tokenize.
 */
const closerTables = new WeakMap<Map<number, number>, Int32Array[]>();

function closersOf(root: string, m: Map<number, number>): Int32Array[] {
  let table = closerTables.get(m);
  if (table) return table;
  const found: number[][] = [];
  for (let p = root.indexOf("]"); p >= 0; p = root.indexOf("]", p + 1)) {
    let e = p + 1;
    while (e < root.length && root.charCodeAt(e) === EQUALS) e++;
    if (e < root.length && root.charCodeAt(e) === CLOSE) (found[e - p - 1] ??= []).push(p);
  }
  table = Array.from(found, (positions) => Int32Array.from(positions ?? []));
  closerTables.set(m, table);
  return table;
}

/** The first value in `sorted` at or after `from`, or -1. */
function firstFrom(sorted: Int32Array, from: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < from) lo = mid + 1;
    else hi = mid;
  }
  return lo < sorted.length ? sorted[lo]! : -1;
}

/** `text.indexOf("]" + "=".repeat(level) + "]", from)`, by lookup for a long text. */
function nextCloser(text: string, level: number, from: number): number {
  const [root, offset] = located(text);
  const m = memo(root, "moonscript-closers")();
  if (!m) return text.indexOf("]" + "=".repeat(level) + "]", from);
  const positions = closersOf(root, m)[level];
  const c = positions ? firstFrom(positions, from + offset) : -1;
  return c < 0 || c + level + 2 > offset + text.length ? -1 : c - offset;
}

/**
 * `\[(=*)\[[\s\S]*?\]\1\]` at `i`: the end, or -1. The `=` run is taken whole (giving one back
 * leaves a `=` where `[` is needed), and the lazy body stops at the first `]`, as many `=`, `]`.
 */
function longBracketEnd(text: string, i: number): number {
  if (at(text, i) !== OPEN) return -1;
  let k = i + 1;
  while (k < text.length && text.charCodeAt(k) === EQUALS) k++;
  if (at(text, k) !== OPEN) return -1;
  const level = k - i - 1;
  const c = nextCloser(text, level, k + 1);
  return c < 0 ? -1 : c + level + 2;
}

/**
 * `text.indexOf(ch, from)`: the next few characters directly (a string's next quote is usually
 * close, and a lookup costs a binary search), then by lookup (a character that doesn't occur
 * would make every search scan to the end).
 */
function nextChar(text: string, ch: string, from: number): number {
  const code = ch.charCodeAt(0);
  const near = Math.min(text.length, from + NEAR);
  for (let k = from; k < near; k++) if (text.charCodeAt(k) === code) return k;
  return near < text.length ? nextOccurrence(text, ch, near) : -1;
}

/** Characters `nextChar` looks at before it looks the character up. */
const NEAR = 64;

/**
 * `'[^']*'|\[(=*)\[[\s\S]*?\]\1\]`: leftmost. A `'` matches up to the next `'` (any characters
 * between, line breaks too), so only the last `'` of the text fails. Greedy: starts are looked up.
 */
const singleOrLong: Matcher = (text, from) => {
  let sq = nextChar(text, "'", from);
  // `[` by lookup only: most texts have few, and a direct look at the next characters would
  // cost NEAR steps per search where there is none
  let br = nextOccurrence(text, "[", from);
  for (;;) {
    if (sq >= 0 && (br < 0 || sq < br)) {
      const close = nextChar(text, "'", sq + 1);
      if (close >= 0) return { index: sq, length: close + 1 - sq };
      // the last quote: no other one matches either
      sq = -1;
    } else if (br >= 0) {
      const end = longBracketEnd(text, br);
      if (end >= 0) return { index: br, length: end - br };
      br = nextOccurrence(text, "[", br + 1);
    } else return null;
  }
};

/** `"[^"]*"`: a `"` up to the next one. Greedy: looked up. */
const double: Matcher = (text, from) => {
  const q = nextChar(text, '"', from);
  if (q < 0) return null;
  const close = nextChar(text, '"', q + 1);
  return close < 0 ? null : { index: q, length: close + 1 - q };
};

/**
 * `#\{[^{}]*\}`: a `#{`, then characters up to the first brace, which must be a `}`. A failed
 * scan stops at a `{` (the next `#{`'s at the latest), so starts don't rescan each other.
 */
const interpolation: Matcher = (text, from) => {
  for (let s = text.indexOf("#{", from); s >= 0; s = text.indexOf("#{", s + 1)) {
    let k = s + 2;
    while (k < text.length) {
      const c = text.charCodeAt(k);
      if (c === LBRACE || c === RBRACE) break;
      k++;
    }
    if (at(text, k) === RBRACE) return { index: s, length: k + 1 - s };
  }
  return null;
};

/**
 * `(^#\{)[\s\S]+(?=\})` (lookbehind, no `m` flag): only at the text's start; the body runs to
 * the end and gives back to the last `}` (one character at least).
 */
const interpolationBody: Matcher = (text, from) => {
  if (from !== 0 || !text.startsWith("#{")) return null;
  const close = text.lastIndexOf("}");
  return close >= 3 ? { index: 2, length: close - 2 } : null;
};

/** `#\{|\}` */
const interpolationPunctuation: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === RBRACE) return { index: s, length: 1 };
    if (c === HASH && at(text, s + 1) === LBRACE) return { index: s, length: 2 };
  }
  return null;
};

/**
 * `(\b(?:class|extends)[ \t]+)\w+` (lookbehind): the keyword at a word start (no `\b` after it:
 * the spaces must follow), the whole run of spaces and tabs (giving one back leaves a space where
 * `\w` is needed), then the whole word run.
 */
const classAfterKeyword: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (!isWord(at(text, s - 1))) {
      let k = -1;
      if (c === 0x63 && text.startsWith("class", s)) k = s + 5;
      else if (c === 0x65 && text.startsWith("extends", s)) k = s + 7;
      if (k >= 0) {
        let e = k;
        while (e < n && (text.charCodeAt(e) === 0x20 || text.charCodeAt(e) === 0x09)) e++;
        if (e > k) {
          const w = wordEnd(text, e);
          if (w > e) return { index: e, length: w - e };
        }
      }
    }
    // past the word run: no word start inside it
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

/** `\b[A-Z]\w*`: a word starting with a capital letter, whole. */
const capitalized: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (isUpper(c) && !isWord(at(text, s - 1))) {
      return { index: s, length: wordEnd(text, s) - s };
    }
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

const keyword = words([
  "class",
  "continue",
  "do",
  "else",
  "elseif",
  "export",
  "extends",
  "for",
  "from",
  "if",
  "import",
  "in",
  "local",
  "nil",
  "return",
  "self",
  "super",
  "switch",
  "then",
  "unless",
  "using",
  "when",
  "while",
  "with",
]);

/** `@@?\w*` */
const variable: Matcher = (text, from) => {
  const s = text.indexOf("@", from);
  if (s < 0) return null;
  const k = at(text, s + 1) === 0x40 ? s + 2 : s + 1;
  return { index: s, length: wordEnd(text, k) - s };
};

/**
 * `\b(?!\d)\w+(?=:)|(:)(?!\d)\w+` (lookbehind on the second): a word (not starting with a
 * digit) followed by `:` (giving characters back leaves a word character next), or a `:` and
 * such a word, the token without the `:`.
 */
const property: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === COLON) {
      const d = at(text, s + 1);
      if (d >= 0 && isWord(d) && !isDigit(d)) {
        return { index: s + 1, length: wordEnd(text, s + 1) - s - 1 };
      }
      continue;
    }
    if (!isWord(c)) continue;
    const e = wordEnd(text, s);
    if (!isDigit(c) && !isWord(at(text, s - 1)) && at(text, e) === COLON) {
      return { index: s, length: e - s };
    }
    s = e - 1;
  }
  return null;
};

/** `prefix.(?:a|b|…)` as alternatives in order. */
const dotted = (prefix: string, names: string[]) => names.map((name) => `${prefix}.${name}`);

/** `\b(?:_G|_VERSION|assert|…|xpcall)\b`, its alternatives in the regex's order. */
const fn = words([
  "_G",
  "_VERSION",
  "assert",
  "collectgarbage",
  ...dotted("coroutine", ["create", "resume", "running", "status", "wrap", "yield"]),
  ...dotted("debug", [
    "debug",
    "getfenv",
    "gethook",
    "getinfo",
    "getlocal",
    "getmetatable",
    "getregistry",
    "getupvalue",
    "setfenv",
    "sethook",
    "setlocal",
    "setmetatable",
    "setupvalue",
    "traceback",
  ]),
  "dofile",
  "error",
  "getfenv",
  "getmetatable",
  ...dotted("io", [
    "close",
    "flush",
    "input",
    "lines",
    "open",
    "output",
    "popen",
    "read",
    "stderr",
    "stdin",
    "stdout",
    "tmpfile",
    "type",
    "write",
  ]),
  "ipairs",
  "load",
  "loadfile",
  "loadstring",
  ...dotted("math", [
    "abs",
    "acos",
    "asin",
    "atan",
    "atan2",
    "ceil",
    "cos",
    "cosh",
    "deg",
    "exp",
    "floor",
    "fmod",
    "frexp",
    "ldexp",
    "log",
    "log10",
    "max",
    "min",
    "modf",
    "pi",
    "pow",
    "rad",
    "random",
    "randomseed",
    "sin",
    "sinh",
    "sqrt",
    "tan",
    "tanh",
  ]),
  "module",
  "next",
  ...dotted("os", [
    "clock",
    "date",
    "difftime",
    "execute",
    "exit",
    "getenv",
    "remove",
    "rename",
    "setlocale",
    "time",
    "tmpname",
  ]),
  ...dotted("package", ["cpath", "loaded", "loadlib", "path", "preload", "seeall"]),
  "pairs",
  "pcall",
  "print",
  "rawequal",
  "rawget",
  "rawset",
  "require",
  "select",
  "setfenv",
  "setmetatable",
  ...dotted("string", [
    "byte",
    "char",
    "dump",
    "find",
    "format",
    "gmatch",
    "gsub",
    "len",
    "lower",
    "match",
    "rep",
    "reverse",
    "sub",
    "upper",
  ]),
  ...dotted("table", ["concat", "insert", "maxn", "remove", "sort"]),
  "tonumber",
  "tostring",
  "type",
  "unpack",
  "xpcall",
]);

const boolean = words(["false", "true"]);

/**
 * `(?:[eE][-+]?\d+)?\b` after `g`: the end, or -1. The exponent is all or nothing (giving digits
 * back leaves a digit next, where no `\b` is); without it, a `\b` at `g`.
 */
function exponentTail(text: string, g: number): number {
  const c = at(text, g);
  if (c === 0x65 || c === 0x45) {
    let k = g + 1;
    const sign = at(text, k);
    if (sign === 0x2d || sign === 0x2b) k++;
    const d = digitsEnd(text, k);
    if (d > k && isBoundary(text, d)) return d;
  }
  return isBoundary(text, g) ? g : -1;
}

/** `(?:U?LL)?\b` after `g`: the end, or -1 (with the suffix if it is followed by a `\b`). */
function suffixTail(text: string, g: number): number {
  let k = g;
  if (at(text, k) === 0x55) k++;
  if (at(text, k) === 0x4c && at(text, k + 1) === 0x4c && isBoundary(text, k + 2)) return k + 2;
  return isBoundary(text, g) ? g : -1;
}

const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

/**
 * `\b\d+\.\d+`, `\b\d+(?=[eE])` (then the exponent tail), or `\b(?:0x[a-fA-F\d]+|\d+)` and the
 * suffix tail, at a digit `s` at a word start: the end, or -1. Each digit run is taken whole.
 */
function digitNumberEnd(text: string, s: number): number {
  const e = digitsEnd(text, s);
  const c = at(text, e);
  if (c === DOT && isDigit(at(text, e + 1))) {
    const t = exponentTail(text, digitsEnd(text, e + 1));
    if (t >= 0) return t;
  } else if (c === 0x65 || c === 0x45) {
    const t = exponentTail(text, e);
    if (t >= 0) return t;
  }
  if (text.charCodeAt(s) === 0x30 && at(text, s + 1) === 0x78) {
    let h = s + 2;
    while (h < text.length && isHex(text.charCodeAt(h))) h++;
    if (h > s + 2) {
      const t = suffixTail(text, h);
      if (t >= 0) return t;
    }
  }
  return suffixTail(text, e);
}

/**
 * `(?:\B\.\d+|\b\d+\.\d+|\b\d+(?=[eE]))(?:[eE][-+]?\d+)?\b|\b(?:0x[a-fA-F\d]+|\d+)(?:U?LL)?\b`
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === DOT) {
      // `\B` before a `.`: no word character before it
      if (!isWord(at(text, s - 1)) && isDigit(at(text, s + 1))) {
        const t = exponentTail(text, digitsEnd(text, s + 1));
        if (t >= 0) return { index: s, length: t - s };
      }
      continue;
    }
    if (!isWord(c)) continue;
    if (isDigit(c) && !isWord(at(text, s - 1))) {
      const t = digitNumberEnd(text, s);
      if (t >= 0) return { index: s, length: t - s };
    }
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

/**
 * `\.{3}|[-=]>|~=|(?:[-+*\/%<>!=]|\.\.)=?|[:#^]|\b(?:and|or)\b=?|\b(?:not)\b`: at each start,
 * the alternatives in order.
 */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    const next = at(text, s + 1);
    const eq = next === EQUALS ? 2 : 1;
    switch (c) {
      case DOT:
        if (next !== DOT) continue;
        if (at(text, s + 2) === DOT) return { index: s, length: 3 };
        return { index: s, length: at(text, s + 2) === EQUALS ? 3 : 2 };
      case 0x2d: // -
      case EQUALS:
        return { index: s, length: next === 0x3e ? 2 : eq };
      case 0x7e: // ~
        if (next === EQUALS) return { index: s, length: 2 };
        continue;
      case 0x2b: // +
      case 0x2a: // *
      case 0x2f: // /
      case 0x25: // %
      case 0x3c: // <
      case 0x3e: // >
      case 0x21: // !
        return { index: s, length: eq };
      case COLON:
      case HASH:
      case 0x5e: // ^
        return { index: s, length: 1 };
    }
    if (!isWord(c)) continue;
    if (!isWord(at(text, s - 1))) {
      for (const w of ["and", "or"]) {
        if (text.startsWith(w, s) && isBoundary(text, s + w.length)) {
          const e = s + w.length;
          return { index: s, length: at(text, e) === EQUALS ? e + 1 - s : e - s };
        }
      }
      if (text.startsWith("not", s) && isBoundary(text, s + 3)) return { index: s, length: 3 };
    }
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

export const moonscript: Grammar = {};

const interpolationGrammar: Grammar = {
  moonscript: { match: interpolationBody, inside: moonscript },
  "interpolation-punctuation": { match: interpolationPunctuation, alias: "punctuation" },
};

Object.assign(moonscript, {
  comment: { match: comment },
  string: [
    { match: singleOrLong, greedy: true },
    {
      match: double,
      greedy: true,
      inside: { interpolation: { match: interpolation, inside: interpolationGrammar } },
    },
  ],
  "class-name": [{ match: classAfterKeyword }, { match: capitalized }],
  keyword: { match: keyword },
  variable: { match: variable },
  property: { match: property },
  function: { match: fn, inside: { punctuation: { match: oneOf(".") } } },
  boolean: { match: boolean },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf(".,()[]{}\\") },
} satisfies Grammar);

export const definition: LanguageDefinition = { prism: "moonscript", grammar: moonscript };
