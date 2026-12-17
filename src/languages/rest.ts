// reStructuredText as Obsidian has it: prism-rest.js (no other component changes it). Token types
// in Obsidian's order (`scripts/dump-grammar.ts rest 3`): `table` (grid and simple tables),
// `substitution-def`, `link-target` (two patterns), `directive`, `comment`, `title` (two
// patterns), `hr`, `field`, `command-line-option`, `literal-block`, `quoted-literal-block`,
// `list-bullet`, `doctest-block`, `inline`, `link` (two patterns), `punctuation`. No pattern is
// greedy, so there are no rematches: every pattern runs on the text between the tokens the earlier
// ones found, and `^`/`$` (with or without `m`) see that text's edges as the text's edges.
//
// Most patterns start at a line start (`^` with `m`) after `[\t ]*`; that run is the lookbehind,
// so tokens start after the indentation. Each regex was read for where backtracking could change
// the result; the cases where it can are described at each matcher.
import { at, isDigit, isLineStart, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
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
const PLUS = 0x2b;
const MINUS = 0x2d;
const EQUALS = 0x3d;
const PIPE = 0x7c;
const COLON = 0x3a;
const BACKTICK = 0x60;
const UNDERSCORE = 0x5f;
const STAR = 0x2a;
const DOT = 0x2e;
const BACKSLASH = 0x5c;
const OPEN_PAREN = 0x28;
const CLOSE_PAREN = 0x29;
const OPEN_BRACKET = 0x5b;
const CLOSE_BRACKET = 0x5d;
const LT = 0x3c;
const GT = 0x3e;
const COMMA = 0x2c;
const SLASH = 0x2f;
const EM_DASH = 0x2014;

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

/** `[!"#$%&'()*+,\-.\/:;<=>?@\[\\\]^_`{|}~]`: ASCII punctuation. */
function isPunct(ch: number): boolean {
  return (
    (ch >= 0x21 && ch <= 0x2f) ||
    (ch >= 0x3a && ch <= 0x40) ||
    (ch >= 0x5b && ch <= 0x60) ||
    (ch >= 0x7b && ch <= 0x7e)
  );
}

/** `[a-z]` with `i` (no `u`: ASCII only). */
const isLetterI = (ch: number) => (ch >= 0x61 && ch <= 0x7a) || (ch >= 0x41 && ch <= 0x5a);
/** `[a-z\d]` with `i`. */
const isAlnumI = (ch: number) => isLetterI(ch) || isDigit(ch);
/** `[ivxdclm]` with `i`. */
const isRomanI = (ch: number) => {
  const l = ch >= 0x41 && ch <= 0x5a ? ch + 0x20 : ch;
  return (
    l === 0x69 || l === 0x76 || l === 0x78 || l === 0x64 || l === 0x63 || l === 0x6c || l === 0x6d
  );
};
/** `[=-]` */
const isEqDash = (ch: number) => ch === EQUALS || ch === MINUS;
/** `[+|]` */
const isBar = (ch: number) => ch === PLUS || ch === PIPE;

/** `(?=[\s\-.,:;!?\\\/'")\]}]|$)` at `i` (`$` with or without `m`: a line terminator is `\s`). */
function isInlineEnd(text: string, i: number): boolean {
  if (i >= text.length) return true;
  const ch = text.charCodeAt(i);
  if (isSpace(ch)) return true;
  switch (ch) {
    case MINUS:
    case DOT:
    case COMMA:
    case COLON:
    case 0x3b: // ;
    case 0x21: // !
    case 0x3f: // ?
    case BACKSLASH:
    case SLASH:
    case 0x27: // '
    case 0x22: // "
    case CLOSE_PAREN:
    case CLOSE_BRACKET:
    case 0x7d: // }
      return true;
  }
  return false;
}

/** The end of the run of `ch` at `i`. */
function runEnd(text: string, i: number, ch: number): number {
  while (i < text.length && text.charCodeAt(i) === ch) i++;
  return i;
}

/** The end of `[\t ]*` at `i`. */
function blanksEnd(text: string, i: number): number {
  while (i < text.length) {
    const ch = text.charCodeAt(i);
    if (ch !== SPACE && ch !== TAB) break;
    i++;
  }
  return i;
}

/** The end of `.*` at `i`. */
function lineEnd(text: string, i: number): number {
  while (i < text.length && !isLineTerminator(text.charCodeAt(i))) i++;
  return i;
}

/** The first of two occurrences (either may be -1), or -1. */
function first(a: number, b: number): number {
  return a < 0 ? b : b < 0 ? a : Math.min(a, b);
}

/**
 * `(?:\r?\n|\r){2}` on exactly `text[s..r)`: all CR and LF, and two line breaks (each CR LF
 * pair can be one or two of them, so 2 lies between the length less the pairs and the length).
 */
function isTwoBreaks(text: string, s: number, r: number): boolean {
  const n = r - s;
  if (n < 2 || n > 4) return false;
  let pairs = 0;
  for (let i = s; i < r; i++) {
    const ch = text.charCodeAt(i);
    if (!isNl(ch)) return false;
    if (ch === CR && i + 1 < r && text.charCodeAt(i + 1) === LF) {
      pairs++;
      i++;
    }
  }
  return n - pairs <= 2;
}

/** `(?:\r?\n|\r){2}` as a lookahead at `i`: two CR or LF characters. */
function isTwoBreaksAhead(text: string, i: number): boolean {
  return isNl(c(text, i)) && isNl(c(text, i + 1));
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

/** The line ends of `root` (`text` is it or a fragment of it), from the text index. */
function lineEnds(root: string, text: string, p: number): Int32Array | undefined {
  const index = indexOf(root);
  if (!index) return undefined;
  if (!index.lineEnds) nextLineEnd(text, p);
  return index.lineEnds;
}

/** Which lines a pattern can start on: the character after their indentation (`[\t ]*`). */
interface Lead {
  key: string;
  test: (ch: number) => boolean;
}

/**
 * A long text's lines, for the patterns that start at a line start after the indentation: each
 * line start (0 and after each line terminator) and the character after its blanks (-1 at the
 * end), and per pattern the line starts whose character it can start with. Built once per text
 * (kept with its text index), so each pattern visits its candidate lines only.
 */
interface Lines {
  starts: Int32Array;
  firsts: Int32Array;
  candidates: Map<string, Int32Array>;
}

const linesByIndex = new WeakMap<object, Lines>();

function linesOf(root: string, index: object, ends: Int32Array): Lines {
  let lines = linesByIndex.get(index);
  if (!lines) {
    const starts = new Int32Array(ends.length + 1);
    const firsts = new Int32Array(ends.length + 1);
    for (let j = 0; j <= ends.length; j++) {
      const p = j === 0 ? 0 : ends[j - 1]! + 1;
      const q = blanksEnd(root, p);
      starts[j] = p;
      firsts[j] = q < root.length ? root.charCodeAt(q) : -1;
    }
    lines = { starts, firsts, candidates: new Map() };
    linesByIndex.set(index, lines);
  }
  return lines;
}

function candidatesOf(lines: Lines, lead: Lead): Int32Array {
  let list = lines.candidates.get(lead.key);
  if (!list) {
    const found: number[] = [];
    for (let j = 0; j < lines.starts.length; j++) {
      const ch = lines.firsts[j]!;
      if (ch >= 0 && lead.test(ch)) found.push(lines.starts[j]!);
    }
    list = Int32Array.from(found);
    lines.candidates.set(lead.key, list);
  }
  return list;
}

/**
 * `f` at each line start (`^` with `m`) from `from` on: the first match. Each pattern goes over a
 * fragment once (every match leaves a new fragment after it): a long one's lines come from the
 * text's table of line ends (with a `lead`, only the lines whose first character after the
 * blanks it accepts, and the fragment's start), a short one's from a walk.
 */
function atLineStarts(
  text: string,
  from: number,
  f: (p: number) => Match | null,
  lead?: Lead,
): Match | null {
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
  if (lead) {
    // the fragment's start, where it isn't a line start of the whole text
    if (p === 0 && offset > 0 && !isLineTerminator(root.charCodeAt(offset - 1))) {
      const m = f(0);
      if (m) return m;
      p = nextLineEnd(text, 0) + 1;
    }
    const list = candidatesOf(linesOf(root, indexOf(root)!, ends), lead);
    for (let j = lowerBound(list, p + offset); j < list.length; j++) {
      const s = list[j]! - offset;
      if (s > n) break;
      const m = f(s);
      if (m) return m;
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

const leads = {
  plus: { key: "+", test: (ch: number) => ch === PLUS },
  equals: { key: "=", test: (ch: number) => ch === EQUALS },
  dot: { key: ".", test: (ch: number) => ch === DOT },
  punct: { key: "punct", test: isPunct },
  colon: { key: ":", test: (ch: number) => ch === COLON },
  option: { key: "option", test: (ch: number) => ch === PLUS || ch === MINUS || ch === SLASH },
  bullet: {
    key: "bullet",
    test: (ch: number) =>
      isAlnumI(ch) ||
      ch === STAR ||
      ch === PLUS ||
      ch === MINUS ||
      ch === OPEN_PAREN ||
      ch === 0x2022 ||
      ch === 0x2023 ||
      ch === 0x2043,
  },
  doctest: { key: ">", test: (ch: number) => ch === GT },
  mark: {
    key: "mark",
    test: (ch: number) =>
      ch === PIPE || ch === MINUS || ch === EM_DASH || ch === DOT || ch === UNDERSCORE,
  },
} satisfies Record<string, Lead>;

/** `(^[\t ]*)X` with `m` (lookbehind): `end(q)` gives the end of `X` after the blanks (or -1). */
function afterIndent(end: (text: string, q: number) => number, lead: Lead): Matcher {
  return (text, from) =>
    atLineStarts(
      text,
      from,
      (p) => {
        const q = blanksEnd(text, p);
        const e = end(text, q);
        return e < 0 ? null : { index: q, length: e - q };
      },
      lead,
    );
}

/** `(^[\t ]*\.\. )X` with `m` (lookbehind): `end(x)` gives the end of `X` after `.. `. */
function explicitTarget(end: (text: string, q: number) => number): Matcher {
  return (text, from) =>
    atLineStarts(
      text,
      from,
      (p) => {
        const q = blanksEnd(text, p);
        if (!text.startsWith(".. ", q)) return null;
        const e = end(text, q + 3);
        return e < 0 ? null : { index: q + 3, length: e - q - 3 };
      },
      leads.dot,
    );
}

/**
 * Each position after two line breaks (`(?:\r?\n|\r){2}` as a lookbehind that has to start at
 * `from` or later), in order: `f(r)` with `r` the position after them. They are the ends of runs
 * of CR and LF whose last two to four characters are two line breaks.
 */
function afterTwoBreaks(text: string, from: number, f: (r: number) => Match | null): Match | null {
  const n = text.length;
  const [root, offset] = located(text);
  const ends = n >= INDEX_MIN_LENGTH ? lineEnds(root, text, from) : undefined;
  let j = ends ? lowerBound(ends, from + offset) : 0;
  let k = from;
  for (;;) {
    // the next CR or LF (U+2028 and U+2029 start no run)
    let a = k;
    if (ends) {
      while (j < ends.length && (ends[j]! < k + offset || !isNl(root.charCodeAt(ends[j]!)))) j++;
      a = j < ends.length ? ends[j]! - offset : n;
    } else {
      while (a < n && !isNl(text.charCodeAt(a))) a++;
    }
    if (a >= n) return null;
    let r = a;
    while (r < n && isNl(text.charCodeAt(r))) r++;
    for (let s = Math.max(from, a, r - 4); s <= r - 2; s++) {
      if (isTwoBreaks(text, s, r)) {
        const m = f(r);
        if (m) return m;
        break;
      }
    }
    if (r >= n) return null;
    k = r;
  }
}

// ------------------------------------------------------------------------------------- tables

/**
 * `(?:\+[=-]+)+\+` at `i`: the end, or -1. The loop takes every `+` and `=`/`-` run it can; when
 * no `+` follows, it gives its last unit back and closes on that unit's `+` (`final`: nothing
 * follows the border in the regex). The first border of a grid table is followed by a line break,
 * which no shorter border can be.
 */
function borderEnd(text: string, i: number, final: boolean): number {
  let k = i;
  let units = 0;
  let last = -1;
  while (c(text, k) === PLUS && isEqDash(c(text, k + 1))) {
    last = k;
    k += 2;
    while (isEqDash(c(text, k))) k++;
    units++;
  }
  if (units === 0) return -1;
  if (c(text, k) === PLUS) return k + 1;
  return final && units >= 2 ? last + 1 : -1;
}

/**
 * `(^[\t ]*)(?:\+[=-]+)+\+(?:\r?\n|\r)(?:\1[+|].+[+|](?:\r?\n|\r))+\1(?:\+[=-]+)+\+` (`m`): a
 * border line, rows (the indentation, then `+` or `|` … `+` or `|`, ending with CR or LF: a row
 * before U+2028 isn't one), and a border with the same indentation (a prefix of its line). Rows
 * are taken as long as there are; then the regex gives them back, last first, until the line
 * after the rows kept starts with a border: a border line is a row too, so the table ends at the
 * last border in its rows.
 */
function gridTableEnd(text: string, p: number): Match | null {
  const q = blanksEnd(text, p);
  const indent = text.slice(p, q);
  const w = q - p;
  const e = borderEnd(text, q, false);
  if (e < 0 || !isNl(c(text, e))) return null;
  let k = e + nlLength(text, e);
  const rows: number[] = [];
  for (;;) {
    if (!text.startsWith(indent, k) || !isBar(c(text, k + w))) break;
    const le = lineEnd(text, k + w + 1);
    if (le < k + w + 3 || !isBar(text.charCodeAt(le - 1)) || !isNl(c(text, le))) break;
    rows.push(k);
    k = le + nlLength(text, le);
  }
  for (let j = rows.length; j >= 1; j--) {
    const line = j === rows.length ? k : rows[j]!;
    if (!text.startsWith(indent, line)) continue;
    const fe = borderEnd(text, line + w, true);
    if (fe >= 0) return { index: q, length: fe - q };
  }
  return null;
}

/**
 * `=+ [ =]*=` at `i` (simple tables' border lines): the end of the last `=` of the `[ =]` run
 * after the first space, or -1. Only that `=` can be followed by what comes next in the regex
 * (a line break, a space or a line terminator).
 */
function simpleBorderEnd(text: string, i: number): number {
  const a = runEnd(text, i, EQUALS);
  if (a === i || c(text, a) !== SPACE) return -1;
  let b = a + 1;
  for (;;) {
    const ch = c(text, b);
    if (ch !== SPACE && ch !== EQUALS) break;
    b++;
  }
  let lastEq = b - 1;
  while (lastEq > a && text.charCodeAt(lastEq) !== EQUALS) lastEq--;
  return lastEq > a ? lastEq + 1 : -1;
}

/**
 * `(?=(?:\r?\n|\r){2}|\s*$)` (`m`) at `i`: two CR/LF characters, or white space up to a line
 * terminator or the end.
 */
function isSimpleTableEnd(text: string, i: number): boolean {
  if (isTwoBreaksAhead(text, i)) return true;
  for (let k = i; ; k++) {
    if (k >= text.length) return true;
    const ch = text.charCodeAt(k);
    if (isLineTerminator(ch)) return true;
    if (!isSpace(ch)) return false;
  }
}

/**
 * `(^[\t ]*)=+ [ =]*=(?:(?:\r?\n|\r)\1.+)+(?:\r?\n|\r)\1=+ [ =]*=(?=(?:\r?\n|\r){2}|\s*$)` (`m`):
 * a border line that ends at its last `=` (then CR or LF), lines that start with the
 * indentation and have something after it, and one of those lines (not the first) that is a
 * border too: the loop takes every line and gives them back, so the table ends at the last one.
 */
function simpleTableEnd(text: string, p: number): Match | null {
  const q = blanksEnd(text, p);
  const indent = text.slice(p, q);
  const w = q - p;
  const h = simpleBorderEnd(text, q);
  if (h < 0 || !isNl(c(text, h))) return null;
  const lines: number[] = [];
  let k = h;
  while (isNl(c(text, k))) {
    const s = k + nlLength(text, k);
    if (!text.startsWith(indent, s) || isEol(text, s + w)) break;
    lines.push(s);
    k = lineEnd(text, s + w);
  }
  for (let j = lines.length - 1; j >= 1; j--) {
    const e = simpleBorderEnd(text, lines[j]! + w);
    if (e >= 0 && isSimpleTableEnd(text, e)) return { index: q, length: e - q };
  }
  return null;
}

/** `\||(?:\+[=-]+)+\+` */
const gridPunctuation: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const ch = text.charCodeAt(s);
    if (ch === PIPE) return { index: s, length: 1 };
    if (ch === PLUS) {
      const e = borderEnd(text, s, true);
      if (e >= 0) return { index: s, length: e - s };
    }
  }
  return null;
};

/** `[=-]+` */
const simplePunctuation: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (isEqDash(text.charCodeAt(s))) {
      let e = s + 1;
      while (isEqDash(c(text, e))) e++;
      return { index: s, length: e - s };
    }
  }
  return null;
};

// ---------------------------------------------------------------------- explicit markup (`.. `)

/**
 * `\|(?:[^|\s](?:[^|]*[^|\s])?)\| [^:]+::` at `x` (after `.. `): the closing `|` is the first one
 * (no unit crosses a `|`), with no white space before it; after it a space, then everything up
 * to the first `:` (over lines), which has to be `::`.
 */
function substitutionDefEnd(text: string, x: number): number {
  if (c(text, x) !== PIPE) return -1;
  const ch = c(text, x + 1);
  if (ch < 0 || ch === PIPE || isSpace(ch)) return -1;
  const b = nextOccurrence(text, "|", x + 2);
  if (b < 0 || (b - 1 > x + 1 && isSpace(text.charCodeAt(b - 1)))) return -1;
  if (c(text, b + 1) !== SPACE) return -1;
  const colon = nextOccurrence(text, ":", b + 2);
  if (colon <= b + 2 || c(text, colon + 1) !== COLON) return -1;
  return colon + 2;
}

/** `^\|(?:[^|\s]|[^|\s][^|]*[^|\s])\|` */
const substitution: Matcher = (text, from) => {
  if (from !== 0 || c(text, 0) !== PIPE) return null;
  const ch = c(text, 1);
  if (ch < 0 || ch === PIPE || isSpace(ch)) return null;
  if (c(text, 2) === PIPE) return { index: 0, length: 3 };
  const b = nextOccurrence(text, "|", 2);
  if (b < 0 || isSpace(text.charCodeAt(b - 1))) return null;
  return { index: 0, length: b + 1 };
};

/** `( )(?! )[^:]+::` (lookbehind): from a space, everything up to the first `:`, which is `::`. */
const substitutionDirective: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, " ", from); s >= 0; s = nextOccurrence(text, " ", s + 1)) {
    const ch = c(text, s + 1);
    if (ch < 0 || ch === SPACE || ch === COLON) continue;
    const colon = nextOccurrence(text, ":", s + 2);
    if (colon < 0) return null;
    if (c(text, colon + 1) === COLON) return { index: s + 1, length: colon + 1 - s };
    // every space before this `:` finds it too
    s = colon;
  }
  return null;
};

