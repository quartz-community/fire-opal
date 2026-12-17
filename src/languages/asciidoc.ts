// AsciiDoc as Obsidian has it: prism-asciidoc.js (no other component changes it). Token types in
// Obsidian's order (`scripts/dump-grammar.ts asciidoc 5`): `comment-block`, `table`,
// `passthrough-block`, `literal-block`, `other-block`, `list-punctuation`, `list-label`,
// `indented-block`, `comment`, `title`, `attribute-entry`, `attributes`, `hr`, `page-break`,
// `admonition`, `callout` (two patterns), `macro`, `inline`, `replacement`, `entity`,
// `line-continuation`. No pattern is greedy, so there are no rematches: every pattern runs on the
// text between the tokens the earlier ones found (`^` and `$` with `m` see that text's edges as
// line edges). The inside grammars share Prism's objects: `attributes` is one pattern (at the top
// and inside `inline`), its inside is also `macro > attributes`'s, and the `rest` of `table`,
// `other-block`, `passthrough-block`, `literal-block`, `title` and `interpreted` lists the top
// level's own patterns. The component's `wrap` hook (an entity's `title`) is markup's, which
// `render.ts` applies to every `entity` token.
//
// Long scans (quoted texts, attribute lists, the bodies of inline quotes) end where they end
// whatever position they started from, and the patterns that start them are not greedy: every
// match leaves a new fragment, so these scans are memoized on the whole text the fragment is part
// of (`located`) and mapped back to the fragment (see `inFragment`).
import { at, isDigit, isLineStart, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import {
  INDEX_MIN_LENGTH,
  indexOf,
  located,
  memo,
  memoized,
  nextLineEnd,
  nextOccurrence,
} from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const LF = 0x0a;
const CR = 0x0d;
const SPACE = 0x20;
const TAB = 0x09;
const BACKSLASH = 0x5c;
const QUOTE = 0x22;
const APOSTROPHE = 0x27;
const BACKTICK = 0x60;
const DOLLAR = 0x24;
const OPEN_BRACKET = 0x5b;
const CLOSE_BRACKET = 0x5d;
const COLON = 0x3a;
const EQUALS = 0x3d;
const PLUS = 0x2b;
const DOT = 0x2e;
const UNDERSCORE = 0x5f;
const STAR = 0x2a;
const HASH = 0x23;

/** The code unit at `i`, or -1 outside the text. */
const c = at;

/** `\r` or `\n`: what `(?:\r?\n|\r)` starts with. */
const isNl = (ch: number) => ch === LF || ch === CR;

/** The length of `(?:\r?\n|\r)` at `i` (a CR or LF): `\r\n` is one. */
function nlLength(text: string, i: number): number {
  return text.charCodeAt(i) === CR && c(text, i + 1) === LF ? 2 : 1;
}

/** `$` with `m`: the end of the text or a line terminator. */
function isEol(text: string, i: number): boolean {
  return i >= text.length || isLineTerminator(text.charCodeAt(i));
}

/** `[a-z]` with `i` (no `u`: ASCII only). */
const isLetter = (ch: number) => (ch >= 0x61 && ch <= 0x7a) || (ch >= 0x41 && ch <= 0x5a);
/** `[a-z\d]` with `i`. */
const isAlnumI = (ch: number) => isLetter(ch) || isDigit(ch);
/** `[a-z\d]` (case-sensitive). */
const isLowerAlnum = (ch: number) => (ch >= 0x61 && ch <= 0x7a) || isDigit(ch);

/** The end of the run of `ch` at `i`. */
function runEnd(text: string, i: number, ch: number): number {
  while (i < text.length && text.charCodeAt(i) === ch) i++;
  return i;
}

/** The end of `[ \t]*` at `i`. */
function blanksEnd(text: string, i: number): number {
  while (i < text.length) {
    const ch = text.charCodeAt(i);
    if (ch !== SPACE && ch !== TAB) break;
    i++;
  }
  return i;
}

/** The first value in `sorted` at or after `x`: its index. */
function lowerBound(sorted: Int32Array, x: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * `f` at each line start (`^` with `m`) from `from` on: the first match. Each pattern goes over a
 * fragment once (every match leaves a new fragment after it): a long one's lines come from the
 * text's table of line ends, a short one's from a walk.
 */
function atLineStarts(text: string, from: number, f: (p: number) => Match | null): Match | null {
  const n = text.length;
  let p = from;
  if (!isLineStart(text, p)) p = nextLineEnd(text, p) + 1;
  const [root, offset] = located(text);
  const ends = n >= INDEX_MIN_LENGTH ? lineEnds(root, text, p) : undefined;
  if (!ends) {
    while (p <= n) {
      const m = f(p);
      if (m) return m;
      while (p < n && !isLineTerminator(text.charCodeAt(p))) p++;
      p++;
    }
    return null;
  }
  for (let j = lowerBound(ends, p + offset); p <= n; j++) {
    const m = f(p);
    if (m) return m;
    while (j < ends.length && ends[j]! < p + offset) j++;
    if (j >= ends.length) break;
    p = ends[j]! - offset + 1;
  }
  return null;
}

/** The line ends of `root` (`text` is it or a fragment of it), from the text index. */
function lineEnds(root: string, text: string, p: number): Int32Array | undefined {
  const index = indexOf(root);
  if (!index) return undefined;
  if (!index.lineEnds) nextLineEnd(text, p);
  return index.lineEnds;
}

/** `^X` with `m`, where `end(p)` gives the end of `X` at a line start `p` (or -1). */
function lineStart(end: (text: string, p: number) => number): Matcher {
  return (text, from) =>
    atLineStarts(text, from, (p) => {
      const e = end(text, p);
      return e < 0 ? null : { index: p, length: e - p };
    });
}

/** `(^[ \t]*)X` with `m` (lookbehind): `end(q)` gives the end of `X` after the blanks (or -1). */
function afterIndent(end: (text: string, q: number) => number): Matcher {
  return (text, from) =>
    atLineStarts(text, from, (p) => {
      const q = blanksEnd(text, p);
      const e = end(text, q);
      return e < 0 ? null : { index: q, length: e - q };
    });
}

// ------------------------------------------------------------------------- memoized long scans

/**
 * The text `text` is a fragment of, its offset there, and the fragment's end in it. A scan on the
 * whole text takes the fragment's steps as long as they stay inside it.
 */
function whole(text: string): [root: string, offset: number, hi: number] {
  const [root, offset] = located(text);
  return [root, offset, offset + text.length];
}

/**
 * `(?:(?!Q)[^\\]|\\.)*Q` at `k`: the position of the closing `Q`, or -1. Line breaks are taken;
 * a backslash takes the next character unless it is a line terminator (or there is none), and
 * then nothing matches. No unit starts with `Q`, so the first `Q` the units reach closes it.
 */
function quoteClose(s: string, k: number, q: number): number {
  return memoized(memo(s, `adoc-quote-${q}`), k, (i) => {
    if (i >= s.length) return { done: -1 };
    const ch = s.charCodeAt(i);
    if (ch === q) return { done: i };
    if (ch === BACKSLASH) {
      return i + 1 < s.length && !isLineTerminator(s.charCodeAt(i + 1)) ? i + 2 : { done: -1 };
    }
    return i + 1;
  });
}

/**
 * A scan on the whole text mapped to the fragment: its result `r` (a position the scan stopped
 * at, which the match needs to be inside the fragment) stands if it lies inside the fragment;
 * otherwise the fragment's scan reached its end (or a step that crosses it, which fails there).
 */
function inFragment(r: number, offset: number, hi: number): number {
  return r >= 0 && r < hi ? r - offset : -1;
}

/** {@link quoteClose} in a fragment. */
function quoteCloseIn(text: string, k: number, q: number): number {
  const [root, offset, hi] = whole(text);
  return inFragment(quoteClose(root, k + offset, q), offset, hi);
}

/**
 * `(?:[^\]\\"']|(["'])(?:(?!\1)[^\\]|\\.)*\1|\\.)*\]` at `k`: the position of the `]`, or -1.
 * Each character has one way to be taken (a quote only as a quoted text), and no unit starts
 * with `]`, so giving units back can't find another `]`: the first `]` the units reach.
 */
function bracketClose(s: string, k: number): number {
  return memoized(memo(s, "adoc-bracket"), k, (i) => {
    if (i >= s.length) return { done: -1 };
    const ch = s.charCodeAt(i);
    if (ch === CLOSE_BRACKET) return { done: i };
    if (ch === QUOTE || ch === APOSTROPHE) {
      const r = quoteClose(s, i + 1, ch);
      return r < 0 ? { done: -1 } : r + 1;
    }
    if (ch === BACKSLASH) {
      return i + 1 < s.length && !isLineTerminator(s.charCodeAt(i + 1)) ? i + 2 : { done: -1 };
    }
    return i + 1;
  });
}

function bracketCloseIn(text: string, k: number): number {
  const [root, offset, hi] = whole(text);
  return inFragment(bracketClose(root, k + offset), offset, hi);
}

/** `\[(?:[^\[\]\\]|\\.)*\]` at `k` (a `[`): the end, or -1. */
function nestedEnd(s: string, k: number): number {
  for (let i = k + 1; i < s.length;) {
    const ch = s.charCodeAt(i);
    if (ch === CLOSE_BRACKET) return i + 1;
    if (ch === OPEN_BRACKET) return -1;
    if (ch === BACKSLASH) {
      if (i + 1 >= s.length || isLineTerminator(s.charCodeAt(i + 1))) return -1;
      i += 2;
    } else i++;
  }
  return -1;
}

const isAttrQuote = (ch: number) =>
  ch === QUOTE || ch === APOSTROPHE || ch === DOLLAR || ch === BACKTICK;

/**
 * The units of `attributes` after its `[`:
 * `(?:(["'$`])(?:(?!\2)[^\\]|\\.)*\2|\[(?:[^\[\]\\]|\\.)*\]|[^\[\]\\"'$`]|\\.)*\]` at `k`: the
 * position of the `]`, or -1. As in {@link bracketClose}, one way to take each character.
 */
function attributesClose(s: string, k: number): number {
  return memoized(memo(s, "adoc-attributes"), k, (i) => {
    if (i >= s.length) return { done: -1 };
    const ch = s.charCodeAt(i);
    if (ch === CLOSE_BRACKET) return { done: i };
    if (isAttrQuote(ch)) {
      const r = quoteClose(s, i + 1, ch);
      return r < 0 ? { done: -1 } : r + 1;
    }
    if (ch === OPEN_BRACKET) {
      const e = nestedEnd(s, i);
      return e < 0 ? { done: -1 } : e;
    }
    if (ch === BACKSLASH) {
      return i + 1 < s.length && !isLineTerminator(s.charCodeAt(i + 1)) ? i + 2 : { done: -1 };
    }
    return i + 1;
  });
}

/**
 * Where `.+?(?:(?:\r?\n|\r).+?)*` can reach from `k` (inside a line): the end of the last line
 * of the run. A line break is `\r\n`, `\n` or `\r` (U+2028 and U+2029 end it), and each line
 * after one needs a character: an empty line ends the run.
 */
function runStop(s: string, k: number): number {
  return memoized(memo(s, "adoc-run"), k, (i) => {
    const e = nextLineEnd(s, i);
    if (e >= s.length || !isNl(s.charCodeAt(e))) return { done: e };
    const next = e + nlLength(s, e);
    return next >= s.length || isLineTerminator(s.charCodeAt(next)) ? { done: e } : next;
  });
}

/**
 * The first `close` at `k` or later that a lazy `.+?` line run can end before: not at a line's
 * start (the run's lines after the first need a character before it), and with `\B` after it
 * when `nonWordAfter` (the closer ends with a non-word character). -1 if there is none.
 */
function firstCloser(s: string, k: number, close: string, nonWordAfter: boolean): number {
  return memoized(memo(s, `adoc-closer-${close}`), k, (i) => {
    const o = nextOccurrence(s, close, i);
    if (o < 0) return { done: -1 };
    if (!isLineStart(s, o) && !(nonWordAfter && isWord(c(s, o + close.length)))) return { done: o };
    return o + 1;
  });
}

/**
 * `.+?(?:(?:\r?\n|\r).+?)*` + `close` (+ `\B` when `nonWordAfter`) at `k`, which is one past the
 * run's first character: the position of the closer, or -1. The lazy loops try the closer at
 * each position in order (a line's end only continues the run), so it is the first closer inside
 * the run's reach.
 */
function lazyClose(text: string, k: number, close: string, nonWordAfter: boolean): number {
  const [root, offset, hi] = whole(text);
  const o = firstCloser(root, k + offset, close, nonWordAfter);
  const stop = runStop(root, k + offset);
  if (o >= 0 && (nonWordAfter ? o + close.length < hi : o + close.length <= hi)) {
    return o < stop ? o - offset : -1;
  }
  if (!nonWordAfter) return -1;
  // a closer that ends with the fragment has a `\B` there (the end), whatever follows it
  const last = hi - close.length;
  if (last >= k + offset && stop >= hi && root.startsWith(close, last) && !isLineStart(root, last))
    return last - offset;
  return -1;
}

// ------------------------------------------------------------------------------- the patterns

/** `^(\/{4,})$[\s\S]*?^\1` and the like: the first line after `e` that is `delim` (`$` after it when `eol`). */
function closingLine(text: string, e: number, delim: string, eol: boolean): number {
  for (let q = nextOccurrence(text, delim, e); q >= 0; q = nextOccurrence(text, delim, q + 1)) {
    if (isLineStart(text, q) && (!eol || isEol(text, q + delim.length))) return q + delim.length;
  }
  return -1;
}

/** `^(X)$[\s\S]*?^\1` (`$` after the closer when `eol`); `delim(p)` gives `X`'s end at `p`. */
function delimitedBlock(delim: (text: string, p: number) => number, eol: boolean): Matcher {
  return lineStart((text, p) => {
    const e = delim(text, p);
    if (e < 0 || !isEol(text, e)) return -1;
    return closingLine(text, e, text.slice(p, e), eol);
  });
}

/** A run of at least `min` of `ch` at `p`: its end, or -1. */
function runOf(ch: number, min: number) {
  return (text: string, p: number) => {
    const e = runEnd(text, p, ch);
    return e - p >= min ? e : -1;
  };
}

/** `^(\/{4,})$[\s\S]*?^\1` */
const commentBlock = delimitedBlock(runOf(0x2f, 4), false);

/** `^\|={3,}(?:(?:\r?\n|\r(?!\n)).*)*?(?:\r?\n|\r)\|={3,}$` */
const table = lineStart((text, p) => {
  if (c(text, p) !== 0x7c) return -1;
  const e = runEnd(text, p + 1, EQUALS);
  if (e - p - 1 < 3) return -1;
  // the run is followed by a line break (a line of `|===` alone): the lines up to the first
  // that is `|===` and only that; a line ending with U+2028 or U+2029, or the end, fails it
  for (let k = e; k < text.length && isNl(text.charCodeAt(k));) {
    const s = k + nlLength(text, k);
    if (c(text, s) === 0x7c) {
      const r = runEnd(text, s + 1, EQUALS);
      if (r - s - 1 >= 3 && isEol(text, r)) return r;
    }
    k = nextLineEnd(text, s);
  }
  return -1;
});

/** `^(\+{4,})$[\s\S]*?^\1$` */
const passthroughBlock = delimitedBlock(runOf(PLUS, 4), true);

/** `^(-{4,}|\.{4,})$[\s\S]*?^\1$` */
const literalBlock = delimitedBlock((text, p) => {
  const ch = c(text, p);
  return ch === 0x2d || ch === DOT ? runOf(ch, 4)(text, p) : -1;
}, true);

/** `^(--|\*{4,}|_{4,}|={4,})$[\s\S]*?^\1$` */
const otherBlock = delimitedBlock((text, p) => {
  const ch = c(text, p);
  if (ch === 0x2d) return c(text, p + 1) === 0x2d ? p + 2 : -1;
  return ch === STAR || ch === UNDERSCORE || ch === EQUALS ? runOf(ch, 4)(text, p) : -1;
}, true);

const isXvi = (ch: number) =>
  ch === 0x78 || ch === 0x76 || ch === 0x69 || ch === 0x58 || ch === 0x56 || ch === 0x49;

/** `(^[ \t]*)(?:-|\*{1,5}|\.{1,5}|(?:[a-z]|\d+)\.|[xvi]+\))(?= )` (`i`, `m`) */
const listPunctuation = afterIndent((text, q) => {
  const ch = c(text, q);
  let e = -1;
  if (ch === 0x2d) e = q + 1;
  else if (ch === STAR || ch === DOT) {
    const r = runEnd(text, q, ch);
    if (r - q <= 5) e = r;
  } else if (isLetter(ch)) {
    if (c(text, q + 1) === DOT && c(text, q + 2) === SPACE) return q + 2;
    if (isXvi(ch)) {
      let r = q + 1;
      while (isXvi(c(text, r))) r++;
      if (c(text, r) === 0x29) e = r + 1;
    }
  } else if (isDigit(ch)) {
    let r = q + 1;
    while (isDigit(c(text, r))) r++;
    if (c(text, r) === DOT) e = r + 1;
  }
  return e >= 0 && c(text, e) === SPACE ? e : -1;
});

/**
 * `(^[ \t]*)[a-z\d].+(?::{2,4}|;;)(?=\s)` (`i`, `m`): `.+` gives back from the line's end, so the
 * last place on the line where two to four colons (the run from there) or `;;` come before a
 * `\s` (the line break too).
 */
const listLabel = afterIndent((text, q) => {
  if (!isAlnumI(c(text, q))) return -1;
  const e = nextLineEnd(text, q);
  for (let k = e - 2; k >= q + 2; k--) {
    const ch = text.charCodeAt(k);
    if (ch === COLON) {
      let r = k;
      while (r < k + 5 && c(text, r) === COLON) r++;
      if (r - k >= 2 && r - k <= 4 && isSpace(c(text, r))) return r;
    } else if (ch === 0x3b && c(text, k + 1) === 0x3b && isSpace(c(text, k + 2))) return k + 2;
  }
  return -1;
});

/**
 * `((\r?\n|\r)\2)([ \t]+)\S.*(?:(?:\r?\n|\r)\3.+)*(?=\2{2}|$)` (no `m`: `$` is the end): a blank
 * line, then lines with the first one's indentation; the loop gives back lines until the
 * lookahead holds after one.
 */
const indentedBlock: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    p = nextLineEnd(text, p);
    if (p >= n) break;
    const ch = text.charCodeAt(p);
    let nl: string;
    if (ch === LF) {
      if (c(text, p + 1) !== LF) continue;
      nl = "\n";
    } else if (ch === CR) {
      if (c(text, p + 1) === LF) {
        if (c(text, p + 2) !== CR || c(text, p + 3) !== LF) continue;
        nl = "\r\n";
      } else {
        if (c(text, p + 1) !== CR) continue;
        nl = "\r";
      }
    } else continue;
    const start = p + 2 * nl.length;
    const i = blanksEnd(text, start);
    if (i === start || i >= n || isSpace(text.charCodeAt(i))) continue;
    const indent = text.slice(start, i);
    const ends = [nextLineEnd(text, i + 1)];
    for (let k = ends[0]!; k < n && isNl(text.charCodeAt(k));) {
      const s = k + nlLength(text, k);
      const t = s + indent.length;
      if (!text.startsWith(indent, s) || t >= n || isLineTerminator(text.charCodeAt(t))) break;
      k = nextLineEnd(text, t);
      ends.push(k);
    }
    const twice = nl + nl;
    for (let j = ends.length - 1; j >= 0; j--) {
      const e = ends[j]!;
      if (e === n || text.startsWith(twice, e)) return { index: start, length: e - start };
    }
  }
  return null;
};

