// Markdown as Obsidian has it: prism-markdown.js (`markdown`, `md`), which extends markup (a deep
// copy, with `style` and `script` already in it) and inserts its own types before `prolog`. Token
// types in Obsidian's order. Obsidian loads `yaml` after `markdown`, so `front-matter` has no
// inside grammar there (`inside: Prism.languages.yaml` was undefined when it ran).
//
// The inline types (`bold`, `italic`, `strike`, `url`) share createInline's lookbehind
// `((?:^|[^\\])(?:\\{2})*)`: the core starts after an even run of backslashes, and the regex's
// match starts at the character before that run (or at 0). That start has to be at `from` or
// later, so a core never starts at `from` itself (unless `from` is 0). Their bodies are loops of
// units `(?!X)<inner>` (one character, an escape `\\.`, or a single line break) and nested
// delimited runs; every unit has one way to match, so a body from a position is one path, and the
// loop gives back iterations until the closing delimiter matches: the last place on the path
// where it does (memoized per position, see `lastClose`).
//
// Prism's two hooks: after-tokenize gives a fenced block's `code-block` the alias
// `language-<name>` (`hook`), and `wrap` writes that block's content highlighted as that language
// (`wrap`, used by src/render.ts).
import { isBoundary, isDigit, isLineStart, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { literal } from "../core/match";
import { Token, type TokenStream } from "../core/token";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { markup, doctypeInside } from "./markup";

const BACKSLASH = 0x5c;
const LF = 0x0a;
const CR = 0x0d;
const TAB = 0x09;
const SPACE = 0x20;
const BACKTICK = 0x60;
const PIPE = 0x7c;
const UNDERSCORE = 0x5f;
const STAR = 0x2a;
const TILDE = 0x7e;
const BRACKET_CLOSE = 0x5d;
const COLON = 0x3a;
const DASH = 0x2d;
const QUOTE = 0x22;

/** The code unit at `i`, or -1 outside the text. */
const code = (text: string, i: number) => (i >= 0 && i < text.length ? text.charCodeAt(i) : -1);

const isCrLf = (c: number) => c === LF || c === CR;
const isBlank = (c: number) => c === SPACE || c === TAB;
/** `.`: a character that isn't a line terminator (not the end either). */
const isDot = (c: number) => c >= 0 && !isLineTerminator(c);

/** The end of the `[\t ]*` that starts at `i`. */
function skipBlank(text: string, i: number): number {
  while (isBlank(code(text, i))) i++;
  return i;
}

/** The end of the `\s*` that starts at `i`. */
function skipSpace(text: string, i: number): number {
  while (i < text.length && isSpace(text.charCodeAt(i))) i++;
  return i;
}

/** `(?:\n|\r\n?)` at `i` (greedy): its end, or -1. */
function newlineEnd(text: string, i: number): number {
  const c = code(text, i);
  if (c === LF) return i + 1;
  if (c === CR) return code(text, i + 1) === LF ? i + 2 : i + 1;
  return -1;
}

/** The first line start (`^` with `m`) at `i` or later, or -1. */
function lineStartFrom(text: string, i: number): number {
  if (isLineStart(text, i)) return i;
  const e = nextLineEnd(text, i);
  return e >= text.length ? -1 : e + 1;
}

/** The line start after the line `i` is on (or after the terminator at `i`), or -1. */
function nextLineStart(text: string, i: number): number {
  const e = nextLineEnd(text, i);
  return e >= text.length ? -1 : e + 1;
}

/** A scan's end memoized on the text `text` is part of, mapped back (-1: not in `text`). */
function inFragment(e: number, offset: number, length: number): number {
  return e >= 0 && e <= offset + length ? e - offset : -1;
}

// ------------------------------------------------------------------------- inline units

/**
 * One `(?!X)<inner>` unit at `i`, with inner = `(?:\\.|[^\\\n\r]|(?:\n|\r\n?)(?![\r\n]))`: its
 * end, or -1. `stop` is X. A backslash takes the next character if it is no line terminator
 * (U+2028 too); a line break is one `\n`, `\r\n` or `\r` not followed by another `\r` or `\n`
 * (`\r\n` given back to `\r` is followed by `\n`). U+2028 is an ordinary character here.
 */
function innerStep(text: string, i: number, stop: number): number {
  if (i >= text.length) return -1;
  const c = text.charCodeAt(i);
  if (c === stop) return -1;
  if (c === BACKSLASH) return isDot(code(text, i + 1)) ? i + 2 : -1;
  if (c === LF) return isCrLf(code(text, i + 1)) ? -1 : i + 1;
  if (c === CR) {
    if (code(text, i + 1) === LF) return isCrLf(code(text, i + 2)) ? -1 : i + 2;
    return code(text, i + 1) === CR ? -1 : i + 1;
  }
  return i + 1;
}

/** The end of `(?:(?!X)<inner>)*` from `i` (as many units as there are). */
function unitsEnd(text: string, i: number, stop: number): number {
  for (;;) {
    const n = innerStep(text, i, stop);
    if (n < 0) return i;
    i = n;
  }
}

/** `(?:(?!X)<inner>)*` from `i`, memoized (`name`): where the units end. */
function unitsEndMemo(text: string, i: number, stop: number, name: string): number {
  return memoized(memo(text, name), i, (k) => {
    const n = innerStep(text, k, stop);
    return n < 0 ? { done: k } : n;
  });
}

/**
 * The last position on the body's path from `start` (itself included) where `close` holds, or
 * -1: a body `(?:A|B)+` is one path (each unit has one way to match), and the loop gives back
 * iterations until the closing delimiter matches. Memoized per position (`name`): the answer
 * from a position doesn't depend on where the body started.
 */
function lastClose(
  text: string,
  start: number,
  step: (text: string, i: number) => number,
  close: (text: string, i: number) => boolean,
  name: string,
): number {
  const m = memo(text, name)();
  const path: number[] = [];
  let k = start;
  let result = -1;
  for (;;) {
    if (m) {
      const known = m.get(k);
      if (known !== undefined) {
        result = known;
        break;
      }
    }
    path.push(k);
    const n = step(text, k);
    if (n < 0) break;
    k = n;
  }
  for (let t = path.length - 1; t >= 0; t--) {
    const p = path[t]!;
    if (result < 0 && close(text, p)) result = p;
    m?.set(p, result);
  }
  return result;
}

/** bold's units: `(?!d)<inner>` or `d(?:(?!d)<inner>)+d`. */
function boldStep(text: string, i: number, d: number): number {
  if (code(text, i) !== d) return innerStep(text, i, d);
  const first = innerStep(text, i + 1, d);
  if (first < 0) return -1;
  const k = unitsEnd(text, first, d);
  return code(text, k) === d ? k + 1 : -1;
}

/** italic's units: `(?!d)<inner>` or `dd(?:(?!d)<inner>)+dd`. */
function italicStep(text: string, i: number, d: number): number {
  if (code(text, i) !== d) return innerStep(text, i, d);
  if (code(text, i + 1) !== d) return -1;
  const first = innerStep(text, i + 2, d);
  if (first < 0) return -1;
  const k = unitsEnd(text, first, d);
  return code(text, k) === d && code(text, k + 1) === d ? k + 2 : -1;
}

const boldUnderscoreStep = (text: string, i: number) => boldStep(text, i, UNDERSCORE);
const boldStarStep = (text: string, i: number) => boldStep(text, i, STAR);
const italicUnderscoreStep = (text: string, i: number) => italicStep(text, i, UNDERSCORE);
const italicStarStep = (text: string, i: number) => italicStep(text, i, STAR);

/** `__\b` */
const boldUnderscoreClose = (text: string, j: number) =>
  code(text, j) === UNDERSCORE && code(text, j + 1) === UNDERSCORE && isBoundary(text, j + 2);
/** `\*\*` */
const boldStarClose = (text: string, j: number) =>
  code(text, j) === STAR && code(text, j + 1) === STAR;
/** `_\b` */
const italicUnderscoreClose = (text: string, j: number) =>
  code(text, j) === UNDERSCORE && isBoundary(text, j + 1);
/** `\*` */
const italicStarClose = (text: string, j: number) => code(text, j) === STAR;

/**
 * createInline's lookbehind `((?:^|[^\\])(?:\\{2})*)` before a core at `c`: where the regex's
 * match starts, or -1. The backslashes before `c` have to be an even run, after a character
 * that isn't one (`[^\\]`, where the match starts) or from the start of the text (`^`).
 */
function inlineStart(text: string, c: number): number {
  let r = c;
  while (r > 0 && text.charCodeAt(r - 1) === BACKSLASH) r--;
  if ((c - r) % 2) return -1;
  return r === 0 ? 0 : r - 1;
}

/**
 * A createInline pattern: the cores at the positions `next` gives (ascending), each with its
 * lookbehind starting at `from` or later. The match starts are in the cores' order.
 */
function inline(
  next: (text: string, i: number) => number,
  core: (text: string, c: number) => number,
): Matcher {
  return (text, from) => {
    // the lookbehind starts before the core unless both are at 0
    for (let c = next(text, from === 0 ? 0 : from + 1); c >= 0; c = next(text, c + 1)) {
      const p = inlineStart(text, c);
      if (p < from) continue;
      const end = core(text, c);
      if (end >= 0) return { index: c, length: end - c };
    }
    return null;
  };
}

/** The next of two substrings at `i` or later (looked up), or -1. */
function nextOfTwo(a: string, b: string): (text: string, i: number) => number {
  return (text, i) => {
    const x = nextOccurrence(text, a, i);
    const y = nextOccurrence(text, b, i);
    return x < 0 ? y : y < 0 ? x : Math.min(x, y);
  };
}

/**
 * `\b__(?:(?!_)<inner>|_(?:(?!_)<inner>)+_)+__\b|\*\*(?:(?!\*)<inner>|\*(?:(?!\*)<inner>)+\*)+\*\*`
 * at `c`: the end, or -1.
 */
function boldCore(text: string, c: number): number {
  const d = code(text, c);
  if (code(text, c + 1) !== d) return -1;
  if (d === UNDERSCORE) {
    if (!isBoundary(text, c)) return -1;
    const s = boldUnderscoreStep(text, c + 2);
    if (s < 0) return -1;
    const j = lastClose(text, s, boldUnderscoreStep, boldUnderscoreClose, "md-bold-_");
    return j < 0 ? -1 : j + 2;
  }
  if (d === STAR) {
    const s = boldStarStep(text, c + 2);
    if (s < 0) return -1;
    const j = lastClose(text, s, boldStarStep, boldStarClose, "md-bold-*");
    return j < 0 ? -1 : j + 2;
  }
  return -1;
}

/**
 * `\b_(?:(?!_)<inner>|__(?:(?!_)<inner>)+__)+_\b|\*(?:(?!\*)<inner>|\*\*(?:(?!\*)<inner>)+\*\*)+\*`
 * at `c`: the end, or -1.
 */
function italicCore(text: string, c: number): number {
  const d = code(text, c);
  if (d === UNDERSCORE) {
    if (!isBoundary(text, c)) return -1;
    const s = italicUnderscoreStep(text, c + 1);
    if (s < 0) return -1;
    const j = lastClose(text, s, italicUnderscoreStep, italicUnderscoreClose, "md-italic-_");
    return j < 0 ? -1 : j + 1;
  }
  if (d === STAR) {
    const s = italicStarStep(text, c + 1);
    if (s < 0) return -1;
    const j = lastClose(text, s, italicStarStep, italicStarClose, "md-italic-*");
    return j < 0 ? -1 : j + 1;
  }
  return -1;
}

/**
 * `(~~?)(?:(?!~)<inner>)+\2` at `c`: the end, or -1. With `~~`, a third `~` fails it, and giving
 * the delimiter back to `~` leaves a `~` where a unit has to be.
 */
function strikeCore(text: string, c: number): number {
  if (code(text, c) !== TILDE) return -1;
  const double = code(text, c + 1) === TILDE;
  const b = double ? c + 2 : c + 1;
  const e = unitsEndMemo(text, b, TILDE, "md-strike");
  if (e === b || code(text, e) !== TILDE) return -1;
  if (!double) return e + 1;
  return code(text, e + 1) === TILDE ? e + 2 : -1;
}

/** `"(?:\\.|[^"\\])*"`-like at `i` (the opener), with `close` closing it: the end, or -1. */
function quotedStep(text: string, k: number, close: number): number | { done: number } {
  if (k >= text.length) return { done: -1 };
  const c = text.charCodeAt(k);
  if (c === close) return { done: k + 1 };
  if (c === BACKSLASH) return isDot(code(text, k + 1)) ? k + 2 : { done: -1 };
  return k + 1;
}

/** `"(?:\\.|[^"\\])*"` at `q` (a `"`), memoized on the text: the end, or -1. */
function titleEnd(text: string, q: number, name: string, close = QUOTE): number {
  return memoized(memo(text, name), q + 1, (k) => quotedStep(text, k, close));
}

/**
 * `!?\[(?:(?!\])<inner>)+\](?:\([^\s)]+(?:[\t ]+"(?:\\.|[^"\\])*")?\)|[ \t]?\[(?:(?!\])<inner>)+\])`
 * at `c`: the end, or -1.
 */
function urlCore(text: string, c: number): number {
  let k = c;
  if (code(text, k) === 0x21) k++;
  if (code(text, k) !== 0x5b) return -1;
  const e = unitsEndMemo(text, k + 1, BRACKET_CLOSE, "md-url-text");
  if (e === k + 1 || code(text, e) !== BRACKET_CLOSE) return -1;
  k = e + 1;
  if (code(text, k) === 0x28) {
    const j = memoized(memo(text, "md-url-dest"), k + 1, (i) => {
      const ch = code(text, i);
      return ch < 0 || ch === 0x29 || isSpace(ch) ? { done: i } : i + 1;
    });
    if (j === k + 1) return -1;
    if (code(text, j) === 0x29) return j + 1;
    const t = skipBlank(text, j);
    if (t === j || code(text, t) !== QUOTE) return -1;
    const q = titleEnd(text, t, "md-url-title");
    return q >= 0 && code(text, q) === 0x29 ? q + 1 : -1;
  }
  const b = isBlank(code(text, k)) ? k + 1 : k;
  if (code(text, b) !== 0x5b) return -1;
  const e2 = unitsEndMemo(text, b + 1, BRACKET_CLOSE, "md-url-text");
  return e2 === b + 1 || code(text, e2) !== BRACKET_CLOSE ? -1 : e2 + 1;
}

/** The next `[`, or a `!` right before one, at `i` or later. */
function nextLink(text: string, i: number): number {
  const q = nextOccurrence(text, "[", i);
  if (q < 0) return -1;
  return q - 1 >= i && text.charCodeAt(q - 1) === 0x21 ? q - 1 : q;
}

/** The next `~` at `i` or later. */
const nextTilde = (text: string, i: number) => nextOccurrence(text, "~", i);

const bold = inline(nextOfTwo("__", "**"), boldCore);
const italic = inline(nextOfTwo("_", "*"), italicCore);
const strike = inline(nextTilde, strikeCore);
const url = inline(nextLink, urlCore);

// ------------------------------------------------------------------------------ code-snippet

/** `[^`\r\n]` */
const isSnippetChar = (c: number) => c >= 0 && c !== BACKTICK && c !== LF && c !== CR;

/**
 * `(^|[^\\`])(?:``[^`\r\n]+(?:`[^`\r\n]+)*``(?!`)|`[^`\r\n]+`(?!`))`. The core starts a run of
 * backticks: one opens the single form, two the double one. In the double form the loop
 * continues over each single backtick followed by a body character, and stops at the first
 * place it can't: only there can ``` `` ``` close it (where it continued, the second backtick
 * was a body character).
 */
const codeSnippet: Matcher = (text, from) => {
  for (
    let c = nextOccurrence(text, "`", from === 0 ? 0 : from + 1);
    c >= 0;
    c = nextOccurrence(text, "`", c + 1)
  ) {
    if (c > 0) {
      const before = text.charCodeAt(c - 1);
      if (before === BACKSLASH || before === BACKTICK || c - 1 < from) continue;
    }
    if (code(text, c + 1) === BACKTICK) {
      if (!isSnippetChar(code(text, c + 2))) continue;
      const b = memoized(memo(text, "md-snippet-double"), c + 2, (k) => {
        const ch = code(text, k);
        if (isSnippetChar(ch)) return k + 1;
        return ch === BACKTICK && isSnippetChar(code(text, k + 1)) ? k + 1 : { done: k };
      });
      if (
        code(text, b) === BACKTICK &&
        code(text, b + 1) === BACKTICK &&
        code(text, b + 2) !== BACKTICK
      )
        return { index: c, length: b + 2 - c };
      continue;
    }
    if (!isSnippetChar(code(text, c + 1))) continue;
    const e = memoized(memo(text, "md-snippet-single"), c + 1, (k) =>
      isSnippetChar(code(text, k)) ? k + 1 : { done: k },
    );
    if (code(text, e) === BACKTICK && code(text, e + 1) !== BACKTICK)
      return { index: c, length: e + 1 - c };
  }
  return null;
};

// ------------------------------------------------------------------------- front matter

/** `(^(?:\s*[\r\n])?)---(?!.)[\s\S]*?[\r\n]---(?!.)` (greedy: only from the text's start) */
const frontMatterBlock: Matcher = (text, from) => {
  if (from !== 0) return null;
  const w = skipSpace(text, 0);
  if (!text.startsWith("---", w)) return null;
  if (w > 0 && !isCrLf(text.charCodeAt(w - 1))) return null;
  if (isDot(code(text, w + 3))) return null;
  for (let k = w + 3; k < text.length; k++) {
    if (!isCrLf(text.charCodeAt(k))) continue;
    if (text.startsWith("---", k + 1) && !isDot(code(text, k + 4)))
      return { index: w, length: k + 4 - w };
  }
  return null;
};

const frontMatterInside: Grammar = {
  // `^---|---$`
  punctuation: {
    match: (text, from) => {
      if (from === 0 && text.startsWith("---")) return { index: 0, length: 3 };
      const s = text.length - 3;
      return s >= from && s >= 0 && text.endsWith("---") ? { index: s, length: 3 } : null;
    },
  },
  // `\S+(?:\s+\S+)*`: from the first non-space to the end of the last
  "front-matter": {
    match: (text, from) => {
      const s = skipSpace(text, from);
      if (s >= text.length) return null;
      let e = text.length;
      while (isSpace(text.charCodeAt(e - 1))) e--;
      return { index: s, length: e - s };
    },
    alias: ["yaml", "language-yaml"],
  },
};

// --------------------------------------------------------------------------- blockquote

/** `^>(?:[\t ]*>)*` (m flag) */
const blockquote: Matcher = (text, from) => {
  for (let p = text.indexOf(">", from); p >= 0; p = text.indexOf(">", p + 1)) {
    if (!isLineStart(text, p)) continue;
    let k = p + 1;
    for (;;) {
      const t = skipBlank(text, k);
      if (code(text, t) !== 0x3e) break;
      k = t + 1;
    }
    return { index: p, length: k - p };
  }
  return null;
};

// -------------------------------------------------------------------------------- table

/**
 * One unit of a table cell at `i`: `\\.`, ``` ``(?:[^`\r\n]|`(?!`))+`` ```, `` `[^`\r\n]+` `` or
 * `[^\\|\r\n`]`. The end, or -1. A backtick has one way: two open the double form (whose body
 * can't hold two backticks in a row, so the first pair after it closes it), one the single form.
 */
function cellUnit(text: string, i: number): number {
  const c = code(text, i);
  if (c < 0 || c === PIPE || isCrLf(c)) return -1;
  if (c === BACKSLASH) return isDot(code(text, i + 1)) ? i + 2 : -1;
  if (c !== BACKTICK) return i + 1;
  if (code(text, i + 1) === BACKTICK) {
    let k = i + 2;
    for (;;) {
      const d = code(text, k);
      if (d < 0 || isCrLf(d)) break;
      if (d === BACKTICK && code(text, k + 1) === BACKTICK) break;
      k++;
    }
    return k > i + 2 && code(text, k) === BACKTICK && code(text, k + 1) === BACKTICK ? k + 2 : -1;
  }
  let k = i + 1;
  while (isSnippetChar(code(text, k))) k++;
  return k > i + 1 && code(text, k) === BACKTICK ? k + 1 : -1;
}

/**
 * A table cell (units, at least one) at `i`: the end, or -1. Where the units from a position end
 * doesn't depend on where the cell started: memoized (every U+2028 is a line start where a row
 * may begin, and a row's cells run to the line's `\n`).
 */
function cellEnd(text: string, i: number): number {
  const e = cellUnit(text, i);
  if (e < 0) return -1;
  return memoized(memo(text, "md-cell"), e, (k) => {
    const n = cellUnit(text, k);
    return n < 0 ? { done: k } : n;
  });
}

/**
 * A table row `\|?CELL(?:\|CELL)+\|?(?:(?:\n|\r\n?)|(?![\s\S]))` at `p`: the end, or -1. Cells
 * hold no `|` outside escapes and code, so where they end is fixed; whatever the loop gives back
 * leaves a cell's character where a `|` or the line's end has to be. The loop's end after the
 * first `|CELL` is memoized like the cells.
 */
function rowEnd(text: string, p: number): number {
  let k = p;
  if (code(text, k) === PIPE) k++;
  k = cellEnd(text, k);
  if (k < 0 || code(text, k) !== PIPE) return -1;
  k = cellEnd(text, k + 1);
  if (k < 0) return -1;
  k = memoized(memo(text, "md-row"), k, (j) => {
    const e = code(text, j) === PIPE ? cellEnd(text, j + 1) : -1;
    return e < 0 ? { done: j } : e;
  });
  if (code(text, k) === PIPE) k++;
  if (k === text.length) return k;
  return newlineEnd(text, k);
}

/** `[ \t]*:?-{3,}:?[ \t]*` at `i`: the end, or -1. */
function alignEnd(text: string, i: number): number {
  let k = skipBlank(text, i);
  if (code(text, k) === COLON) k++;
  const d = k;
  while (code(text, k) === DASH) k++;
  if (k - d < 3) return -1;
  if (code(text, k) === COLON) k++;
  return skipBlank(text, k);
}

/** The line under the header `\|?ALIGN(?:\|ALIGN)+\|?(?:\n|\r\n?)` at `p`: the end, or -1. */
function tableLineEnd(text: string, p: number): number {
  let k = p;
  if (code(text, k) === PIPE) k++;
  k = alignEnd(text, k);
  if (k < 0) return -1;
  let n = 0;
  while (code(text, k) === PIPE) {
    const e = alignEnd(text, k + 1);
    if (e < 0) break;
    k = e;
    n++;
  }
  if (!n) return -1;
  if (code(text, k) === PIPE) k++;
  return newlineEnd(text, k);
}

/** The rows after `k` (`(?:ROW)*`): where they end. */
function rowsEnd(text: string, k: number): number {
  for (let e = rowEnd(text, k); e >= 0 && e > k; e = rowEnd(text, k)) k = e;
  return k;
}

/** `^ROW LINE (?:ROW)*` (m flag) */
const table: Matcher = (text, from) => {
  for (let p = lineStartFrom(text, from); p >= 0; p = nextLineStart(text, p)) {
    const r = rowEnd(text, p);
    if (r < 0) continue;
    const l = tableLineEnd(text, r);
    if (l < 0) continue;
    return { index: p, length: rowsEnd(text, l) - p };
  }
  return null;
};

/** `(?:\\.|``…``|`…`|[^\\|\r\n`])+`: the first cell at `from` or later. */
const tableCell: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const e = cellEnd(text, s);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

/** `\|` */
const pipe = literal("|");

/** `\||:?-{3,}:?` */
const tableLinePunctuation: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === PIPE) return { index: s, length: 1 };
    if (c !== COLON && c !== DASH) continue;
    const d = c === COLON ? s + 1 : s;
    let k = d;
    while (code(text, k) === DASH) k++;
    if (k - d < 3) continue;
    if (code(text, k) === COLON) k++;
    return { index: s, length: k - s };
  }
  return null;
};

