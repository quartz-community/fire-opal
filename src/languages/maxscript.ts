// MAXScript as Obsidian has it: prism-maxscript.js. Token types in Obsidian's order.
import {
  at,
  isBoundary,
  isDigit,
  isLineStart,
  isLineTerminator,
  isSpace,
  isWord,
} from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { words } from "../core/match";
import { memo, memoized, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** prism-maxscript.js's `keywords` (matched with the `i` flag). */
const KEYWORDS = new Set([
  "about",
  "and",
  "animate",
  "as",
  "at",
  "attributes",
  "by",
  "case",
  "catch",
  "collect",
  "continue",
  "coordsys",
  "do",
  "else",
  "exit",
  "fn",
  "for",
  "from",
  "function",
  "global",
  "if",
  "in",
  "local",
  "macroscript",
  "mapped",
  "max",
  "not",
  "of",
  "off",
  "on",
  "or",
  "parameters",
  "persistent",
  "plugin",
  "rcmenu",
  "return",
  "rollout",
  "set",
  "struct",
  "then",
  "throw",
  "to",
  "tool",
  "try",
  "undo",
  "utility",
  "when",
  "where",
  "while",
  "with",
]);

/** The keywords a function call may follow (`function-call`'s lookbehind, `i` flag). */
const STATEMENT_KEYWORDS = new Set([
  "and",
  "by",
  "case",
  "catch",
  "collect",
  "do",
  "else",
  "if",
  "in",
  "not",
  "or",
  "return",
  "then",
  "to",
  "try",
  "where",
  "while",
  "with",
]);

const COLORS = new Set([
  "black",
  "blue",
  "brown",
  "gray",
  "green",
  "orange",
  "red",
  "white",
  "yellow",
]);

/** `[a-z_]` (`i` flag without `u`: ASCII letters only) */
const isNameStart = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;

/** The end of the `\w*` at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the `\d*` at `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the `[ \t]*` at `i`. */
function blanksEnd(text: string, i: number): number {
  for (;;) {
    const c = at(text, i);
    if (c !== 0x20 && c !== 0x09) return i;
    i++;
  }
}

/** Whether the word run `text[i..e)` (ASCII word characters) is in `set`, ignoring case. */
function inSet(text: string, i: number, e: number, set: Set<string>): boolean {
  return set.has(text.slice(i, e).toLowerCase());
}

/** `\b(?:…)\b` with the `i` flag: the first whole word in `set` (any case). */
function wordsI(set: Set<string>): Matcher {
  let min = Infinity;
  let max = 0;
  for (const w of set) {
    min = Math.min(min, w.length);
    max = Math.max(max, w.length);
  }
  return (text, from) => {
    for (let i = from; i < text.length; i++) {
      if (!isWord(text.charCodeAt(i))) continue;
      const e = wordEnd(text, i + 1);
      const n = e - i;
      if (isBoundary(text, i) && n >= min && n <= max && inSet(text, i, e, set))
        return { index: i, length: n };
      i = e;
    }
    return null;
  };
}

/** `\/\*[\s\S]*?(?:\*\/|$)|--.*`: a block comment (to its `*\/` or the end) or a line comment. */
const comment: Matcher = (text, from) => {
  const block = nextOccurrence(text, "/*", from);
  const line = nextOccurrence(text, "--", from);
  if (block >= 0 && (line < 0 || block < line)) {
    const close = nextBlockClose(text, block + 2);
    return { index: block, length: (close < 0 ? text.length : close + 2) - block };
  }
  if (line < 0) return null;
  return { index: line, length: nextLineEnd(text, line + 2) - line };
};

/** The end of `"(?:[^"\\]|\\[\s\S])*"` whose body starts at `k`, or -1 (memoized). */
function quotedEnd(text: string, k: number): number {
  return memoized(memo(text, "maxscript-string"), k, (j) => {
    if (j >= text.length) return { done: -1 };
    const c = text.charCodeAt(j);
    if (c === 0x22) return { done: j + 1 };
    if (c === 0x5c) return j + 1 < text.length ? j + 2 : { done: -1 };
    return j + 1;
  });
}

/** `"`, `\` and `@`: what the character before a string may not be. */
const notBeforeString = (c: number) => c === 0x22 || c === 0x5c || c === 0x40;

/** `(^|[^"\\@])(?:"(?:[^"\\]|\\[\s\S])*"|@"[^"]*")` */
const string: Matcher = (text, from) => {
  // a core at `p` needs its lookbehind at `from` or later: `p - 1 >= from`, or `^` (p = 0)
  const allowed = (p: number) =>
    p === 0 ? from === 0 : p - 1 >= from && !notBeforeString(text.charCodeAt(p - 1));
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    // `@"` at q - 1 comes first (leftmost)
    if (q >= 1 && text.charCodeAt(q - 1) === 0x40 && allowed(q - 1)) {
      const close = nextOccurrence(text, '"', q + 1);
      if (close >= 0) return { index: q - 1, length: close + 2 - q };
    }
    if (allowed(q)) {
      const end = quotedEnd(text, q + 1);
      if (end >= 0) return { index: q, length: end - q };
    }
  }
  return null;
};

