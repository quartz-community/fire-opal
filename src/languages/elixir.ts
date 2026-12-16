// Elixir as Obsidian has it: prism-elixir.js (no other component changes it, no hook). Token
// types in Obsidian's order. Strings and sigils hold interpolations (`#{…}`) whose inside is
// Elixir again.
import { at, isDigit, isLineTerminator, isWord, skipSpace, wordAt } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { afterStartOrAt, words } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const CR = 0x0d;
const LF = 0x0a;

/** `\w*` at `i`: the end. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/**
 * The next word start at `i` or later (a `\w` with no `\w` before it), or -1: where `\b\w`
 * holds. A position inside a word (only `from` can be one) moves past the word.
 */
function nextWordStart(text: string, i: number): number {
  const n = text.length;
  if (i > 0 && i < n && isWord(text.charCodeAt(i - 1))) i = wordEnd(text, i);
  while (i < n && !isWord(text.charCodeAt(i))) i++;
  return i < n ? i : -1;
}

// ---------------------------------------------------------------------------------- quoted bodies

/**
 * `(?:\\(?:\r\n|[\s\S])|(?!Q)[^\\\r\n])*Q` from `k`: the end after the closing quote, or -1.
 * Every item starts at a character that isn't the quote (an escaped quote is inside its
 * escape), so no backtracking finds an earlier quote: one pass. `\` then `\r\n` takes both (the
 * shorter choice leaves the `\n`, which nothing takes). Memoized per quote kind.
 */
function quotedEnd(text: string, k: number, q: number): number {
  const n = text.length;
  return memoized(memo(text, q === 0x22 ? "elixir-quoted-dq" : "elixir-quoted-sq"), k, (p) => {
    if (p >= n) return { done: -1 };
    const c = text.charCodeAt(p);
    if (c === q) return { done: p + 1 };
    if (c === BACKSLASH) {
      if (p + 1 >= n) return { done: -1 };
      return text.charCodeAt(p + 1) === CR && at(text, p + 2) === LF ? p + 3 : p + 2;
    }
    if (c === CR || c === LF) return { done: -1 };
    return p + 1;
  });
}

/** `("""|''')` at `i`: the triple, or undefined. */
function tripleAt(text: string, i: number): string | undefined {
  if (text.startsWith('"""', i)) return '"""';
  if (text.startsWith("'''", i)) return "'''";
  return undefined;
}

// -------------------------------------------------------------------------------------------- doc

/** The end of `@doc` or `@moduledoc` at `a` (the `@`), or -1. */
function docNameEnd(text: string, a: number): number {
  if (text.startsWith("doc", a + 1)) return a + 4;
  if (text.startsWith("moduledoc", a + 1)) return a + 10;
  return -1;
}

/**
 * The first `@` at `k` or later that a doc can start at in `root` (`@doc` or `@moduledoc`,
 * spaces, a quote), or -1. A doc in a fragment can only start at one of them. Where it is doesn't
 * depend on where the search started: memoized on the whole text, so that a long fragment cut
 * again and again (a rematch cascade) doesn't search its `@`s again each time.
 */
function nextDocStart(root: string, k: number): number {
  return memoized(memo(root, "elixir-doc-start"), k, (p) => {
    const a = nextOccurrence(root, "@", p);
    if (a < 0) return { done: -1 };
    const name = docNameEnd(root, a);
    if (name < 0) return a + 1;
    const e = skipSpace(root, name);
    const q = at(root, e);
    return e > name && (q === 0x22 || q === 0x27) ? { done: a } : a + 1;
  });
}

/**
 * `@(?:doc|moduledoc)\s+(?:("""|''')[\s\S]*?\1|("|')(?:\\(?:\r\n|[\s\S])|(?!\2)[^\\\r\n])*\2)`.
 * `\s+` takes all the spaces (giving one back leaves a space where a quote is needed). An
 * unclosed triple falls back to its first quote as a one-quote string (`""`). Searched in the
 * whole text the fragment is part of (`located`), with scans memoized there: a scan that ends
 * past the fragment's end fails in the fragment (it reaches the fragment's end unclosed, or a
 * `\` there with nothing after it).
 */