// ---------------------------------------------------------------------------------- code

/** `(?: {4}|\t).+(?:(?:\n|\r\n?)(?: {4}|\t).+)*` at `b`: the end, or -1. */
function indentedEnd(text: string, b: number): number {
  const line = (i: number): number => {
    const k = code(text, i) === TAB ? i + 1 : text.startsWith("    ", i) ? i + 4 : -1;
    if (k < 0) return -1;
    const e = nextLineEnd(text, k);
    return e > k ? e : -1;
  };
  let e = line(b);
  if (e < 0) return -1;
  for (;;) {
    const n = newlineEnd(text, e);
    if (n < 0) return e;
    const next = line(n);
    if (next < 0) return e;
    e = next;
  }
}

/**
 * `((?:^|\n)[ \t]*\n|(?:^|\r\n?)[ \t]*\r\n?)` + the indented body: at each start, the
 * lookbehind's choices in the regex's order, each with the body after it.
 */
const indentedCode: Matcher = (text, from) => {
  const tryBody = (b: number): Match | null => {
    const e = indentedEnd(text, b);
    return e < 0 ? null : { index: b, length: e - b };
  };
  // `[ \t]*\r\n?` from `i`: the body after `\r\n`, or after `\r` alone
  const afterCr = (i: number): Match | null => {
    const q = skipBlank(text, i);
    if (code(text, q) !== CR) return null;
    if (code(text, q + 1) === LF) return tryBody(q + 2);
    return tryBody(q + 1);
  };
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (s !== 0 && !isCrLf(c)) continue;
    let m: Match | null = null;
    // `(?:^|\n)[ \t]*\n`
    if (s === 0) {
      const q = skipBlank(text, 0);
      if (code(text, q) === LF) m = tryBody(q + 1);
    }
    if (!m && c === LF) {
      const q = skipBlank(text, s + 1);
      if (code(text, q) === LF) m = tryBody(q + 1);
    }
    // `(?:^|\r\n?)[ \t]*\r\n?`
    if (!m && s === 0) m = afterCr(0);
    if (!m && c === CR) m = afterCr(code(text, s + 1) === LF ? s + 2 : s + 1);
    if (m) return m;
  }
  return null;
};

