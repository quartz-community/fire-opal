// F# as Obsidian has it: prism-fsharp.js (clike extended), then prism-xml-doc.js, which inserts
// `doc-comment` (`///` lines with markup's tags inside) before `comment`. Token types in
// Obsidian's order (`npx tsx scripts/dump-grammar.ts fsharp 3`). `comment[1]`, `boolean`,
// `function` and `punctuation` are clike's matchers; `annotation-content` is F# itself.
import {
  at,
  isBoundary,
  isDigit,
  isLineTerminator,
  isSpace,
  isWord,
  skipSpace,
} from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { literal } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import { clikeMatchers as clike } from "./clike";
import type { LanguageDefinition } from "./definition";
import { markup } from "./markup";

const BACKSLASH = 0x5c;
const QUOTE = 0x22;

/** Whether `text[i]` is `c` (a one-character string). */
function is(text: string, i: number, c: string): boolean {
  return i < text.length && text.charCodeAt(i) === c.charCodeAt(0);
}

/** `\d+` (or any run of `ok`) at `i`: its end. */
function runEnd(text: string, i: number, ok: (c: number) => boolean): number {
  while (i < text.length && ok(text.charCodeAt(i))) i++;
  return i;
}

/** `[\da-fA-F]` */
function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
}

/** `[.\w]` */
const isNameChar = (c: number) => c === 0x2e || isWord(c);

// --------------------------------------------------------------------------------- doc comments

/** `\/\/\/.*` (greedy) */
const docComment: Matcher = (text, from) => {
  const q = nextOccurrence(text, "///", from);
  return q < 0 ? null : { index: q, length: nextLineEnd(text, q + 3) - q };
};

// ------------------------------------------------------------------------------------- comments

/**
 * `(^|[^\\])\(\*(?!\))[\s\S]*?\*\)` (greedy): a block comment, closed. From one `(*` to the
 * next; the lookbehind character must be at `from` or later. Without a `*)` after a `(*`, no
 * later `(*` has one either.
 */
const blockComment: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "(*", from); q >= 0; q = nextOccurrence(text, "(*", q + 1)) {
    if (q > 0 && (q - 1 < from || text.charCodeAt(q - 1) === BACKSLASH)) continue;
    if (is(text, q + 2, ")")) continue;
    const close = nextOccurrence(text, "*)", q + 2);
    if (close < 0) return null;
    return { index: q, length: close + 2 - q };
  }
  return null;
};

// ---------------------------------------------------------------------------------- annotations

/**
 * `\[<.+?>\]` (greedy): the first `>]` after at least one character, on the same line. Without
 * a `>]` after a `[<`, no later `[<` has one either.
 */
const annotation: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "[<", from); q >= 0; q = nextOccurrence(text, "[<", q + 1)) {
    const close = nextOccurrence(text, ">]", q + 3);
    if (close < 0) return null;
    if (close < nextLineEnd(text, q + 2)) return { index: q, length: close + 2 - q };
  }
  return null;
};

/** `^\[<|>\]$` */
const annotationPunctuation: Matcher = (text, from) => {
  if (from === 0 && text.startsWith("[<")) return { index: 0, length: 2 };
  const e = text.length - 2;
  return e >= from && text.endsWith(">]") ? { index: e, length: 2 } : null;
};

/** `^\w+$|(^|;\s*)[A-Z]\w*(?=\()` */
const annotationClassName: Matcher = (text, from) => {
  const n = text.length;
  /** `[A-Z]\w*(?=\()` at `i`: the end, or -1. */
  const callee = (i: number) => {
    const c = at(text, i);
    if (c < 0x41 || c > 0x5a) return -1;
    const e = runEnd(text, i + 1, isWord);
    return is(text, e, "(") ? e : -1;
  };
  for (let s = from; s < n; s++) {
    if (s === 0) {
      if (n > 0 && runEnd(text, 0, isWord) === n) return { index: 0, length: n };
      const e = callee(0);
      if (e >= 0) return { index: 0, length: e };
    }
    if (text.charCodeAt(s) === 0x3b) {
      const q = skipSpace(text, s + 1);
      const e = callee(q);
      if (e >= 0) return { index: q, length: e - q };
    }
  }
  return null;
};

/** `[\s\S]+` */
const everything: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

