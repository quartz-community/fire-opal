// WarpScript as Obsidian has it: prism-warpscript.js. Token types in Obsidian's order.
import { at, isBoundary, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import type { LanguageDefinition } from "./definition";
import { words } from "../core/match";
import { memo, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";

/**
 * The end of the `.*` from `i`: read directly for a short line (most comments), by lookup for a
 * long one (a comment cut short by a string that swallows its start is matched again on the rest
 * of its line, once per string: `"#"` repeated).
 */
function restOfLine(text: string, i: number): number {
  const stop = Math.min(text.length, i + 256);
  while (i < stop && !isLineTerminator(text.charCodeAt(i))) i++;
  return i < stop || i === text.length ? i : nextLineEnd(text, i);
}

/** `#.*|\/\/.*|\/\*[\s\S]*?\*\/`: the first `#`, `//` or `/*` that has its `*\/`. */
const comment: Matcher = (text, from) => {
  let hash = nextOccurrence(text, "#", from);
  let line = nextOccurrence(text, "//", from);
  // a `/*` without a `*\/` after it: no later one has one either
  let block = nextOccurrence(text, "/*", from);
  for (;;) {
    let q = Infinity;
    if (hash >= 0) q = hash;
    if (line >= 0 && line < q) q = line;
    if (block >= 0 && block < q) q = block;
    if (q === Infinity) return null;
    if (q === hash) return { index: q, length: restOfLine(text, q + 1) - q };
    if (q === line) return { index: q, length: restOfLine(text, q + 2) - q };
    const close = nextBlockClose(text, q + 2);
    if (close >= 0) return { index: q, length: close + 2 - q };
    block = -1;
  }
};

/** Characters a string's scan reads one by one before it jumps (most strings are short). */
const DIRECT_CHARS = 64;
/** Escapes a long scan jumps over before it goes through its memo. */
const DIRECT_ESCAPES = 16;

/**
 * The end of a string whose body starts at `k` (-1: none):
 *
 * - `quote` `"` or `'`: `Q(?:[^Q\\\r\n]|\\.)*Q`. It closes on the first quote that isn't escaped,
 *   and fails at `\r`, `\n`, a backslash before a line terminator, or the end.
 * - `quote` `<`: `<'(?:[^\\']|'(?!>)|\\.)*'>`, across lines. It closes on the first `'>` whose
 *   quote isn't escaped, and fails at a backslash before a line terminator or at the end.
 *
 * Each step of the loop has one way to go, so the regex can't backtrack into another. The first
 * characters are read one by one; a longer string jumps from escape to escape (by lookup), and
 * where a scan from an escape ends doesn't depend on where it started, so a scan over many escapes
 * is remembered (`<'\a` repeated, unclosed: each `<'` would otherwise pass all the escapes after
 * it).
 */
function quotedEnd(text: string, k: number, quote: number, name: string): number {
  const n = text.length;
  const multiline = quote === 0x3c;
  for (const stop = Math.min(n, k + DIRECT_CHARS); k < stop;) {
    const c = text.charCodeAt(k);
    if (multiline) {
      if (c === 0x27) {
        if (k + 1 < n && text.charCodeAt(k + 1) === 0x3e) return k + 2;
        k++;
        continue;
      }
    } else if (c === quote) return k + 1;
    else if (c === 0x0a || c === 0x0d) return -1;
    if (c === 0x5c) {
      if (k + 1 < n && !isLineTerminator(text.charCodeAt(k + 1))) {
        k += 2;
        continue;
      }
      return -1;
    }
    k++;
  }
  if (k >= n) return -1;
  // from here by lookup: the next escape, close and (on one line) line break
  const close = multiline ? "'>" : quote === 0x22 ? '"' : "'";
  let m: Map<number, number> | undefined;
  let path: number[] | undefined;
  let escapes = 0;
  let result: number;
  for (;;) {
    if (++escapes > DIRECT_ESCAPES) {
      if (!path) {
        m = memo(text, name)();
        path = [];
      }
      if (m) {
        const known = m.get(k);
        if (known !== undefined) {
          result = known;
          break;
        }
        path.push(k);
      }
    }
    const q = nextOccurrence(text, close, k);
    const b = nextOccurrence(text, "\\", k);
    let end = q < 0 ? n : q;
    if (b >= 0 && b < end) end = b;
    if (!multiline) {
      const lf = nextOccurrence(text, "\n", k);
      const cr = nextOccurrence(text, "\r", k);
      if ((lf >= 0 && lf < end) || (cr >= 0 && cr < end)) {
        result = -1;
        break;
      }
    }
    if (end === b) {
      if (b + 1 < n && !isLineTerminator(text.charCodeAt(b + 1))) {
        k = b + 2;
        continue;
      }
      result = -1;
      break;
    }
    result = q < 0 ? -1 : q + close.length;
    break;
  }
  if (m && path) for (const p of path) m.set(p, result);
  return result;
}

/** prism-warpscript.js's string: the first `"`, `'` or `<'` whose string closes. */
const string: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "'", from);
  let ml = nextOccurrence(text, "<'", from);
  for (;;) {
    let q = Infinity;
    if (dq >= 0) q = dq;
    if (sq >= 0 && sq < q) q = sq;
    if (ml >= 0 && ml < q) q = ml;
    if (q === Infinity) return null;
    let end: number;
    if (q === dq) {
      end = quotedEnd(text, q + 1, 0x22, "warpscript-dq");
      dq = nextOccurrence(text, '"', q + 1);
    } else if (q === sq) {
      end = quotedEnd(text, q + 1, 0x27, "warpscript-sq");
      sq = nextOccurrence(text, "'", q + 1);
    } else {
      end = quotedEnd(text, q + 2, 0x3c, "warpscript-ml");
      ml = nextOccurrence(text, "<'", q + 1);
    }
    if (end >= 0) return { index: q, length: end - q };
  }
};