const doc: Matcher = (text, from) => {
  const [root, offset] = located(text);
  const end = offset + text.length;
  for (
    let a = nextDocStart(root, offset + from);
    a >= 0 && a < end;
    a = nextDocStart(root, a + 1)
  ) {
    const e = skipSpace(root, docNameEnd(root, a));
    if (e >= end) continue;
    const triple = e + 3 <= end ? tripleAt(root, e) : undefined;
    if (triple) {
      const close = nextOccurrence(root, triple, e + 3);
      if (close >= 0 && close + 3 <= end) return { index: a - offset, length: close + 3 - a };
    }
    const close = quotedEnd(root, e + 1, root.charCodeAt(e));
    if (close >= 0 && close <= end) return { index: a - offset, length: close - a };
  }
  return null;
};

/** `^@\w+` (no `m` flag: only at the text's start) */
const docAttribute: Matcher = (text, from) => {
  if (from !== 0 || at(text, 0) !== 0x40) return null;
  const e = wordEnd(text, 1);
  return e > 1 ? { index: 0, length: e } : null;
};

/** `['"][\s\S]+` */
const docString: Matcher = (text, from) => {
  for (let i = from; i < text.length - 1; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x22 || c === 0x27) return { index: i, length: text.length - i };
  }
  return null;
};

// ---------------------------------------------------------------------------------------- comment

/** `#.*` (greedy) */
const comment: Matcher = (text, from) => {
  const i = nextOccurrence(text, "#", from);
  return i < 0 ? null : { index: i, length: nextLineEnd(text, i + 1) - i };
};

// ----------------------------------------------------------------------------------------- sigils

/**
 * `(?:\\[\s\S]|(?!T)[^\\])+T` from `k` (`T` a triple quote): the end, or -1. The body stops at
 * the first triple at an item's start; at least one item.
 */
function tripleSigilEnd(text: string, k: number, triple: string): number {
  const n = text.length;
  const end = memoized(
    memo(text, triple === '"""' ? "elixir-sigil-tdq" : "elixir-sigil-tsq"),
    k,
    (p) => {
      if (text.startsWith(triple, p)) return { done: p + 3 };
      if (p >= n) return { done: -1 };
      if (text.charCodeAt(p) === BACKSLASH) return p + 1 < n ? p + 2 : { done: -1 };
      return p + 1;
    },
  );
  return end === k + 3 ? -1 : end;
}

const SIGIL_MEMOS: Record<string, string> = {
  '"': "elixir-sigil-dq",
  "'": "elixir-sigil-sq",
  "/": "elixir-sigil-slash",
  "|": "elixir-sigil-bar",
  ")": "elixir-sigil-paren",
  "]": "elixir-sigil-bracket",
  "}": "elixir-sigil-brace",
  ">": "elixir-sigil-angle",
};

/**
 * `(?:\\.|[^\\C\r\n])+C` from `k` (`C` the closing delimiter; `(?!\2)[^\\\r\n]` is the same):
 * the end, or -1. `\\.` doesn't take a line terminator (U+2028 and U+2029 included), the other
 * items only refuse CR and LF. At least one item.
 */
function sigilEnd(text: string, k: number, close: string): number {
  const n = text.length;
  const c0 = close.charCodeAt(0);
  const end = memoized(memo(text, SIGIL_MEMOS[close]!), k, (p) => {
    if (p >= n) return { done: -1 };
    const c = text.charCodeAt(p);
    if (c === c0) return { done: p + 1 };
    if (c === BACKSLASH)
      return p + 1 < n && !isLineTerminator(text.charCodeAt(p + 1)) ? p + 2 : { done: -1 };
    if (c === CR || c === LF) return { done: -1 };
    return p + 1;
  });
  return end === k + 1 ? -1 : end;
}

/**
 * `(?:\\.|#\{[^}]+\}|#(?!\{)|[^#\\}\r\n])+\}` from `k`: a string sigil's braces, which take
 * whole interpolations (up to the first `}`, at least one character in between; `#{}` or an
 * unclosed `#{` ends the body there, unclosed).
 */