/** `^\/\/.*` (`m`) */
const comment = lineStart((text, p) =>
  c(text, p) === 0x2f && c(text, p + 1) === 0x2f ? nextLineEnd(text, p + 2) : -1,
);

const isUnderline = (ch: number) =>
  ch === EQUALS || ch === 0x2d || ch === 0x7e || ch === 0x5e || ch === PLUS;

/** `^.+(?:\r?\n|\r)(?:={3,}|-{3,}|~{3,}|\^{3,}|\+{3,})$|^={1,5} .+|^\.(?![\s.]).*` (`m`) */
const title = lineStart((text, p) => {
  const e = nextLineEnd(text, p);
  if (e > p && e < text.length && isNl(text.charCodeAt(e))) {
    const s = e + nlLength(text, e);
    const ch = c(text, s);
    if (isUnderline(ch)) {
      const r = runEnd(text, s, ch);
      if (r - s >= 3 && isEol(text, r)) return r;
    }
  }
  const ch = c(text, p);
  if (ch === EQUALS) {
    const r = runEnd(text, p, EQUALS);
    if (r - p <= 5 && c(text, r) === SPACE && !isEol(text, r + 1)) return e;
  } else if (ch === DOT) {
    const next = c(text, p + 1);
    if (next !== DOT && !isSpace(next)) return e;
  }
  return -1;
});

