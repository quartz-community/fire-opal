// Julia as Obsidian has it: prism-julia.js (no other component changes it, no hook). Token types
// in Obsidian's order. `regex`, `string` and `char` are greedy; no pattern has an inside grammar.
import { at, isDigit, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { words } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const HASH = 0x23;
const EQ = 0x3d;
const DQ = 0x22;
const SQ = 0x27;
const BACKTICK = 0x60;
const BACKSLASH = 0x5c;
const DOT = 0x2e;
const CR = 0x0d;
const LF = 0x0a;

/** An end `e` in `root` as an end in the fragment at `offset` of `length`: past it, no match. */
function inFragment(e: number, offset: number, length: number): number {
  return e >= 0 && e <= offset + length ? e - offset : -1;
}

// ------------------------------------------------------------------------------------- comment

/**
 * The nested comment `#=(?:[^#=]|=(?!#)|#(?!=))*=#` whose body starts at `k` (in `root`): the
 * end, or -1. No unit takes the `=` of a `=#` or the `#` of a `#=`, so the loop stops at the first
 * of them (or the end): a `=#` closes it, a `#=` (no third level) or the end fails it, and giving
 * units back puts no `=#` next. Where it ends doesn't depend on where it started: memoized.
 */
function innerEnd(root: string, k: number): number {
  return memoized(memo(root, "julia-comment-inner"), k, (p) => {
    if (p >= root.length) return { done: -1 };
    const c = root.charCodeAt(p);
    const n = at(root, p + 1);
    if (c === EQ && n === HASH) return { done: p + 2 };
    if (c === HASH && n === EQ) return { done: -1 };
    return p + 1;
  });
}

/**
 * The block comment `#=(?:[^#=]|=(?!#)|#(?!=)|#=…=#)*=#` whose body starts at `k` (in `root`):
 * the end, or -1. As in `innerEnd`, but a `#=` starts a nested comment (whole, or the comment
 * fails: no unit takes its `#`, and giving the units before it back puts no `=#` next).
 */
function blockEnd(root: string, k: number): number {
  return memoized(memo(root, "julia-comment-block"), k, (p) => {
    if (p >= root.length) return { done: -1 };
    const c = root.charCodeAt(p);
    const n = at(root, p + 1);
    if (c === EQ && n === HASH) return { done: p + 2 };
    if (c === HASH && n === EQ) {
      const e = innerEnd(root, p + 2);
      return e < 0 ? { done: -1 } : e;
    }
    return p + 1;
  });
}

/**
 * `(^|[^\\])(?:#=…=#|#.*)` (lookbehind): the first `#` not after a backslash (the lookbehind
 * character at `from` or later, or the text's start), a block comment if it closes, else a line
 * comment (which always matches). The block scan is memoized on the text this fragment is part
 * of: a comment that isn't greedy leaves a new fragment after each match.
 */
const comment: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "#", from); q >= 0; q = nextOccurrence(text, "#", q + 1)) {
    if (q > 0 && (q - 1 < from || text.charCodeAt(q - 1) === BACKSLASH)) continue;
    if (at(text, q + 1) === EQ) {
      const [root, offset] = located(text);
      const e = inFragment(blockEnd(root, q + 2 + offset), offset, text.length);
      if (e >= 0) return { index: q, length: e - q };
    }
    return { index: q, length: nextLineEnd(text, q + 1) - q };
  }
  return null;
};

// ------------------------------------------------------------------------------ quoted bodies

/**
 * `(?:\\.|[^Q\\\r\n])*Q` from `k` (in `root`), for the quote `q`: the end, or -1. A backslash
 * takes any character but a line terminator (`.`: U+2028 and U+2029 too); before one, or at the
 * end, the loop stops on the backslash, where no quote is. CR and LF fail it (U+2028 is in the
 * body). Giving a `\\.` back leaves a backslash where the quote is needed: no backtracking.
 * Memoized per quote, on the whole text.
 */
function quotedEnd(text: string, k: number, q: number, name: string): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, name), k + offset, (p) => {
    if (p >= root.length) return { done: -1 };
    const c = root.charCodeAt(p);
    if (c === q) return { done: p + 1 };
    if (c === CR || c === LF) return { done: -1 };
    if (c !== BACKSLASH) return p + 1;
    if (p + 1 >= root.length || isLineTerminator(root.charCodeAt(p + 1))) return { done: -1 };
    return p + 2;
  });
  return inFragment(e, offset, text.length);
}