function braceSigilEnd(text: string, k: number): number {
  const n = text.length;
  const end = memoized(memo(text, "elixir-sigil-brace-interpolation"), k, (p) => {
    if (p >= n) return { done: -1 };
    const c = text.charCodeAt(p);
    if (c === 0x7d) return { done: p + 1 };
    if (c === BACKSLASH)
      return p + 1 < n && !isLineTerminator(text.charCodeAt(p + 1)) ? p + 2 : { done: -1 };
    if (c === 0x23 && at(text, p + 1) === 0x7b) {
      const j = nextOccurrence(text, "}", p + 2);
      return j > p + 2 ? j + 1 : { done: -1 };
    }
    if (c === CR || c === LF) return { done: -1 };
    return p + 1;
  });
  return end === k + 1 ? -1 : end;
}

const CLOSERS: Record<string, string> = { "(": ")", "[": "]", "{": "}", "<": ">" };

/** A sigil's delimited body at `p` (the character after the letter): the end, or -1. */
function sigilBodyEnd(text: string, p: number, interpolatingBraces: boolean): number {
  const d = text[p];
  if (d === undefined) return -1;
  if (d === '"' || d === "'") {
    const triple = tripleAt(text, p);
    if (triple === d + d + d) {
      const end = tripleSigilEnd(text, p + 3, triple);
      if (end >= 0) return end;
    }
    return sigilEnd(text, p + 1, d);
  }
  if (d === "/" || d === "|") return sigilEnd(text, p + 1, d);
  const close = CLOSERS[d];
  if (close === undefined) return -1;
  if (close === "}" && interpolatingBraces) return braceSigilEnd(text, p + 1);
  return sigilEnd(text, p + 1, close);
}

/**
 * `~[letters](?:…)` then the modifiers (`all`: `[mods]*`, otherwise `[mods]?`), greedy. The `~`
 * is looked up.
 */
function sigil(letters: string, mods: string, all: boolean, interpolatingBraces: boolean): Matcher {
  return (text, from) => {
    for (let t = nextOccurrence(text, "~", from); t >= 0; t = nextOccurrence(text, "~", t + 1)) {
      const l = text[t + 1];
      if (l === undefined || !letters.includes(l)) continue;
      let end = sigilBodyEnd(text, t + 2, interpolatingBraces);
      if (end < 0) continue;
      if (all) while (end < text.length && mods.includes(text[end]!)) end++;
      else if (end < text.length && mods.includes(text[end]!)) end++;
      return { index: t, length: end - t };
    }
    return null;
  };
}

/** `~[rR](…)[uismxfr]*` */
const regex = sigil("rR", "uismxfr", true, false);
/** `~[cCsSwW](…)[csa]?` */
const stringSigil = sigil("cCsSwW", "csa", false, true);

// ---------------------------------------------------------------------------------------- strings

/**
 * `("""|''')[\s\S]*?\1` (greedy): the first triple that has the same triple after it. A triple
 * without one means no later triple of its kind has one either.
 */
const tripleString: Matcher = (text, from) => {
  let d = nextOccurrence(text, '"""', from);
  let s = nextOccurrence(text, "'''", from);
  while (d >= 0 || s >= 0) {
    const dq = d >= 0 && (s < 0 || d < s);
    const i = dq ? d : s;
    const triple = dq ? '"""' : "'''";
    const close = nextOccurrence(text, triple, i + 3);
    if (close >= 0) return { index: i, length: close + 3 - i };
    if (dq) d = -1;
    else s = -1;
  }
  return null;
};

/** `("|')(?:\\(?:\r\n|[\s\S])|(?!\1)[^\\\r\n])*\1` (greedy): quotes in order, the first that closes. */
const quotedString: Matcher = (text, from) => {
  let d = nextOccurrence(text, '"', from);
  let s = nextOccurrence(text, "'", from);
  while (d >= 0 || s >= 0) {
    const dq = d >= 0 && (s < 0 || d < s);
    const i = dq ? d : s;
    const end = quotedEnd(text, i + 1, dq ? 0x22 : 0x27);
    if (end >= 0) return { index: i, length: end - i };
    if (dq) d = nextOccurrence(text, '"', i + 1);
    else s = nextOccurrence(text, "'", i + 1);
  }
  return null;
};