// ---------------------------------------------------------------------------------------- chars

/** `'B?` at `i` (a closing quote): the end, or -1. */
function closeQuote(text: string, i: number): number {
  if (!is(text, i, "'")) return -1;
  return is(text, i + 1, "B") ? i + 2 : i + 1;
}

/** `[\da-fA-F]{k}` at `i` */
function hexes(text: string, i: number, k: number): boolean {
  for (let j = 0; j < k; j++) if (!isHex(at(text, i + j))) return false;
  return true;
}

/**
 * `'(?:[^\\']|\\(?:.|\d{3}|x[a-fA-F\d]{2}|u[a-fA-F\d]{4}|U[a-fA-F\d]{8}))'B?` at `q`: the end,
 * or -1. After a backslash, `.` is tried first; the longer escapes when no quote follows it.
 */
function charEnd(text: string, q: number): number {
  const c = at(text, q + 1);
  if (c < 0 || c === 0x27) return -1;
  if (c !== BACKSLASH) return closeQuote(text, q + 2);
  const e = at(text, q + 2);
  if (e < 0) return -1;
  if (!isLineTerminator(e)) {
    const end = closeQuote(text, q + 3);
    if (end >= 0) return end;
  }
  if (isDigit(e) && isDigit(at(text, q + 3)) && isDigit(at(text, q + 4)))
    return closeQuote(text, q + 5);
  if (e === 0x78 && hexes(text, q + 3, 2)) return closeQuote(text, q + 5);
  if (e === 0x75 && hexes(text, q + 3, 4)) return closeQuote(text, q + 7);
  if (e === 0x55 && hexes(text, q + 3, 8)) return closeQuote(text, q + 11);
  return -1;
}

/** The char pattern (greedy): the first `'` that starts a char. */
const char: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "'", from); q >= 0; q = nextOccurrence(text, "'", q + 1)) {
    const end = charEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

// -------------------------------------------------------------------------------------- strings

/** `B?` at `i`: the end. */
const optionalB = (text: string, i: number) => (is(text, i, "B") ? i + 1 : i);

/**
 * `"(?:\\[\s\S]|[^\\"])*"` from the body at `k`: the end after the closing quote, or -1. A
 * backslash takes any next character; unclosed, giving back can't end at a quote.
 */
function plainBodyEnd(text: string, k: number): number {
  // a step: the characters up to the next quote or backslash, then that one (every position a
  // step starts at is an iteration's start)
  const n = text.length;
  return memoized(memo(text, "fsharp-string"), k, (j) => {
    let c = -1;
    while (j < n && (c = text.charCodeAt(j)) !== QUOTE && c !== BACKSLASH) j++;
    if (j >= n) return { done: -1 };
    if (c === BACKSLASH) return j + 1 >= n ? { done: -1 } : j + 2;
    return { done: j + 1 };
  });
}

/**
 * `(?:""|[^"])*"` from the body at `k` (an iteration's start): the end after the first quote not
 * followed by another, or -1 when the pairs run to the end of the text.
 */
function verbatimBodyEnd(text: string, k: number): number {
  return memoized(memo(text, "fsharp-verbatim"), k, (j) => {
    const p = nextOccurrence(text, '"', j);
    if (p < 0) return { done: -1 };
    return is(text, p + 1, '"') ? p + 2 : { done: p + 1 };
  });
}

/** The last `"` in the text (looked up once per long text). */
function lastQuote(text: string): number {
  const m = memo(text, "fsharp-last-quote")();
  const known = m?.get(0);
  if (known !== undefined) return known;
  const last = text.lastIndexOf('"');
  m?.set(0, last);
  return last;
}

/**
 * `@"(?:""|[^"])*"` at `a` (the `@`): the end, or -1. When the pairs run to the end of the text,
 * the loop gives back its last `""` pair and the closing quote is that pair's first: the end is
 * the text's last quote (the pair's second), if it is in the body.
 */
function verbatimEnd(text: string, a: number): number {
  const end = verbatimBodyEnd(text, a + 2);
  if (end >= 0) return end;
  const last = lastQuote(text);
  return last >= a + 3 ? last : -1;
}

/**
 * `(?:"""[\s\S]*?"""|@"(?:""|[^"])*"|"(?:\\[\s\S]|[^\\"])*")B?` (greedy): from one `"` to the
 * next; an `@` right before it (at `from` or later) starts a verbatim string first.
 */
const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    if (q - 1 >= from && text.charCodeAt(q - 1) === 0x40) {
      const end = verbatimEnd(text, q - 1);
      if (end >= 0) return { index: q - 1, length: optionalB(text, end) - q + 1 };
    }
    if (is(text, q + 1, '"') && is(text, q + 2, '"')) {
      const close = nextOccurrence(text, '"""', q + 3);
      if (close >= 0) return { index: q, length: optionalB(text, close + 3) - q };
    }
    const end = plainBodyEnd(text, q + 1);
    if (end >= 0) return { index: q, length: optionalB(text, end) - q };
  }
  return null;
};

