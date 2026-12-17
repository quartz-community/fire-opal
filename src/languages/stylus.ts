// Stylus as Obsidian has it: prism-stylus.js. No other component modifies it and it has no hook.
// Token types in Obsidian's order.
//
// The top-level patterns are whole-line ones (`atrule-declaration`, `variable-declaration`,
// `statement`, `property-declaration`, `selector`: `^` with the `m` flag, lookbehind over the
// indent), then `func`, `string` (greedy), `comment` (greedy), `interpolation` and `punctuation`.
// Most tokens are tokenized again with `inside` (the values grammar below, as `rest`), which holds
// `interpolation` and `func`, whose own insides have it as `rest` again.
import { at, isDigit, isLineStart, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { oneOf, words } from "../core/match";
import {
  located,
  memo,
  memoized,
  nextBlockClose,
  nextLineEnd,
  nextOccurrence,
} from "../core/textindex";
import { cssMatchers } from "./css";
import { COLOR_NAMES } from "./css-colors";
import type { LanguageDefinition } from "./definition";

const SPACE = 0x20;
const TAB = 0x09;
const CR = 0x0d;
const LF = 0x0a;
const COMMA = 0x2c;
const COLON = 0x3a;
const SEMICOLON = 0x3b;
const LBRACE = 0x7b;
const RBRACE = 0x7d;
const LPAREN = 0x28;
const RPAREN = 0x29;
const EQUALS = 0x3d;

function is(text: string, i: number, c: string): boolean {
  return i < text.length && text.charCodeAt(i) === c.charCodeAt(0);
}

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

/** `[ \t]` */
const isBlank = (c: number) => c === SPACE || c === TAB;

/** `[\w-]` */
const isWordOrDash = (c: number) => c === 0x2d || isWord(c);

/** `\r` or `\n` (what `[^…\r\n]` excludes; U+2028 and U+2029 are not among them). */
const isCrLf = (c: number) => c === CR || c === LF;

/** The end of the `[ \t]*` that starts at `i`. */
function skipBlanks(text: string, i: number): number {
  while (i < text.length && isBlank(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the `\s*` that starts at `i`. */
function skipSpace(text: string, i: number): number {
  while (i < text.length && isSpace(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the `[\w-]*` that starts at `i`. */
function dashWordsEnd(text: string, i: number): number {
  while (i < text.length && isWordOrDash(text.charCodeAt(i))) i++;
  return i;
}

/** The first line start (`^` with `m`) at `i` or later, or -1. */
function lineStartFrom(text: string, i: number): number {
  if (i > text.length) return -1;
  if (isLineStart(text, i)) return i;
  const e = nextLineEnd(text, i);
  return e < text.length ? e + 1 : -1;
}

/** Whether `$` (with `m`) holds at `i`: the end of the text or before a line terminator. */
function isLineEndAt(text: string, i: number): boolean {
  return i >= text.length || isLineTerminator(text.charCodeAt(i));
}

/** After a `\r?\n|\r` at `i` (which must be `\r` or `\n`): where the next line starts. */
function afterBreak(text: string, i: number): number {
  return text.charCodeAt(i) === CR && at(text, i + 1) === LF ? i + 2 : i + 1;
}

/** The first occurrence of `needle` at `i` or later (by lookup), or the end of the text. */
function nextOr(text: string, needle: string, i: number): number {
  const k = nextOccurrence(text, needle, i);
  return k < 0 ? text.length : k;
}

/**
 * The first `\r`, `\n` or `close` at `i` or later, or the end of the text: by lookup (an unclosed
 * `{` or `(` at every unit of a long line would otherwise scan to its end from each).
 */
function stopAt(text: string, i: number, close: string): number {
  return Math.min(nextOr(text, close, i), nextOr(text, "\r", i), nextOr(text, "\n", i));
}

/** `\{[^}\r\n]+\}` at `i` (a `{`): the end, or -1. */
function bracedEnd(text: string, i: number): number {
  const stop = stopAt(text, i + 1, "}");
  return stop > i + 1 && at(text, stop) === RBRACE ? stop + 1 : -1;
}

/**
 * A whole-line pattern `(^[ \t]*)core` (lookbehind, `m` flag): `core(text, i)` gives the end of a
 * match at `i` (after the indent), or -1. The first line start at `from` or later that matches.
 */
function lineAnchored(core: (text: string, i: number) => number): Matcher {
  return (text, from) => {
    for (let p = lineStartFrom(text, from); p >= 0;) {
      const i = skipBlanks(text, p);
      const end = core(text, i);
      if (end >= 0) return { index: i, length: end - i };
      const e = nextLineEnd(text, i);
      p = e < text.length ? e + 1 : -1;
    }
    return null;
  };
}

// -------------------------------------------------------------------------- atrule-declaration

/** `@.+` at `i` (`(^[ \t]*)@.+`, `m`). */
const atruleDeclaration = lineAnchored((text, i) =>
  at(text, i) === 0x40 && i + 1 < text.length && !isLineTerminator(text.charCodeAt(i + 1))
    ? nextLineEnd(text, i + 1)
    : -1,
);

/** `^@[\w-]+` (no `m`: the start of the text only) */
const atruleName: Matcher = (text, from) => {
  if (from !== 0 || !is(text, 0, "@")) return null;
  const e = dashWordsEnd(text, 1);
  return e > 1 ? { index: 0, length: e } : null;
};

// ------------------------------------------------------------------------ variable-declaration

/**
 * `=[ \t]*(?:\{[^{}]*\}|\S.*|$)` with the `=` at `eq`: the end, or -1. The braces alternative
 * needs its `}` before any other `{` (across lines); without it, `\S.*` takes the `{` and the
 * rest of the line. `[ \t]*` can't give back usefully (a blank is neither `{`, `\S` nor `$`).
 */
function assignmentEnd(text: string, eq: number): number {
  const t = skipBlanks(text, eq + 1);
  if (t >= text.length) return t;
  const c = text.charCodeAt(t);
  if (c === LBRACE) {
    const open = nextOccurrence(text, "{", t + 1);
    const close = nextOccurrence(text, "}", t + 1);
    if (close >= 0 && (open < 0 || close < open)) return close + 1;
  }
  if (!isSpace(c)) return nextLineEnd(text, t);
  return isLineTerminator(c) ? t : -1;
}

/**
 * `[\w$-]+\s*.?=…` at `i` (`(^[ \t]*)[\w$-]+\s*.?=[ \t]*(?:\{[^{}]*\}|\S.*|$)`, `m`). The name
 * and `\s*` are taken whole (giving either back leaves a name character or a space before the
 * `=`, which `.?=` can't use except as the same `=`), so the `=` is the character after the
 * spaces (`.?` takes it first: `a == b`, `a += b`) or that character itself.
 */
const variableDeclaration = lineAnchored((text, i) => {
  let w = i;
  while (w < text.length) {
    const c = text.charCodeAt(w);
    if (isWord(c) || c === 0x24 || c === 0x2d) w++;
    else break;
  }
  if (w === i) return -1;
  const s = skipSpace(text, w);
  if (s >= text.length) return -1;
  if (at(text, s + 1) === EQUALS) {
    const end = assignmentEnd(text, s + 1);
    if (end >= 0) return end;
  }
  return text.charCodeAt(s) === EQUALS ? assignmentEnd(text, s) : -1;
});

/** `^\S+` (no `m`) */
const firstWord: Matcher = (text, from) => {
  if (from !== 0) return null;
  let e = 0;
  while (e < text.length && !isSpace(text.charCodeAt(e))) e++;
  return e > 0 ? { index: 0, length: e } : null;
};

// ----------------------------------------------------------------------------------- statement

const STATEMENT_WORDS = ["else", "for", "if", "return", "unless"];

/** `(?:else|for|if|return|unless)[ \t].+` at `i` (`(^[ \t]*)…`, `m`). */
const statement = lineAnchored((text, i) => {
  for (const w of STATEMENT_WORDS) {
    if (!text.startsWith(w, i)) continue;
    const k = i + w.length;
    if (!isBlank(at(text, k)) || k + 1 >= text.length || isLineTerminator(text.charCodeAt(k + 1)))
      return -1;
    return nextLineEnd(text, k + 1);
  }
  return -1;
});

// ------------------------------------------------------------------------ property-declaration

/**
 * The last position at or before `x` where `[^{\r\n]*` can give back to and complete inside its
 * run: a `;`, or a character other than `,` before U+2028 or U+2029 (a `$` that `[^{\r\n]` runs
 * past), or -1. It doesn't depend on where the run started, so it is memoized on the text the
 * fragment is part of (a declaration's value at every line of a long line cut by U+2028, each
 * failing, would otherwise scan back over the whole line from each).
 */
function lastStop(text: string, x: number): number {
  const [root, offset] = located(text);
  const k = memoized(memo(root, "stylus-declaration-stop"), x + offset, (k) => {
    if (k < 0) return { done: -1 };
    const c = root.charCodeAt(k);
    if (c === SEMICOLON) return { done: k };
    const d = at(root, k + 1);
    if (c !== COMMA && (d === 0x2028 || d === 0x2029)) return { done: k };
    return k - 1;
  });
  return k < offset ? -1 : k - offset;
}

/**
 * `[^{\r\n]*(?:;|[^{\r\n,]$(?!(?:\r?\n|\r)(?:\{|\2[ \t])))` at `q`, `indent` being `\2`: the end,
 * or -1. `[^{\r\n]*` runs to the first `{`, `\r` or `\n` and gives back until a `;`, or a
 * character other than `,` before a `$` (before U+2028 or U+2029 inside the run, or at its end
 * unless the next line starts with `{` or with the indent and one more blank).
 */
function declarationTail(text: string, q: number, indent: string): number {
  const r = Math.min(nextOr(text, "{", q), nextOr(text, "\r", q), nextOr(text, "\n", q));
  if (r === q) return -1;
  // the run's last character
  const c = text.charCodeAt(r - 1);
  if (c === SEMICOLON) return r;
  if (c !== COMMA) {
    if (r >= text.length) return r;
    const d = text.charCodeAt(r);
    if (d !== LBRACE) {
      // `(?!(?:\r?\n|\r)(?:\{|\2[ \t]))`
      const n = afterBreak(text, r);
      if (
        at(text, n) !== LBRACE &&
        !(text.startsWith(indent, n) && isBlank(at(text, n + indent.length)))
      )
        return r;
    }
  }
  if (r - 2 < q) return -1;
  const k = lastStop(text, r - 2);
  return k >= q ? k + 1 : -1;
}

/**
 * The end of the `(?:[\w-]|\{[^}\r\n]+\})*` at `i`. Memoized: from a unit's start the units
 * don't depend on where the name started (a declaration is tried after every `{`, and a long
 * name of `{…}` units would otherwise be scanned again from each).
 */
function nameEnd(text: string, i: number): number {
  return memoized(memo(text, "stylus-declaration-name"), i, (e) => {
    if (e >= text.length) return { done: e };
    const c = text.charCodeAt(e);
    if (isWordOrDash(c)) return e + 1;
    if (c === LBRACE) {
      const end = bracedEnd(text, e);
      if (end >= 0) return end;
    }
    return { done: e };
  });
}

/**
 * `(?:[\w-]|\{[^}\r\n]+\})+(?:\s*:\s*|[ \t]+)(?!\s)…` at `i` (after `(?:^|\{)([ \t]*)`, the
 * indent being `text[b, i)`): the end, or -1. The name is taken whole (a shorter one leaves a
 * name character or `{` where the separator needs a space or `:`); `\s*:\s*` is tried, then
 * `[ \t]+`, each taken whole (a shorter one leaves a space before `(?!\s)`).
 */
function declarationAt(text: string, b: number, i: number): number {
  const e = nameEnd(text, i);
  if (e === i) return -1;
  const indent = text.slice(b, i);
  const s = skipSpace(text, e);
  if (is(text, s, ":")) {
    const end = declarationTail(text, skipSpace(text, s + 1), indent);
    if (end >= 0) return end;
  }
  if (isBlank(at(text, e))) {
    const q = skipBlanks(text, e);
    if (q >= text.length || !isSpace(text.charCodeAt(q))) return declarationTail(text, q, indent);
  }
  return -1;
}

/**
 * `((?:^|\{)([ \t]*))…` (lookbehind, `m`): a line start, then a `{` (both at the same start: `^`
 * first). The leftmost start at `from` or later.
 */
const propertyDeclaration: Matcher = (text, from) => {
  let line = lineStartFrom(text, from);
  let brace = nextOccurrence(text, "{", from);
  while (line >= 0 || brace >= 0) {
    const p = line < 0 ? brace : brace < 0 ? line : Math.min(line, brace);
    if (p === line) {
      const i = skipBlanks(text, p);
      const end = declarationAt(text, p, i);
      if (end >= 0) return { index: i, length: end - i };
      const e = nextLineEnd(text, p);
      line = e < text.length ? e + 1 : -1;
    }
    if (p === brace) {
      const i = skipBlanks(text, p + 1);
      const end = declarationAt(text, p + 1, i);
      if (end >= 0) return { index: i, length: end - i };
      brace = nextOccurrence(text, "{", p + 1);
    }
  }
  return null;
};

/** `^[^\s:]+` (no `m`) */
const propertyName: Matcher = (text, from) => {
  if (from !== 0) return null;
  let e = 0;
  while (e < text.length) {
    const c = text.charCodeAt(e);
    if (c === COLON || isSpace(c)) break;
    e++;
  }
  return e > 0 ? { index: 0, length: e } : null;
};

// ------------------------------------------------------------------------------------ selector

/**
 * The unit of a selector line at `e`: `[^{}\r\n:()]`, `::?[\w-]+(?:\([^)\r\n]*\)|(?![\w-]))` or
 * `\{[^}\r\n]+\}`. Each has one way to match (a pseudo-class's name is taken whole, `::` before
 * `:`; its `(…)` is optional and leaves a `(` where no unit starts). Its end, or -1.
 */
function selectorUnitEnd(text: string, e: number): number {
  if (e >= text.length) return -1;
  const ch = text.charCodeAt(e);
  if (ch === COLON) {
    let k = e + 1;
    if (at(text, k) === COLON) k++;
    const w = dashWordsEnd(text, k);
    if (w === k) return -1;
    if (at(text, w) !== LPAREN) return w;
    const stop = stopAt(text, w + 1, ")");
    return at(text, stop) === RPAREN ? stop + 1 : w;
  }
  if (ch === LBRACE) return bracedEnd(text, e);
  if (ch === RBRACE || ch === LPAREN || ch === RPAREN || ch === CR || ch === LF) return -1;
  return e + 1;
}

/**
 * One line of a selector at `c` (after its indent): `(?=\S)(?:UNIT)+`. `end`: the longest line's
 * end (-1: no unit); `alt`: after giving units back, the end of the longest shorter line that the
 * end `,$` or `\{` completes (a `,` unit before a `$`, or a `{…}` unit's `{`), or -1. Giving back
 * to just before a pseudo-class's `(` completes nothing.
 *
 * The units from a unit's start on don't depend on where the line started, so a long scan
 * records, for each start it passed, the end and the last unit that completes (a selector is
 * tried at every line start of a long line cut by U+2028, which the units take).
 */
function selectorLine(text: string, c: number): { end: number; alt: number } {
  if (c >= text.length || isSpace(text.charCodeAt(c))) return { end: -1, alt: -1 };
  const ends = memo(text, "stylus-selector-end");
  const lasts = memo(text, "stylus-selector-last");
  let mEnd: Map<number, number> | undefined;
  let mLast: Map<number, number> | undefined;
  let path: number[] | undefined;
  let steps = 0;
  let e = c;
  let last = -1;
  for (;;) {
    if (++steps > 64) {
      if (steps === 65) {
        mEnd = ends();
        mLast = lasts();
      }
      if (mEnd && mLast) {
        const known = mEnd.get(e);
        if (known !== undefined) {
          const l = mLast.get(e)!;
          if (l >= e) last = l;
          e = known;
          break;
        }
        (path ??= []).push(e);
      }
    }
    const next = selectorUnitEnd(text, e);
    if (next < 0) break;
    const ch = text.charCodeAt(e);
    if (ch === LBRACE || (ch === COMMA && isLineEndAt(text, e + 1))) last = e;
    e = next;
  }
  if (path) {
    for (const p of path) {
      mEnd!.set(p, e);
      mLast!.set(p, last);
    }
  }
  return { end: e > c ? e : -1, alt: last > c ? last + 1 : -1 };
}

/**
 * The end of the selector's lines from line `c` on (`c` after the indent `indent`): the deepest
 * continuation line is tried first (the `*` is greedy), then this line's own end: `\{` or
 * `(?=(?:\r?\n|\r)(?:\{|\1[ \t]))` at the longest line's end, then a shorter line's `,$` or `\{`.
 * -1 if nothing completes. Memoized by line (a result doesn't depend on which line the selector
 * started on: every line has the first line's indent).
 */
function selectorFrom(text: string, c0: number, indent: string): number {
  const m = memo(text, "stylus-selector")();
  const known = m?.get(c0);
  if (known !== undefined) return known;
  // the lines the `*` takes, as far as they go
  const lines: Array<{ c: number; end: number; alt: number }> = [];
  let result = -1;
  let resolved = false;
  for (let c = c0; ;) {
    const line = selectorLine(text, c);
    if (line.end < 0) break;
    lines.push({ c, ...line });
    const e = line.end;
    if (!isCrLf(at(text, e))) break;
    const n = afterBreak(text, e);
    if (!text.startsWith(indent, n)) break;
    const next = n + indent.length;
    const k = m?.get(next);
    if (k !== undefined && next < text.length && !isSpace(text.charCodeAt(next))) {
      result = k;
      resolved = k >= 0;
      break;
    }
    c = next;
  }
  // deepest first
  for (let j = lines.length - 1; j >= 0; j--) {
    const { c, end, alt } = lines[j]!;
    if (!resolved) {
      let own = -1;
      if (at(text, end) === LBRACE) own = end + 1;
      else if (isCrLf(at(text, end))) {
        const n = afterBreak(text, end);
        if (
          at(text, n) === LBRACE ||
          (text.startsWith(indent, n) && isBlank(at(text, n + indent.length)))
        )
          own = end;
      }
      if (own < 0) own = alt;
      if (own >= 0) {
        result = own;
        resolved = true;
      }
    }
    m?.set(c, result);
  }
  return lines.length ? result : -1;
}

/** `(^[ \t]*)(?:LINE)(?:(?:\r?\n|\r)\1LINE)*(?:,$|\{|(?=(?:\r?\n|\r)(?:\{|\1[ \t])))` (`m`) */
const selector: Matcher = (text, from) => {
  for (let p = lineStartFrom(text, from); p >= 0;) {
    const i = skipBlanks(text, p);
    if (i < text.length && !isSpace(text.charCodeAt(i))) {
      const end = selectorFrom(text, i, text.slice(p, i));
      if (end >= 0) return { index: i, length: end - i };
    }
    const e = nextLineEnd(text, i);
    p = e < text.length ? e + 1 : -1;
  }
  return null;
};

// ---------------------------------------------------------------------------------------- func

/**
 * The end of the `.*` at `i`, by lookup of each line terminator. A call's inside has calls again
 * (`f(x)f(x)…` nests one per call, each on the rest of the line): `nextLineEnd` would list the line
 * ends of every level's text, a scan in JavaScript; this costs a native search per terminator.
 */
function callLineEnd(text: string, i: number): number {
  let end = text.length;
  for (const t of ["\n", "\r", "\u2028", "\u2029"]) {
    const k = nextOccurrence(text, t, i);
    if (k >= 0 && k < end) end = k;
  }
  return end;
}

/** `[\w-]+\([^)]*\).*`: a name right before a `(`, a `)` after it (across lines), the line. */
const func: Matcher = (text, from) => {
  for (let p = nextOccurrence(text, "(", from + 1); p >= 0; p = nextOccurrence(text, "(", p + 1)) {
    if (!isWordOrDash(text.charCodeAt(p - 1))) continue;
    const close = nextOccurrence(text, ")", p + 1);
    if (close < 0) return null;
    let s = p - 1;
    while (s > from && isWordOrDash(text.charCodeAt(s - 1))) s--;
    return { index: s, length: callLineEnd(text, close + 1) - s };
  }
  return null;
};

/** `^[^(]+` (no `m`) */
const funcName: Matcher = (text, from) => {
  if (from !== 0) return null;
  let e = 0;
  while (e < text.length && text.charCodeAt(e) !== LPAREN) e++;
  return e > 0 ? { index: 0, length: e } : null;
};

// -------------------------------------------------------------------------------------- string

/**
 * `("|')(?:(?!\1)[^\\\r\n]|\\(?:\r\n|[\s\S]))*\1` at `i`: the end, or -1. One way through: the
 * body stops at the quote, a `\r` or `\n`, or a backslash at the end. Memoized per quote (the
 * scan from a position ends where it ends, whichever quote started it).
 */
function quotedEnd(text: string, i: number): number {
  const q = text.charCodeAt(i);
  return memoized(memo(text, q === 0x22 ? "stylus-dq" : "stylus-sq"), i + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === q) return { done: k + 1 };
    if (c === 0x5c) {
      if (k + 1 >= text.length) return { done: -1 };
      return text.charCodeAt(k + 1) === CR && at(text, k + 2) === LF ? k + 3 : k + 2;
    }
    if (isCrLf(c)) return { done: -1 };
    return k + 1;
  });
}

/** The string pattern (greedy): quotes by lookup. */
const string: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "'", from);
  while (dq >= 0 || sq >= 0) {
    const useDq = sq < 0 || (dq >= 0 && dq < sq);
    const i = useDq ? dq : sq;
    const end = quotedEnd(text, i);
    if (end >= 0) return { index: i, length: end - i };
    if (useDq) dq = nextOccurrence(text, '"', i + 1);
    else sq = nextOccurrence(text, "'", i + 1);
  }
  return null;
};

// ------------------------------------------------------------------------------------- comment

/**
 * `(^|[^\\])(?:\/\*[\s\S]*?\*\/|\/\/.*)` (lookbehind, no `m`): a `/*` with its `*\/`, or `//` to
 * the end of the line, at the text's start or after a character other than a backslash (which
 * has to be at `from` or later).
 */
const comment: Matcher = (text, from) => {
  for (
    let q = nextOccurrence(text, "/", from === 0 ? 0 : from + 1);
    q >= 0;
    q = nextOccurrence(text, "/", q + 1)
  ) {
    if (q > 0 && text.charCodeAt(q - 1) === 0x5c) continue;
    const c = at(text, q + 1);
    if (c === 0x2a) {
      const close = nextBlockClose(text, q + 2);
      if (close >= 0) return { index: q, length: close + 2 - q };
    } else if (c === 0x2f) {
      return { index: q, length: nextLineEnd(text, q + 2) - q };
    }
  }
  return null;
};

// ------------------------------------------------------------------------------- interpolation

/** `\{[^\r\n}:]+\}` */
const interpolation: Matcher = (text, from) => {
  for (let q = text.indexOf("{", from); q >= 0;) {
    let k = q + 1;
    while (k < text.length) {
      const c = text.charCodeAt(k);
      if (c === RBRACE || c === COLON || c === CR || c === LF) break;
      k++;
    }
    if (k > q + 1 && at(text, k) === RBRACE) return { index: q, length: k + 1 - q };
    // a `{` before the stop stops there too
    q = text.indexOf("{", k > q + 1 ? k : q + 1);
  }
  return null;
};

/** `^\{|\}$` (no `m`) */
const delimiter: Matcher = (text, from) => {
  if (from === 0 && is(text, 0, "{")) return { index: 0, length: 1 };
  const last = text.length - 1;
  return last >= from && text.charCodeAt(last) === RBRACE ? { index: last, length: 1 } : null;
};

// ------------------------------------------------------------------------------- values: url

/**
 * `\burl\((["']?).*?\1\)` (i flag, greedy): with a quote after the `(`, the first quote and `)`
 * on the line; then (the quote given back) the first `)` on the line.
 */
const url: Matcher = (text, from) => {
  // the `l(` or `L(` (by lookup: a call is often a `(` after other names)
  const next = (i: number) => {
    const a = nextOccurrence(text, "l(", i);
    const b = nextOccurrence(text, "L(", i);
    return a < 0 ? b : b < 0 ? a : Math.min(a, b);
  };
  for (let l = next(from + 2); l >= 0; l = next(l + 1)) {
    const p = l + 1;
    const s = p - 3;
    if (!startsWithI(text, "ur", s) || isWord(at(text, s - 1))) continue;
    const lineEnd = nextLineEnd(text, p + 1);
    const q = at(text, p + 1);
    if (q === 0x22 || q === 0x27) {
      const k = nextOccurrence(text, q === 0x22 ? '")' : "')", p + 2);
      if (k >= 0 && k < lineEnd) return { index: s, length: k + 2 - s };
    }
    const k = nextOccurrence(text, ")", p + 1);
    if (k >= 0 && k < lineEnd) return { index: s, length: k + 1 - s };
  }
  return null;
};

// ------------------------------------------------------------------------- values: the others

/** `\B!(?:important|optional)\b` (i flag) */
const important: Matcher = (text, from) => {
  for (let s = text.indexOf("!", from); s >= 0; s = text.indexOf("!", s + 1)) {
    if (isWord(at(text, s - 1))) continue;
    for (const w of ["important", "optional"]) {
      if (startsWithI(text, w, s + 1) && !isWord(at(text, s + 1 + w.length)))
        return { index: s, length: w.length + 1 };
    }
  }
  return null;
};

/**
 * `(?:else|for|if|return|unless)(?=\s|$)|@[\w-]+` at `k` (no `m`: `$` is the end of the text):
 * the end, or -1.
 */
function keywordEnd(text: string, k: number): number {
  for (const w of STATEMENT_WORDS) {
    if (!text.startsWith(w, k)) continue;
    const e = k + w.length;
    return e >= text.length || isSpace(text.charCodeAt(e)) ? e : -1;
  }
  if (is(text, k, "@")) {
    const e = dashWordsEnd(text, k + 1);
    if (e > k + 1) return e;
  }
  return -1;
}

/**
 * `(^|\s+)(?:…)` (lookbehind, no `m`): at the text's start, or after a space (`\s+` from `from`
 * or later: the space just before the keyword is in it).
 */
const keyword: Matcher = (text, from) => {
  if (from === 0) {
    const e = keywordEnd(text, 0);
    if (e >= 0) return { index: 0, length: e };
  }
  for (let k = from + 1; k < text.length; k++) {
    if (!isSpace(text.charCodeAt(k - 1))) continue;
    const e = keywordEnd(text, k);
    if (e >= 0) return { index: k, length: e - k };
  }
  return null;
};

/** `[\da-f]` (i flag) */
const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/** `#[\da-f]{3,6}` (i flag) */
const hexcode: Matcher = (text, from) => {
  for (let s = text.indexOf("#", from); s >= 0; s = text.indexOf("#", s + 1)) {
    let e = s + 1;
    while (e < text.length && e - s <= 6 && isHex(text.charCodeAt(e))) e++;
    if (e - s > 3) return { index: s, length: e - s };
  }
  return null;
};

/** The colour names of prism-stylus.js: css-extras' without RebeccaPurple. */
const COLORS = new Set([...COLOR_NAMES].filter((n) => n !== "rebeccapurple"));

/** `\b(?:AliceBlue|…|YellowGreen)\b` (i flag): a whole word that is a colour name. */
const colorName: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    let e = s + 1;
    while (e < text.length && isWord(text.charCodeAt(e))) e++;
    if (!isWord(at(text, s - 1)) && e - s >= 3 && e - s <= 20) {
      let name = "";
      for (let k = s; k < e; k++) name += String.fromCharCode(lower(text.charCodeAt(k)));
      if (COLORS.has(name)) return { index: s, length: e - s };
    }
    s = e;
  }
  return null;
};

/** `(\b\d+)(?:%|[a-z]+)` (lookbehind; lower case only: no i flag) */
const unit: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isDigit(text.charCodeAt(s))) continue;
    let d = s + 1;
    while (d < text.length && isDigit(text.charCodeAt(d))) d++;
    if (!isWord(at(text, s - 1))) {
      if (is(text, d, "%")) return { index: d, length: 1 };
      let e = d;
      while (e < text.length && text.charCodeAt(e) >= 0x61 && text.charCodeAt(e) <= 0x7a) e++;
      if (e > d) return { index: d, length: e - d };
    }
    s = d - 1;
  }
  return null;
};