/** `[\w/\\.*?]` */
const isPathChar = (c: number) =>
  isWord(c) || c === 0x2f || c === 0x5c || c === 0x2e || c === 0x2a || c === 0x3f;

/** `\$(?:[\w/\\.*?]|'[^']*')*` */
const path: Matcher = (text, from) => {
  const s = nextOccurrence(text, "$", from);
  if (s < 0) return null;
  const end = memoized(memo(text, "maxscript-path"), s + 1, (k) => {
    const c = at(text, k);
    if (c >= 0 && isPathChar(c)) return k + 1;
    if (c === 0x27) {
      const close = nextOccurrence(text, "'", k + 1);
      if (close >= 0) return close + 1;
    }
    return { done: k };
  });
  return { index: s, length: end - s };
};

/** `[;=<>+\-*\/^({\[]` */
const isCallOperator = (c: number) =>
  c === 0x3b ||
  c === 0x3d ||
  c === 0x3c ||
  c === 0x3e ||
  c === 0x2b ||
  c === 0x2d ||
  c === 0x2a ||
  c === 0x2f ||
  c === 0x5e ||
  c === 0x28 ||
  c === 0x7b ||
  c === 0x5b;

/** `[({'"$@#?]` */
const isCallArgument = (c: number) =>
  c === 0x28 ||
  c === 0x7b ||
  c === 0x27 ||
  c === 0x22 ||
  c === 0x24 ||
  c === 0x40 ||
  c === 0x23 ||
  c === 0x3f;

/**
 * `function-call` after its lookbehind's head (`^`, an operator or a statement keyword), whose
 * `[ \t]*` starts at `i`: the name's match, or null. The name is a whole word (`\w*\b`, and a
 * word character can't precede it) that is no keyword; the lookahead's `[ \t]*` giving back
 * leaves a blank, which nothing after it accepts.
 */
function callAt(text: string, i: number): Match | null {
  const p = blanksEnd(text, i);
  if (!isNameStart(at(text, p))) return null;
  const e = wordEnd(text, p + 1);
  if (inSet(text, p, e, KEYWORDS)) return null;
  const k = blanksEnd(text, e);
  const c = at(text, k);
  if (c < 0) return null;
  let ok: boolean;
  if (isNameStart(c)) {
    // `(?!\bKEYWORDS\b)[a-z_]`: a letter here follows a blank (the name's word ended), so `\b` holds
    ok = !inSet(text, k, wordEnd(text, k + 1), KEYWORDS);
  } else if (isDigit(c) || isCallArgument(c)) ok = true;
  else if (c === 0x2d) {
    // `-\.?\d`
    const n = at(text, k + 1);
    ok = isDigit(n) || (n === 0x2e && isDigit(at(text, k + 2)));
  } else ok = false;
  return ok ? { index: p, length: e - p } : null;
}

/** prism-maxscript.js's `function-call` (`im` flags). */
const functionCall: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (isLineStart(text, s)) {
      const m = callAt(text, s);
      if (m) return m;
    }
    const c = text.charCodeAt(s);
    if (isCallOperator(c)) {
      const m = callAt(text, s + 1);
      if (m) return m;
      continue;
    }
    if (!isWord(c)) continue;
    // a word: only its start can be a `\b` (and the rest of it starts nothing)
    const e = wordEnd(text, s + 1);
    if (isBoundary(text, s) && inSet(text, s, e, STATEMENT_KEYWORDS)) {
      const m = callAt(text, e);
      if (m) return m;
    }
    s = e - 1;
  }
  return null;
};