// ---------------------------------------------------------------------------------- class names

const CLASS_KEYWORDS = ["exception", "inherit", "interface", "new", "of", "type"];

/**
 * The end of `[.\w]+\b(?:\s*(?:->|\*)\s*[.\w]+\b)*(?!\s*[:.])` at `p`, or -1, as the regex's
 * backtracking finds it. A name ends at its run's end (when that is after a word character) or,
 * giving back, inside the run: before a `.` (where the lookahead fails) or after one, before a
 * word character (where it holds, and no `->`/`*` can follow). The last of those is the
 * fallback when the run's end doesn't lead to a match. From the run's end, `->` or `*` and a
 * further name are tried first, then the lookahead. Iterative: chains can be long.
 */
function classNameEnd(text: string, p: number): number {
  // the chain's names: [start, run end] pairs, in order
  const chain: number[] = [];
  for (;;) {
    const e = runEnd(text, p, isNameChar);
    if (e === p) break;
    chain.push(p, e);
    // only a run that ends after a word character goes on
    if (!isWord(text.charCodeAt(e - 1))) break;
    const o = skipSpace(text, e);
    let next: number;
    if (is(text, o, "-") && is(text, o + 1, ">")) next = o + 2;
    else if (is(text, o, "*")) next = o + 1;
    else break;
    p = skipSpace(text, next);
  }
  // from the last name back: the result of what follows each name's run end
  let r = -1;
  for (let k = chain.length - 2; k >= 0; k -= 2) {
    const s = chain[k]!;
    const e = chain[k + 1]!;
    if (isWord(text.charCodeAt(e - 1))) {
      if (r < 0) {
        const c = at(text, skipSpace(text, e));
        if (c !== 0x3a && c !== 0x2e) r = e;
      }
      if (r >= 0) continue;
    }
    // giving back: the last `.` followed by a word character inside the run
    r = -1;
    for (let j = e - 1; j > s; j--) {
      if (text.charCodeAt(j - 1) === 0x2e && isWord(text.charCodeAt(j))) {
        r = j;
        break;
      }
    }
  }
  return r;
}

/**
 * `(\b(?:exception|inherit|interface|new|of|type)\s+|\w\s*:\s*|\s:\??>\s*)` + the name chain
 * ({@link classNameEnd}). At each start, the three prefixes in order; each has one way to reach
 * a name (a shorter `\s*` leaves a space where the name has to start).
 */
const className: Matcher = (text, from) => {
  const n = text.length;
  const tryAt = (p: number): Match | null => {
    const e = classNameEnd(text, p);
    return e >= 0 ? { index: p, length: e - p } : null;
  };
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (isWord(c)) {
      // a keyword at a word start
      if (s === 0 || !isWord(text.charCodeAt(s - 1))) {
        for (const kw of CLASS_KEYWORDS) {
          if (!text.startsWith(kw, s)) continue;
          const k = s + kw.length;
          if (isSpace(at(text, k))) {
            const m = tryAt(skipSpace(text, k));
            if (m) return m;
          }
          break;
        }
      }
      // a word character, a colon
      const q = skipSpace(text, s + 1);
      if (is(text, q, ":")) {
        const m = tryAt(skipSpace(text, q + 1));
        if (m) return m;
      }
    } else if (isSpace(c) && is(text, s + 1, ":")) {
      let k = s + 2;
      if (is(text, k, "?") && is(text, k + 1, ">")) k += 2;
      else if (is(text, k, ">")) k += 1;
      else continue;
      const m = tryAt(skipSpace(text, k));
      if (m) return m;
    }
  }
  return null;
};