/** `is` followed by ` a`, ` defined`, ` not`, `nt` or nothing, then `\b`, at `s`: the end. */
function isOperatorEnd(text: string, s: number): number {
  for (const tail of [" a", " defined", " not", "nt", ""]) {
    const e = s + 2 + tail.length;
    if (text.startsWith(tail, s + 2) && !isWord(at(text, e))) return e;
  }
  return -1;
}

/**
 * `~|[+!\/%<>?=]=?|[-:]=|\*[*=]?|\.{2,3}|&&|\|\||\B-\B|\b(?:and|in|is(?: a| defined| not|nt)?
 * |not|or)\b`
 */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    const d = at(text, s + 1);
    switch (c) {
      case 0x7e: // ~
        return { index: s, length: 1 };
      case 0x2b: // +
      case 0x21: // !
      case 0x2f: // /
      case 0x25: // %
      case 0x3c: // <
      case 0x3e: // >
      case 0x3f: // ?
      case EQUALS:
        return { index: s, length: d === EQUALS ? 2 : 1 };
      case COLON:
        if (d === EQUALS) return { index: s, length: 2 };
        break;
      case 0x2d: // -
        if (d === EQUALS) return { index: s, length: 2 };
        if (!isWord(at(text, s - 1)) && !isWord(d)) return { index: s, length: 1 };
        break;
      case 0x2a: // *
        return { index: s, length: d === 0x2a || d === EQUALS ? 2 : 1 };
      case 0x2e: // .
        if (d === 0x2e) return { index: s, length: at(text, s + 2) === 0x2e ? 3 : 2 };
        break;
      case 0x26: // &
      case 0x7c: // |
        if (d === c) return { index: s, length: 2 };
        break;
      default: {
        if (!isWord(c)) break;
        if (!isWord(at(text, s - 1))) {
          let e = -1;
          if (c === 0x61) e = text.startsWith("and", s) && !isWord(at(text, s + 3)) ? s + 3 : -1;
          else if (c === 0x69) {
            if (d === 0x6e && !isWord(at(text, s + 2))) e = s + 2;
            else if (d === 0x73) e = isOperatorEnd(text, s);
          } else if (c === 0x6e)
            e = text.startsWith("not", s) && !isWord(at(text, s + 3)) ? s + 3 : -1;
          else if (c === 0x6f) e = d === 0x72 && !isWord(at(text, s + 2)) ? s + 2 : -1;
          if (e >= 0) return { index: s, length: e - s };
        }
        // past the word: no boundary inside it
        while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
      }
    }
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