/** `\[[^\]]+\]` at `x` (after `.. `). */
function footnoteTargetEnd(text: string, x: number): number {
  if (c(text, x) !== OPEN_BRACKET) return -1;
  const b = nextOccurrence(text, "]", x + 1);
  return b > x + 1 ? b + 1 : -1;
}

/**
 * `(^[\t ]*\.\. )_(?:`[^`]+`|(?:[^:\\]|\\.)+):` (`m`): a quoted name followed by `:`, else
 * characters (over lines) and escapes (a backslash and a character that isn't a line terminator)
 * up to the first `:` that isn't escaped. Every later start is a place that scan passed (a line
 * start after a line break it took), so when the scan fails, the starts before where it stopped
 * fail too: `dead` remembers that place for the rest of the search.
 */
const hyperlinkTarget: Matcher = (text, from) => {
  let dead = -1;
  return atLineStarts(
    text,
    from,
    (p) => {
      const q = blanksEnd(text, p);
      if (!text.startsWith(".. _", q)) return null;
      const x = q + 4;
      if (c(text, x) === BACKTICK) {
        const b = nextOccurrence(text, "`", x + 1);
        if (b > x + 1 && c(text, b + 1) === COLON) return { index: q + 3, length: b + 2 - q - 3 };
      }
      if (x < dead) return null;
      let k = x;
      for (;;) {
        if (k >= text.length) break;
        const ch = text.charCodeAt(k);
        if (ch === COLON) break;
        if (ch === BACKSLASH) {
          if (k + 1 < text.length && !isLineTerminator(text.charCodeAt(k + 1))) k += 2;
          else break;
        } else k++;
      }
      if (k > x && c(text, k) === COLON) return { index: q + 3, length: k + 1 - q - 3 };
      dead = k;
      return null;
    },
    leads.dot,
  );
};