/**
 * `^:[^:\r\n]+:(?: .*?(?: \+(?:\r?\n|\r).*?)*)?$` (`m`): after the name, a value runs on over
 * lines that end with ` +` and a line break (CR or LF): the lazy `.*?` reaches each line's end,
 * where the loop goes on before `$` holds.
 */
const attributeEntry = lineStart((text, p) => {
  if (c(text, p) !== COLON) return -1;
  let i = p + 1;
  while (i < text.length) {
    const ch = text.charCodeAt(i);
    if (ch === COLON || isNl(ch)) break;
    i++;
  }
  if (i === p + 1 || c(text, i) !== COLON) return -1;
  const x = i + 1;
  if (c(text, x) !== SPACE) return isEol(text, x) ? x : -1;
  for (let a = x + 1; ;) {
    const e = nextLineEnd(text, a);
    if (
      e - 2 >= a &&
      e < text.length &&
      isNl(text.charCodeAt(e)) &&
      text.charCodeAt(e - 2) === SPACE &&
      text.charCodeAt(e - 1) === PLUS
    ) {
      a = e + nlLength(text, e);
      continue;
    }
    return e;
  }
});

/**
 * `(^[ \t]*)\[(?!\[)(?:(["'$`])(?:(?!\2)[^\\]|\\.)*\2|\[(?:[^\[\]\\]|\\.)*\]|[^\[\]\\"'$`]|\\.)*\]`
 * (`m`)
 */