// -------------------------------------------------------------------------------- preprocessor

/** `(^[\t ]*)#.*` (m flag): from line start to line start. */
const preprocessor: Matcher = (text, from) => {
  const n = text.length;
  let ls = from;
  if (ls > 0 && !isLineTerminator(text.charCodeAt(ls - 1))) ls = nextLineEnd(text, ls) + 1;
  for (; ls <= n; ls = nextLineEnd(text, ls) + 1) {
    let i = ls;
    while (i < n && (text.charCodeAt(i) === 0x20 || text.charCodeAt(i) === 0x09)) i++;
    if (is(text, i, "#")) return { index: i, length: nextLineEnd(text, i + 1) - i };
    if (ls >= n) break;
  }
  return null;
};

const DIRECTIVES = ["else", "endif", "if", "light", "line", "nowarn"];

/** `(^#)\b(?:else|endif|if|light|line|nowarn)\b` */
const directive: Matcher = (text, from) => {
  if (from !== 0 || !is(text, 0, "#") || !isWord(at(text, 1))) return null;
  for (const d of DIRECTIVES)
    if (text.startsWith(d, 1) && isBoundary(text, 1 + d.length))
      return { index: 1, length: d.length };
  return null;
};

// ------------------------------------------------------------------------------------- keywords

const BANG_KEYWORDS = new Set(["let", "return", "use", "yield"]);

const KEYWORDS = new Set(
  (
    "abstract and as asr assert atomic base begin break checked class component const constraint " +
    "constructor continue default delegate do done downcast downto eager elif else end event " +
    "exception extern external false finally fixed for fun function functor global if in " +
    "include inherit inline interface internal land lazy lor lsl lsr lxor match member method " +
    "mixin mod module mutable namespace new not null object of open or override parallel " +
    "private process protected public pure rec sealed select sig static struct tailcall then " +
    "to trait true try type upcast val virtual void volatile when while with"
  ).split(" "),
);

/** Lowercase ASCII: every keyword is. */
const isLower = (c: number) => c >= 0x61 && c <= 0x7a;

/**
 * `\b(?:let|return|use|yield)(?:!\B|\b)|\b(?:abstract|…|with)\b`: a whole word (the `\b`s), and
 * for the first four a `!` after it when no word character follows the `!`.
 */
const keyword: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const start = s === 0 || !isWord(text.charCodeAt(s - 1));
    let e = s + 1;
    let lower = isLower(c);
    for (; e < n; e++) {
      const d = text.charCodeAt(e);
      if (!isWord(d)) break;
      if (!isLower(d)) lower = false;
    }
    if (start && lower && e - s >= 2 && e - s <= 11) {
      const w = text.slice(s, e);
      if (BANG_KEYWORDS.has(w)) {
        const bang = is(text, e, "!") && !isWord(at(text, e + 1));
        return { index: s, length: e - s + (bang ? 1 : 0) };
      }
      if (KEYWORDS.has(w)) return { index: s, length: e - s };
    }
    s = e - 1;
  }
  return null;
};

// -------------------------------------------------------------------------------------- numbers

/** The word start `s` of a run that begins with a digit, for `\b\d…` patterns: each in turn. */
function digitWordStarts(text: string, from: number, end: (s: number) => number): Match | null {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (isDigit(c) && (s === 0 || !isWord(text.charCodeAt(s - 1)))) {
      const e = end(s);
      if (e >= 0) return { index: s, length: e - s };
    }
    // past the word: no `\b` inside it
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
}

/** `\b0x[\da-fA-F]+(?:LF|lf|un)?\b` */
const hexNumber: Matcher = (text, from) =>
  digitWordStarts(text, from, (s) => {
    if (!is(text, s, "0") || !is(text, s + 1, "x") || !isHex(at(text, s + 2))) return -1;
    const h = runEnd(text, s + 3, isHex);
    if (text.startsWith("LF", h) || text.startsWith("lf", h) || text.startsWith("un", h))
      if (!isWord(at(text, h + 2))) return h + 2;
    return isWord(at(text, h)) ? -1 : h;
  });