/** `[^:]+::` at `x` (after `.. `): everything up to the first `:` (over lines), which is `::`. */
function directiveEnd(text: string, x: number): number {
  const colon = nextOccurrence(text, ":", x);
  return colon > x && c(text, colon + 1) === COLON ? colon + 2 : -1;
}

/**
 * `(^[\t ]*\.\.)(?:(?: .+)?(?:(?:\r?\n|\r).+)+| .+)(?=(?:\r?\n|\r){2}|$)` (`m`): the rest of the
 * line (after a space) and the lines after it up to an empty line (lines end at their line
 * terminator, where `$` holds); without lines after it, the rest of the line alone (the second
 * alternative); without a space, only lines after it.
 */
function commentEnd(text: string, x: number): number {
  const lines = (k: number) => {
    let end = -1;
    while (isNl(c(text, k))) {
      const s = k + nlLength(text, k);
      if (isEol(text, s)) break;
      k = lineEnd(text, s);
      end = k;
    }
    return end;
  };
  if (c(text, x) === SPACE && !isEol(text, x + 1)) {
    const e0 = lineEnd(text, x + 1);
    const e = lines(e0);
    return e >= 0 ? e : e0;
  }
  return lines(x);
}

const comment: Matcher = (text, from) =>
  atLineStarts(
    text,
    from,
    (p) => {
      const q = blanksEnd(text, p);
      if (!text.startsWith("..", q)) return null;
      const e = commentEnd(text, q + 2);
      return e < 0 ? null : { index: q + 2, length: e - q - 2 };
    },
    leads.dot,
  );