const attributes: Pattern = {
  match: afterIndent((text, q) => {
    if (c(text, q) !== OPEN_BRACKET || c(text, q + 1) === OPEN_BRACKET || q + 1 >= text.length)
      return -1;
    const [root, offset, hi] = whole(text);
    const r = inFragment(attributesClose(root, q + 1 + offset), offset, hi);
    return r < 0 ? -1 : r + 1;
  }),
};

/** `^X{3,}$` (`m`) */
const lineOf = (ch: number) =>
  lineStart((text, p) => {
    const e = runEnd(text, p, ch);
    return e - p >= 3 && isEol(text, e) ? e : -1;
  });

const ADMONITIONS = ["CAUTION", "IMPORTANT", "NOTE", "TIP", "WARNING"];

/** `^(?:CAUTION|IMPORTANT|NOTE|TIP|WARNING):` (`m`) */
const admonition = lineStart((text, p) => {
  for (const w of ADMONITIONS) {
    if (text.startsWith(w, p) && c(text, p + w.length) === COLON) return p + w.length + 1;
  }
  return -1;
});

/** `(^[ \t]*)<?\d*>` (`m`) */
const calloutAtLineStart = afterIndent((text, q) => {
  let k = q;
  if (c(text, k) === 0x3c) k++;
  while (isDigit(c(text, k))) k++;
  return c(text, k) === 0x3e ? k + 1 : -1;
});

/** `<\d+>` */
const callout: Matcher = (text, from) => {
  for (let s = text.indexOf("<", from); s >= 0; s = text.indexOf("<", s + 1)) {
    let k = s + 1;
    while (isDigit(c(text, k))) k++;
    if (k > s + 1 && c(text, k) === 0x3e) return { index: s, length: k + 1 - s };
  }
  return null;
};

/** `[^\s\[\]]*` at `k`: its end (memoized: names before a long run all scan it). */
function targetEnd(s: string, k: number): number {
  return memoized(memo(s, "adoc-target"), k, (i) => {
    if (i >= s.length) return { done: i };
    const ch = s.charCodeAt(i);
    return ch === OPEN_BRACKET || ch === CLOSE_BRACKET || isSpace(ch) ? { done: i } : i + 1;
  });
}

const isNameChar = (ch: number) => isLowerAlnum(ch) || ch === 0x2d;

/**
 * `\b[a-z\d][a-z\d-]*::?(?:[^\s\[\]]*\[(?:[^\]\\"']|(["'])(?:(?!\1)[^\\]|\\.)*\1|\\.)*\])`: the
 * name runs to its end, which has to be a `:`, then the target to a `[` and the attribute list
 * to its `]`. Every start in a name reaches the same `:`, so the colons are tried in order, each
 * with the first start in the name before it (a `[a-z\d]` after a non-word character).
 */
const macro: Matcher = (text, from) => {
  // a target that failed: a colon before its end has the same target end, and fails too
  let failedTo = -1;
  for (let e = text.indexOf(":", from); e >= 0; e = text.indexOf(":", e + 1)) {
    let r = e;
    while (r > from && isNameChar(text.charCodeAt(r - 1))) r--;
    let s = r;
    while (s < e && (!isLowerAlnum(text.charCodeAt(s)) || isWord(c(text, s - 1)))) s++;
    if (s === e || e + 1 <= failedTo) continue;
    const [root, offset, hi] = whole(text);
    const t = targetEnd(root, e + 1 + offset);
    if (t < hi && root.charCodeAt(t) === OPEN_BRACKET) {
      const end = inFragment(bracketClose(root, t + 1), offset, hi);
      if (end >= 0) return { index: s, length: end + 1 - s };
    }
    failedTo = t - offset;
  }
  return null;
};

// ------------------------------------------------------------------------------------- inline

/**
 * The units of a constrained quote `Q…Q` (`_`, or `'`, `*`, `+`, `#`):
 * `(?: Q|(?!Q)[^\\\r\n]|\\.)+(?:(?:\r?\n|\r)(?: Q|(?!Q)[^\\\r\n]|\\.)+)*` from `k`, in `s` up to
 * `end` (a fragment's end in the text it is part of: nothing is read from `end` on). Returns where
 * the units stop (`S`) and the last ` Q` unit whose `Q` could close the quote (a non-word
 * character after it, the `\b` or `\B` after the closing `Q`): giving units back, the regex tries
 * `Q` at `S` and then splits ` Q` units into ` ` and a closing `Q`, last first. Both are
 * memoized, per `end` (where the units stop doesn't depend on where they started; the last
 * closing split after a position is the last of the run's, if any).
 */
function quoteUnits(
  s: string,
  k: number,
  q: number,
  end = s.length,
): [stop: number, lastSplit: number] {
  const n = end;
  const at = (i: number) => (i < n ? s.charCodeAt(i) : -1);
  const suffix = end === s.length ? "" : `-${end}`;
  const handleS = memo(s, `adoc-units-${q}${suffix}`);
  const handleL = memo(s, `adoc-split-${q}${suffix}`);
  let mS: Map<number, number> | undefined;
  let mL: Map<number, number> | undefined;
  let path: number[] | undefined;
  let steps = 0;
  let last = -1;
  let tail = -1;
  let stop: number;
  for (let p = k; ;) {
    if (++steps > 64) {
      if (steps === 65) {
        mS = handleS();
        mL = handleL();
      }
      if (mS && mL) {
        const known = mS.get(p);
        if (known !== undefined) {
          stop = known;
          tail = mL.get(p)!;
          break;
        }
        (path ??= []).push(p);
      }
    }
    if (p >= n) {
      stop = p;
      break;
    }
    const ch = s.charCodeAt(p);
    if (ch === SPACE && at(p + 1) === q) {
      if (!isWord(at(p + 2))) last = p + 1;
      p += 2;
    } else if (ch === q) {
      stop = p;
      break;
    } else if (ch === BACKSLASH) {
      if (p + 1 >= n || isLineTerminator(s.charCodeAt(p + 1))) {
        stop = p;
        break;
      }
      p += 2;
    } else if (isNl(ch)) {
      const next = p + (ch === CR && at(p + 1) === LF ? 2 : 1);
      if (!unitAt(s, next, q, n)) {
        stop = p;
        break;
      }
      p = next;
    } else p++;
  }
  if (mS && mL && path) {
    for (const p of path) {
      mS.set(p, stop);
      mL.set(p, tail >= 0 ? tail : last >= p ? last : -1);
    }
  }
  return [stop, tail >= 0 ? tail : last];
}

