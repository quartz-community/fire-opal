// Haml as Obsidian has it: prism-haml.js, built on Ruby, with its filters for the languages
// Obsidian had loaded before it (css, coffee, erb, javascript, ruby: less, markdown, scss and
// textile come later, so `:less` and the others are plain `filter`s). No component changes it,
// and it has no hook. Token types in Obsidian's order; none is greedy.
//
// Every pattern but `interpolation` starts with the lookbehind `(?:^|\r?\n|\r)`: no `m` flag, so
// `^` is the start of the fragment (Prism runs a pattern that isn't greedy on the text between
// tokens), and the line breaks are CR and LF only (not U+2028 or U+2029, which `.` still stops
// at). Every such pattern needs a character other than CR or LF right after the lookbehind (and
// its indent), so the places a match can start are 0 (searching from 0) and the position after
// each CR or LF at `from` or later: after `\r\n`, the `\r` alone leaves the `\n`, which fails.
// `[\t ]*` never gives back usefully (the character after it is never a blank).
import { at, isLineTerminator, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { afterStartOrAt, oneOf } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import { coffeescript } from "./coffeescript";
import { css } from "./css";
import type { LanguageDefinition } from "./definition";
import { erb } from "./erb";
import { javascript } from "./javascript";
import { markup } from "./markup";
import { ruby, rubyMatchers } from "./ruby";

const TAB = 0x09;
const LF = 0x0a;
const CR = 0x0d;
const SPACE = 0x20;
const BANG = 0x21;
const QUOTE = 0x22;
const HASH = 0x23;
const PERCENT = 0x25;
const AMP = 0x26;
const OPEN_PAREN = 0x28;
const CLOSE_PAREN = 0x29;
const COMMA = 0x2c;
const DASH = 0x2d;
const DOT = 0x2e;
const SLASH = 0x2f;
const COLON = 0x3a;
const LT = 0x3c;
const EQUALS = 0x3d;
const GT = 0x3e;
const OPEN_BRACKET = 0x5b;
const BACKSLASH = 0x5c;
const OPEN_BRACE = 0x7b;
const PIPE = 0x7c;
const CLOSE_BRACE = 0x7d;
const TILDE = 0x7e;

/** `[\t ]` */
const isBlank = (c: number) => c === SPACE || c === TAB;

/** `[\w-]` */
const isWordOrDash = (c: number) => c === DASH || isWord(c);

/** The end of the `[\t ]*` that starts at `i`. */
function blanksEnd(text: string, i: number): number {
  while (i < text.length && isBlank(text.charCodeAt(i))) i++;
  return i;
}

/** The first CR or LF at `k` or later, or -1. */
function nextBreak(text: string, k: number): number {
  for (;;) {
    const e = nextLineEnd(text, k);
    if (e >= text.length) return -1;
    const c = text.charCodeAt(e);
    if (c === LF || c === CR) return e;
    k = e + 1;
  }
}

/** The length of the `\r?\n|\r` at `e` (its first choice), or 0. */
function breakLength(text: string, e: number): number {
  const c = at(text, e);
  if (c === CR) return at(text, e + 1) === LF ? 2 : 1;
  return c === LF ? 1 : 0;
}

/** Line starts of a long text: after each CR or LF, with where the blanks after it end. */
interface Lines {
  starts: Int32Array;
  heads: Int32Array;
}

const lineTables = new WeakMap<Map<number, number>, Lines>();

function linesOf(root: string, key: Map<number, number>): Lines {
  let t = lineTables.get(key);
  if (!t) {
    const starts: number[] = [];
    const heads: number[] = [];
    for (let k = 0; k < root.length; k++) {
      const c = root.charCodeAt(k);
      if (c === LF || c === CR) {
        starts.push(k + 1);
        heads.push(blanksEnd(root, k + 1));
      }
    }
    t = { starts: Int32Array.from(starts), heads: Int32Array.from(heads) };
    lineTables.set(key, t);
  }
  return t;
}

/** The first index in `sorted` whose value is `from` or more. */
function firstIndex(sorted: Int32Array, from: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < from) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * A pattern starting with `(?:^|\r?\n|\r)[\t ]*`: `atLine(text, p)` gives its match at line
 * start `p` (or null); the leftmost. `head` says whether the character after the indent can start
 * a match. In a long text the line starts and their indents come from a table made once for the
 * text the fragment is part of (Prism runs every pattern on every fragment).
 */
function atLineStarts(
  head: (c: number) => boolean,
  atLine: (text: string, p: number) => Match | null,
): Matcher {
  return (text, from) => {
    if (from === 0 && head(at(text, blanksEnd(text, 0)))) {
      const m = atLine(text, 0);
      if (m) return m;
    }
    const [root, offset] = located(text);
    const key = memo(root, "haml-lines")();
    if (key) {
      const { starts, heads } = linesOf(root, key);
      const end = offset + text.length;
      for (let k = firstIndex(starts, offset + from + 1); k < starts.length; k++) {
        const s = starts[k]!;
        if (s >= end) break;
        const h = heads[k]!;
        if (h >= end || !head(root.charCodeAt(h))) continue;
        const m = atLine(text, s - offset);
        if (m) return m;
      }
      return null;
    }
    for (let b = nextBreak(text, from); b >= 0; b = nextBreak(text, b + 1)) {
      if (!head(at(text, blanksEnd(text, b + 1)))) continue;
      const m = atLine(text, b + 1);
      if (m) return m;
    }
    return null;
  };
}

/**
 * `\2[\t ]` at `q` (`\2` the indent `text[p, i)`): the position after the blank, or -1. The
 * indent is compared character for character (a tab is not a space).
 */
function indented(text: string, q: number, p: number, i: number): number {
  const n = i - p;
  for (let k = 0; k < n; k++) {
    if (at(text, q + k) !== text.charCodeAt(p + k)) return -1;
  }
  return isBlank(at(text, q + n)) ? q + n + 1 : -1;
}

// ------------------------------------------------------------------------- multiline-comment

/**
 * `((?:^|\r?\n|\r)([\t ]*))(?:\/|-#).*(?:(?:\r?\n|\r)\2[\t ].+)*` at line start `p`: `/` or
 * `-#` after the indent, the rest of the line, then each next line with the same indent, one more
 * blank and a character after it. A line that fails ends it: `.+` runs to its line's end, so
 * giving back leaves no line break where the next one needs it, and after `\r\n` the `\r` alone
 * leaves `\n` where `\2[\t ]` needs a blank.
 */
const multilineComment = atLineStarts(
  (c) => c === SLASH || c === DASH,
  (text, p) => {
    const i = blanksEnd(text, p);
    const c = at(text, i);
    let s: number;
    if (c === SLASH) s = i + 1;
    else if (c === DASH && at(text, i + 1) === HASH) s = i + 2;
    else return null;
    let e = nextLineEnd(text, s);
    for (;;) {
      const bl = breakLength(text, e);
      if (bl === 0) break;
      const b = indented(text, e + bl, p, i);
      if (b < 0) break;
      const end = nextLineEnd(text, b);
      if (end === b) break;
      e = end;
    }
    return { index: i, length: e - i };
  },
);

// ---------------------------------------------------------------------------- multiline-code

/** `[~=\-&!]`: what a code marker (or `punctuation`) starts with. */
const isMarkerStart = (c: number) =>
  c === TILDE || c === EQUALS || c === DASH || c === AMP || c === BANG;

/** `(?:[~-]|[&!]?=)` at `i`: its end, or -1 (one way to match each). */
function markerEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c === TILDE || c === DASH || c === EQUALS) return i + 1;
  if ((c === AMP || c === BANG) && at(text, i + 1) === EQUALS) return i + 2;
  return -1;
}