/** `::$` */
const doubleColonAtEnd: Matcher = (text, from) => {
  const s = text.length - 2;
  return s >= from && text.startsWith("::", s) ? { index: s, length: 2 } : null;
};

/** `^X|Y$` for single characters. */
function firstOrLast(x: number, y: number): Matcher {
  return (text, from) => {
    if (from === 0 && c(text, 0) === x) return { index: 0, length: 1 };
    const s = text.length - 1;
    return s >= from && text.charCodeAt(s) === y ? { index: s, length: 1 } : null;
  };
}

// ------------------------------------------------------------------------------------- titles

/**
 * `^(([punct])\2+)(?:\r?\n|\r).+(?:\r?\n|\r)\1$` (`m`): a line of two or more of one punctuation
 * character, a line, and the same line again (nothing more on it).
 */
const overlinedTitle: Matcher = (text, from) =>
  atLineStarts(
    text,
    from,
    (p) => {
      const ch = c(text, p);
      if (!isPunct(ch)) return null;
      const a = runEnd(text, p, ch);
      if (a - p < 2 || !isNl(c(text, a))) return null;
      const m = a + nlLength(text, a);
      if (isEol(text, m)) return null;
      const me = lineEnd(text, m);
      if (!isNl(c(text, me))) return null;
      const t = me + nlLength(text, me);
      if (!text.startsWith(text.slice(p, a), t) || !isEol(text, t + a - p)) return null;
      return { index: p, length: t + a - p - p };
    },
    leads.punct,
  );

/**
 * `.+(?:\r?\n|\r)([punct])\2+(?=\r?\n|\r|$)` at `r`: a line, then a line of two or more of one
 * punctuation character, followed by CR, LF or the end (no `m`).
 */
function underlinedEnd(text: string, r: number): number {
  if (isEol(text, r)) return -1;
  const e = lineEnd(text, r);
  if (!isNl(c(text, e))) return -1;
  const u = e + nlLength(text, e);
  const ch = c(text, u);
  if (!isPunct(ch)) return -1;
  const a = runEnd(text, u, ch);
  if (a - u < 2 || !(a >= text.length || isNl(text.charCodeAt(a)))) return -1;
  return a;
}