/** `^```$` at `e` (m flag): a line of three backticks. */
function fenceLineAt(text: string, e: number): boolean {
  return text.startsWith("```", e) && isLineStart(text, e) && !isDot(code(text, e + 3));
}

/** `^```[\s\S]*?^```$` (m flag) */
const fencedCode: Matcher = (text, from) => {
  // the first ``` at a line start from `i`, and the first closing line from `i`: neither
  // depends on where the search started
  const open = (i: number) => {
    const first = nextOccurrence(text, "```", i);
    if (first < 0) return -1;
    return memoized(memo(text, "md-fence-open"), first, (k) => {
      if (isLineStart(text, k)) return { done: k };
      const n = nextOccurrence(text, "```", k + 1);
      return n < 0 ? { done: -1 } : n;
    });
  };
  const s = open(from);
  if (s < 0) return null;
  const first = nextOccurrence(text, "```", s + 3);
  if (first < 0) return null;
  const e = memoized(memo(text, "md-fence-close"), first, (k) => {
    if (fenceLineAt(text, k)) return { done: k };
    const n = nextOccurrence(text, "```", k + 1);
    return n < 0 ? { done: -1 } : n;
  });
  // no closing line after this opener: none after a later one either
  return e < 0 ? null : { index: s, length: e + 3 - s };
};