/** `X\S+`: the first `X` with a character other than white space after it. */
function sigil(x: string): Matcher {
  return (text, from) => {
    for (let q = nextOccurrence(text, x, from); q >= 0; q = nextOccurrence(text, x, q + 1)) {
      let e = q + 1;
      while (e < text.length && !isSpace(text.charCodeAt(e))) e++;
      if (e > q + 1) return { index: q, length: e - q };
    }
    return null;
  };
}

const KEYWORDS = [
  "BREAK",
  "CHECKMACRO",
  "CONTINUE",
  "CUDF",
  "DEFINED",
  "DEFINEDMACRO",
  "EVAL",
  "FAIL",
  "FOR",
  "FOREACH",
  "FORSTEP",
  "IFT",
  "IFTE",
  "MSGFAIL",
  "NRETURN",
  "RETHROW",
  "RETURN",
  "SWITCH",
  "TRY",
  "UDF",
  "UNTIL",
  "WHILE",
];

function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `(?:[Ee][+-]?\d+)?\b` at `j`: the end, or -1. */
function exponentOrEnd(text: string, j: number): number {
  const c = at(text, j);
  if (c === 0x45 || c === 0x65) {
    let p = j + 1;
    const s = at(text, p);
    if (s === 0x2b || s === 0x2d) p++;
    // fewer digits leave a digit after them: no `\b`
    const e = digitsEnd(text, p);
    if (e > p && isBoundary(text, e)) return e;
  }
  return isBoundary(text, j) ? j : -1;
}

/**
 * `(?:NaN|Infinity|\d+(?:\.\d*)?(?:[Ee][+-]?\d+)?|0x[\da-fA-F]+|0b[01]+)\b` at `b`: the end, or
 * -1. Giving digits back leaves a digit after them, where there is no `\b`; only the fraction's
 * digits can all be given back (`1.e` ends after the `.` when no `\b` follows the digits).
 */
