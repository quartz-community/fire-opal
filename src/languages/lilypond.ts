// LilyPond as Obsidian has it: prism-lilypond.js (no other component changes it, no hook). Token
// types in Obsidian's order. Greedy: `embedded-scheme` and `string`. Scheme code after a `#` is
// Scheme (`rest: scheme`), with LilyPond again inside `#{ … #}`.
import { at, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { scheme, schemeMatchers } from "./scheme";

const HASH = 0x23;
const DQUOTE = 0x22;
const BACKSLASH = 0x5c;
const SEMI = 0x3b;
const OPEN_PAREN = 0x28;
const CLOSE_PAREN = 0x29;
const OPEN_BRACE = 0x7b;
const EQUALS = 0x3d;
const QUOTE = 0x27;
const COMMA = 0x2c;
const MINUS = 0x2d;
const UNDERSCORE = 0x5f;
const CARET = 0x5e;
const DOT = 0x2e;
const BANG = 0x21;
const LT = 0x3c;
const GT = 0x3e;
const BAR = 0x7c;

/** Parentheses nest this deep in Prism's Scheme expression (`recursivenessLog2 = 5`). */
const MAX_DEPTH = 32;

// ------------------------------------------------------------------------------------- comment

/**
 * `%(?:(?!\{).*|\{[\s\S]*?%\})`: a `%` not followed by `{` comments to the line's end; `%{` to the
 * first `%}` after it (none: no match at this `%`, the search goes on).
 */
const comment: Matcher = (text, from) => {
  for (let p = nextOccurrence(text, "%", from); p >= 0; p = nextOccurrence(text, "%", p + 1)) {
    if (at(text, p + 1) !== OPEN_BRACE) return { index: p, length: nextLineEnd(text, p + 1) - p };
    const e = nextOccurrence(text, "%}", p + 2);
    if (e >= 0) return { index: p, length: e + 2 - p };
  }
  return null;
};

// ----------------------------------------------------------------------------- embedded scheme

/**
 * The scan of `(?:[^"\\]|\\.)*"` from `k`: the end after the closing `"`, or -1 (a `\` before a
 * line terminator or at the end, or no closing `"`). Forced, so memoized.
 */
function stringScan(text: string, k: number): number {
  const n = text.length;
  return memoized(memo(text, "lilypond-string"), k, (j) => {
    if (j >= n) return { done: -1 };
    const c = text.charCodeAt(j);
    if (c === DQUOTE) return { done: j + 1 };
    if (c !== BACKSLASH) return j + 1;
    const d = at(text, j + 1);
    if (d < 0 || isLineTerminator(d)) return { done: -1 };
    return j + 2;
  });
}

/** `[^\s()"]` */
const isRunChar = (c: number) =>
  c !== OPEN_PAREN && c !== CLOSE_PAREN && c !== DQUOTE && !isSpace(c);

/** The last run scanned: a run from any position inside it ends where it does. */
let lastRun = { text: "", start: 0, end: -1 };

/**
 * The end of the `[^\s()"]*` that starts at `k`. A rematch searches the same run again: the last
 * run is kept (a per-position memo would cost a map entry per character of a long run).
 */
function runEnd(text: string, k: number): number {
  if (text === lastRun.text && k >= lastRun.start && k <= lastRun.end) return lastRun.end;
  const n = text.length;
  let j = k;
  while (j < n && isRunChar(text.charCodeAt(j))) j++;
  lastRun = { text, start: k, end: j };
  return j;
}

/** A scan's result: where its level closes (after the `)`) and how deep it nests, or -1. */
const pack = (end: number, depth: number) => end * 64 + Math.min(depth, 63);

/**
 * One unit of `(?:[^();"#\\]|\\[\s\S]|;.*(?!.)|"(?:[^"\\]|\\.)*"|#(?:\{(?:(?!#\})[\s\S])*#\}|[^{]))`
 * at `i` (not a parenthesis): its end, or -1. Each unit is decided by its first character and
 * has one way to match (`;.*` runs to the line's end, where `(?!.)` holds; `#{` closes at the
 * first `#}`; `#` takes any other character after it, `(` and `)` included).
 */
function unitEnd(text: string, i: number): number {
  const c = text.charCodeAt(i);
  switch (c) {
    case BACKSLASH:
      return i + 1 < text.length ? i + 2 : -1;
    case SEMI:
      return nextLineEnd(text, i + 1);
    case DQUOTE:
      return stringScan(text, i + 1);
    case HASH: {
      const d = at(text, i + 1);
      if (d < 0) return -1;
      if (d !== OPEN_BRACE) return i + 2;
      const e = nextOccurrence(text, "#}", i + 2);
      return e < 0 ? -1 : e + 2;
    }
    default:
      return i + 1;
  }
}

interface Level {
  /** The unit starts this level passed, in order. */
  starts: number[];
  /** How deep the unit at each start nests (0, or 1 + the depth inside a parenthesis). */
  depths: number[];
}

/**
 * The units from `i` to the `)` that closes the level `i` is in, with unlimited nesting: packed
 * (`pack`) end and depth of the deepest parenthesis inside, or -1. No unit has a choice and none
 * starts with `)`, so giving units back never helps: the scan is forced, and an inner failure
 * fails every level around it. Its result from a unit start doesn't depend on where the scan
 * began, so every unit start is memoized (text-wide: the pattern is greedy). Iterative, so deep
 * nesting costs no stack.
 */
function levelScan(text: string, i: number): number {
  const n = text.length;
  const memos = memo(text, "lilypond-expr")();
  const stack: Level[] = [{ starts: [], depths: [] }];
  let pos = i;
  for (;;) {
    let result: number | undefined = memos?.get(pos);
    let top = stack[stack.length - 1]!;
    if (result === undefined) {
      if (pos >= n) result = -1;
      else {
        const c = text.charCodeAt(pos);
        if (c === CLOSE_PAREN) result = pack(pos + 1, 0);
        else {
          top.starts.push(pos);
          if (c === OPEN_PAREN) {
            top.depths.push(0); // set when the inner level closes
            stack.push({ starts: [], depths: [] });
            pos++;
            continue;
          }
          top.depths.push(0);
          const e = unitEnd(text, pos);
          if (e < 0) result = -1;
          else {
            pos = e;
            continue;
          }
        }
      }
    }
    // the level on top of the stack ends with `result`
    if (result < 0) {
      if (memos) for (const level of stack) for (const s of level.starts) memos.set(s, -1);
      return -1;
    }
    for (;;) {
      const end = Math.floor(result / 64);
      let depth = result % 64;
      for (let k = top.starts.length - 1; k >= 0; k--) {
        depth = Math.max(depth, top.depths[k]!);
        memos?.set(top.starts[k]!, pack(end, depth));
      }
      stack.pop();
      if (stack.length === 0) return pack(end, depth);
      // the parenthesis that opened this level is the parent's last unit
      top = stack[stack.length - 1]!;
      top.depths[top.depths.length - 1] = Math.min(depth + 1, 63);
      pos = end;
      break;
    }
  }
}

/** The Scheme expression (`\((?:…|<expr>)*\)`, 32 levels deep) at `r` (a `(`): its end, or -1. */
function expressionEnd(text: string, r: number): number {
  const result = levelScan(text, r + 1);
  if (result < 0 || (result % 64) + 1 > MAX_DEPTH) return -1;
  return Math.floor(result / 64);
}

/**
 * `#(?:"(?:[^"\\]|\\.)*"|[^\s()"]*(?:[^\s()]|<expr>))` after the `#` (at `q`): the end, or -1.
 * A failed string is `#"` (`[^\s()]` takes the quote); a run followed by `"` takes it; one
 * followed by `(` takes the expression if it closes, else the run gives back its last character
 * to `[^\s()]` (the same end), and an empty run fails.
 */
function schemeEnd(text: string, q: number): number {
  if (q >= text.length) return -1;
  if (text.charCodeAt(q) === DQUOTE) {
    const e = stringScan(text, q + 1);
    return e >= 0 ? e : q + 1;
  }
  const r = runEnd(text, q);
  const c = at(text, r);
  if (c === DQUOTE) return r + 1;
  if (c === OPEN_PAREN) {
    const e = expressionEnd(text, r);
    if (e >= 0) return e;
  }
  return r > q ? r : -1;
}

/**
 * `embedded-scheme` (greedy, `m` flag): `(^|[=\s])#…`, the `#` at a line's start or after `=` or a
 * space; the lookbehind character must be at `from` or later.
 */
const embeddedScheme: Matcher = (text, from) => {
  for (let p = nextOccurrence(text, "#", from); p >= 0; p = nextOccurrence(text, "#", p + 1)) {
    if (p > 0) {
      const b = text.charCodeAt(p - 1);
      if (!isLineTerminator(b) && (p - 1 < from || (b !== EQUALS && !isSpace(b)))) continue;
    }
    const e = schemeEnd(text, p + 1);
    if (e >= 0) return { index: p, length: e - p };
  }
  return null;
};

/** `^(#)[\s\S]+$`: everything after the leading `#`. */
const schemeBody: Matcher = (text, from) =>
  from === 0 && text.length >= 2 && text.charCodeAt(0) === HASH
    ? { index: 1, length: text.length - 1 }
    : null;

/** `#\{[\s\S]*?#\}` (greedy): `#{` to the first `#}` after it. */
const embeddedLilypond: Matcher = (text, from) => {
  const p = nextOccurrence(text, "#{", from);
  if (p < 0) return null;
  const e = nextOccurrence(text, "#}", p + 2);
  return e < 0 ? null : { index: p, length: e + 2 - p };
};

/** `^#\{|#\}$` */
const lilypondEdge: Matcher = (text, from) => {
  if (from === 0 && text.startsWith("#{")) return { index: 0, length: 2 };
  const n = text.length;
  if (n - 2 >= from && text.endsWith("#}")) return { index: n - 2, length: 2 };
  return null;
};

/** `[\s\S]+` */
const all: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

/** `#` */
const hash: Matcher = (text, from) => {
  const i = text.indexOf("#", from);
  return i < 0 ? null : { index: i, length: 1 };
};

// ------------------------------------------------------------------------------ names, keywords

/** `[\w-]` */
const isNameChar = (c: number) => c === MINUS || isWord(c);

/** `(\\new\s+)[\w-]+` */
const className: Matcher = (text, from) => {
  for (
    let p = nextOccurrence(text, "\\new", from);
    p >= 0;
    p = nextOccurrence(text, "\\new", p + 1)
  ) {
    let s = p + 4;
    while (s < text.length && isSpace(text.charCodeAt(s))) s++;
    if (s === p + 4) continue;
    let e = s;
    while (e < text.length && isNameChar(text.charCodeAt(e))) e++;
    if (e > s) return { index: s, length: e - s };
  }
  return null;
};

const isLetter = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);