/**
 * `(?=(?:\n|\r\n?)^```$)` at the first position `from` or later where it holds: the lookahead's
 * start, or -1.
 */
function blockClose(text: string, from: number): number {
  for (let i = text.indexOf("```", from + 1); i >= 0; i = text.indexOf("```", i + 1)) {
    if (isDot(code(text, i + 3))) continue;
    const before = code(text, i - 1);
    if (before === LF) {
      if (code(text, i - 2) === CR && i - 2 >= from) return i - 2;
      if (i - 1 >= from) return i - 1;
    } else if (before === CR && i - 1 >= from) {
      return i - 1;
    }
  }
  return -1;
}

/** `^(```.*(?:\n|\r\n?))[\s\S]+?(?=(?:\n|\r\n?)^```$)` (m flag) */
const codeBlock: Matcher = (text, from) => {
  for (let s = lineStartFrom(text, from); s >= 0; s = nextLineStart(text, s)) {
    if (!text.startsWith("```", s)) continue;
    const e = nextLineEnd(text, s + 3);
    const c = code(text, e);
    if (!isCrLf(c)) continue;
    // `\r\n`, then `\r` alone (the body then starts with the `\n`)
    const starts = c === CR && code(text, e + 1) === LF ? [e + 2, e + 1] : [e + 1];
    for (const b of starts) {
      const q = blockClose(text, b + 1);
      if (q >= 0) return { index: b, length: q - b };
    }
    // a later opener's body starts later: no closing line for it either
    return null;
  }
  return null;
};