/** `(^|(?:\r?\n|\r){2}).+(?:\r?\n|\r)([punct])\2+(?=\r?\n|\r|$)` (lookbehind, no `m`). */
const underlinedTitle: Matcher = (text, from) => {
  if (from === 0) {
    const e = underlinedEnd(text, 0);
    if (e >= 0) return { index: 0, length: e };
  }
  return afterTwoBreaks(text, from, (r) => {
    const e = underlinedEnd(text, r);
    return e < 0 ? null : { index: r, length: e - r };
  });
};

/** `^[punct]+|[punct]+$` (no `m`) */
const titlePunctuation: Matcher = (text, from) => {
  if (from === 0 && isPunct(c(text, 0))) {
    let e = 1;
    while (isPunct(c(text, e))) e++;
    return { index: 0, length: e };
  }
  return trailingPunctuation(text, from);
};

/** `[punct]+$` (no `m`): the run of punctuation at the end. */
const trailingPunctuation: Matcher = (text, from) => {
  let t = text.length;
  while (t > from && isPunct(text.charCodeAt(t - 1))) t--;
  return t < text.length ? { index: t, length: text.length - t } : null;
};

/** `.+` */
const line: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isLineTerminator(text.charCodeAt(s))) return { index: s, length: lineEnd(text, s) - s };
  }
  return null;
};

/**
 * `((?:\r?\n|\r){2})([punct])\2{3,}(?=(?:\r?\n|\r){2})` (lookbehind, no `m`): four or more of one
 * punctuation character between two line breaks before and two after.
 */
const hr: Matcher = (text, from) =>
  afterTwoBreaks(text, from, (r) => {
    const ch = c(text, r);
    if (!isPunct(ch)) return null;
    const a = runEnd(text, r, ch);
    return a - r >= 4 && isTwoBreaksAhead(text, a) ? { index: r, length: a - r } : null;
  });

// ------------------------------------------------------------------------- fields and options

/** `:[^:\r\n]+:(?= )` at `q`. */
function fieldEnd(text: string, q: number): number {
  if (c(text, q) !== COLON) return -1;
  let k = q + 1;
  for (;;) {
    const ch = c(text, k);
    if (ch < 0 || ch === COLON || isNl(ch)) break;
    k++;
  }
  return k > q + 1 && c(text, k) === COLON && c(text, k + 1) === SPACE ? k + 1 : -1;
}

/** `[+-][a-z\d]|(?:--|\/)[a-z\d-]+` (`i`) at `k`: the end, or -1. */
function optionEnd(text: string, k: number): number {
  const ch = c(text, k);
  if ((ch === PLUS || ch === MINUS) && isAlnumI(c(text, k + 1))) return k + 2;
  let s: number;
  if (ch === MINUS && c(text, k + 1) === MINUS) s = k + 2;
  else if (ch === SLASH) s = k + 1;
  else return -1;
  let e = s;
  for (;;) {
    const d = c(text, e);
    if (!isAlnumI(d) && d !== MINUS) break;
    e++;
  }
  return e > s ? e : -1;
}

/** `[ =](?:[a-z][\w-]*|<[^<>]+>)` (`i`) at `k`: the end, or -1. */
function argumentEnd(text: string, k: number): number {
  const ch = c(text, k);
  if (ch !== SPACE && ch !== EQUALS) return -1;
  const d = c(text, k + 1);
  if (isLetterI(d)) {
    let e = k + 2;
    for (;;) {
      const x = c(text, e);
      if (!isWord(x) && x !== MINUS) break;
      e++;
    }
    return e;
  }
  if (d === LT) {
    const b = first(nextOccurrence(text, "<", k + 2), nextOccurrence(text, ">", k + 2));
    return b > k + 2 && text.charCodeAt(b) === GT ? b + 1 : -1;
  }
  return -1;
}

/** An option and its argument, if it has one, at `k`: the end, or -1. */
function optionGroupEnd(text: string, k: number): number {
  const o = optionEnd(text, k);
  if (o < 0) return -1;
  const a = argumentEnd(text, o);
  return a >= 0 ? a : o;
}

/**
 * `(^[\t ]*)OPTION(?:, OPTION)*(?=(?:\r?\n|\r)? {2,}\S)` (`im`). Every unit takes all it can (a
 * shorter name or argument is followed by a name character, which nothing after it accepts), an
 * argument has to be taken when there is one (without it, a space or `=` follows, which neither
 * `, ` nor the lookahead accepts), and where another `, OPTION` follows the lookahead fails: the
 * whole list or nothing.
 */
function optionListEnd(text: string, q: number): number {
  let e = optionGroupEnd(text, q);
  if (e < 0) return -1;
  while (c(text, e) === COMMA && c(text, e + 1) === SPACE) {
    const g = optionGroupEnd(text, e + 2);
    if (g < 0) break;
    e = g;
  }
  let k = e;
  if (c(text, k) === CR && c(text, k + 1) === LF) k += 2;
  else if (isNl(c(text, k))) k++;
  const m = runEnd(text, k, SPACE);
  return m - k >= 2 && m < text.length && !isSpace(text.charCodeAt(m)) ? e : -1;
}

// ------------------------------------------------------------------------------------- blocks

/**
 * `::(?:\r?\n|\r){2}` then `quoted ? [punct] : [ \t]+(?![ \t])` at `i`: the end of that first
 * unit (the indentation or the quote character), or -1. The two line breaks end where the run of
 * CR and LF ends (what follows is neither).
 */
function literalStart(text: string, i: number, quoted: boolean): number {
  let r = i + 2;
  while (isNl(c(text, r))) r++;
  if (!isTwoBreaks(text, i + 2, r)) return -1;
  if (quoted) return isPunct(c(text, r)) ? r + 1 : -1;
  const b = blanksEnd(text, r);
  return b > r ? b : -1;
}

/**
 * `::(?:\r?\n|\r){2}([ \t]+)(?![ \t]).+(?:(?:\r?\n|\r)\1.+)*` (no `m`): after a blank line, an
 * indented line and the lines after it that start with the same indentation.
 * `::(?:\r?\n|\r){2}([punct]).*(?:(?:\r?\n|\r)\1.*)*` (`quoted`): the lines that start with the
 * same punctuation character.
 */