/** Whether a unit of {@link quoteUnits} starts at `p` (in `s` up to `end`). */
function unitAt(s: string, p: number, q: number, end = s.length): boolean {
  if (p >= end) return false;
  const ch = s.charCodeAt(p);
  if (ch === SPACE) return true;
  if (ch === q || isNl(ch)) return false;
  if (ch === BACKSLASH) return p + 1 < end && !isLineTerminator(s.charCodeAt(p + 1));
  return true;
}

/**
 * `\b_(?!\s)UNITS_\b` and `\B(['*+#])(?!\s)UNITS\3\B` at `x` (a `Q` after a non-word character):
 * the end, or -1.
 */
function constrainedQuote(text: string, x: number, q: number): number {
  const first = c(text, x + 1);
  if (first < 0 || isSpace(first) || !unitAt(text, x + 1, q)) return -1;
  const [root, offset, hi] = whole(text);
  let [stop, split] = quoteUnits(root, x + 1 + offset, q);
  if (stop >= hi && hi < root.length) {
    // the units run past the fragment: scan them again up to its end, in the whole text (the
    // fragments after each match end where this one does, so they share the memo); a split ` Q`
    // whose `Q` ends the fragment closes, whatever follows it
    [stop, split] = quoteUnits(root, x + 1 + offset, q, hi);
  }
  if (stop < hi && root.charCodeAt(stop) === q && (stop + 1 === hi || !isWord(c(root, stop + 1))))
    return stop + 1 - offset;
  return split >= 0 ? split + 1 - offset : -1;
}

/**
 * `(?:[^`'\s]|\s+\S)+` from `k`: where the units stop (memoized). A unit is a character other
 * than a quote or space, or spaces and the next other character (a quote too); giving units back
 * leaves a unit's start next, never a quote.
 */
function backtickUnits(s: string, k: number): number {
  return memoized(memo(s, "adoc-backtick"), k, (i) => {
    if (i >= s.length) return { done: i };
    const ch = s.charCodeAt(i);
    if (ch === BACKTICK || ch === APOSTROPHE) return { done: i };
    if (!isSpace(ch)) return i + 1;
    let j = i + 1;
    while (j < s.length && isSpace(s.charCodeAt(j))) j++;
    return j < s.length ? j + 1 : { done: i };
  });
}

/** `\B`(?!\s)(?:[^`'\s]|\s+\S)+['`]\B` at `x` (a backtick after a non-word character). */
function backtickQuote(text: string, x: number): number {
  const first = c(text, x + 1);
  if (first < 0 || isSpace(first) || first === BACKTICK || first === APOSTROPHE) return -1;
  const [root, offset, hi] = whole(text);
  const stop = backtickUnits(root, x + 1 + offset);
  if (stop >= hi) return -1;
  const ch = root.charCodeAt(stop);
  if (ch !== BACKTICK && ch !== APOSTROPHE) return -1;
  return stop + 1 === hi || !isWord(c(root, stop + 1)) ? stop + 1 - offset : -1;
}

/** The constrained quotes at `x`: `_…_`, ` ``…'' `, `` `…` ``/`` `…' ``, `'…'`, `*…*`, `+…+`, `#…#`. */
function constrained(text: string, x: number): number {
  if (isWord(c(text, x - 1))) return -1;
  const ch = c(text, x);
  if (ch === UNDERSCORE || ch === APOSTROPHE || ch === STAR || ch === PLUS || ch === HASH)
    return constrainedQuote(text, x, ch);
  if (ch !== BACKTICK) return -1;
  if (c(text, x + 1) === BACKTICK) {
    const first = c(text, x + 2);
    if (first >= 0 && !isSpace(first)) {
      const o = lazyClose(text, x + 3, "''", true);
      if (o >= 0) return o + 2;
    }
  }
  return backtickQuote(text, x);
}

/** `.+?…close` after an opener ending at `k` (its first character there): the closer, or -1. */
function lazyAfter(text: string, k: number, close: string, nonWordAfter = false): number {
  return isEol(text, k) ? -1 : lazyClose(text, k + 1, close, nonWordAfter);
}

/** `\{[^}\r\n]+\}`'s scan from `k`: the first `}`, CR or LF (memoized), or the end. */
function braceStop(s: string, k: number): number {
  return memoized(memo(s, "adoc-brace"), k, (i) => {
    if (i >= s.length) return { done: i };
    const ch = s.charCodeAt(i);
    return ch === 0x7d || isNl(ch) ? { done: i } : i + 1;
  });
}

/**
 * The unconstrained ones at `x`: `(__|\*\*|\+\+\+?|##|\$\$|[~^]).+?…\5`, `\{[^}\r\n]+\}`,
 * `\[\[\[?.+?…\]?\]\]`, `<<.+?…>>`, `\(\(\(?.+?…\)?\)\)`. A third `+`, `[` or `(` is tried first;
 * without a match, the opener gives it back to `.+?`.
 */
function unconstrained(text: string, x: number): number {
  const ch = c(text, x);
  const next = c(text, x + 1);
  switch (ch) {
    case UNDERSCORE:
    case STAR:
    case HASH:
    case DOLLAR: {
      if (next !== ch) return -1;
      const d = text.slice(x, x + 2);
      const o = lazyAfter(text, x + 2, d);
      return o < 0 ? -1 : o + 2;
    }
    case PLUS: {
      if (next !== PLUS) return -1;
      if (c(text, x + 2) === PLUS) {
        const o = lazyAfter(text, x + 3, "+++");
        if (o >= 0) return o + 3;
      }
      const o = lazyAfter(text, x + 2, "++");
      return o < 0 ? -1 : o + 2;
    }
    case 0x7e:
    case 0x5e: {
      const o = lazyAfter(text, x + 1, text[x]!);
      return o < 0 ? -1 : o + 1;
    }
    case 0x7b: {
      if (next < 0 || next === 0x7d || isNl(next)) return -1;
      const [root, offset, hi] = whole(text);
      const r = inFragment(braceStop(root, x + 1 + offset), offset, hi);
      return r >= 0 && text.charCodeAt(r) === 0x7d ? r + 1 : -1;
    }
    case OPEN_BRACKET:
      return next === OPEN_BRACKET ? doubled(text, x, CLOSE_BRACKET, "]]") : -1;
    case 0x28:
      return next === 0x28 ? doubled(text, x, 0x29, "))") : -1;
    case 0x3c: {
      if (next !== 0x3c) return -1;
      const o = lazyAfter(text, x + 2, ">>");
      return o < 0 ? -1 : o + 2;
    }
  }
  return -1;
}