/** `\b0b[01]+(?:uy|y)?\b` */
const binaryNumber: Matcher = (text, from) =>
  digitWordStarts(text, from, (s) => {
    const isBit = (c: number) => c === 0x30 || c === 0x31;
    if (!is(text, s, "0") || !is(text, s + 1, "b") || !isBit(at(text, s + 2))) return -1;
    const b = runEnd(text, s + 3, isBit);
    if (text.startsWith("uy", b) && !isWord(at(text, b + 2))) return b + 2;
    if (is(text, b, "y") && !isWord(at(text, b + 1))) return b + 1;
    return isWord(at(text, b)) ? -1 : b;
  });

/** `(?:[fm]|e[+-]?\d+)?\b` (i flag) at `k`: the end, or -1. */
function decimalSuffixEnd(text: string, k: number): number {
  const c = at(text, k) | 0x20;
  if ((c === 0x66 || c === 0x6d) && isBoundary(text, k + 1)) return k + 1;
  if (c === 0x65) {
    const sign = is(text, k + 1, "+") || is(text, k + 1, "-") ? 1 : 0;
    if (isDigit(at(text, k + 1 + sign))) {
      const e = runEnd(text, k + 2 + sign, isDigit);
      if (!isWord(at(text, e))) return e;
    }
  }
  return isBoundary(text, k) ? k : -1;
}

/**
 * `(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:[fm]|e[+-]?\d+)?\b` (i flag). After `\d+.`, the fraction's
 * digits are given back to none, where `\b` holds between the `.` and a digit (`1.5x` is `1.`);
 * then the `.` itself.
 */
const decimalNumber: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (isWord(c)) {
      const start = s;
      while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
      if (!isDigit(c) || (start > 0 && isWord(text.charCodeAt(start - 1)))) continue;
      const d = runEnd(text, start + 1, isDigit);
      if (is(text, d, ".")) {
        const f = runEnd(text, d + 1, isDigit);
        const e = decimalSuffixEnd(text, f);
        if (e >= 0) return { index: start, length: e - start };
        if (f > d + 1) return { index: start, length: d + 1 - start };
      }
      const e = decimalSuffixEnd(text, d);
      if (e >= 0) return { index: start, length: e - start };
      continue;
    }
    if (c === 0x2e && isDigit(at(text, s + 1)) && !isWord(at(text, s - 1))) {
      const e = decimalSuffixEnd(text, runEnd(text, s + 2, isDigit));
      if (e >= 0) return { index: s, length: e - s };
    }
  }
  return null;
};

/** `\b\d+(?:[IlLsy]|UL|u[lsy]?)?\b` */
const integerNumber: Matcher = (text, from) =>
  digitWordStarts(text, from, (s) => {
    const d = runEnd(text, s + 1, isDigit);
    const c = at(text, d);
    if (
      (c === 0x49 || c === 0x6c || c === 0x4c || c === 0x73 || c === 0x79) &&
      !isWord(at(text, d + 1))
    )
      return d + 1;
    if (text.startsWith("UL", d) && !isWord(at(text, d + 2))) return d + 2;
    if (c === 0x75) {
      const x = at(text, d + 1);
      if ((x === 0x6c || x === 0x73 || x === 0x79) && !isWord(at(text, d + 2))) return d + 2;
      if (!isWord(x)) return d + 1;
    }
    return isWord(c) ? -1 : d;
  });

// ----------------------------------------------------------------------------------- operators

/**
 * `([<>~&^])\1\1|([*.:<>&])\2|<-|->|[!=:]=|<?\|{1,3}>?|\??(?:<=|>=|<>|[-+*\/%=<>])\??|[!?^&]|
 * ~[+~-]|:>|:\?>?` at `i`: the length, or 0. The alternatives in order.
 */
function operatorLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const c1 = at(text, i + 1);
  // ([<>~&^])\1\1
  if (
    (c === 0x3c || c === 0x3e || c === 0x7e || c === 0x26 || c === 0x5e) &&
    c1 === c &&
    at(text, i + 2) === c
  )
    return 3;
  // ([*.:<>&])\2
  if (
    (c === 0x2a || c === 0x2e || c === 0x3a || c === 0x3c || c === 0x3e || c === 0x26) &&
    c1 === c
  )
    return 2;
  // <- ->
  if (c === 0x3c && c1 === 0x2d) return 2;
  if (c === 0x2d && c1 === 0x3e) return 2;
  // [!=:]=
  if ((c === 0x21 || c === 0x3d || c === 0x3a) && c1 === 0x3d) return 2;
  // <?\|{1,3}>?
  {
    let k = i + (c === 0x3c && c1 === 0x7c ? 1 : 0);
    if (is(text, k, "|")) {
      let pipes = 0;
      while (pipes < 3 && is(text, k, "|")) {
        k++;
        pipes++;
      }
      if (is(text, k, ">")) k++;
      return k - i;
    }
  }
  // \??(?:<=|>=|<>|[-+*/%=<>])\??
  {
    const k = c === 0x3f ? i + 1 : i;
    const d = at(text, k);
    const d1 = at(text, k + 1);
    let len = 0;
    if ((d === 0x3c || d === 0x3e) && d1 === 0x3d) len = 2;
    else if (d === 0x3c && d1 === 0x3e) len = 2;
    else if (
      d === 0x2d ||
      d === 0x2b ||
      d === 0x2a ||
      d === 0x2f ||
      d === 0x25 ||
      d === 0x3d ||
      d === 0x3c ||
      d === 0x3e
    )
      len = 1;
    if (len > 0) return k + len + (is(text, k + len, "?") ? 1 : 0) - i;
  }
  // [!?^&]
  if (c === 0x21 || c === 0x3f || c === 0x5e || c === 0x26) return 1;
  // ~[+~-]
  if (c === 0x7e && (c1 === 0x2b || c1 === 0x7e || c1 === 0x2d)) return 2;
  // :> :\?>?
  if (c === 0x3a) {
    if (c1 === 0x3e) return 2;
    if (c1 === 0x3f) return is(text, i + 2, ">") ? 3 : 2;
  }
  return 0;
}

const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const length = operatorLength(text, i);
    if (length > 0) return { index: i, length };
  }
  return null;
};

// ------------------------------------------------------------------------ computation expressions

/** `\b[_a-z]\w*(?=\s*\{)` (i flag): a whole word that starts with a letter or `_`, then `{`. */
const computationExpression: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const start = s === 0 || !isWord(text.charCodeAt(s - 1));
    const e = runEnd(text, s + 1, isWord);
    if (start && !isDigit(c) && is(text, skipSpace(text, e), "{"))
      return { index: s, length: e - s };
    s = e - 1;
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

/** F#'s matchers (for tests and languages built on it). */
export const fsharpMatchers = {
  docComment,
  blockComment,
  annotation,
  annotationPunctuation,
  annotationClassName,
  char,
  string,
  className,
  preprocessor,
  directive,
  keyword,
  hexNumber,
  binaryNumber,
  decimalNumber,
  integerNumber,
  operator,
  computationExpression,
};

export const fsharp: Grammar = {};

Object.assign(fsharp, {
  "doc-comment": {
    match: docComment,
    greedy: true,
    alias: "comment",
    inside: { tag: markup.tag as Pattern },
  },
  comment: [
    { match: blockComment, greedy: true },
    { match: clike.lineComment, greedy: true },
  ],
  annotation: {
    match: annotation,
    greedy: true,
    inside: {
      punctuation: { match: annotationPunctuation },
      "class-name": { match: annotationClassName },
      "annotation-content": { match: everything, inside: fsharp },
    },
  },
  char: { match: char, greedy: true },
  string: { match: string, greedy: true },
  "class-name": {
    match: className,
    inside: { operator: { match: arrowOrStar }, punctuation: { match: literal(".") } },
  },
  preprocessor: {
    match: preprocessor,
    alias: "property",
    inside: { directive: { match: directive, alias: "keyword" } },
  },
  keyword: { match: keyword },
  boolean: { match: clike.boolean },
  function: { match: clike.function },
  number: [
    { match: hexNumber },
    { match: binaryNumber },
    { match: decimalNumber },
    { match: integerNumber },
  ],
  operator: { match: operator },
  "computation-expression": { match: computationExpression, alias: "keyword" },
  punctuation: { match: clike.punctuation },
} satisfies Grammar);

/** `->|\*` */
function arrowOrStar(text: string, from: number): Match | null {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x2a) return { index: i, length: 1 };
    if (c === 0x2d && is(text, i + 1, ">")) return { index: i, length: 2 };
  }
  return null;
}

export const definition: LanguageDefinition = { prism: "fsharp", grammar: fsharp };