/** Whether `text[a, e)` ends with `,` and blanks (`.*,[\t ]*` up to the line end `e`). */
function commaEnded(text: string, a: number, e: number): boolean {
  let k = e - 1;
  while (k >= a && isBlank(text.charCodeAt(k))) k--;
  return k >= a && text.charCodeAt(k) === COMMA;
}

/**
 * `((?:^|\r?\n|\r)([\t ]*)(?:[~-]|[&!]?=)).*,[\t ]*(?:(?:\r?\n|\r)\2[\t ].*,[\t ]*)*`
 * `(?:(?:\r?\n|\r)\2[\t ].+)` at line start `p`. Only a line whose last non-blank is a comma can
 * be followed by a line break, so the first line has to be one, the loop takes the next lines
 * that are (with the indent and a blank), and the last line `\2[\t ].+` is the one after them if
 * it matches, else the loop gives back its last line, which always does (a comma follows the
 * blank). With no line in the loop and no last line, no match here.
 */
const multilineCodeComma = atLineStarts(isMarkerStart, (text, p) => {
  const i = blanksEnd(text, p);
  const m = markerEnd(text, i);
  if (m < 0) return null;
  let e = nextLineEnd(text, m);
  if (!commaEnded(text, m, e)) return null;
  let lines = 0;
  for (;;) {
    const bl = breakLength(text, e);
    if (bl === 0) break;
    const b = indented(text, e + bl, p, i);
    if (b < 0) break;
    const end = nextLineEnd(text, b);
    if (commaEnded(text, b, end)) {
      lines++;
      e = end;
      continue;
    }
    if (end > b) return { index: m, length: end - m };
    break;
  }
  return lines > 0 ? { index: m, length: e - m } : null;
});