/** `\[\[\[?.+?…\]?\]\]` (and with parentheses) at `x`. */
function doubled(text: string, x: number, closeChar: number, close: string): number {
  const open = text.charCodeAt(x);
  for (const v of c(text, x + 2) === open ? [3, 2] : [2]) {
    const o = lazyAfter(text, x + v, close);
    if (o >= 0) return c(text, o + 2) === closeChar ? o + 3 : o + 2;
  }
  return -1;
}

/** `inline` after its lookbehind, at `q`: the end, or -1. */
function inlineAt(text: string, q: number): number {
  const bracket = c(text, q) === OPEN_BRACKET ? bracketCloseIn(text, q + 1) : -1;
  if (bracket >= 0 && !isWord(c(text, q - 1))) {
    const e = constrained(text, bracket + 1);
    if (e >= 0) return e;
  }
  const e = constrained(text, q);
  if (e >= 0) return e;
  if (bracket >= 0) {
    const e = unconstrained(text, bracket + 1);
    if (e >= 0) return e;
  }
  return unconstrained(text, q);
}

const INLINE_START = new Uint8Array(128);
for (const ch of "[_`'*+#$~^{<(") INLINE_START[ch.charCodeAt(0)] = 1;

/** `inline`: `(^|[^\\])(?:…)` (`m`): the lookbehind is a line start or a character other than `\`. */
const inline: Matcher = (text, from) => {
  for (let q = from; q < text.length; q++) {
    const ch = text.charCodeAt(q);
    if (ch >= 128 || !INLINE_START[ch]) continue;
    if (!isLineStart(text, q) && (q - 1 < from || text.charCodeAt(q - 1) === BACKSLASH)) continue;
    const e = inlineAt(text, q);
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

/** `\((?:C|R|TM)\)` */
const replacement: Matcher = (text, from) => {
  for (let s = text.indexOf("(", from); s >= 0; s = text.indexOf("(", s + 1)) {
    const ch = c(text, s + 1);
    if ((ch === 0x43 || ch === 0x52) && c(text, s + 2) === 0x29) return { index: s, length: 3 };
    if (ch === 0x54 && c(text, s + 2) === 0x4d && c(text, s + 3) === 0x29)
      return { index: s, length: 4 };
  }
  return null;
};

/** `&#?[\da-z]{1,8};` (`i`) */
const entity: Matcher = (text, from) => {
  for (let s = text.indexOf("&", from); s >= 0; s = text.indexOf("&", s + 1)) {
    let k = s + 1;
    if (c(text, k) === HASH) k++;
    let r = k;
    while (r < k + 9 && isAlnumI(c(text, r))) r++;
    if (r > k && r - k <= 8 && c(text, r) === 0x3b) return { index: s, length: r + 1 - s };
  }
  return null;
};

/** `(^| )\+$` (`m`) */
const lineContinuation: Matcher = (text, from) => {
  for (let q = text.indexOf("+", from); q >= 0; q = text.indexOf("+", q + 1)) {
    if (!isEol(text, q + 1)) continue;
    if (isLineStart(text, q) || (q - 1 >= from && text.charCodeAt(q - 1) === SPACE))
      return { index: q, length: 1 };
  }
  return null;
};

// ------------------------------------------------------------------------ inside the tokens

/** `^X|Y$` where `start(text)` is `X`'s end at 0 (or -1) and `tail(text, i)` whether `Y$` holds at `i`. */
function edges(
  start: (text: string) => number,
  tail: (text: string, i: number) => boolean,
): Matcher {
  return (text, from) => {
    if (from === 0) {
      const e = start(text);
      if (e > 0) return { index: 0, length: e };
    }
    for (let i = Math.max(from, text.length - 3); i < text.length; i++) {
      if (tail(text, i)) return { index: i, length: text.length - i };
    }
    return null;
  };
}

/** `^(?:A+|B+…)|(?:A+|B+…)$`: a run of one of `chars` at the start, or one that ends the text. */
function runEdges(chars: string): Matcher {
  const set = (ch: number) => ch >= 0 && chars.includes(String.fromCharCode(ch));
  return (text, from) => {
    const n = text.length;
    if (from === 0 && set(c(text, 0)))
      return { index: 0, length: runEnd(text, 0, text.charCodeAt(0)) };
    if (n === 0 || !set(text.charCodeAt(n - 1))) return null;
    let t = n - 1;
    while (t > 0 && text.charCodeAt(t - 1) === text.charCodeAt(n - 1)) t--;
    const i = Math.max(t, from);
    return i < n ? { index: i, length: n - i } : null;
  };
}

/** `^\++|\++$` */
const passthroughPunctuation = runEdges("+");
/** `^(?:-+|\.+)|(?:-+|\.+)$` */
const literalPunctuation = runEdges("-.");
/** `^(?:-+|\*+|_+|=+)|(?:-+|\*+|_+|=+)$` */
const otherPunctuation = runEdges("-*_=");

/** `^(?:\.|=+)|(?:=+|-+|~+|\^+|\++)$` */
const titlePunctuation: Matcher = (text, from) => {
  const n = text.length;
  if (from === 0) {
    const ch = c(text, 0);
    if (ch === DOT) return { index: 0, length: 1 };
    if (ch === EQUALS) return { index: 0, length: runEnd(text, 0, EQUALS) };
  }
  if (n === 0 || !isUnderline(text.charCodeAt(n - 1))) return null;
  let t = n - 1;
  while (t > 0 && text.charCodeAt(t - 1) === text.charCodeAt(n - 1)) t--;
  const i = Math.max(t, from);
  return i < n ? { index: i, length: n - i } : null;
};

const isSpecifierAlign = (ch: number) => ch === 0x3c || ch === 0x5e || ch === 0x3e;
const isLower = (ch: number) => ch >= 0x61 && ch <= 0x7a;

/** `[<^>](?:\.[<^>])?` at `i`: the end, or -1. */
function align(text: string, i: number): number {
  if (!isSpecifierAlign(c(text, i))) return -1;
  return c(text, i + 1) === DOT && isSpecifierAlign(c(text, i + 2)) ? i + 3 : i + 1;
}

/**
 * `(?:(?:(?:\d+(?:\.\d+)?|\.\d+)[+*](?:[<^>](?:\.[<^>])?|\.[<^>])?|[<^>](?:\.[<^>])?|\.[<^>])[a-z]*|[a-z]+)(?=\|)`:
 * the parts are greedy and giving any back leaves no `|` next.
 */
function specifierAt(text: string, s: number): number {
  const ch = c(text, s);
  let e = -1;
  if (isDigit(ch) || (ch === DOT && isDigit(c(text, s + 1)))) {
    let k = s;
    while (isDigit(c(text, k))) k++;
    if (ch === DOT || (c(text, k) === DOT && isDigit(c(text, k + 1)))) {
      k++;
      while (isDigit(c(text, k))) k++;
    }
    const op = c(text, k);
    if (op !== PLUS && op !== STAR) return -1;
    k++;
    const a = align(text, k);
    if (a >= 0) k = a;
    else if (c(text, k) === DOT && isSpecifierAlign(c(text, k + 1))) k += 2;
    e = k;
  } else if (isSpecifierAlign(ch)) e = align(text, s);
  else if (ch === DOT && isSpecifierAlign(c(text, s + 1))) e = s + 2;
  else if (!isLower(ch)) return -1;
  else e = s;
  while (isLower(c(text, e))) e++;
  return e > s && c(text, e) === 0x7c ? e : -1;
}

const specifiers: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const e = specifierAt(text, s);
    if (e >= 0) return { index: s, length: e - s };
    // a start inside a run of letters or digits ends where the run's first one did
    const ch = text.charCodeAt(s);
    if (isLower(ch)) while (isLower(c(text, s + 1))) s++;
  }
  return null;
};