/** `#\{[^}]+\}`: the first `#{` with at least one character before the next `}`. */
const interpolation: Matcher = (text, from) => {
  for (let i = nextOccurrence(text, "#{", from); i >= 0; i = nextOccurrence(text, "#{", i + 1)) {
    const j = nextOccurrence(text, "}", i + 2);
    if (j < 0) return null;
    if (j > i + 2) return { index: i, length: j + 1 - i };
  }
  return null;
};

/** `^#\{|\}$` (no `m` flag: the text's start and end) */
const interpolationDelimiter: Matcher = (text, from) => {
  if (from === 0 && text.startsWith("#{")) return { index: 0, length: 2 };
  const last = text.length - 1;
  return last >= from && text.charCodeAt(last) === 0x7d ? { index: last, length: 1 } : null;
};

// ------------------------------------------------------------------------------------------ names

/** `(^|[^:]):\w+` (lookbehind) */
const atom = afterStartOrAt(
  ":",
  (c) => c !== 0x3a,
  (text, q) => {
    const e = wordEnd(text, q + 1);
    return e > q + 1 ? e : -1;
  },
);

const isUpper = (c: number) => c >= 0x41 && c <= 0x5a;

/** `\b[A-Z]\w*\b`: a word that starts with a capital (`\w*` takes the word, `\b` holds there). */
const module: Matcher = (text, from) => {
  for (let s = nextWordStart(text, from); s >= 0; s = nextWordStart(text, s)) {
    const e = wordEnd(text, s + 1);
    if (isUpper(text.charCodeAt(s))) return { index: s, length: e - s };
    s = e;
  }
  return null;
};

/**
 * `\b\w+\??:(?!:)`: a whole word (a shorter one leaves a word character where `?` or `:` is
 * needed), an optional `?`, then `:` not before another.
 */
const attrName: Matcher = (text, from) => {
  for (let s = nextWordStart(text, from); s >= 0; s = nextWordStart(text, s)) {
    let e = wordEnd(text, s + 1);
    if (at(text, e) === 0x3f) e++;
    if (at(text, e) === 0x3a && at(text, e + 1) !== 0x3a) return { index: s, length: e + 1 - s };
    s = e;
  }
  return null;
};

/** `(^|[^&])&\d+` (lookbehind) */
const argument = afterStartOrAt(
  "&",
  (c) => c !== 0x26,
  (text, q) => {
    let e = q + 1;
    while (e < text.length && isDigit(text.charCodeAt(e))) e++;
    return e > q + 1 ? e : -1;
  },
);

/** `@\w+` */
const attribute: Matcher = (text, from) => {
  for (let a = text.indexOf("@", from); a >= 0; a = text.indexOf("@", a + 1)) {
    const e = wordEnd(text, a + 1);
    if (e > a + 1) return { index: a, length: e - a };
  }
  return null;
};

/** `(?=\s*(?:\.\s*)?\()|(?=\/\d)` at `j` */
function callFollows(text: string, j: number): boolean {
  if (at(text, j) === 0x2f && isDigit(at(text, j + 1))) return true;
  let k = skipSpace(text, j);
  if (at(text, k) === 0x2e) k = skipSpace(text, k + 1);
  return at(text, k) === 0x28;
}

/**
 * `\b[_a-zA-Z]\w*[?!]?(?:(?=\s*(?:\.\s*)?\()|(?=\/\d))`: a whole word (a shorter one leaves a
 * word character where the lookahead needs a space, `.`, `(` or `/`), then `?`/`!` if the
 * lookahead holds after it (without it, the lookahead would see the `?`).
 */
const fn: Matcher = (text, from) => {
  for (let s = nextWordStart(text, from); s >= 0; s = nextWordStart(text, s)) {
    const e = wordEnd(text, s + 1);
    if (!isDigit(text.charCodeAt(s))) {
      const c = at(text, e);
      if ((c === 0x3f || c === 0x21) && callFollows(text, e + 1))
        return { index: s, length: e + 1 - s };
      if (callFollows(text, e)) return { index: s, length: e - s };
    }
    s = e;
  }
  return null;
};

// ---------------------------------------------------------------------------------------- numbers

/** `[a-f\d_]` (i flag) */
const isHexDigit = (c: number) =>
  isDigit(c) || c === 0x5f || ((c | 0x20) >= 0x61 && (c | 0x20) <= 0x66);