/** The last `|` in `text[a, e)`, or -1. */
function lastPipe(text: string, a: number, e: number): number {
  for (let k = e - 1; k >= a; k--) if (text.charCodeAt(k) === PIPE) return k;
  return -1;
}

/**
 * `((?:^|\r?\n|\r)([\t ]*)(?:[~-]|[&!]?=)).*\|[\t ]*(?:(?:\r?\n|\r)\2[\t ].*\|[\t ]*)*` at line
 * start `p`: the line up to its last `|` and the blanks after it; then, while a line break follows
 * right there, the next line (with the indent and a blank) up to its last `|` and blanks. Nothing
 * follows the loop, so the first way that works is the match: no giving back.
 */
const multilineCodePipe = atLineStarts(isMarkerStart, (text, p) => {
  const i = blanksEnd(text, p);
  const m = markerEnd(text, i);
  if (m < 0) return null;
  const k = lastPipe(text, m, nextLineEnd(text, m));
  if (k < 0) return null;
  let pos = blanksEnd(text, k + 1);
  for (;;) {
    const bl = breakLength(text, pos);
    if (bl === 0) break;
    const b = indented(text, pos + bl, p, i);
    if (b < 0) break;
    const q = lastPipe(text, b, nextLineEnd(text, b));
    if (q < 0) break;
    pos = blanksEnd(text, q + 1);
  }
  return { index: m, length: pos - m };
});

// ------------------------------------------------------------------------------------ filters

/**
 * One line of `(?:\2[\t ].+|\s*?(?=\r?\n|\r))` at `q`: the indent, a blank and a character more
 * (to the line's end), else spaces of any kind up to the first CR or LF (lazy: it stops there).
 * The end, or -1.
 */
function filterLine(text: string, q: number, p: number, i: number): number {
  const b = indented(text, q, p, i);
  if (b >= 0) {
    const e = nextLineEnd(text, b);
    if (e > b) return e;
  }
  for (let k = q; k < text.length; k++) {
    const c = text.charCodeAt(k);
    if (c === LF || c === CR) return k;
    if (!isSpace(c)) return -1;
  }
  return -1;
}

/**
 * `((?:^|\r?\n|\r)([\t ]*)):NAME(?:(?:\r?\n|\r)(?:\2[\t ].+|\s*?(?=\r?\n|\r)))+`, with
 * `nameEnd(text, s)` the end of NAME at `s` (or -1): at line start `p`, `:` and the name after
 * the indent, then lines (at least one) while they match. Nothing follows the loop, so each line
 * takes its first way and the loop stops at the first that has none. After `\r\n` with a line
 * that doesn't match, the `\r` alone does: the lazy `\s*?` matches nothing before the `\n`. So
 * the match ends after that `\r` (the next round, at the `\n`, fails as the `\r\n` did).
 */