/** `(^|[^\\])[|!]=*` (no `m`) */
const tablePunctuation: Matcher = (text, from) => {
  for (let q = from; q < text.length; q++) {
    const ch = text.charCodeAt(q);
    if (ch !== 0x7c && ch !== 0x21) continue;
    if (q === 0 || (q - 1 >= from && text.charCodeAt(q - 1) !== BACKSLASH))
      return { index: q, length: runEnd(text, q + 1, EQUALS) - q };
  }
  return null;
};

/** `([$`])(?:(?!\1)[^\\]|\\.)*\1` */
const quoted: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const ch = text.charCodeAt(s);
    if (ch !== DOLLAR && ch !== BACKTICK) continue;
    const r = quoteCloseIn(text, s + 1, ch);
    if (r >= 0) return { index: s, length: r + 1 - s };
  }
  return null;
};

/** `Q(?:[^Q\\]|\\.)*Q` */
function quotedBy(q: number): Matcher {
  const ch = String.fromCharCode(q);
  return (text, from) => {
    for (let s = text.indexOf(ch, from); s >= 0; s = text.indexOf(ch, s + 1)) {
      const r = quoteCloseIn(text, s + 1, q);
      if (r >= 0) return { index: s, length: r + 1 - s };
    }
    return null;
  };
}

/** `^[$`]|[$`]$` */
const quotedPunctuation = edges(
  (text) => (c(text, 0) === DOLLAR || c(text, 0) === BACKTICK ? 1 : -1),
  (text, i) => i === text.length - 1 && (text[i] === "$" || text[i] === "`"),
);

/** `^'|'$` */
const interpretedPunctuation = edges(
  (text) => (c(text, 0) === APOSTROPHE ? 1 : -1),
  (text, i) => i === text.length - 1 && text[i] === "'",
);

/** `\w+(?==)` */
const variable: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    let e = s + 1;
    while (isWord(c(text, e))) e++;
    if (c(text, e) === EQUALS) return { index: s, length: e - s };
    s = e;
  }
  return null;
};

/** `^\[|\]$|,` */
const attributesPunctuation: Matcher = (text, from) => {
  if (from === 0 && c(text, 0) === OPEN_BRACKET) return { index: 0, length: 1 };
  const n = text.length;
  for (let i = from; i < n; i++) {
    const ch = text.charCodeAt(i);
    if (ch === 0x2c || (ch === CLOSE_BRACKET && i === n - 1)) return { index: i, length: 1 };
  }
  return null;
};

/** `=` */
const operator: Matcher = (text, from) => {
  const i = text.indexOf("=", from);
  return i < 0 ? null : { index: i, length: 1 };
};

/** `(?!^\s+$).+` (no `m`): a text of spaces only can't start at 0. */
const attrValue: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    if (isLineTerminator(text.charCodeAt(i))) continue;
    if (i === 0) {
      let k = 0;
      while (k < text.length && isSpace(text.charCodeAt(k))) k++;
      if (k === text.length) continue;
    }
    return { index: i, length: nextLineEnd(text, i) - i };
  }
  return null;
};

/** `^[a-z\d-]+(?=:)` */
const macroFunction: Matcher = (text, from) => {
  if (from !== 0) return null;
  let e = 0;
  while (isNameChar(c(text, e))) e++;
  return e > 0 && c(text, e) === COLON ? { index: 0, length: e } : null;
};

/** `^::?` */
const macroPunctuation: Matcher = (text, from) => {
  if (from !== 0 || c(text, 0) !== COLON) return null;
  return { index: 0, length: c(text, 1) === COLON ? 2 : 1 };
};

/** `(?:\[(?:[^\]\\"']|(["'])(?:(?!\1)[^\\]|\\.)*\1|\\.)*\])` */
const macroAttributes: Matcher = (text, from) => {
  for (let s = text.indexOf("[", from); s >= 0; s = text.indexOf("[", s + 1)) {
    const r = bracketCloseIn(text, s + 1);
    if (r >= 0) return { index: s, length: r + 1 - s };
  }
  return null;
};

/** Whether `text` from `i` on has no line terminator. */
function oneLine(text: string, i: number): boolean {
  return nextLineEnd(text, i) === text.length;
}

/** `^(?:\[\[\[?.+?\]?\]\]|<<.+?>>)$` (no `m`): the whole text, on one line. */
const url: Matcher = (text, from) => {
  const n = text.length;
  if (from !== 0 || n < 5 || !oneLine(text, 2)) return null;
  if (text.startsWith("[[") && text.endsWith("]]")) return { index: 0, length: n };
  if (text.startsWith("<<") && text.endsWith(">>")) return { index: 0, length: n };
  return null;
};

/** `^(?:\[\[\[?|<<)|(?:\]\]\]?|>>)$` */
const urlPunctuation = edges(
  (text) => (text.startsWith("[[[") ? 3 : text.startsWith("[[") || text.startsWith("<<") ? 2 : -1),
  (text, i) => {
    const rest = text.slice(i);
    return rest === "]]]" || rest === "]]" || rest === ">>";
  },
);

/** `^\{.+\}$` (no `m`) */
const attributeRef: Matcher = (text, from) => {
  const n = text.length;
  if (from !== 0 || n < 3 || c(text, 0) !== 0x7b || c(text, n - 1) !== 0x7d) return null;
  return nextLineEnd(text, 1) >= n - 1 ? { index: 0, length: n } : null;
};

const isRefVariable = (ch: number) =>
  isLowerAlnum(ch) || ch === 0x2c || ch === PLUS || ch === UNDERSCORE || ch === 0x2d;

/** `(^\{)[a-z\d,+_-]+` */
const refVariable: Matcher = (text, from) => {
  if (from !== 0 || c(text, 0) !== 0x7b) return null;
  let e = 1;
  while (isRefVariable(c(text, e))) e++;
  return e > 1 ? { index: 1, length: e - 1 } : null;
};

/** `^[=?!#%@$]|!(?=[:}])` */
const refOperator: Matcher = (text, from) => {
  if (from === 0 && text.length > 0 && "=?!#%@$".includes(text[0]!)) return { index: 0, length: 1 };
  for (let s = text.indexOf("!", from); s >= 0; s = text.indexOf("!", s + 1)) {
    const ch = c(text, s + 1);
    if (ch === COLON || ch === 0x7d) return { index: s, length: 1 };
  }
  return null;
};