/** `[\d_]` */
const isDigitOr_ = (c: number) => isDigit(c) || c === 0x5f;
/** `e` (i flag) */
const isE = (c: number) => (c | 0x20) === 0x65;

function runEnd(text: string, k: number, pred: (c: number) => boolean): number {
  while (k < text.length && pred(text.charCodeAt(k))) k++;
  return k;
}

/**
 * `e[+-]?[\d_]+` at `p`: the end, or -1. Its digits are taken whole (a shorter run leaves a
 * digit, a word character, before the closing `\b`); a sign without digits fails (without the
 * sign, the digits would start at it).
 */
function exponentEnd(text: string, p: number): number {
  if (!isE(at(text, p))) return -1;
  let q = p + 1;
  const s = at(text, q);
  if (s === 0x2b || s === 0x2d) q++;
  const d = runEnd(text, q, isDigitOr_);
  return d > q ? d : -1;
}

/** Whether `\b` holds after a word character at `p`. */
const endsWord = (text: string, p: number) => !isWord(at(text, p));

/**
 * `(?:\.[\d_]+)?(?:e[+-]?[\d_]+)?\b` after an integer part that ends at `p`: the end, or -1.
 * Each optional part present first, then without; the fraction's digits are taken whole.
 */
function numberTail(text: string, p: number): number {
  if (at(text, p) === 0x2e) {
    const f = runEnd(text, p + 1, isDigitOr_);
    if (f > p + 1) {
      const x = exponentEnd(text, f);
      if (x >= 0 && endsWord(text, x)) return x;
      if (endsWord(text, f)) return f;
    }
  }
  const x = exponentEnd(text, p);
  if (x >= 0 && endsWord(text, x)) return x;
  return endsWord(text, p) ? p : -1;
}

/**
 * `\b(?:0[box][a-f\d_]+|\d[\d_]*)(?:\.[\d_]+)?(?:e[+-]?[\d_]+)?\b` (i flag) at the word start
 * `s`: the end, or -1. Giving digits back never helps: a shorter integer part leaves a word
 * character where `.` or `\b` is needed, and an `e` given back by the hex digits can only start
 * an exponent whose digits end inside the hex run (before a hex letter) or where the run ended
 * (before a word character, or the whole run would have matched). After `0[box]` fails, `\d[\d_]*`
 * takes the `0` and fails before the letter.
 */
function numberAt(text: string, s: number): number {
  if (at(text, s) === 0x30) {
    const x = at(text, s + 1) | 0x20;
    if (x === 0x62 || x === 0x6f || x === 0x78) {
      const b = runEnd(text, s + 2, isHexDigit);
      return b > s + 2 ? numberTail(text, b) : -1;
    }
  }
  return numberTail(text, runEnd(text, s + 1, isDigitOr_));
}

const number: Matcher = (text, from) => {
  for (let s = nextWordStart(text, from); s >= 0; s = nextWordStart(text, s)) {
    if (isDigit(text.charCodeAt(s))) {
      const e = numberAt(text, s);
      if (e >= 0) return { index: s, length: e - s };
    }
    s = wordEnd(text, s + 1);
  }
  return null;
};

// -------------------------------------------------------------------------------------- operators

const KEYWORDS = [
  "after",
  "alias",
  "and",
  "case",
  "catch",
  "cond",
  "defcallback",
  "defdelegate",
  "defexception",
  "defimpl",
  "defmacro",
  "defmodule",
  "defn",
  "defnp",
  "defp",
  "defprotocol",
  "defstruct",
  "def",
  "do",
  "else",
  "end",
  "fn",
  "for",
  "if",
  "import",
  "not",
  "or",
  "quote",
  "raise",
  "require",
  "rescue",
  "try",
  "unless",
  "unquote",
  "use",
  "when",
];

/**
 * `\bin\b|&&?|\|[|>]?|\\\\|::|\.\.\.?|\+\+?|-[->]?|<[-=>]|>=|!==?|\B!|=(?:==?|[>~])?|[*\/^]`
 * at `s`: the length, or 0.
 */