const unitPattern: Pattern = { match: unit };
const numberPattern: Pattern = { match: cssMatchers.number };

/** The values grammar (`inside` in prism-stylus.js): `rest` of most insides. */
export const stylusInside: Grammar = {};

const interpolationPattern: Pattern = {
  match: interpolation,
  alias: "variable",
  inside: {
    delimiter: { match: delimiter, alias: "punctuation" },
    rest: stylusInside,
  },
};

const funcPattern: Pattern = {
  match: func,
  inside: { function: { match: funcName }, rest: stylusInside },
};

const stringPattern: Pattern = { match: string, greedy: true };

Object.assign(stylusInside, {
  comment: { match: comment },
  url: { match: url, greedy: true },
  string: stringPattern,
  interpolation: interpolationPattern,
  func: funcPattern,
  important: { match: important },
  keyword: { match: keyword },
  hexcode: { match: hexcode },
  color: [
    { match: colorName },
    {
      match: cssMatchers.colorFunction,
      inside: {
        unit: unitPattern,
        number: numberPattern,
        function: { match: cssMatchers.colorFunctionName },
        punctuation: { match: oneOf("(),") },
      },
    },
  ],
  entity: { match: cssMatchers.entity },
  unit: unitPattern,
  boolean: { match: words(["false", "true"]) },
  operator: [{ match: operator }],
  number: numberPattern,
  punctuation: { match: oneOf("{}()[];:,") },
} satisfies Grammar);

export const stylus: Grammar = {
  "atrule-declaration": {
    match: atruleDeclaration,
    inside: { atrule: { match: atruleName }, rest: stylusInside },
  },
  "variable-declaration": {
    match: variableDeclaration,
    inside: { variable: { match: firstWord }, rest: stylusInside },
  },
  // `rest` has a `keyword` too: Prism's merge puts it in this one's place (`^\S+` is never used)
  statement: {
    match: statement,
    inside: { keyword: { match: firstWord }, rest: stylusInside },
  },
  "property-declaration": {
    match: propertyDeclaration,
    inside: {
      property: { match: propertyName, inside: { interpolation: interpolationPattern } },
      rest: stylusInside,
    },
  },
  selector: {
    match: selector,
    inside: {
      interpolation: interpolationPattern,
      comment: stylusInside.comment as Pattern,
      punctuation: { match: oneOf("{},") },
    },
  },
  func: funcPattern,
  string: stringPattern,
  comment: { match: comment, greedy: true },
  interpolation: interpolationPattern,
  punctuation: { match: oneOf("{}()[];:.") },
};

export const definition: LanguageDefinition = { prism: "stylus", grammar: stylus };