function literalBlock(quoted: boolean): Matcher {
  return (text, from) => {
    for (let i = nextOccurrence(text, "::", from); i >= 0; i = nextOccurrence(text, "::", i + 1)) {
      const b = literalStart(text, i, quoted);
      if (b < 0) continue;
      const r = quoted ? b - 1 : lineStartBefore(text, b);
      const lead = text.slice(r, b);
      if (!quoted && isEol(text, b)) continue;
      let e = lineEnd(text, b);
      while (isNl(c(text, e))) {
        const s = e + nlLength(text, e);
        if (!text.startsWith(lead, s) || (!quoted && isEol(text, s + lead.length))) break;
        e = lineEnd(text, s + lead.length);
      }
      return { index: i, length: e - i };
    }
    return null;
  };
}

/** The start of the run of blanks that ends at `b` (after the line breaks). */
function lineStartBefore(text: string, b: number): number {
  let r = b;
  while (r > 0) {
    const ch = text.charCodeAt(r - 1);
    if (ch !== SPACE && ch !== TAB) break;
    r--;
  }
  return r;
}

/** `^::` */
const literalPunctuation: Matcher = (text, from) =>
  from === 0 && text.startsWith("::") ? { index: 0, length: 2 } : null;

/** `^(?:::|([punct])\1*)` (`m`) */
const quotedLiteralPunctuation: Matcher = (text, from) =>
  atLineStarts(text, from, (p) => {
    if (text.startsWith("::", p)) return { index: p, length: 2 };
    const ch = c(text, p);
    return isPunct(ch) ? { index: p, length: runEnd(text, p, ch) - p } : null;
  });

/**
 * `(^[\t ]*)(?:[*+\-•‣⁃]|\(?(?:\d+|[a-z]|[ivxdclm]+)\)|(?:\d+|[a-z]|[ivxdclm]+)\.)(?= )` (`im`)
 * at `q`: the end, or -1. Digits are all taken; a letter alone is tried before a run of roman
 * numerals.
 */
function bulletEnd(text: string, q: number): number {
  const ch = c(text, q);
  if (
    ch === STAR ||
    ch === PLUS ||
    ch === MINUS ||
    ch === 0x2022 ||
    ch === 0x2023 ||
    ch === 0x2043
  ) {
    return c(text, q + 1) === SPACE ? q + 1 : -1;
  }
  const closed = (k: number, close: number): number => {
    const x = c(text, k);
    if (isDigit(x)) {
      let e = k + 1;
      while (isDigit(c(text, e))) e++;
      return c(text, e) === close && c(text, e + 1) === SPACE ? e + 1 : -1;
    }
    if (!isLetterI(x)) return -1;
    if (c(text, k + 1) === close && c(text, k + 2) === SPACE) return k + 2;
    if (!isRomanI(x)) return -1;
    let e = k + 1;
    while (isRomanI(c(text, e))) e++;
    return c(text, e) === close && c(text, e + 1) === SPACE ? e + 1 : -1;
  };
  if (ch === OPEN_PAREN) return closed(q + 1, CLOSE_PAREN);
  const e = closed(q, CLOSE_PAREN);
  return e >= 0 ? e : closed(q, DOT);
}

/** `>>> .+(?:(?:\r?\n|\r).+)*` at `q`: the line and the non-empty lines after it. */
function doctestEnd(text: string, q: number): number {
  if (!text.startsWith(">>> ", q) || isEol(text, q + 4)) return -1;
  let e = lineEnd(text, q + 4);
  while (isNl(c(text, e))) {
    const s = e + nlLength(text, e);
    if (isEol(text, s)) break;
    e = lineEnd(text, s);
  }
  return e;
}

/** `^>>>` */
const doctestPunctuation: Matcher = (text, from) =>
  from === 0 && text.startsWith(">>>") ? { index: 0, length: 3 } : null;

// ------------------------------------------------------------------------------------- inline

/** `[\s\-:\/'"<(\[{]`: what may come before inline markup. */
function isInlineStart(ch: number): boolean {
  if (isSpace(ch)) return true;
  switch (ch) {
    case MINUS:
    case COLON:
    case SLASH:
    case 0x27: // '
    case 0x22: // "
    case LT:
    case OPEN_PAREN:
    case OPEN_BRACKET:
    case 0x7b: // {
      return true;
  }
  return false;
}

/**
 * `:[^:]+:`.*?`` at `p` (a role before interpreted text): the first `:` after the name (over
 * lines), a backtick, and the first backtick after it on the line.
 */
function rolePrefixedEnd(text: string, p: number): number {
  const colon = nextOccurrence(text, ":", p + 1);
  if (colon <= p + 1 || c(text, colon + 1) !== BACKTICK) return -1;
  const b = nextOccurrence(text, "`", colon + 2);
  return b >= 0 && b < nextLineEnd(text, colon + 2) ? b + 1 : -1;
}

/**
 * The first `` `: `` at or after `k` in `s` followed by a character other than `:` (or -1): where
 * the lazy `` `.*?` `` of a role suffix can close. Doesn't depend on where the search started, and
 * `inline` isn't greedy (every match leaves a new fragment), so it is memoized on the whole text.
 */
function roleSuffixAt(s: string, k: number): number {
  return memoized(memo(s, "rest-role-suffix"), k, (i) => {
    const b = nextOccurrence(s, "`:", i);
    if (b < 0) return { done: -1 };
    const ch = c(s, b + 2);
    return ch >= 0 && ch !== COLON ? { done: b } : b + 1;
  });
}

/**
 * `` `.*?`:[^:]+: `` at `p` (interpreted text before a role): the lazy `.*?` stops at each
 * backtick on the line; the first one followed by `:`, a character other than `:`, and later a
 * `:` (over lines) closes it.
 */
function roleSuffixedEnd(text: string, p: number): number {
  const [root, offset] = located(text);
  const r = roleSuffixAt(root, p + 1 + offset);
  // the first one in the whole text is the fragment's first, unless its character after `:` lies
  // past the fragment's end (and so does every later one)
  const b = r - offset;
  if (r < 0 || b + 2 >= text.length || b >= nextLineEnd(text, p + 1)) return -1;
  const colon = nextOccurrence(text, ":", b + 3);
  return colon < 0 ? -1 : colon + 1;
}