/** `\\[a-z][-\w]*` (`i`, ASCII only) */
const keyword: Matcher = (text, from) => {
  for (let p = nextOccurrence(text, "\\", from); p >= 0; p = nextOccurrence(text, "\\", p + 1)) {
    if (!isLetter(at(text, p + 1))) continue;
    let e = p + 2;
    while (e < text.length && isNameChar(text.charCodeAt(e))) e++;
    return { index: p, length: e - p };
  }
  return null;
};

/** `^\\` */
const leadingBackslash: Matcher = (text, from) =>
  from === 0 && text.charCodeAt(0) === BACKSLASH ? { index: 0, length: 1 } : null;

/** `[=|]|<<|>>` */
const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === EQUALS || c === BAR) return { index: i, length: 1 };
    if ((c === LT || c === GT) && at(text, i + 1) === c) return { index: i, length: 2 };
  }
  return null;
};

// --------------------------------------------------------------------------------- punctuation

/** `[_^]` */
const isMark = (c: number) => c === UNDERSCORE || c === CARET;
/** `[-+^!>._]` */
const isDashEnd = (c: number) =>
  c === MINUS ||
  c === 0x2b ||
  c === CARET ||
  c === BANG ||
  c === GT ||
  c === DOT ||
  c === UNDERSCORE;