/** `(\b(?:fn|function)\s+)\w+\b` (`i` flag) */
const functionDefinition: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    const e = wordEnd(text, s + 1);
    const n = e - s;
    if ((n === 2 || n === 8) && isBoundary(text, s)) {
      const w = text.slice(s, e).toLowerCase();
      if (w === "fn" || w === "function") {
        let k = e;
        while (k < text.length && isSpace(text.charCodeAt(k))) k++;
        if (k > e) {
          const end = wordEnd(text, k);
          if (end > k) return { index: k, length: end - k };
        }
      }
    }
    s = e - 1;
  }
  return null;
};

/** `\b[a-z_]\w*(?=:)` (`i` flag): a whole word (giving back leaves a word character before `:`). */
const argument: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const e = wordEnd(text, s + 1);
    if (isNameStart(c) && isBoundary(text, s) && at(text, e) === 0x3a)
      return { index: s, length: e - s };
    s = e - 1;
  }
  return null;
};

/** `[^\w.]`: what the character before a time or a number must be. */
const startsNumber = (text: string, from: number, p: number) =>
  p === 0
    ? from === 0
    : p - 1 >= from && !isWord(text.charCodeAt(p - 1)) && text.charCodeAt(p - 1) !== 0x2e;

/** `(?![\w.:])` at `i` */
const endsNumber = (text: string, i: number) => {
  const c = at(text, i);
  return c < 0 || !(isWord(c) || c === 0x2e || c === 0x3a);
};

/**
 * `\d+(?:\.\d*)?|\.\d+` at `p`: its end, or -1. Only the longest can be followed by what comes
 * after it (a suffix letter, or the end of the number): a shorter one leaves a digit or a `.`.
 */
function mantissaEnd(text: string, p: number): number {
  const c = at(text, p);
  if (isDigit(c)) {
    const d = digitsEnd(text, p + 1);
    return at(text, d) === 0x2e ? digitsEnd(text, d + 1) : d;
  }
  if (c === 0x2e && isDigit(at(text, p + 1))) return digitsEnd(text, p + 2);
  return -1;
}

const isExponentLetter = (c: number) => c === 0x65 || c === 0x45 || c === 0x64 || c === 0x44;
const isSign = (c: number) => c === 0x2b || c === 0x2d;

/** `[eEdD][+-]\d+` at `x`: its end, or -1. */
function exponentEnd(text: string, x: number): number {
  if (isExponentLetter(at(text, x)) && isSign(at(text, x + 1)) && isDigit(at(text, x + 2)))
    return digitsEnd(text, x + 3);
  return -1;
}

/** `[msft]` */
const isTimeUnit = (c: number) => c === 0x6d || c === 0x73 || c === 0x66 || c === 0x74;
/** `[LP]` */
const isLP = (c: number) => c === 0x4c || c === 0x50;

/** One `(?:MANTISSA)(?:[eEdD][+-]\d+|[LP])?[msft]` at `p`: its end, or -1. */
function timeUnitEnd(text: string, p: number): number {
  const x = mantissaEnd(text, p);
  if (x < 0) return -1;
  const y = exponentEnd(text, x);
  if (y >= 0) return isTimeUnit(at(text, y)) ? y + 1 : -1;
  if (isLP(at(text, x))) return isTimeUnit(at(text, x + 1)) ? x + 2 : -1;
  return isTimeUnit(at(text, x)) ? x + 1 : -1;
}

/** `(?:UNIT)+|\d+:\d+(?:\.\d*)?` then `(?![\w.:])` at `p`: the end, or -1. */
function timeEnd(text: string, p: number): number {
  let q = timeUnitEnd(text, p);
  if (q >= 0) {
    // the units' loop: fewer units leave a digit or a `.` (the next unit's start) at the end
    for (let r = timeUnitEnd(text, q); r >= 0; r = timeUnitEnd(text, q)) q = r;
    if (endsNumber(text, q)) return q;
  }
  if (!isDigit(at(text, p))) return -1;
  const d = digitsEnd(text, p + 1);
  if (at(text, d) !== 0x3a || !isDigit(at(text, d + 1))) return -1;
  let y = digitsEnd(text, d + 2);
  if (at(text, y) === 0x2e) y = digitsEnd(text, y + 1);
  return endsNumber(text, y) ? y : -1;
}

