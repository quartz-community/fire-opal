// Nim as Obsidian has it: prism-nim.js. Token types in Obsidian's order.
import {
  at,
  isBoundary,
  isDigit,
  isLineStart,
  isLineTerminator,
  isSpace,
  isWord,
} from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import type { LanguageDefinition } from "./definition";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";

const QUOTE = 0x22;

/** `\\w` for ASCII. */
const WORD = new Uint8Array(128);
for (let c = 0; c < 128; c++) WORD[c] = isWord(c) ? 1 : 0;
const BACKSLASH = 0x5c;

/** `[0-9a-fA-F]` */
function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);
}

/** `\\x[89a-fA-F][0-9a-fA-F]` at `i` (4 characters). */
function isEscapeAt(text: string, i: number): boolean {
  if (at(text, i) !== BACKSLASH || at(text, i + 1) !== 0x78) return false;
  const h = at(text, i + 2);
  return (
    (h === 0x38 || h === 0x39 || (h >= 0x61 && h <= 0x66) || (h >= 0x41 && h <= 0x46)) &&
    isHex(at(text, i + 3))
  );
}

/**
 * Whether a unit of `(?:\w|\\x[89a-fA-F][0-9a-fA-F])+` starts at `i`. The units' end from any
 * position of a run of them is the same (an escape's last three characters are word
 * characters): the first position that starts no unit.
 */
function isUnit(text: string, i: number): boolean {
  const c = at(text, i);
  return c >= 0 && (isWord(c) || (c === BACKSLASH && isEscapeAt(text, i)));
}

/** The end of the units that start at `i` (`i` itself when none does). */
function unitsEnd(text: string, i: number): number {
  for (;;) {
    const c = at(text, i);
    if (c >= 0 && isWord(c)) i++;
    else if (c === BACKSLASH && isEscapeAt(text, i)) i += 4;
    else return i;
  }
}

/** `#.*` */
const comment: Matcher = (text, from) => {
  const s = nextOccurrence(text, "#", from);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 1) - s };
};

/**
 * `"""[\s\S]*?"""(?!")` at the quote `q`: the first `"""` whose next character is no quote,
 * which is the last three quotes of the first run of three or more.
 */
function tripleEnd(text: string, q: number): number {
  if (at(text, q + 1) !== QUOTE || at(text, q + 2) !== QUOTE) return -1;
  const t = nextOccurrence(text, '"""', q + 3);
  if (t < 0) return -1;
  // the end of the run of quotes from t (memoized: `"` repeated has one run)
  return memoized(memo(text, "nim-quote-run"), t + 3, (k) =>
    at(text, k) === QUOTE ? k + 1 : { done: k },
  );
}

/**
 * `"(?:\\[\s\S]|""|[^"\\])*"` at the quote `q`: the end, or -1. The loop takes doubled quotes;
 * without a closing quote, the regex gives the last doubled quote back and closes on its first
 * half.
 */
function quotedEnd(text: string, q: number): number {
  // Where the scan from a position ends doesn't depend on where it started: long scans are
  // remembered (from the 65th step on): a closing quote's end, or, without one, the last
  // doubled quote found (stored as -(position + 2); one before the position it is read at
  // isn't on that reader's way, and it keeps its own).
  const handle = memo(text, "nim-quoted");
  let m: Map<number, number> | undefined;
  let path: number[] | undefined;
  let k = q + 1;
  let steps = 0;
  let close = -1;
  let lastDoubled = -1;
  for (;;) {
    if (++steps > 64) {
      if (steps === 65) m = handle();
      if (m) {
        const v = m.get(k);
        if (v !== undefined) {
          if (v >= 0) close = v;
          else if (-v - 2 >= k) lastDoubled = -v - 2;
          break;
        }
        (path ??= []).push(k);
      }
    }
    if (k >= text.length) break;
    const c = text.charCodeAt(k);
    if (c === BACKSLASH) {
      if (k + 1 >= text.length) break;
      k += 2;
    } else if (c === QUOTE) {
      if (at(text, k + 1) === QUOTE) {
        lastDoubled = k;
        k += 2;
      } else {
        close = k + 1;
        break;
      }
    } else k++;
  }
  if (m && path) {
    const v = close >= 0 ? close : -(lastDoubled + 2);
    for (const p of path) m.set(p, v);
  }
  return close >= 0 ? close : lastDoubled >= 0 ? lastDoubled + 1 : -1;
}