function filter(nameEnd: (text: string, s: number) => number): Matcher {
  return atLineStarts(
    (c) => c === COLON,
    (text, p) => {
      const i = blanksEnd(text, p);
      if (at(text, i) !== COLON) return null;
      let pos = nameEnd(text, i + 1);
      if (pos < 0) return null;
      let lines = 0;
      for (;;) {
        const bl = breakLength(text, pos);
        if (bl === 0) break;
        const e = filterLine(text, pos + bl, p, i);
        if (e >= 0) {
          pos = e;
          lines++;
          continue;
        }
        if (bl === 2) {
          pos++;
          lines++;
        }
        break;
      }
      return lines > 0 ? { index: i, length: pos - i } : null;
    },
  );
}

/** A filter's name: `name` itself (no boundary after it). */
const named = (name: string) => (text: string, s: number) =>
  text.startsWith(name, s) ? s + name.length : -1;

/** `[\w-]+` at `s`: its end, or -1 (all of it: a line break has to follow). */
function wordsEnd(text: string, s: number): number {
  let e = s;
  while (e < text.length && isWordOrDash(text.charCodeAt(e))) e++;
  return e > s ? e : -1;
}

/** `^:[\w-]+` */
const filterName: Matcher = (text, from) => {
  if (from !== 0 || at(text, 0) !== COLON) return null;
  const e = wordsEnd(text, 1);
  return e < 0 ? null : { index: 0, length: e };
};

// --------------------------------------------------------------------- markup, doctype, code

/** `((?:^|\r?\n|\r)[\t ]*)<.+` */
const markupLine = atLineStarts(
  (c) => c === LT,
  (text, p) => {
    const i = blanksEnd(text, p);
    if (at(text, i) !== LT) return null;
    const e = nextLineEnd(text, i + 1);
    return e > i + 1 ? { index: i, length: e - i } : null;
  },
);

/** `((?:^|\r?\n|\r)[\t ]*)!!!(?: .+)?` */
const doctype = atLineStarts(
  (c) => c === BANG,
  (text, p) => {
    const i = blanksEnd(text, p);
    if (!text.startsWith("!!!", i)) return null;
    if (at(text, i + 3) === SPACE) {
      const e = nextLineEnd(text, i + 4);
      if (e > i + 4) return { index: i, length: e - i };
    }
    return { index: i, length: 3 };
  },
);

/** `((?:^|\r?\n|\r)[\t ]*(?:[~-]|[&!]?=)).+` */
const code = atLineStarts(isMarkerStart, (text, p) => {
  const m = markerEnd(text, blanksEnd(text, p));
  if (m < 0) return null;
  const e = nextLineEnd(text, m);
  return e > m ? { index: m, length: e - m } : null;
});

/** `((?:^|\r?\n|\r)[\t ]*)[~=\-&!]+` */
const punctuation = atLineStarts(isMarkerStart, (text, p) => {
  const i = blanksEnd(text, p);
  let e = i;
  while (e < text.length && isMarkerStart(text.charCodeAt(e))) e++;
  return e > i ? { index: i, length: e - i } : null;
});

// ---------------------------------------------------------------------------------------- tag

/** The first `{` or `}` at `k` or later, or -1. */
function nextBrace(text: string, k: number): number {
  const a = nextOccurrence(text, "{", k);
  const b = nextOccurrence(text, "}", k);
  return a < 0 ? b : b < 0 ? a : Math.min(a, b);
}

/**
 * `\{(?:\{[^}]+\}|[^{}])+\}` at `s` (a `{`): the end, or -1. The loop's units are fixed: at a
 * `{` only `\{[^}]+\}` (to the first `}` after it, at least one character in between), at a `}`
 * neither (the loop stops, the closing `}` follows), elsewhere one character. Giving units back
 * leaves a `{` or another character where `}` is needed, so the match is where the loop first
 * reaches a `}` (after at least one unit), and a `{` without a `}` (or `{}`) fails it.
 *
 * The loop's result from a position doesn't depend on where it started (after the first unit), so
 * it is memoized on the text the fragment is part of: a `{` on every line would otherwise scan to
 * the end from each tag (the tag matches without it, and the rest of the line is a new fragment).
 */