const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

/** `(?:MANTISSA)(?:[eEdD][+-]\d+|[LP])?|0x[a-fA-F0-9]+` then `(?![\w.:])` at `p`: the end, or -1. */
function numberEnd(text: string, p: number): number {
  const x = mantissaEnd(text, p);
  if (x >= 0) {
    // the exponent, else `[LP]`, else nothing: each fallback leaves a word character next
    const y = exponentEnd(text, x);
    const end = y >= 0 ? y : isLP(at(text, x)) ? x + 1 : x;
    if (endsNumber(text, end)) return end;
  }
  if (at(text, p) === 0x30 && at(text, p + 1) === 0x78 && isHex(at(text, p + 2))) {
    let e = p + 3;
    while (isHex(at(text, e))) e++;
    if (endsNumber(text, e)) return e;
  }
  return -1;
}

/** `(^|[^\w.])` + `core` at the core's start: digits and `.` only. */
function afterNonWord(core: (text: string, p: number) => number): Matcher {
  return (text, from) => {
    for (let p = from; p < text.length; p++) {
      const c = text.charCodeAt(p);
      if ((!isDigit(c) && c !== 0x2e) || !startsNumber(text, from, p)) continue;
      const end = core(text, p);
      if (end >= 0) return { index: p, length: end - p };
    }
    return null;
  };
}

/** `[-+*\/<>=!]=?|[&^?]|#(?!\()` */
const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    switch (c) {
      case 0x2d:
      case 0x2b:
      case 0x2a:
      case 0x2f:
      case 0x3c:
      case 0x3e:
      case 0x3d:
      case 0x21:
        return { index: i, length: at(text, i + 1) === 0x3d ? 2 : 1 };
      case 0x26:
      case 0x5e:
      case 0x3f:
        return { index: i, length: 1 };
      case 0x23:
        if (at(text, i + 1) !== 0x28) return { index: i, length: 1 };
    }
  }
  return null;
};

const PUNCTUATION = "()[]{}.:,;";

/** `[()\[\]{}.:,;]|#(?=\()|\\$` (`m` flag) */
const punctuation: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x23) {
      if (at(text, i + 1) === 0x28) return { index: i, length: 1 };
    } else if (c === 0x5c) {
      const n = at(text, i + 1);
      if (n < 0 || isLineTerminator(n)) return { index: i, length: 1 };
    } else if (PUNCTUATION.includes(text[i]!)) return { index: i, length: 1 };
  }
  return null;
};

/** MAXScript's matchers. */
export const maxscriptMatchers = {
  comment,
  string,
  path,
  functionCall,
  functionDefinition,
  argument,
  keyword: wordsI(KEYWORDS),
  boolean: words(["false", "true"]),
  time: afterNonWord(timeEnd),
  number: afterNonWord(numberEnd),
  numberConstant: words(["e", "pi"]),
  constant: words(["dontcollect", "ok", "silentValue", "undefined", "unsupplied"]),
  color: wordsI(COLORS),
  operator,
  punctuation,
};

const m = maxscriptMatchers;

export const maxscript: Grammar = {
  comment: { match: m.comment, greedy: true },
  string: { match: m.string, greedy: true },
  path: { match: m.path, greedy: true, alias: "string" },
  "function-call": { match: m.functionCall, greedy: true, alias: "function" },
  "function-definition": { match: m.functionDefinition, alias: "function" },
  argument: { match: m.argument, alias: "attr-name" },
  keyword: { match: m.keyword },
  boolean: { match: m.boolean },
  time: { match: m.time, alias: "number" },
  number: [{ match: m.number }, { match: m.numberConstant }],
  constant: { match: m.constant },
  color: { match: m.color, alias: "constant" },
  operator: { match: m.operator },
  punctuation: { match: m.punctuation },
};

export const definition: LanguageDefinition = { prism: "maxscript", grammar: maxscript };