/** The double-quoted body from `k` (after the `"`): the end, or -1. */
function dqEnd(text: string, k: number): number {
  return quotedEnd(text, k, DQ, "julia-dq");
}

/** `[imsx]` */
function isRegexFlag(c: number): boolean {
  return c === 0x69 || c === 0x6d || c === 0x73 || c === 0x78;
}

/** `r"(?:\\.|[^"\\\r\n])*"[imsx]{0,4}` (greedy; no `\b` before the `r`) */
const regex: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, 'r"', from); q >= 0; q = nextOccurrence(text, 'r"', q + 1)) {
    let e = dqEnd(text, q + 2);
    if (e < 0) continue;
    for (let n = 0; n < 4 && isRegexFlag(at(text, e)); n++) e++;
    return { index: q, length: e - q };
  }
  return null;
};

/**
 * `"""[\s\S]+?"""|(?:\b\w+)?"(?:\\.|[^"\\\r\n])*"|`(?:[^\\`\r\n]|\\.)*`` (greedy). Starts in
 * order: each quote, or for a `"`, the start of the word right before it (`\b\w+` takes the whole
 * word: giving letters back puts no `"` next). A word that starts before `from` has no `\b`
 * inside it at `from` or later. At a word's start only the second alternative applies; at the
 * `"` itself the first, then the second (which fails again if it failed from the word).
 */
const string: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"', from);
  let bt = nextOccurrence(text, "`", from);
  for (;;) {
    if (dq < 0 && bt < 0) return null;
    if (bt >= 0 && (dq < 0 || bt < dq)) {
      const e = quotedEnd(text, bt + 1, BACKTICK, "julia-backtick");
      if (e >= 0) return { index: bt, length: e - bt };
      bt = nextOccurrence(text, "`", bt + 1);
      continue;
    }
    const s = dq;
    let ws = s;
    while (ws > from && isWord(text.charCodeAt(ws - 1))) ws--;
    const prefixed = ws < s && !isWord(at(text, ws - 1));
    const body = dqEnd(text, s + 1);
    if (prefixed && body >= 0) return { index: ws, length: body - ws };
    if (text.startsWith('"""', s)) {
      const t = nextOccurrence(text, '"""', s + 4);
      if (t >= 0) return { index: s, length: t + 3 - s };
    }
    if (body >= 0) return { index: s, length: body - s };
    dq = nextOccurrence(text, '"', s + 1);
  }
};

/**
 * The end of `[^'\r\n]*'` from `k`, or -1: the first `'` closes it (giving characters back puts
 * no `'` next). Memoized on the whole text.
 */
function charRestEnd(text: string, k: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "julia-char"), k + offset, (p) => {
    if (p >= root.length) return { done: -1 };
    const c = root.charCodeAt(p);
    if (c === SQ) return { done: p + 1 };
    return c === CR || c === LF ? { done: -1 } : p + 1;
  });
  return inFragment(e, offset, text.length);
}

/**
 * `(^|[^\w'])'(?:\\[^\r\n][^'\r\n]*|[^\\\r\n])'` (greedy, lookbehind): a `'` at the start or
 * after a character that is neither a word character nor a `'` (at `from` or later). After a
 * backslash, any character but CR and LF (a `'` too) and the rest of the line to the next `'`;
 * else one character that is no backslash, CR or LF (U+2028 and a `'` too) and a `'`.
 */
const char: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "'", from); q >= 0; q = nextOccurrence(text, "'", q + 1)) {
    if (q > 0) {
      if (q - 1 < from) continue;
      const p = text.charCodeAt(q - 1);
      if (p === SQ || isWord(p)) continue;
    }
    const c = at(text, q + 1);
    if (c < 0 || c === CR || c === LF) continue;
    if (c === BACKSLASH) {
      const d = at(text, q + 2);
      if (d < 0 || d === CR || d === LF) continue;
      const e = charRestEnd(text, q + 3);
      if (e >= 0) return { index: q, length: e - q };
    } else if (at(text, q + 2) === SQ) return { index: q, length: 3 };
  }
  return null;
};

// -------------------------------------------------------------------------------------- words