/**
 * `(\*\*?|``?|\|)(?!\s)(?:(?!\2).)*\S\2(?=END)` at `p`, `\2` being `open`: the units stop at the
 * first `open` or line end (`z`); the regex then closes either on a non-space at `z` followed by
 * `open`, or on the non-space before `z` (where `open` starts).
 */
function quotedEnd(text: string, p: number, open: string): number {
  const b = p + open.length;
  if (b < text.length && isSpace(text.charCodeAt(b))) return -1;
  const o = nextOccurrence(text, open, b);
  const le = nextLineEnd(text, b);
  const z = o >= 0 && o < le ? o : le;
  if (z < text.length && !isSpace(text.charCodeAt(z)) && text.startsWith(open, z + 1)) {
    const e = z + 1 + open.length;
    if (isInlineEnd(text, e)) return e;
  }
  if (z - 1 >= b && !isSpace(text.charCodeAt(z - 1)) && text.startsWith(open, z)) {
    const e = z + open.length;
    if (isInlineEnd(text, e)) return e;
  }
  return -1;
}

/** The alternatives of `inline` at `p`, in order: the end, or -1. */
function inlineEnd(text: string, p: number): number {
  const ch = text.charCodeAt(p);
  if (ch === COLON) return rolePrefixedEnd(text, p);
  if (ch === BACKTICK) {
    const e = roleSuffixedEnd(text, p);
    if (e >= 0) return e;
    if (c(text, p + 1) === BACKTICK) {
      const d = quotedEnd(text, p, "``");
      if (d >= 0) return d;
    }
    return quotedEnd(text, p, "`");
  }
  if (ch === STAR) {
    if (c(text, p + 1) === STAR) {
      const d = quotedEnd(text, p, "**");
      if (d >= 0) return d;
    }
    return quotedEnd(text, p, "*");
  }
  if (ch === PIPE) return quotedEnd(text, p, "|");
  return -1;
}

/**
 * `(^|[\s\-:\/'"<(\[{])(?::[^:]+:`.*?`|`.*?`:[^:]+:|(\*\*?|``?|\|)(?!\s)(?:(?!\2).)*\S\2(?=END))`
 * (`m`, lookbehind): at a line start or after one of the opening characters.
 */
const inline: Matcher = (text, from) => {
  // the next of each opening character, by lookup
  const opens = [":", "`", "*", "|"];
  const next = opens.map((o) => nextOccurrence(text, o, from));
  for (;;) {
    let k = -1;
    for (let i = 0; i < 4; i++) if (next[i]! >= 0 && (k < 0 || next[i]! < next[k]!)) k = i;
    if (k < 0) return null;
    const p = next[k]!;
    next[k] = nextOccurrence(text, opens[k]!, p + 1);
    if (!isLineStart(text, p) && !(p - 1 >= from && isInlineStart(text.charCodeAt(p - 1)))) {
      continue;
    }
    const e = inlineEnd(text, p);
    if (e >= 0) return { index: p, length: e - p };
  }
};

/** `(^OPEN).+(?=CLOSE$)` (no `m`): between `open` at the start and `close` at the end. */
function enclosed(open: string, close: string): Matcher {
  return (text, from) => {
    if (from !== 0 || !text.startsWith(open)) return null;
    const k = text.length - close.length;
    if (k < open.length + 1 || !text.startsWith(close, k)) return null;
    return lineEnd(text, open.length) >= k ? { index: open.length, length: k - open.length } : null;
  };
}

/** `^:[^:]+:|:[^:]+:$` */
const role: Matcher = (text, from) => {
  if (from === 0 && c(text, 0) === COLON) {
    const colon = text.indexOf(":", 1);
    if (colon > 1) return { index: 0, length: colon + 1 };
  }
  const n = text.length;
  if (n < 3 || text.charCodeAt(n - 1) !== COLON) return null;
  const t = text.lastIndexOf(":", n - 2);
  return t >= from && t < n - 2 ? { index: t, length: n - t } : null;
};

/** `\*\*?|``?|\|` */
const inlinePunctuation: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const ch = text.charCodeAt(s);
    if (ch === STAR || ch === BACKTICK) {
      return { index: s, length: c(text, s + 1) === ch ? 2 : 1 };
    }
    if (ch === PIPE) return { index: s, length: 1 };
  }
  return null;
};

// -------------------------------------------------------------------------------------- links

/** `\[[^\[\]]+\]_(?=END)` (no `m`) */
const footnoteLink: Matcher = (text, from) => {
  for (let p = nextOccurrence(text, "[", from); p >= 0; p = nextOccurrence(text, "[", p + 1)) {
    const b = first(nextOccurrence(text, "[", p + 1), nextOccurrence(text, "]", p + 1));
    if (b < 0) return null;
    if (
      b > p + 1 &&
      text.charCodeAt(b) === CLOSE_BRACKET &&
      c(text, b + 1) === UNDERSCORE &&
      isInlineEnd(text, b + 2)
    ) {
      return { index: p, length: b + 2 - p };
    }
  }
  return null;
};

/** `_?_(?=END)` at `k`: the end, or -1. */
function underscoresEnd(text: string, k: number): number {
  if (c(text, k) !== UNDERSCORE) return -1;
  if (c(text, k + 1) === UNDERSCORE && isInlineEnd(text, k + 2)) return k + 2;
  return isInlineEnd(text, k + 1) ? k + 1 : -1;
}

/**
 * `(?:\b[a-z\d]+(?:[_.:+][a-z\d]+)*_?_|`[^`]+`_?_|_`[^`]+`)(?=END)` (`i`, no `m`). A name's
 * parts take all they can (a shorter one is followed by a letter or digit, which nothing after it
 * accepts): only its end can be followed by `_`. The parts after a `.`, `:` or `+` start at a
 * `\b` too, and end where the name ends: when the name fails, so do they.
 */
const reference: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const ch = text.charCodeAt(s);
    if (isAlnumI(ch)) {
      if (s > 0 && isWord(text.charCodeAt(s - 1))) continue;
      let k = s + 1;
      for (;;) {
        while (isAlnumI(c(text, k))) k++;
        const d = c(text, k);
        if (
          (d === UNDERSCORE || d === DOT || d === COLON || d === PLUS) &&
          isAlnumI(c(text, k + 1))
        )
          k += 2;
        else break;
      }
      const e = underscoresEnd(text, k);
      if (e >= 0) return { index: s, length: e - s };
      s = k - 1;
    } else if (ch === BACKTICK) {
      const b = nextOccurrence(text, "`", s + 1);
      if (b > s + 1) {
        const e = underscoresEnd(text, b + 1);
        if (e >= 0) return { index: s, length: e - s };
      }
    } else if (ch === UNDERSCORE && c(text, s + 1) === BACKTICK) {
      const b = nextOccurrence(text, "`", s + 2);
      if (b > s + 2 && isInlineEnd(text, b + 1)) return { index: s, length: b + 1 - s };
    }
  }
  return null;
};