/** `^(```).+` */
const codeLanguage: Matcher = (text, from) => {
  if (from !== 0 || !text.startsWith("```")) return null;
  const e = nextLineEnd(text, 3);
  return e > 3 ? { index: 3, length: e - 3 } : null;
};

// ------------------------------------------------------------------------- titles, hr, lists

/** `\S.*(?:\n|\r\n?)(?:==+|--+)(?=[ \t]*$)` (m flag) */
const setextTitle: Matcher = (text, from) => {
  for (let i = from; ;) {
    const s = skipSpace(text, i);
    if (s >= text.length) return null;
    const e = nextLineEnd(text, s);
    const n = newlineEnd(text, e);
    if (n >= 0) {
      const d = code(text, n);
      if (d === 0x3d || d === DASH) {
        let k = n;
        while (code(text, k) === d) k++;
        const t = skipBlank(text, k);
        if (k - n >= 2 && !isDot(code(text, t))) return { index: s, length: k - s };
      }
    }
    if (e >= text.length) return null;
    i = e + 1;
  }
};

/** `==+$|--+$` */
const setextPunctuation: Matcher = (text, from) => {
  const n = text.length;
  const c = code(text, n - 1);
  if (c !== 0x3d && c !== DASH) return null;
  let r = n - 1;
  while (r > 0 && text.charCodeAt(r - 1) === c) r--;
  const s = Math.max(r, from);
  return n - s >= 2 ? { index: s, length: n - s } : null;
};