/**
 * `'+|,+|[_^]?-[_^]?(?:[-+^!>._]|(?=\d))|[_^]\.?|[.!]` at `t`: the end, or -1. After the dash, a
 * `[_^]` that leaves neither a class character nor a digit next is given back to the class
 * (which holds `_` and `^`): the same end.
 */
function articulationEnd(text: string, t: number): number {
  const c = at(text, t);
  if (c === QUOTE || c === COMMA) {
    let e = t + 1;
    while (at(text, e) === c) e++;
    return e;
  }
  const u = c === MINUS ? t : isMark(c) && at(text, t + 1) === MINUS ? t + 1 : -1;
  if (u >= 0) {
    const d = at(text, u + 1);
    if (isMark(d)) {
      const f = at(text, u + 2);
      return f >= 0 && isDashEnd(f) ? u + 3 : u + 2;
    }
    if (d >= 0 && isDashEnd(d)) return u + 2;
    if (d >= 0 && isDigit(d)) return u + 1;
  }
  if (isMark(c)) return at(text, t + 1) === DOT ? t + 2 : t + 1;
  if (c === DOT || c === BANG) return t + 1;
  return -1;
}

/** `[a-z\d]` (case-sensitive) */
const isLowerOrDigit = (c: number) => (c >= 0x61 && c <= 0x7a) || isDigit(c);