function bracesEnd(text: string, s: number): number {
  const u = s + 1;
  if (u >= text.length || text.charCodeAt(u) === CLOSE_BRACE) return -1;
  const [root, offset] = located(text);
  const end = memoized(memo(root, "haml-braces"), u + offset, (k) => {
    if (k < 0 || k >= root.length) return { done: -1 };
    const c = root.charCodeAt(k);
    if (c === CLOSE_BRACE) return { done: k + 1 };
    if (c === OPEN_BRACE) {
      const j = nextOccurrence(root, "}", k + 1);
      return j < 0 || j === k + 1 ? { done: -1 } : j + 1;
    }
    const n = nextBrace(root, k + 1);
    return n < 0 ? { done: -1 } : n;
  });
  return end < 0 || end - offset > text.length ? -1 : end - offset;
}

/** `\(` `[^)]+` `\)` at `s` (the opener): the end, or -1. */
function enclosedEnd(text: string, s: number, close: string): number {
  const k = nextOccurrence(text, close, s + 1);
  return k < 0 || k === s + 1 ? -1 : k + 1;
}

/** `[\w\-#.]` */
const isNamePart = (c: number) => c === HASH || c === DOT || isWordOrDash(c);

/**
 * `((?:^|\r?\n|\r)[\t ]*)[%.#][\w\-#.]*[\w\-]` `(?:\([^)]+\)|\{(?:\{[^}]+\}|[^{}])+\}|\[[^\]]+\])*`
 * `[\/<>]*` at line start `p`. The name gives back to its last `[\w-]` (nothing after it can fail
 * the match then: the rest is optional). Each group is told by its first character; one that
 * fails ends the loop.
 */
const tag = atLineStarts(
  (c) => c === PERCENT || c === DOT || c === HASH,
  (text, p) => {
    const i = blanksEnd(text, p);
    const c = at(text, i);
    if (c !== PERCENT && c !== DOT && c !== HASH) return null;
    let r = i + 1;
    while (r < text.length && isNamePart(text.charCodeAt(r))) r++;
    while (r > i + 1 && !isWordOrDash(text.charCodeAt(r - 1))) r--;
    if (r === i + 1) return null;
    let t = r;
    for (;;) {
      const d = at(text, t);
      let e: number;
      if (d === OPEN_PAREN) e = enclosedEnd(text, t, ")");
      else if (d === OPEN_BRACE) e = bracesEnd(text, t);
      else if (d === OPEN_BRACKET) e = enclosedEnd(text, t, "]");
      else break;
      if (e < 0) break;
      t = e;
    }
    for (;;) {
      const d = at(text, t);
      if (d !== SLASH && d !== LT && d !== GT) break;
      t++;
    }
    return { index: i, length: t - i };
  },
);

/** `\(` `[^)]+` `\)` (or with brackets) anywhere: the first opener that has one. */
function enclosed(open: string, close: string): Matcher {
  return (text, from) => {
    for (let s = text.indexOf(open, from); s >= 0; s = text.indexOf(open, s + 1)) {
      const e = enclosedEnd(text, s, close);
      if (e >= 0) return { index: s, length: e - s };
      if (text.indexOf(close, s + 1) < 0) return null;
    }
    return null;
  };
}

/**
 * `(=\s*)(?:"(?:\\.|[^\\"\r\n])*"|[^)\s]+)` (lookbehind): after each `=` and all the spaces
 * after it (giving one back leaves a space where neither choice can start), a string closed on its
 * line (U+2028 and U+2029 are in it, but not after a backslash), else a run of anything but `)`
 * and spaces.
 */