/**
 * `(^\s*)X` (m flag) where X starts with a non-space: at each line start from `from` on, `\s*`
 * (across lines) and then `core` at its end. Line starts inside that run of spaces lead to the
 * same place.
 */
function afterLineSpaces(core: (text: string, h: number) => number): Matcher {
  return (text, from) => {
    for (let p = lineStartFrom(text, from); p >= 0;) {
      const h = skipSpace(text, p);
      if (h >= text.length) return null;
      const end = core(text, h);
      if (end >= 0) return { index: h, length: end - h };
      p = nextLineStart(text, h);
    }
    return null;
  };
}

/** `#.+` */
const atxTitle = afterLineSpaces((text, h) => {
  if (code(text, h) !== 0x23) return -1;
  const e = nextLineEnd(text, h + 1);
  return e > h + 1 ? e : -1;
});

/** `^#+|#+$` */
const atxPunctuation: Matcher = (text, from) => {
  if (from === 0 && code(text, 0) === 0x23) {
    let k = 1;
    while (code(text, k) === 0x23) k++;
    return { index: 0, length: k };
  }
  const n = text.length;
  let r = n;
  while (r > 0 && text.charCodeAt(r - 1) === 0x23) r--;
  const s = Math.max(r, from);
  return s < n ? { index: s, length: n - s } : null;
};

/** `(?=\s*$)` at `k` (m flag): spaces up to a line terminator or the end. */
function spacesToLineEnd(text: string, k: number): boolean {
  for (; k < text.length; k++) {
    const c = text.charCodeAt(k);
    if (isLineTerminator(c)) return true;
    if (!isSpace(c)) return false;
  }
  return true;
}

/** `([*-])(?:[\t ]*\2){2,}(?=\s*$)`: the repetition is all of it or nothing */
const hr = afterLineSpaces((text, h) => {
  const c = code(text, h);
  if (c !== STAR && c !== DASH) return -1;
  let k = h + 1;
  let n = 0;
  for (;;) {
    const t = skipBlank(text, k);
    if (code(text, t) !== c) break;
    k = t + 1;
    n++;
  }
  return n >= 2 && spacesToLineEnd(text, k) ? k : -1;
});

/** `(?:[*+-]|\d+\.)(?=[\t ].)` */
const list = afterLineSpaces((text, h) => {
  const c = code(text, h);
  let k = -1;
  if (c === STAR || c === 0x2b || c === DASH) k = h + 1;
  else if (isDigit(c)) {
    k = h + 1;
    while (isDigit(code(text, k))) k++;
    k = code(text, k) === 0x2e ? k + 1 : -1;
  }
  return k >= 0 && isBlank(code(text, k)) && isDot(code(text, k + 1)) ? k : -1;
});

// ------------------------------------------------------------------------- url-reference

/**
 * `"(?:\\.|[^"\\])*"`, `'…'` or `\(…\)` at `q` in a fragment: the end, or -1. Memoized on the text
 * the fragment is part of (one memo per kind): a pattern that isn't greedy cuts new fragments
 * after each match.
 */
function referenceTitleEnd(text: string, q: number): number {
  const c = code(text, q);
  const close = c === 0x28 ? 0x29 : c;
  const [root, offset] = located(text);
  const name = c === QUOTE ? "md-ref-double" : c === 0x27 ? "md-ref-single" : "md-ref-paren";
  const e = memoized(memo(root, name), q + 1 + offset, (k) => quotedStep(root, k, close));
  return inFragment(e, offset, text.length);
}

/**
 * `!?\[[^\]]+\]:[\t ]+(?:\S+|<(?:\\.|[^>\\])+>)(?:[\t ]+(?:"…"|'…'|\(…\)))?`. `\S+` takes a `<`
 * too, so the second alternative never runs; the title is optional, so `\S+` keeps its length.
 */
const urlReference: Matcher = (text, from) => {
  for (let q = text.indexOf("[", from); q >= 0; q = text.indexOf("[", q + 1)) {
    const close = nextOccurrence(text, "]", q + 1);
    // no `]` after this `[`: none after a later one either
    if (close < 0) return null;
    if (close === q + 1 || code(text, close + 1) !== COLON) continue;
    const t = skipBlank(text, close + 2);
    if (t === close + 2 || t >= text.length || isSpace(text.charCodeAt(t))) continue;
    let e = t;
    while (e < text.length && !isSpace(text.charCodeAt(e))) e++;
    const u = skipBlank(text, e);
    if (u > e) {
      const c = code(text, u);
      if (c === QUOTE || c === 0x27 || c === 0x28) {
        const end = referenceTitleEnd(text, u);
        if (end >= 0) e = end;
      }
    }
    const start = q - 1 >= from && text.charCodeAt(q - 1) === 0x21 ? q - 1 : q;
    return { index: start, length: e - start };
  }
  return null;
};

const urlReferenceInside: Grammar = {
  // `^(!?\[)[^\]]+`
  variable: {
    match: (text, from) => {
      if (from !== 0) return null;
      const b =
        code(text, 0) === 0x21 && code(text, 1) === 0x5b ? 2 : code(text, 0) === 0x5b ? 1 : -1;
      if (b < 0) return null;
      let e = text.indexOf("]", b);
      if (e < 0) e = text.length;
      return e > b ? { index: b, length: e - b } : null;
    },
  },
  // `(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^)\\])*\))$`
  // Only an opener of the kind the text ends with can match; its body scan is memoized (one memo
  // per kind): `[a]: ((((…` would otherwise scan from every `(` to the end (Prism does).
  string: {
    match: (text, from) => {
      const n = text.length;
      const last = code(text, n - 1);
      if (last !== QUOTE && last !== 0x27 && last !== 0x29) return null;
      const open = last === 0x29 ? "(" : last === QUOTE ? '"' : "'";
      const m = memo(text, `md-ref-in-${open}`);
      for (let s = text.indexOf(open, from); s >= 0; s = text.indexOf(open, s + 1)) {
        if (memoized(m, s + 1, (k) => quotedStep(text, k, last)) === n)
          return { index: s, length: n - s };
      }
      return null;
    },
  },
  // `^[\[\]!:]|[<>]`
  punctuation: {
    match: (text, from) => {
      if (from === 0) {
        const c = code(text, 0);
        if (c === 0x5b || c === BRACKET_CLOSE || c === 0x21 || c === COLON)
          return { index: 0, length: 1 };
      }
      for (let s = from; s < text.length; s++) {
        const c = text.charCodeAt(s);
        if (c === 0x3c || c === 0x3e) return { index: s, length: 1 };
      }
      return null;
    },
  },
};