/** `[{}()[\]<>^~]` */
const SINGLE = new Uint8Array(128);
for (const ch of "{}()[]<>^~") SINGLE[ch.charCodeAt(0)] = 1;
/** `[()[\]<>\\!]` after a `\` */
const ESCAPED = new Uint8Array(128);
for (const ch of "()[]<>\\!") ESCAPED[ch.charCodeAt(0)] = 1;

/**
 * `(^|[a-z\d])(?:…)|[{}()[\]<>^~]|\\[()[\]<>\\!]|--|__` (lookbehind; `^` is the fragment's
 * start): at each start, the articulation after the start of the text or after a lower-case
 * letter or digit first, then the other alternatives.
 */
const punctuation: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (s === 0) {
      const e = articulationEnd(text, 0);
      if (e >= 0) return { index: 0, length: e };
    }
    const c = text.charCodeAt(s);
    if (c >= 128) continue;
    if (isLowerOrDigit(c)) {
      const e = articulationEnd(text, s + 1);
      if (e >= 0) return { index: s + 1, length: e - s - 1 };
      continue;
    }
    if (SINGLE[c]) return { index: s, length: 1 };
    const d = at(text, s + 1);
    if (c === BACKSLASH && d >= 0 && d < 128 && ESCAPED[d]) return { index: s, length: 2 };
    if ((c === MINUS || c === UNDERSCORE) && d === c) return { index: s, length: 2 };
  }
  return null;
};

// -------------------------------------------------------------------------------------- number

/** `\b\d+(?:\/\d+)?\b` */
const number: Matcher = (text, from) => {
  const n = text.length;
  let i = from;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) {
      i++;
      continue;
    }
    if (isDigit(c) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      let d1 = i + 1;
      while (d1 < n && isDigit(text.charCodeAt(d1))) d1++;
      if (at(text, d1) === 0x2f && isDigit(at(text, d1 + 1))) {
        let d2 = d1 + 2;
        while (d2 < n && isDigit(text.charCodeAt(d2))) d2++;
        if (!isWord(at(text, d2))) return { index: i, length: d2 - i };
      }
      if (!isWord(at(text, d1))) return { index: i, length: d1 - i };
      i = d1;
    }
    // past the word: no start inside it
    while (i < n && isWord(text.charCodeAt(i))) i++;
  }
  return null;
};

// ------------------------------------------------------------------------------------- grammar

const lilypondInside: Grammar = {
  punctuation: { match: lilypondEdge },
  lilypond: { match: all, alias: "language-lilypond" },
};

export const lilypond: Grammar = {
  comment: { match: comment },
  "embedded-scheme": {
    match: embeddedScheme,
    greedy: true,
    inside: {
      scheme: {
        match: schemeBody,
        alias: "language-scheme",
        inside: {
          "embedded-lilypond": { match: embeddedLilypond, greedy: true, inside: lilypondInside },
          rest: scheme,
        },
      },
      punctuation: { match: hash },
    },
  },
  string: { match: schemeMatchers.string, greedy: true },
  "class-name": { match: className },
  keyword: { match: keyword, inside: { punctuation: { match: leadingBackslash } } },
  operator: { match: operator },
  punctuation: { match: punctuation },
  number: { match: number },
};

(lilypondInside.lilypond as { inside?: Grammar }).inside = lilypond;

export const definition: LanguageDefinition = { prism: "lilypond", grammar: lilypond };