/**
 * `(?:\b(?!\d)(?:\w|\\x[89a-fA-F][0-9a-fA-F])+)?(?:"""[\s\S]*?"""(?!")|"(?:\\[\s\S]|""|[^"\\])*")`:
 * a string, with a name before it (a generalized raw string literal). The name runs up to the
 * quote (its units can't give back: a shorter name is followed by a unit, not a quote), so a
 * match's string starts at the first quote from `from` that opens one, and its start is the
 * first position of the units before that quote with `\b` and no digit there, or the quote.
 */
const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    let end = tripleEnd(text, q);
    if (end < 0) end = quotedEnd(text, q);
    if (end < 0) continue;
    // the units before the quote (each position from r on starts units that end at q)
    let r = q;
    while (r > from && isUnit(text, r - 1)) r--;
    for (let s = r; s < q; s++) {
      if (isBoundary(text, s) && !isDigit(text.charCodeAt(s))) return { index: s, length: end - s };
    }
    return { index: q, length: end - q };
  }
  return null;
};

/** `'(?:\\(?:\d+|x[\da-fA-F]{0,2}|.)|[^'])'` at the apostrophe `s`: the end, or -1. */
function charEnd(text: string, s: number): number {
  const APOS = 0x27;
  const c = at(text, s + 1);
  if (c < 0) return -1;
  if (c === BACKSLASH) {
    const d = at(text, s + 2);
    // \d+
    if (isDigit(d)) {
      let k = s + 3;
      while (isDigit(at(text, k))) k++;
      if (at(text, k) === APOS) return k + 1;
    }
    // x[\da-fA-F]{0,2}
    if (d === 0x78) {
      let k = s + 3;
      if (isHex(at(text, k))) k++;
      if (isHex(at(text, k))) k++;
      if (at(text, k) === APOS) return k + 1;
    }
    // .
    if (d >= 0 && !isLineTerminator(d) && at(text, s + 3) === APOS) return s + 4;
    // [^'] (the backslash itself)
    return at(text, s + 2) === APOS ? s + 3 : -1;
  }
  if (c === APOS) return -1;
  return at(text, s + 2) === APOS ? s + 3 : -1;
}