/** `^\{|\}$|::?` */
const refPunctuation: Matcher = (text, from) => {
  if (from === 0 && c(text, 0) === 0x7b) return { index: 0, length: 1 };
  const n = text.length;
  for (let i = from; i < n; i++) {
    const ch = text.charCodeAt(i);
    if (ch === 0x7d && i === n - 1) return { index: i, length: 1 };
    if (ch === COLON) return { index: i, length: c(text, i + 1) === COLON ? 2 : 1 };
  }
  return null;
};

/** `^(['_])[\s\S]+\1$` */
const italic: Matcher = (text, from) => {
  const n = text.length;
  const ch = c(text, 0);
  if (from !== 0 || n < 3 || (ch !== APOSTROPHE && ch !== UNDERSCORE)) return null;
  return text.charCodeAt(n - 1) === ch ? { index: 0, length: n } : null;
};

/** `^(?:''?|__?)|(?:''?|__?)$` */
const italicPunctuation = edges(
  (text) => {
    const ch = c(text, 0);
    if (ch !== APOSTROPHE && ch !== UNDERSCORE) return -1;
    return c(text, 1) === ch ? 2 : 1;
  },
  (text, i) => {
    const rest = text.slice(i);
    return rest === "''" || rest === "'" || rest === "__" || rest === "_";
  },
);

/** `^\*[\s\S]+\*$` */
const bold: Matcher = (text, from) => {
  const n = text.length;
  if (from !== 0 || n < 3 || c(text, 0) !== STAR || c(text, n - 1) !== STAR) return null;
  return { index: 0, length: n };
};

/** `^\*\*?|\*\*?$` */
const boldPunctuation = edges(
  (text) => (c(text, 0) !== STAR ? -1 : c(text, 1) === STAR ? 2 : 1),
  (text, i) => {
    const rest = text.slice(i);
    return rest === "**" || rest === "*";
  },
);

const INLINE_TAILS = new Set([
  "'",
  "''",
  "+",
  "++",
  "+++",
  "#",
  "##",
  "$$",
  "~",
  "^",
  "`",
  ")))",
  "))",
]);

/** `^(?:``?|\+{1,3}|##?|\$\$|[~^]|\(\(\(?)|(?:''?|\+{1,3}|##?|\$\$|[~^`]|\)?\)\))$` */
const inlinePunctuation = edges(
  (text) => {
    const ch = c(text, 0);
    const twice = c(text, 1) === ch;
    switch (ch) {
      case BACKTICK:
      case HASH:
        return twice ? 2 : 1;
      case PLUS:
        return twice ? (c(text, 2) === PLUS ? 3 : 2) : 1;
      case DOLLAR:
        return twice ? 2 : -1;
      case 0x7e:
      case 0x5e:
        return 1;
      case 0x28:
        return twice ? (c(text, 2) === 0x28 ? 3 : 2) : -1;
    }
    return -1;
  },
  (text, i) => INLINE_TAILS.has(text.slice(i)),
);

// ------------------------------------------------------------------------------------ grammar

/** The attribute lists' inside (`attributes`, `macro > attributes`). */
const attributesInside: Grammar = {
  quoted: { match: quoted, inside: { punctuation: { match: quotedPunctuation } } },
  interpreted: {
    match: quotedBy(APOSTROPHE),
    inside: { punctuation: { match: interpretedPunctuation } },
  },
  string: { match: quotedBy(QUOTE) },
  variable: { match: variable },
  punctuation: { match: attributesPunctuation },
  operator: { match: operator },
  "attr-value": { match: attrValue },
};
attributes.inside = attributesInside;

const macroPattern: Pattern = {
  match: macro,
  inside: {
    function: { match: macroFunction },
    punctuation: { match: macroPunctuation },
    attributes: { match: macroAttributes, inside: attributesInside },
  },
};

const inlinePattern: Pattern = {
  match: inline,
  inside: {
    attributes,
    url: { match: url, inside: { punctuation: { match: urlPunctuation } } },
    "attribute-ref": {
      match: attributeRef,
      inside: {
        variable: { match: refVariable },
        operator: { match: refOperator },
        punctuation: { match: refPunctuation },
      },
    },
    italic: { match: italic, inside: { punctuation: { match: italicPunctuation } } },
    bold: { match: bold, inside: { punctuation: { match: boldPunctuation } } },
    punctuation: { match: inlinePunctuation },
  },
};

const tablePattern: Pattern = {
  match: table,
  inside: {
    specifiers: { match: specifiers, alias: "attr-value" },
    punctuation: { match: tablePunctuation },
  },
};

const passthroughPattern: Pattern = {
  match: passthroughBlock,
  inside: { punctuation: { match: passthroughPunctuation } },
};

const literalPattern: Pattern = {
  match: literalBlock,
  inside: { punctuation: { match: literalPunctuation } },
};

const otherPattern: Pattern = {
  match: otherBlock,
  inside: { punctuation: { match: otherPunctuation } },
};

const titlePattern: Pattern = {
  match: title,
  alias: "important",
  inside: { punctuation: { match: titlePunctuation } },
};

export const asciidoc: Grammar = {
  "comment-block": { match: commentBlock, alias: "comment" },
  table: tablePattern,
  "passthrough-block": passthroughPattern,
  "literal-block": literalPattern,
  "other-block": otherPattern,
  "list-punctuation": { match: listPunctuation, alias: "punctuation" },
  "list-label": { match: listLabel, alias: "symbol" },
  "indented-block": { match: indentedBlock },
  comment: { match: comment },
  title: titlePattern,
  "attribute-entry": { match: attributeEntry, alias: "tag" },
  attributes,
  hr: { match: lineOf(APOSTROPHE), alias: "punctuation" },
  "page-break": { match: lineOf(0x3c), alias: "punctuation" },
  admonition: { match: admonition, alias: "keyword" },
  callout: [
    { match: calloutAtLineStart, alias: "symbol" },
    { match: callout, alias: "symbol" },
  ],
  macro: macroPattern,
  inline: inlinePattern,
  replacement: { match: replacement, alias: "builtin" },
  entity: { match: entity },
  "line-continuation": { match: lineContinuation, alias: "punctuation" },
};

/** prism-asciidoc.js's `copyFromAsciiDoc`: the top level's patterns, by name. */
function copy(keys: string): Grammar {
  const o: Grammar = {};
  for (const k of keys.split(" ")) o[k] = asciidoc[k];
  return o;
}

(attributesInside.interpreted as Pattern).inside!.rest = copy("macro inline replacement entity");
passthroughPattern.inside!.rest = copy("macro");
literalPattern.inside!.rest = copy("callout");
tablePattern.inside!.rest = copy(
  "comment-block passthrough-block literal-block other-block list-punctuation indented-block comment title attribute-entry attributes hr page-break admonition list-label callout macro inline replacement entity line-continuation",
);
otherPattern.inside!.rest = copy(
  "table list-punctuation indented-block comment attribute-entry attributes hr page-break admonition list-label macro inline replacement entity line-continuation",
);
titlePattern.inside!.rest = copy("macro inline replacement entity");

export const definition: LanguageDefinition = { prism: "asciidoc", grammar: asciidoc };