// ---------------------------------------------------------------------- inline insides

/** `(^.{n})[\s\S]+(?=.{n}$)`: the content between `n` characters at each end. */
function between(n: number): Matcher {
  return (text, from) => {
    if (from !== 0) return null;
    const len = text.length;
    if (len < 2 * n + 1) return null;
    for (let i = 0; i < n; i++) {
      if (!isDot(text.charCodeAt(i)) || !isDot(text.charCodeAt(len - 1 - i))) return null;
    }
    return { index: n, length: len - 2 * n };
  };
}

/** `\*\*|__` */
const boldPunctuation: Matcher = (text, from) => {
  for (let s = from; s + 1 < text.length; s++) {
    const c = text.charCodeAt(s);
    if ((c === STAR || c === UNDERSCORE) && text.charCodeAt(s + 1) === c)
      return { index: s, length: 2 };
  }
  return null;
};

/** `[*_]` */
const italicPunctuation: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === STAR || c === UNDERSCORE) return { index: s, length: 1 };
  }
  return null;
};

/** `(^~~?)[\s\S]+(?=\1$)`: `~~` first, then `~` */
const strikeContent: Matcher = (text, from) => {
  if (from !== 0 || code(text, 0) !== TILDE) return null;
  const n = text.length;
  if (code(text, 1) === TILDE && n - 2 >= 3 && text.endsWith("~~"))
    return { index: 2, length: n - 4 };
  if (n - 1 >= 2 && text.endsWith("~")) return { index: 1, length: n - 2 };
  return null;
};

/** `~~?` */
const strikePunctuation: Matcher = (text, from) => {
  const s = text.indexOf("~", from);
  if (s < 0) return null;
  return { index: s, length: code(text, s + 1) === TILDE ? 2 : 1 };
};

const urlInside: Grammar = {
  // `^!`
  operator: {
    match: (text, from) => (from === 0 && code(text, 0) === 0x21 ? { index: 0, length: 1 } : null),
  },
  // `(^\[)[^\]]+(?=\])`
  content: {
    match: (text, from) => {
      if (from !== 0 || code(text, 0) !== 0x5b) return null;
      const e = text.indexOf("]", 1);
      return e > 1 ? { index: 1, length: e - 1 } : null;
    },
    inside: {},
  },
  // `(^\][ \t]?\[)[^\]]+(?=\]$)`
  variable: {
    match: (text, from) => {
      if (from !== 0 || code(text, 0) !== BRACKET_CLOSE) return null;
      const b = isBlank(code(text, 1)) ? 2 : 1;
      if (code(text, b) !== 0x5b) return null;
      const e = text.indexOf("]", b + 1);
      return e > b + 1 && e === text.length - 1 ? { index: b + 1, length: e - b - 1 } : null;
    },
  },
  // `(^\]\()[^\s)]+`
  url: {
    match: (text, from) => {
      if (from !== 0 || !text.startsWith("](")) return null;
      let e = 2;
      while (e < text.length && text.charCodeAt(e) !== 0x29 && !isSpace(text.charCodeAt(e))) e++;
      return e > 2 ? { index: 2, length: e - 2 } : null;
    },
  },
  // `(^[ \t]+)"(?:\\.|[^"\\])*"(?=\)$)`
  string: {
    match: (text, from) => {
      if (from !== 0) return null;
      const t = skipBlank(text, 0);
      if (t === 0 || code(text, t) !== QUOTE) return null;
      let k = t + 1;
      for (;;) {
        const r = quotedStep(text, k, QUOTE);
        if (typeof r !== "number") {
          k = r.done;
          break;
        }
        k = r;
      }
      return k >= 0 && k === text.length - 1 && code(text, k) === 0x29
        ? { index: t, length: k - t }
        : null;
    },
  },
};

// -------------------------------------------------------------------------------- grammar

export const markdown: Grammar = {};

const urlPattern: Pattern = { match: url, greedy: true, inside: urlInside };
const boldPattern: Pattern = {
  match: bold,
  greedy: true,
  inside: { content: { match: between(2), inside: {} }, punctuation: { match: boldPunctuation } },
};
const italicPattern: Pattern = {
  match: italic,
  greedy: true,
  inside: { content: { match: between(1), inside: {} }, punctuation: { match: italicPunctuation } },
};
const strikePattern: Pattern = {
  match: strike,
  greedy: true,
  inside: {
    content: { match: strikeContent, inside: {} },
    punctuation: { match: strikePunctuation },
  },
};
const codeSnippetPattern: Pattern = {
  match: codeSnippet,
  greedy: true,
  alias: ["code", "keyword"],
};

// each one's content holds the others (prism-markdown.js's forEach, in its order)
{
  const all: Record<string, Pattern> = {
    url: urlPattern,
    bold: boldPattern,
    italic: italicPattern,
    strike: strikePattern,
    "code-snippet": codeSnippetPattern,
  };
  for (const token of ["url", "bold", "italic", "strike"]) {
    const content = all[token]!.inside!.content as Pattern;
    for (const inside of ["url", "bold", "italic", "strike", "code-snippet"]) {
      if (inside !== token) content.inside![inside] = all[inside];
    }
  }
}

const tableRowsInside: Grammar = {
  "table-data": { match: tableCell, inside: markdown },
  punctuation: { match: pipe },
};