const char: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "'", from); s >= 0; s = nextOccurrence(text, "'", s + 1)) {
    const end = charEnd(text, s);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/** `` `[^`\r\n]+` `` at the backtick `b`: the end, or -1. */
function backtickEnd(text: string, b: number): number {
  const c = nextOccurrence(text, "`", b + 1);
  if (c <= b + 1) return -1;
  const n = nextOccurrence(text, "\n", b + 1);
  if (n >= 0 && n < c) return -1;
  const r = nextOccurrence(text, "\r", b + 1);
  if (r >= 0 && r < c) return -1;
  return c + 1;
}

/** `` `[^`\r\n]+` `` */
const identifier: Matcher = (text, from) => {
  for (let b = nextOccurrence(text, "`", from); b >= 0; b = nextOccurrence(text, "`", b + 1)) {
    const end = backtickEnd(text, b);
    if (end >= 0) return { index: b, length: end - b };
  }
  return null;
};

/** `(?=\s*\()` at `i`, the last answer kept (many names can share a `]` before long spaces). */
let lookText = "";
let lookAt = -1;
let lookResult = false;
function parenFollows(text: string, i: number): boolean {
  if (text === lookText && i === lookAt) return lookResult;
  let k = i;
  while (k < text.length && isSpace(text.charCodeAt(k))) k++;
  lookText = text;
  lookAt = i;
  lookResult = at(text, k) === 0x28;
  return lookResult;
}

/** `(?:\[[^\]]+\])?` at `i`: the end of the brackets, or -1 without them. */
function bracketsEnd(text: string, i: number): number {
  if (at(text, i) !== 0x5b) return -1;
  const c = nextOccurrence(text, "]", i + 1);
  return c > i + 1 ? c + 1 : -1;
}

/** `\*?(?:\[[^\]]+\])?(?=\s*\()` after a function's name at `n`: the end, or -1. */
function functionTail(text: string, n: number): number {
  if (at(text, n) === 0x2a) {
    const b = bracketsEnd(text, n + 1);
    if (b >= 0 && parenFollows(text, b)) return b;
    return parenFollows(text, n + 1) ? n + 1 : -1;
  }
  const b = bracketsEnd(text, n);
  if (b >= 0 && parenFollows(text, b)) return b;
  return parenFollows(text, n) ? n : -1;
}

/**
 * `(?:(?!\d)(?:\w|\\x[89a-fA-F][0-9a-fA-F])+|`[^`\r\n]+`)\*?(?:\[[^\]]+\])?(?=\s*\()`. A name's
 * units can't give back (the one after a shorter name is no `*`, `[`, space or `(`), so every
 * position of a run of units shares the run's end and what follows it: a run is tried once.
 */
const fn: Matcher = (text, from) => {
  const n = text.length;
  for (let k = from; k < n;) {
    const c = text.charCodeAt(k);
    if (c === 0x60) {
      const e = backtickEnd(text, k);
      if (e >= 0) {
        const t = functionTail(text, e);
        if (t >= 0) return { index: k, length: t - k };
      }
      k++;
      continue;
    }
    if (!(c < 128 && WORD[c]) && !(c === BACKSLASH && isEscapeAt(text, k))) {
      k++;
      continue;
    }
    const e = unitsEnd(text, k);
    const t = functionTail(text, e);
    if (t >= 0) {
      for (let p = k; p < e; p++)
        if (!isDigit(text.charCodeAt(p))) return { index: p, length: t - p };
    }
    k = e;
  }
  return null;
};

/** `\*$` */
const starAtEnd: Matcher = (text, from) => {
  const last = text.length - 1;
  return last >= from && text.charCodeAt(last) === 0x2a ? { index: last, length: 1 } : null;
};

/** `[\d_]*` at `i`: the end. */
function digitsEnd(text: string, i: number): number {
  for (;;) {
    const c = at(text, i);
    if (isDigit(c) || c === 0x5f) i++;
    else return i;
  }
}

/** A number at `s` (a digit with `\b` before it): the end. */
function numberEnd(text: string, s: number): number {
  let e = -1;
  if (text.charCodeAt(s) === 0x30 && "xXoObB".includes(text[s + 1] ?? "")) {
    let k = s + 2;
    for (;;) {
      const c = at(text, k);
      if (isHex(c) || c === 0x5f) k++;
      else break;
    }
    if (k > s + 2) e = k;
  }
  if (e < 0) {
    e = digitsEnd(text, s + 1);
    if (at(text, e) === 0x2e && at(text, e + 1) !== 0x2e) e = digitsEnd(text, e + 1);
    const x = at(text, e);
    if (x === 0x65 || x === 0x45) {
      let k = e + 1;
      const sign = at(text, k);
      if (sign === 0x2b || sign === 0x2d) k++;
      if (isDigit(at(text, k))) e = digitsEnd(text, k + 1);
    }
  }
  // (?:'?[iuf]\d*)?
  let k = e;
  if (at(text, k) === 0x27) k++;
  const t = at(text, k);
  if (t === 0x69 || t === 0x75 || t === 0x66) {
    k++;
    while (isDigit(at(text, k))) k++;
    e = k;
  }
  return e;
}

/** `\b(?:0[xXoObB][\da-fA-F_]+|\d[\d_]*(?:(?!\.\.)\.[\d_]*)?(?:[eE][+-]?\d[\d_]*)?)(?:'?[iuf]\d*)?` */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    if (isDigit(c) && (i === 0 || !isWord(text.charCodeAt(i - 1))))
      return { index: i, length: numberEnd(text, i) - i };
    // past the word: no boundary inside it
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

const keyword = words([
  "addr",
  "as",
  "asm",
  "atomic",
  "bind",
  "block",
  "break",
  "case",
  "cast",
  "concept",
  "const",
  "continue",
  "converter",
  "defer",
  "discard",
  "distinct",
  "do",
  "elif",
  "else",
  "end",
  "enum",
  "except",
  "export",
  "finally",
  "for",
  "from",
  "func",
  "generic",
  "if",
  "import",
  "include",
  "interface",
  "iterator",
  "let",
  "macro",
  "method",
  "mixin",
  "nil",
  "object",
  "out",
  "proc",
  "ptr",
  "raise",
  "ref",
  "return",
  "static",
  "template",
  "try",
  "tuple",
  "type",
  "using",
  "var",
  "when",
  "while",
  "with",
  "without",
  "yield",
]);

const OPERATOR_WORDS = [
  "and",
  "div",
  "in",
  "is",
  "isnot",
  "mod",
  "not",
  "notin",
  "of",
  "or",
  "shl",
  "shr",
  "xor",
];

/** `[=+\-*\/<>@$~&%|!?^:\\]` */
const OPERATOR_CHARS = new Uint8Array(128);
for (const ch of "=+-*/<>@$~&%|!?^:\\") OPERATOR_CHARS[ch.charCodeAt(0)] = 1;

const isOpen = (c: number) => c === 0x28 || c === 0x7b || c === 0x5b;
const isClose = (c: number) => c === 0x29 || c === 0x7d || c === 0x5d;

/**
 * `(?:(?:[=+\-*\/<>@$~&%|!?^:\\]|\.\.|\.(?![)}\]]))+|\b(?:and|…|xor)\b)` at `c`: the end, or -1
 * (the loop takes all it can: nothing follows it).
 */
function operatorCoreEnd(text: string, c: number): number {
  let k = c;
  for (;;) {
    const x = at(text, k);
    if (x >= 0 && x < 128 && OPERATOR_CHARS[x]) {
      k++;
      continue;
    }
    if (x === 0x2e) {
      const y = at(text, k + 1);
      if (y === 0x2e) {
        k += 2;
        continue;
      }
      if (!isClose(y)) {
        k++;
        continue;
      }
    }
    break;
  }
  if (k > c) return k;
  if (!isBoundary(text, c)) return -1;
  for (const w of OPERATOR_WORDS) {
    if (text.startsWith(w, c) && isBoundary(text, c + w.length)) return c + w.length;
  }
  return -1;
}

/**
 * `(^|[({\[](?=\.\.)|(?![({\[]\.).)` + the operator (m flag): at a line's start, or after a
 * character that is no line terminator and no `(`, `{` or `[` before a single `.`.
 */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p <= n; p++) {
    if (isLineStart(text, p)) {
      const e = operatorCoreEnd(text, p);
      if (e >= 0) return { index: p, length: e - p };
    }
    if (p >= n) break;
    const c = text.charCodeAt(p);
    if (isLineTerminator(c)) continue;
    if (isOpen(c) && at(text, p + 1) === 0x2e && at(text, p + 2) !== 0x2e) continue;
    const e = operatorCoreEnd(text, p + 1);
    if (e >= 0) return { index: p + 1, length: e - p - 1 };
  }
  return null;
};

/** `[({\[]\.|\.[)}\]]|[`(){}\[\],:]` */
const PUNCTUATION = new Uint8Array(128);
for (const ch of "`(){}[],:") PUNCTUATION[ch.charCodeAt(0)] = 1;
const punctuation: Matcher = (text, from) => {
  for (let p = from; p < text.length; p++) {
    const c = text.charCodeAt(p);
    if (isOpen(c) && at(text, p + 1) === 0x2e) return { index: p, length: 2 };
    if (c === 0x2e && isClose(at(text, p + 1))) return { index: p, length: 2 };
    if (c < 128 && PUNCTUATION[c]) return { index: p, length: 1 };
  }
  return null;
};

export const nim: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true },
  char: { match: char, greedy: true },
  function: {
    match: fn,
    greedy: true,
    inside: { operator: { match: starAtEnd } },
  },
  identifier: {
    match: identifier,
    greedy: true,
    inside: { punctuation: { match: oneOf("`") } },
  },
  number: { match: number },
  keyword: { match: keyword },
  operator: { match: operator },
  punctuation: { match: punctuation },
};

export const definition: LanguageDefinition = { prism: "nim", grammar: nim };