const keyword = words([
  "abstract",
  "baremodule",
  "begin",
  "bitstype",
  "break",
  "catch",
  "ccall",
  "const",
  "continue",
  "do",
  "else",
  "elseif",
  "end",
  "export",
  "finally",
  "for",
  "function",
  "global",
  "if",
  "immutable",
  "import",
  "importall",
  "in",
  "let",
  "local",
  "macro",
  "module",
  "print",
  "println",
  "quote",
  "return",
  "struct",
  "try",
  "type",
  "typealias",
  "using",
  "while",
]);

const boolean = words(["false", "true"]);

// ------------------------------------------------------------------------------------- number

/** `[\da-f]` with the `i` flag */
function isHex(c: number): boolean {
  if (isDigit(c)) return true;
  const l = c | 0x20;
  return l >= 0x61 && l <= 0x66;
}

/** `\d+(?:_\d+)*` at `i`: the end, or -1. */
function digitsEnd(text: string, i: number): number {
  if (!isDigit(at(text, i))) return -1;
  let e = i + 1;
  for (;;) {
    while (isDigit(at(text, e))) e++;
    if (at(text, e) === 0x5f && isDigit(at(text, e + 1))) e += 2;
    else return e;
  }
}

/** `[\da-f]+(?:_[\da-f]+)*` at `i` (`i` flag): the end, or -1. */
function hexEnd(text: string, i: number): number {
  if (!isHex(at(text, i))) return -1;
  let e = i + 1;
  for (;;) {
    while (isHex(at(text, e))) e++;
    if (at(text, e) === 0x5f && isHex(at(text, e + 1))) e += 2;
    else return e;
  }
}

/**
 * `(?:[\da-f]+(?:_[\da-f]+)*(?:\.(?:\d+(?:_\d+)*)?)?|\.\d+(?:_\d+)*)` at `p`: the end, or -1.
 * Every part after the first is optional and nothing after the pattern can fail, so each is
 * taken whole.
 */
function mainEnd(text: string, p: number): number {
  let e = hexEnd(text, p);
  if (e >= 0) {
    if (at(text, e) === DOT) {
      const d = digitsEnd(text, e + 1);
      e = d >= 0 ? d : e + 1;
    }
    return e;
  }
  return at(text, p) === DOT ? digitsEnd(text, p + 1) : -1;
}

/** `(?:[efp][+-]?\d+(?:_\d+)*)?j?` at `e` (`i` flag): the end. */
function tailEnd(text: string, e: number): number {
  const c = at(text, e) | 0x20;
  if (c === 0x65 || c === 0x66 || c === 0x70) {
    let k = e + 1;
    const sign = at(text, k);
    if (sign === 0x2b || sign === 0x2d) k++;
    const d = digitsEnd(text, k);
    if (d >= 0) e = d;
  }
  return (at(text, e) | 0x20) === 0x6a ? e + 1 : e;
}

/**
 * `(?:\b(?=\d)|\B(?=\.))(?:0[box])?(?:…)(?:[efp][+-]?\d+(?:_\d+)*)?j?` (`i` flag). A digit needs
 * no word character before it, as does a `.` (then followed by a digit). The prefix is tried
 * first; without a number after it, the regex gives it back (`0x` is then a hex run `0`, and `0b`
 * one of `0b`).
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (isWord(c)) {
      if (isDigit(c) && !isWord(at(text, s - 1))) {
        if (c === 0x30) {
          const x = at(text, s + 1) | 0x20;
          if (x === 0x62 || x === 0x6f || x === 0x78) {
            const m = mainEnd(text, s + 2);
            if (m >= 0) return { index: s, length: tailEnd(text, m) - s };
          }
        }
        return { index: s, length: tailEnd(text, mainEnd(text, s)) - s };
      }
      // no `\b` before a word character inside a word
      while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
    } else if (c === DOT && !isWord(at(text, s - 1))) {
      const d = digitsEnd(text, s + 1);
      if (d >= 0) return { index: s, length: tailEnd(text, d) - s };
    }
  }
  return null;
};

// ------------------------------------------------------------------- operator, punctuation, …

/** First characters of an operator: 1 for ASCII, looked up by code. */
const OPERATOR_START = new Uint8Array(128);
for (const ch of "&|-+*^%$\\/!=<>~'") OPERATOR_START[ch.charCodeAt(0)] = 1;