Object.assign(markdown, {
  comment: markup.comment,
  "front-matter-block": {
    match: frontMatterBlock,
    greedy: true,
    inside: frontMatterInside,
  },
  blockquote: { match: blockquote, alias: "punctuation" },
  table: {
    match: table,
    inside: {
      // `^(ROW LINE)(?:ROW)*$`
      "table-data-rows": {
        match: (text, from) => {
          if (from !== 0) return null;
          const r = rowEnd(text, 0);
          if (r < 0) return null;
          const l = tableLineEnd(text, r);
          if (l < 0 || rowsEnd(text, l) !== text.length) return null;
          return { index: l, length: text.length - l };
        },
        inside: tableRowsInside,
      },
      // `^(ROW)LINE$`
      "table-line": {
        match: (text, from) => {
          if (from !== 0) return null;
          const r = rowEnd(text, 0);
          if (r < 0 || tableLineEnd(text, r) !== text.length) return null;
          return { index: r, length: text.length - r };
        },
        inside: { punctuation: { match: tableLinePunctuation } },
      },
      // `^ROW$`
      "table-header-row": {
        match: (text, from) =>
          from === 0 && rowEnd(text, 0) === text.length ? { index: 0, length: text.length } : null,
        inside: {
          "table-header": { match: tableCell, alias: "important", inside: markdown },
          punctuation: { match: pipe },
        },
      },
    },
  },
  code: [
    { match: indentedCode, alias: "keyword" },
    {
      match: fencedCode,
      greedy: true,
      inside: {
        "code-block": { match: codeBlock },
        "code-language": { match: codeLanguage },
        punctuation: { match: literal("```") },
      },
    },
  ],
  title: [
    {
      match: setextTitle,
      alias: "important",
      inside: { punctuation: { match: setextPunctuation } },
    },
    { match: atxTitle, alias: "important", inside: { punctuation: { match: atxPunctuation } } },
  ],
  hr: { match: hr, alias: "punctuation" },
  list: { match: list, alias: "punctuation" },
  "url-reference": { match: urlReference, alias: "url", inside: urlReferenceInside },
  bold: boldPattern,
  italic: italicPattern,
  strike: strikePattern,
  "code-snippet": codeSnippetPattern,
  url: urlPattern,
  prolog: markup.prolog,
  // markup's, but its internal subset is markdown here (Prism's copy refers to the copy)
  doctype: { ...(markup.doctype as Pattern), inside: doctypeInside(markdown) },
  style: markup.style,
  script: markup.script,
  cdata: markup.cdata,
  tag: markup.tag,
  entity: markup.entity,
} satisfies Grammar);

// ---------------------------------------------------------------------------------- hooks

/**
 * The fence's language as prism-markdown.js reads it: `\b#` becomes `sharp`, `\b\+\+` becomes
 * `pp`, then the first `[a-z][\w-]*` (`i` flag: ASCII letters only), lower case.
 */
export function fenceLanguage(name: string): string {
  let a = "";
  for (let i = 0; i < name.length; i++) {
    const c = name[i]!;
    a += c === "#" && i > 0 && isWord(name.charCodeAt(i - 1)) ? "sharp" : c;
  }
  let b = "";
  for (let i = 0; i < a.length;) {
    if (a[i] === "+" && a[i + 1] === "+" && i > 0 && isWord(a.charCodeAt(i - 1))) {
      b += "pp";
      i += 2;
    } else {
      b += a[i];
      i++;
    }
  }
  const isLetter = (c: number) => (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
  let s = 0;
  while (s < b.length && !isLetter(b.charCodeAt(s))) s++;
  if (s >= b.length) return "";
  let e = s + 1;
  while (e < b.length && (isWord(b.charCodeAt(e)) || b.charCodeAt(e) === DASH)) e++;
  return b.slice(s, e).toLowerCase();
}

/**
 * prism-markdown.js's after-tokenize hook: a `code` token made of ```` ``` ````, `code-language`,
 * a line break and `code-block` gets `language-<name>` on its `code-block`. It walks into every
 * token but `code` ones (without recursion here).
 */
export function markdownHook(tokens: TokenStream): void {
  const work: TokenStream[] = [tokens];
  for (let list = work.pop(); list; list = work.pop()) {
    for (const token of list) {
      if (typeof token === "string") continue;
      if (token.type !== "code") {
        if (typeof token.content !== "string") work.push(token.content);
        continue;
      }
      if (typeof token.content === "string") continue;
      const lang = token.content[1];
      const block = token.content[3];
      if (
        !(lang instanceof Token) ||
        !(block instanceof Token) ||
        lang.type !== "code-language" ||
        block.type !== "code-block" ||
        typeof lang.content !== "string"
      )
        continue;
      const alias = `language-${fenceLanguage(lang.content)}`;
      if (block.alias === undefined) block.alias = [alias];
      else if (typeof block.alias === "string") block.alias = [block.alias, alias];
      else block.alias.push(alias);
    }
  }
}

/**
 * prism-markdown.js's wrap hook: a `code-block` with a `language-<name>` class is written as
 * `Prism.highlight(textContent(html), languages[name], name)`. Its HTML is the encoded text (`&`
 * and `<` as entities, U+00A0 as a space), and textContent decodes exactly those entities again:
 * the code is the block's text with U+00A0 as a space.
 */
export function markdownWrap(token: Token): { code: string; language: string } | undefined {
  if (token.type !== "code-block" || typeof token.content !== "string") return undefined;
  const aliases =
    token.alias === undefined ? [] : Array.isArray(token.alias) ? token.alias : [token.alias];
  for (const cls of [token.type, ...aliases]) {
    // `/language-(.+)/`: the class's rest after the first `language-`, if any (no line breaks
    // in a class made from `[\w-]`)
    const i = cls.indexOf("language-");
    if (i < 0) continue;
    const language = cls.slice(i + 9);
    if (!language) continue;
    return { code: token.content.replaceAll("\u00a0", " "), language };
  }
  return undefined;
}

export const definition: LanguageDefinition = {
  prism: "markdown",
  grammar: markdown,
  hook: markdownHook,
  wrap: markdownWrap,
};