const attrValue: Matcher = (text, from) => {
  for (let q = text.indexOf("=", from); q >= 0; q = text.indexOf("=", q + 1)) {
    const w = skipSpace(text, q + 1);
    if (at(text, w) === QUOTE) {
      let k = w + 1;
      let end = -1;
      while (k < text.length) {
        const c = text.charCodeAt(k);
        if (c === BACKSLASH) {
          if (k + 1 >= text.length || isLineTerminator(text.charCodeAt(k + 1))) break;
          k += 2;
        } else if (c === QUOTE) {
          end = k + 1;
          break;
        } else if (c === LF || c === CR) break;
        else k++;
      }
      if (end >= 0) return { index: w, length: end - w };
    }
    let e = w;
    while (e < text.length) {
      const c = text.charCodeAt(e);
      if (c === CLOSE_PAREN || isSpace(c)) break;
      e++;
    }
    if (e > w) return { index: w, length: e - w };
  }
  return null;
};

/** `[\w:-]` */
const isAttrNamePart = (c: number) => c === COLON || isWordOrDash(c);

/**
 * `[\w:-]+(?=\s*!?=|\s*[,)])`: only the whole run can be followed by spaces and `=`, `!=`, `,`
 * or `)` (a shorter one has a name character after it), and a start later in the run has the same
 * end: a run whose end fails is skipped.
 */
const attrName: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    if (!isAttrNamePart(text.charCodeAt(i))) continue;
    let j = i + 1;
    while (j < text.length && isAttrNamePart(text.charCodeAt(j))) j++;
    const s = skipSpace(text, j);
    const c = at(text, s);
    if (
      c === EQUALS ||
      (c === BANG && at(text, s + 1) === EQUALS) ||
      c === COMMA ||
      c === CLOSE_PAREN
    )
      return { index: i, length: j - i };
    i = j;
  }
  return null;
};

// ------------------------------------------------------------------------------ interpolation

/** `#\{[^}]+\}`: each `#{` with a `}` after at least one other character. */
const interpolation: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "#{", from); s >= 0; s = nextOccurrence(text, "#{", s + 1)) {
    const k = nextOccurrence(text, "}", s + 2);
    if (k < 0) return null;
    if (k > s + 2) return { index: s, length: k + 1 - s };
  }
  return null;
};

// ------------------------------------------------------------------------------------ grammar

const FILTERS: Array<[name: string, language: string, grammar: Grammar]> = [
  ["css", "css", css],
  ["coffee", "coffeescript", coffeescript],
  ["erb", "erb", erb],
  ["javascript", "javascript", javascript],
  ["ruby", "ruby", ruby],
];

const filterNamePattern = { match: filterName, alias: "symbol" };

export const haml: Grammar = {
  "multiline-comment": { match: multilineComment, alias: "comment" },
  "multiline-code": [
    { match: multilineCodeComma, inside: ruby },
    { match: multilineCodePipe, inside: ruby },
  ],
};

for (const [name, language, grammar] of FILTERS) {
  haml[`filter-${name}`] = {
    match: filter(named(name)),
    inside: {
      "filter-name": filterNamePattern,
      text: {
        match: rubyMatchers.rest,
        alias: [language, `language-${language}`],
        inside: grammar,
      },
    },
  };
}

Object.assign(haml, {
  filter: { match: filter(wordsEnd), inside: { "filter-name": filterNamePattern } },
  markup: { match: markupLine, inside: markup },
  doctype: { match: doctype },
  tag: {
    match: tag,
    inside: {
      attributes: [
        {
          match: afterStartOrAt("{", (c) => c !== HASH, bracesEnd),
          inside: ruby,
        },
        {
          match: enclosed("(", ")"),
          inside: {
            "attr-value": { match: attrValue },
            "attr-name": { match: attrName },
            punctuation: { match: oneOf("=(),") },
          },
        },
        { match: enclosed("[", "]"), inside: ruby },
      ],
      punctuation: { match: oneOf("<>") },
    },
  },
  code: { match: code, inside: ruby },
  interpolation: {
    match: interpolation,
    inside: {
      delimiter: { match: rubyMatchers.interpolationDelimiter, alias: "punctuation" },
      ruby: { match: rubyMatchers.rest, inside: ruby },
    },
  },
  punctuation: { match: punctuation },
} satisfies Grammar);

export const definition: LanguageDefinition = { prism: "haml", grammar: haml };