/**
 * `&&|\|\||[-+*^%÷⊻&$\\]=?|\/[\/=]?|!=?=?|\|[=>]?|<(?:<=?|[=:|])?|>(?:=|>>?=?)?|==?=?|[~≠≤≥'√∛]`
 * at `s` (an operator's first character): the length.
 */
function operatorLength(text: string, s: number, c: number): number {
  const n = at(text, s + 1);
  switch (c) {
    case 0x26: // &
      return n === 0x26 || n === EQ ? 2 : 1;
    case 0x7c: // |
      return n === 0x7c || n === EQ || n === 0x3e ? 2 : 1;
    case 0x2f: // /
      return n === 0x2f || n === EQ ? 2 : 1;
    case 0x21: // !
    case EQ:
      return n === EQ ? (at(text, s + 2) === EQ ? 3 : 2) : 1;
    case 0x3c: // <
      if (n === 0x3c) return at(text, s + 2) === EQ ? 3 : 2;
      return n === EQ || n === 0x3a || n === 0x7c ? 2 : 1;
    case 0x3e: {
      // >
      if (n === EQ) return 2;
      if (n !== 0x3e) return 1;
      let e = s + 2;
      if (at(text, e) === 0x3e) e++;
      if (at(text, e) === EQ) e++;
      return e - s;
    }
    case 0x7e: // ~
    case SQ:
    case 0x2260: // ≠
    case 0x2264: // ≤
    case 0x2265: // ≥
    case 0x221a: // √
    case 0x221b: // ∛
      return 1;
    default:
      // -+*^%$\ ÷ ⊻
      return n === EQ ? 2 : 1;
  }
}

/** Whether an operator starts with `c`. */
function isOperatorStart(c: number): boolean {
  if (c < 128) return OPERATOR_START[c] === 1;
  return (
    c === 0xf7 || // ÷
    c === 0x22bb || // ⊻
    c === 0x2260 ||
    c === 0x2264 ||
    c === 0x2265 ||
    c === 0x221a ||
    c === 0x221b
  );
}

const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (isOperatorStart(c)) return { index: s, length: operatorLength(text, s, c) };
  }
  return null;
};

const PUNCTUATION = new Uint8Array(128);
for (const ch of "{}[]();,.?:") PUNCTUATION[ch.charCodeAt(0)] = 1;

/** `::?|[{}[\]();,.?]` */
const punctuation: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c < 128 && PUNCTUATION[c] === 1)
      return { index: s, length: c === 0x3a && at(text, s + 1) === 0x3a ? 2 : 1 };
  }
  return null;
};

/**
 * `\b(?:(?:Inf|NaN)(?:16|32|64)?|im|pi)\b|[πℯ]`: at a word's start, `Inf`/`NaN` with the
 * suffix (then without: a `\b` between the name and a digit never holds), `im`, `pi`; any `π` or
 * `ℯ`.
 */
const constant: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c < 128 ? !isWord(c) : c !== 0x3c0 && c !== 0x212f) continue;
    if (c >= 128) return { index: s, length: 1 };
    // a word: only its start can be a `\b`
    let e = s + 1;
    while (e < n && isWord(text.charCodeAt(e))) e++;
    if (s === from ? !isWord(at(text, s - 1)) : true) {
      const len = e - s;
      if (c === 0x49 || c === 0x4e) {
        // Inf, NaN, with 16, 32 or 64
        if (
          (len === 3 || len === 5) &&
          (text.startsWith("Inf", s) || text.startsWith("NaN", s)) &&
          (len === 3 || isSuffix(text, s + 3))
        )
          return { index: s, length: len };
      } else if (len === 2 && (text.startsWith("im", s) || text.startsWith("pi", s)))
        return { index: s, length: 2 };
    }
    s = e - 1;
  }
  return null;
};

/** `16|32|64` at `i` */
function isSuffix(text: string, i: number): boolean {
  const a = text.charCodeAt(i);
  const b = text.charCodeAt(i + 1);
  return (a === 0x31 && b === 0x36) || (a === 0x33 && b === 0x32) || (a === 0x36 && b === 0x34);
}

export const julia: Grammar = {
  comment: { match: comment },
  regex: { match: regex, greedy: true },
  string: { match: string, greedy: true },
  char: { match: char, greedy: true },
  keyword: { match: keyword },
  boolean: { match: boolean },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: punctuation },
  constant: { match: constant },
};

export const definition: LanguageDefinition = { prism: "julia", grammar: julia };