/** `^\[|\]_$` */
const footnoteLinkPunctuation: Matcher = (text, from) => {
  if (from === 0 && c(text, 0) === OPEN_BRACKET) return { index: 0, length: 1 };
  const s = text.length - 2;
  return s >= from && text.startsWith("]_", s) ? { index: s, length: 2 } : null;
};

/**
 * `^_?`|`$|`?_?_$` (no `m`): `_`` or `` ` `` at the start, else the first position from which
 * the rest is `` ` `` alone, or `` `__ ``, `` `_ ``, `__`, `_`.
 */
const referencePunctuation: Matcher = (text, from) => {
  const n = text.length;
  if (from === 0) {
    if (c(text, 0) === BACKTICK) return { index: 0, length: 1 };
    if (c(text, 0) === UNDERSCORE && c(text, 1) === BACKTICK) return { index: 0, length: 2 };
  }
  for (let s = Math.max(from, n - 3); s < n; s++) {
    const rest = text.slice(s);
    if (rest === "`" || rest === "`__" || rest === "`_" || rest === "__" || rest === "_") {
      return { index: s, length: n - s };
    }
  }
  return null;
};

// ------------------------------------------------------------------------------- punctuation

/** `\|(?= |$)|(?:---?|—|\.\.|__)(?= )|\.\.$` (`m`) at `q`. */
function markEnd(text: string, q: number): number {
  const ch = c(text, q);
  if (ch === PIPE) {
    const d = c(text, q + 1);
    return d === SPACE || isEol(text, q + 1) ? q + 1 : -1;
  }
  if (ch === MINUS && c(text, q + 1) === MINUS) {
    if (c(text, q + 2) === MINUS && c(text, q + 3) === SPACE) return q + 3;
    return c(text, q + 2) === SPACE ? q + 2 : -1;
  }
  if (ch === EM_DASH) return c(text, q + 1) === SPACE ? q + 1 : -1;
  if (ch === UNDERSCORE && c(text, q + 1) === UNDERSCORE)
    return c(text, q + 2) === SPACE ? q + 2 : -1;
  if (ch === DOT && c(text, q + 1) === DOT) {
    return c(text, q + 2) === SPACE || isEol(text, q + 2) ? q + 2 : -1;
  }
  return -1;
}

// ------------------------------------------------------------------------------------ grammar

export const rest: Grammar = {
  table: [
    {
      match: (text, from) => atLineStarts(text, from, (p) => gridTableEnd(text, p), leads.plus),
      inside: { punctuation: { match: gridPunctuation } },
    },
    {
      match: (text, from) => atLineStarts(text, from, (p) => simpleTableEnd(text, p), leads.equals),
      inside: { punctuation: { match: simplePunctuation } },
    },
  ],
  "substitution-def": {
    match: explicitTarget(substitutionDefEnd),
    inside: {
      substitution: {
        match: substitution,
        alias: "attr-value",
        inside: { punctuation: { match: firstOrLast(PIPE, PIPE) } },
      },
      directive: {
        match: substitutionDirective,
        alias: "function",
        inside: { punctuation: { match: doubleColonAtEnd } },
      },
    },
  },
  "link-target": [
    {
      match: explicitTarget(footnoteTargetEnd),
      alias: "string",
      inside: { punctuation: { match: firstOrLast(OPEN_BRACKET, CLOSE_BRACKET) } },
    },
    {
      match: hyperlinkTarget,
      alias: "string",
      inside: { punctuation: { match: firstOrLast(UNDERSCORE, COLON) } },
    },
  ],
  directive: {
    match: explicitTarget(directiveEnd),
    alias: "function",
    inside: { punctuation: { match: doubleColonAtEnd } },
  },
  comment: { match: comment },
  title: [
    {
      match: overlinedTitle,
      inside: { punctuation: { match: titlePunctuation }, important: { match: line } },
    },
    {
      match: underlinedTitle,
      inside: { punctuation: { match: trailingPunctuation }, important: { match: line } },
    },
  ],
  hr: { match: hr, alias: "punctuation" },
  field: { match: afterIndent(fieldEnd, leads.colon), alias: "attr-name" },
  "command-line-option": { match: afterIndent(optionListEnd, leads.option), alias: "symbol" },
  "literal-block": {
    match: literalBlock(false),
    inside: {
      "literal-block-punctuation": { match: literalPunctuation, alias: "punctuation" },
    },
  },
  "quoted-literal-block": {
    match: literalBlock(true),
    inside: {
      "literal-block-punctuation": { match: quotedLiteralPunctuation, alias: "punctuation" },
    },
  },
  "list-bullet": { match: afterIndent(bulletEnd, leads.bullet), alias: "punctuation" },
  "doctest-block": {
    match: afterIndent(doctestEnd, leads.doctest),
    inside: { punctuation: { match: doctestPunctuation } },
  },
  inline: [
    {
      match: inline,
      inside: {
        bold: { match: enclosed("**", "**") },
        italic: { match: enclosed("*", "*") },
        "inline-literal": { match: enclosed("``", "``"), alias: "symbol" },
        role: {
          match: role,
          alias: "function",
          inside: { punctuation: { match: firstOrLast(COLON, COLON) } },
        },
        "interpreted-text": { match: enclosed("`", "`"), alias: "attr-value" },
        substitution: { match: enclosed("|", "|"), alias: "attr-value" },
        punctuation: { match: inlinePunctuation },
      },
    },
  ],
  link: [
    {
      match: footnoteLink,
      alias: "string",
      inside: { punctuation: { match: footnoteLinkPunctuation } },
    },
    {
      match: reference,
      alias: "string",
      inside: { punctuation: { match: referencePunctuation } },
    },
  ],
  punctuation: { match: afterIndent(markEnd, leads.mark) },
};

export const definition: LanguageDefinition = { prism: "rest", grammar: rest };