function numberBodyEnd(text: string, b: number): number {
  if (text.startsWith("NaN", b) && isBoundary(text, b + 3)) return b + 3;
  if (text.startsWith("Infinity", b) && isBoundary(text, b + 8)) return b + 8;
  const e1 = digitsEnd(text, b);
  if (e1 > b) {
    if (at(text, e1) === 0x2e) {
      const e2 = digitsEnd(text, e1 + 1);
      let r = exponentOrEnd(text, e2);
      if (r >= 0) return r;
      if (e2 > e1 + 1) {
        r = exponentOrEnd(text, e1 + 1);
        if (r >= 0) return r;
      }
    }
    const r = exponentOrEnd(text, e1);
    if (r >= 0) return r;
  }
  const x = at(text, b + 1);
  if (at(text, b) === 0x30 && (x === 0x78 || x === 0x62)) {
    let e = b + 2;
    if (x === 0x78) {
      for (; e < text.length; e++) {
        const c = text.charCodeAt(e) | 0x20;
        if (!isDigit(text.charCodeAt(e)) && !(c >= 0x61 && c <= 0x66)) break;
      }
    } else {
      while (e < text.length && (text.charCodeAt(e) === 0x30 || text.charCodeAt(e) === 0x31)) e++;
    }
    if (e > b + 2 && isBoundary(text, e)) return e;
  }
  return -1;
}

/** `[+-]?\b(?:…)\b` */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x2b || c === 0x2d) {
      // `\b` after the sign: the body starts with a word character
      const e = numberBodyEnd(text, s + 1);
      if (e >= 0) return { index: s, length: e - s };
      continue;
    }
    if (!isWord(c)) continue;
    // a body starts with a digit, `N` or `I`
    if ((isDigit(c) || c === 0x4e || c === 0x49) && (s === 0 || !isWord(text.charCodeAt(s - 1)))) {
      const e = numberBodyEnd(text, s);
      if (e >= 0) return { index: s, length: e - s };
    }
    // the rest of the word: no `\b` and no sign in it
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

/** `<%|%>|[{}[\]()]` */
const punctuation: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    switch (text.charCodeAt(s)) {
      case 0x7b: // {
      case 0x7d: // }
      case 0x5b: // [
      case 0x5d: // ]
      case 0x28: // (
      case 0x29: // )
        return { index: s, length: 1 };
      case 0x3c: // <%
        if (at(text, s + 1) === 0x25) return { index: s, length: 2 };
        break;
      case 0x25: // %>
        if (at(text, s + 1) === 0x3e) return { index: s, length: 2 };
        break;
    }
  }
  return null;
};

/** `==|&&?|\|\|?|\*\*?|>>>?|<<|[<>!~]=?|[-/%^]|\+!?` at `s`: the length, or 0. */
function symbolLength(text: string, s: number, c: number): number {
  const n = at(text, s + 1);
  switch (c) {
    case 0x3d: // =
      return n === 0x3d ? 2 : 0;
    case 0x26: // &
    case 0x7c: // |
    case 0x2a: // *
      return n === c ? 2 : 1;
    case 0x3e: // >
      if (n === 0x3e) return at(text, s + 2) === 0x3e ? 3 : 2;
      return n === 0x3d ? 2 : 1;
    case 0x3c: // <
      return n === 0x3c || n === 0x3d ? 2 : 1;
    case 0x21: // !
    case 0x7e: // ~
      return n === 0x3d ? 2 : 1;
    case 0x2d: // -
    case 0x2f: // /
    case 0x25: // %
    case 0x5e: // ^
      return 1;
    case 0x2b: // +
      return n === 0x21 ? 2 : 1;
  }
  return 0;
}

/** `\b(?:AND|NOT|OR)\b` at the word start `s`: the length, or 0. */
function wordOperatorLength(text: string, s: number, c: number): number {
  const w = c === 0x41 ? "AND" : c === 0x4e ? "NOT" : c === 0x4f ? "OR" : undefined;
  return w && text.startsWith(w, s) && isBoundary(text, s + w.length) ? w.length : 0;
}

const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) {
      const length = symbolLength(text, s, c);
      if (length) return { index: s, length };
      continue;
    }
    if (s === 0 || !isWord(text.charCodeAt(s - 1))) {
      const length = wordOperatorLength(text, s, c);
      if (length) return { index: s, length };
    }
    // the rest of the word: no `\b` in it, and no symbol
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

export const warpscript: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  variable: { match: sigil("$") },
  macro: { match: sigil("@"), alias: "property" },
  keyword: { match: words(KEYWORDS) },
  number: { match: number },
  boolean: { match: words(["F", "T", "false", "true"]) },
  punctuation: { match: punctuation },
  operator: { match: operator },
};

export const definition: LanguageDefinition = { prism: "warpscript", grammar: warpscript };