function operatorLength(text: string, s: number): number {
  const n = at(text, s + 1);
  switch (text.charCodeAt(s)) {
    case 0x69: // i
      return wordAt(text, s, "in") ? 2 : 0;
    case 0x26: // &
      return n === 0x26 ? 2 : 1;
    case 0x7c: // |
      return n === 0x7c || n === 0x3e ? 2 : 1;
    case 0x5c: // \
      return n === 0x5c ? 2 : 0;
    case 0x3a: // :
      return n === 0x3a ? 2 : 0;
    case 0x2e: // .
      return n === 0x2e ? (at(text, s + 2) === 0x2e ? 3 : 2) : 0;
    case 0x2b: // +
      return n === 0x2b ? 2 : 1;
    case 0x2d: // -
      return n === 0x2d || n === 0x3e ? 2 : 1;
    case 0x3c: // <
      return n === 0x2d || n === 0x3d || n === 0x3e ? 2 : 0;
    case 0x3e: // >
      return n === 0x3d ? 2 : 0;
    case 0x21: // !
      if (n === 0x3d) return at(text, s + 2) === 0x3d ? 3 : 2;
      // `\B!`: no word character before it
      return isWord(at(text, s - 1)) ? 0 : 1;
    case 0x3d: // =
      if (n === 0x3d) return at(text, s + 2) === 0x3d ? 3 : 2;
      return n === 0x3e || n === 0x7e ? 2 : 1;
    case 0x2a: // *
    case 0x2f: // /
    case 0x5e: // ^
      return 1;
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

/** `([^C])C(?!C)` (lookbehind): a `C` not next to another. */
function single(ch: string): Matcher {
  const c = ch.charCodeAt(0);
  return (text, from) => {
    for (let q = text.indexOf(ch, from + 1); q >= 0; q = text.indexOf(ch, q + 1)) {
      if (text.charCodeAt(q - 1) !== c && at(text, q + 1) !== c) return { index: q, length: 1 };
    }
    return null;
  };
}

/** `<<|>>|[.,%\[\]{}()]` */
const punctuation: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    switch (text.charCodeAt(s)) {
      case 0x3c: // <
      case 0x3e: // >
        if (at(text, s + 1) === text.charCodeAt(s)) return { index: s, length: 2 };
        break;
      case 0x2e:
      case 0x2c:
      case 0x25:
      case 0x5b:
      case 0x5d:
      case 0x7b:
      case 0x7d:
      case 0x28:
      case 0x29:
        return { index: s, length: 1 };
    }
  }
  return null;
};

export const elixirMatchers = {
  doc,
  docAttribute,
  docString,
  comment,
  regex,
  stringSigil,
  tripleString,
  quotedString,
  interpolation,
  interpolationDelimiter,
  atom,
  module,
  attrName,
  argument,
  attribute,
  fn,
  number,
  operator,
  operatorLt: single("<"),
  operatorGt: single(">"),
  punctuation,
};

const m = elixirMatchers;

/** An interpolation's expression: Elixir again (set below, once `elixir` exists). */
const interpolationInside: Grammar = {
  delimiter: { match: m.interpolationDelimiter, alias: "punctuation" },
};

const stringInside: Grammar = {
  interpolation: { match: m.interpolation, inside: interpolationInside },
};

export const elixir: Grammar = {
  doc: {
    match: m.doc,
    inside: {
      attribute: { match: m.docAttribute },
      string: { match: m.docString },
    },
  },
  comment: { match: m.comment, greedy: true },
  regex: { match: m.regex, greedy: true },
  string: [
    { match: m.stringSigil, greedy: true, inside: stringInside },
    { match: m.tripleString, greedy: true, inside: stringInside },
    { match: m.quotedString, greedy: true, inside: stringInside },
  ],
  atom: { match: m.atom, alias: "symbol" },
  module: { match: m.module, alias: "class-name" },
  "attr-name": { match: m.attrName },
  argument: { match: m.argument, alias: "variable" },
  attribute: { match: m.attribute, alias: "variable" },
  function: { match: m.fn },
  number: { match: m.number },
  keyword: { match: words(KEYWORDS) },
  boolean: { match: words(["false", "nil", "true"]) },
  operator: [{ match: m.operator }, { match: m.operatorLt }, { match: m.operatorGt }],
  punctuation: { match: m.punctuation },
};

interpolationInside.rest = elixir;

export const definition: LanguageDefinition = { prism: "elixir", grammar: elixir };
