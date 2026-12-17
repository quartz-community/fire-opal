// Wiki (MediaWiki markup) as Obsidian has it: prism-wiki.js, which extends markup (a deep copy,
// with `style`, `script` and the `style`/`on…` attributes already in it) and inserts `nowiki`
// before `tag`. Token types in Obsidian's order (`scripts/dump-grammar.ts wiki 3`): markup's
// greedy types, `nowiki`, `tag`, `entity`, then wiki's own, none of them greedy:
// `block-comment`, `heading`, `emphasis`, `hr`, `url`, `variable`, `symbol`, `table-tag`,
// `punctuation`. `nowiki`'s tag and `table-tag` hold markup's own tag grammar (the very
// `Prism.languages.markup['tag'].inside` object), not the copy's.
import { at, isBoundary, isDigit, isLineStart, isLineTerminator } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { doctypeInside, markup } from "./markup";

const QUOTE = 0x27;
const EQUALS = 0x3d;
const BAR = 0x7c;
const BANG = 0x21;
const CR = 0x0d;
const LF = 0x0a;
const SPACE = 0x20;

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i < 0 || i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

/** The end of the run of `c` that starts at `i` (`i` itself when there is none). */
function runEnd(text: string, i: number, c: number): number {
  while (i < text.length && text.charCodeAt(i) === c) i++;
  return i;
}

/**
 * The length of the run of `c` at `i`, counted up to `max`: a long run (a line of quotes or
 * tildes) is matched a few characters at a time, so counting all of it each time is quadratic.
 */
function runUpTo(text: string, i: number, c: number, max: number): number {
  let n = 0;
  while (n < max && i + n < text.length && text.charCodeAt(i + n) === c) n++;
  return n;
}

/** Whether the character at `i` is in the text and not a line terminator (`.`). */
function isDot(text: string, i: number): boolean {
  return i < text.length && !isLineTerminator(text.charCodeAt(i));
}

/**
 * The end of a scan memoized on the text `text` is a fragment of, mapped back: an end inside the
 * fragment stands, an end after it (or none) is no match there.
 */
function inFragment(e: number, offset: number, length: number): number {
  return e >= 0 && e <= offset + length ? e - offset : -1;
}

// -------------------------------------------------------------------------------------- nowiki

const NOWIKI_NAMES = ["nowiki", "pre", "source"] as const;

/** `(?:nowiki|pre|source)\b` at `i` (i flag): the name, or undefined. */
function nameAt(text: string, i: number): string | undefined {
  for (const name of NOWIKI_NAMES) {
    if (startsWithI(text, name, i) && isBoundary(text, i + name.length)) return name;
  }
  return undefined;
}

/**
 * The first `</NAME>` (i flag) at `from` or later, or -1. Where it is doesn't depend on which
 * element is looking: memoized on the text this one is a fragment of (`nowiki` isn't greedy, so
 * fragments keep changing).
 */
function closeTag(text: string, name: string, from: number): number {
  const close = `</${name}>`;
  const [root, offset] = located(text);
  const e = memoized(memo(root, `wiki-nowiki-${name}`), from + offset, (k) => {
    const j = nextOccurrence(root, "</", k);
    if (j < 0) return { done: -1 };
    return startsWithI(root, close, j) ? { done: j + close.length } : j + 1;
  });
  const end = inFragment(e, offset, text.length);
  return end < 0 ? -1 : end - close.length;
}

/** `<(nowiki|pre|source)\b[^>]*>[\s\S]*?<\/\1>` (i flag) */
const nowiki: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "<", from); s >= 0; s = nextOccurrence(text, "<", s + 1)) {
    const name = nameAt(text, s + 1);
    if (!name) continue;
    // `[^>]*>`: the first `>`; without one, no later element has one either
    const gt = nextOccurrence(text, ">", s + 1 + name.length);
    if (gt < 0) return null;
    // `\1` is the name as written: the same length, any case
    const close = closeTag(text, name, gt + 1);
    if (close >= 0) return { index: s, length: close + name.length + 3 - s };
  }
  return null;
};

/** `<(?:nowiki|pre|source)\b[^>]*>|<\/(?:nowiki|pre|source)>` (i flag) */
const nowikiTag: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "<", from); s >= 0; s = nextOccurrence(text, "<", s + 1)) {
    const name = nameAt(text, s + 1);
    if (name) {
      const gt = nextOccurrence(text, ">", s + 1 + name.length);
      if (gt >= 0) return { index: s, length: gt + 1 - s };
    }
    if (at(text, s + 1) === 0x2f) {
      for (const n of NOWIKI_NAMES) {
        if (startsWithI(text, n, s + 2) && at(text, s + 2 + n.length) === 0x3e)
          return { index: s, length: n.length + 3 };
      }
    }
  }
  return null;
};

// ------------------------------------------------------------------------------- block-comment

/** `(^|[^\\])\/\*[\s\S]*?\*\/` (lookbehind) */
const blockComment: Matcher = (text, from) => {
  for (let p = nextOccurrence(text, "/*", from); p >= 0; p = nextOccurrence(text, "/*", p + 1)) {
    // `^` at 0, or a character other than `\` that the match starts with (at `from` or later)
    if (p > 0 && (p - 1 < from || text.charCodeAt(p - 1) === 0x5c)) continue;
    // the first `*/` after the `/*` (not its own `*`); none: no later comment closes either
    const q = nextOccurrence(text, "*/", p + 2);
    return q < 0 ? null : { index: p, length: q + 2 - p };
  }
  return null;
};

// ------------------------------------------------------------------------------------- heading

/**
 * The next position at or after `from` where `c` starts a line (`^` with `m`), or -1: jumps from
 * one `c` to the next, and past the rest of a line where `c` isn't at its start.
 */
function nextAtLineStart(text: string, c: string, from: number): number {
  let s = nextOccurrence(text, c, from);
  while (s >= 0 && !isLineStart(text, s)) {
    const e = nextLineEnd(text, s);
    s = e >= text.length ? -1 : nextOccurrence(text, c, e + 1);
  }
  return s;
}

/**
 * `^(=+)[^=\r\n].*?\1` (m flag). `(=+)` can't give an `=` back (`[^=\r\n]` would have to take
 * it), so the group is the line's whole run of `=`; the character after it may be U+2028 (not
 * `\r` or `\n`). The close is the first run of as many `=` before the line's end.
 */
const heading: Matcher = (text, from) => {
  for (let s = nextAtLineStart(text, "=", from); s >= 0;) {
    const c = runEnd(text, s, EQUALS);
    const r = c - s;
    const ch = at(text, c);
    if (ch >= 0 && ch !== CR && ch !== LF) {
      const end = nextLineEnd(text, c + 1);
      for (let q = c + 1; q < end; q++) {
        if (text.charCodeAt(q) !== EQUALS) continue;
        const e = runEnd(text, q, EQUALS);
        if (e - q >= r) return { index: s, length: q + r - s };
        q = e;
      }
    }
    const e = nextLineEnd(text, s);
    s = e >= text.length ? -1 : nextAtLineStart(text, "=", e + 1);
  }
  return null;
};

const headingInside: Grammar = {
  // `^=+|=+$`
  punctuation: {
    match: (text, from) => {
      if (from === 0 && at(text, 0) === EQUALS)
        return { index: 0, length: runEnd(text, 0, EQUALS) };
      let tail = text.length;
      while (tail > 0 && text.charCodeAt(tail - 1) === EQUALS) tail--;
      const s = Math.max(from, tail);
      return s < text.length ? { index: s, length: text.length - s } : null;
    },
  },
  // `.+`
  important: { match: dotRun },
};

/** `.+` */
function dotRun(text: string, from: number): Match | null {
  for (let s = from; s < text.length; s++) {
    if (isLineTerminator(text.charCodeAt(s))) continue;
    let e = s + 1;
    while (isDot(text, e)) e++;
    return { index: s, length: e - s };
  }
  return null;
}

// ------------------------------------------------------------------------------------ emphasis

/**
 * The first position at or after `from` where `g` quotes start, or -1. It doesn't depend on who
 * is looking: memoized (one memo per `g`) on the text this one is a fragment of.
 */
function quotesFrom(text: string, g: number, from: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, `wiki-quotes-${g}`), from + offset, (k) => {
    const j = nextOccurrence(root, "'", k);
    if (j < 0) return { done: -1 };
    const r = runUpTo(root, j, QUOTE, g);
    return r >= g ? { done: j + g } : j + r;
  });
  const end = inFragment(e, offset, text.length);
  return end < 0 ? -1 : end - g;
}

/**
 * `('{2,5}).+?\1`: the group as long as it can be (up to five), shorter ones tried in turn; the
 * content is at least one character on the line, and it may start with a quote.
 */
const emphasis: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "''", from); s >= 0; s = nextOccurrence(text, "''", s + 1)) {
    for (let g = runUpTo(text, s, QUOTE, 5); g >= 2; g--) {
      const c = s + g;
      if (!isDot(text, c)) continue;
      const end = nextLineEnd(text, c);
      const q = quotesFrom(text, g, c + 1);
      if (q >= 0 && q < end) return { index: s, length: q + g - s };
    }
  }
  return null;
};

/** `(''''').+?(?=\1)` (lookbehind) */
const boldItalic: Matcher = (text, from) => {
  for (
    let s = nextOccurrence(text, "'''''", from);
    s >= 0;
    s = nextOccurrence(text, "'''''", s + 1)
  ) {
    const c = s + 5;
    if (!isDot(text, c)) continue;
    const q = nextOccurrence(text, "'''''", c + 1);
    if (q < 0) return null;
    if (nextLineEnd(text, c) > q) return { index: c, length: q - c };
  }
  return null;
};

/**
 * `(Q)[^'](?:.*?[^'])?(?=\1)` (lookbehind), Q two or three quotes: the content's first character
 * isn't a quote; the optional group is tried first, and ends before the first run of at least
 * as many quotes that starts after a character other than a quote (which may be a line
 * terminator; the ones before it may not); without one, the content is that one character if Q
 * follows it.
 */
function quoted(n: number): Matcher {
  const q = "'".repeat(n);
  return (text, from) => {
    for (let s = nextOccurrence(text, q, from); s >= 0; s = nextOccurrence(text, q, s + 1)) {
      const c = s + n;
      if (c >= text.length || text.charCodeAt(c) === QUOTE) continue;
      let p = nextOccurrence(text, q, c + 2);
      while (p >= 0 && text.charCodeAt(p - 1) === QUOTE) p = nextOccurrence(text, q, p + 1);
      if (p >= 0 && p - 1 <= nextLineEnd(text, c + 1)) return { index: c, length: p - c };
      if (text.startsWith(q, c + 1)) return { index: c, length: 1 };
    }
    return null;
  };
}

const emphasisInside: Grammar = {
  "bold-italic": { match: boldItalic, alias: ["bold", "italic"] },
  bold: { match: quoted(3) },
  italic: { match: quoted(2) },
  // `^''+|''+$`
  punctuation: {
    match: (text, from) => {
      if (from === 0 && text.startsWith("''")) return { index: 0, length: runEnd(text, 0, QUOTE) };
      let tail = text.length;
      while (tail > 0 && text.charCodeAt(tail - 1) === QUOTE) tail--;
      const s = Math.max(from, tail);
      return text.length - s >= 2 ? { index: s, length: text.length - s } : null;
    },
  },
};

// ------------------------------------------------------------------------------------------ hr

/** `^-{4,}` (m flag) */
const hr: Matcher = (text, from) => {
  for (let s = nextAtLineStart(text, "-", from); s >= 0;) {
    const e = runEnd(text, s, 0x2d);
    if (e - s >= 4) return { index: s, length: e - s };
    const l = nextLineEnd(text, s);
    s = l >= text.length ? -1 : nextAtLineStart(text, "-", l + 1);
  }
  return null;
};

// ----------------------------------------------------------------------------------------- url

const isSeparator = (c: number) => c === SPACE || c === 0x2d;

/** `(?:\d[ -]?){9}[\dx]\b` (i flag) at `k`: the end, or -1. A separator is always taken. */
function isbnDigits(text: string, k: number): number {
  for (let n = 0; n < 9; n++) {
    if (!isDigit(at(text, k))) return -1;
    k++;
    if (isSeparator(at(text, k))) k++;
  }
  const c = at(text, k);
  if (!isDigit(c) && lower(c) !== 0x78) return -1;
  return isBoundary(text, k + 1) ? k + 1 : -1;
}

/** The end of the ` +` at `k` (spaces only), or -1 without one. */
function spaces(text: string, k: number): number {
  const e = runEnd(text, k, SPACE);
  return e > k ? e : -1;
}

/**
 * `ISBN +(?:97[89][ -]?)?(?:\d[ -]?){9}[\dx]\b|(?:PMID|RFC) +\d+` (i flag) at `s`: the end, or
 * -1. The `97[89]` prefix is tried first, then the digits from the same place.
 */
function urlCodeAt(text: string, s: number): number {
  const c = lower(text.charCodeAt(s));
  if (c === 0x69) {
    if (!startsWithI(text, "isbn", s)) return -1;
    const k = spaces(text, s + 4);
    if (k < 0) return -1;
    if (at(text, k) === 0x39 && at(text, k + 1) === 0x37) {
      const d = at(text, k + 2);
      if (d === 0x38 || d === 0x39) {
        const p = isSeparator(at(text, k + 3)) ? k + 4 : k + 3;
        const e = isbnDigits(text, p);
        if (e >= 0) return e;
      }
    }
    return isbnDigits(text, k);
  }
  let k = -1;
  if (c === 0x70 && startsWithI(text, "pmid", s)) k = s + 4;
  else if (c === 0x72 && startsWithI(text, "rfc", s)) k = s + 3;
  if (k < 0) return -1;
  k = spaces(text, k);
  if (k < 0 || !isDigit(at(text, k))) return -1;
  while (isDigit(at(text, k))) k++;
  return k;
}

const urlCode: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = lower(text.charCodeAt(s));
    if (c !== 0x69 && c !== 0x70 && c !== 0x72) continue;
    const e = urlCodeAt(text, s);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

/**
 * `OPEN.+?CLOSE` at `s` (OPEN there): the end, or -1. The content is at least one character and
 * on one line; it ends at the first CLOSE after its first character.
 */
function enclosedEnd(text: string, s: number, open: number, close: string): number {
  const c = s + open;
  if (!isDot(text, c)) return -1;
  const q = nextOccurrence(text, close, c + 1);
  return q >= 0 && q < nextLineEnd(text, c) ? q + close.length : -1;
}

/** `\[\[.+?\]\]|\[.+?\]` */
const link: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "[", from); s >= 0; s = nextOccurrence(text, "[", s + 1)) {
    if (at(text, s + 1) === 0x5b) {
      const e = enclosedEnd(text, s, 2, "]]");
      if (e >= 0) return { index: s, length: e - s };
    }
    const e = enclosedEnd(text, s, 1, "]");
    if (e >= 0) return { index: s, length: e - s };
    // no `]` after this one: none after a later one either
    if (nextOccurrence(text, "]", s + 2) < 0) return null;
  }
  return null;
};

// ------------------------------------------------------------------------------------ variable

/** `__[A-Z]+__`: the capitals can't give one back (a `_` has to follow them). */
const magicWord: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "__", from); s >= 0; s = nextOccurrence(text, "__", s + 1)) {
    let k = s + 2;
    while (k < text.length && text.charCodeAt(k) >= 0x41 && text.charCodeAt(k) <= 0x5a) k++;
    if (k > s + 2 && text.startsWith("__", k)) return { index: s, length: k + 2 - s };
  }
  return null;
};

/** `\{{n}.+?\}{n}` */
function braces(n: number): Matcher {
  const open = "{".repeat(n);
  const close = "}".repeat(n);
  return (text, from) => {
    for (let s = nextOccurrence(text, open, from); s >= 0; s = nextOccurrence(text, open, s + 1)) {
      const e = enclosedEnd(text, s, n, close);
      if (e >= 0) return { index: s, length: e - s };
      // no close after this one: none after a later one either
      if (nextOccurrence(text, close, s + n + 1) < 0) return null;
    }
    return null;
  };
}

// -------------------------------------------------------------------------------------- symbol

/** `^#redirect` (i, m flags) */
const redirect: Matcher = (text, from) => {
  for (let s = nextAtLineStart(text, "#", from); s >= 0;) {
    if (startsWithI(text, "#redirect", s)) return { index: s, length: 9 };
    const e = nextLineEnd(text, s);
    s = e >= text.length ? -1 : nextAtLineStart(text, "#", e + 1);
  }
  return null;
};

/** `~{3,5}` */
const signature: Matcher = (text, from) => {
  const s = nextOccurrence(text, "~~~", from);
  if (s < 0) return null;
  return { index: s, length: runUpTo(text, s, 0x7e, 5) };
};

// ----------------------------------------------------------------------------------- table-tag

const isBarOrBang = (c: number) => c === BAR || c === BANG;

/** The next `|` or `!` at `from` or later, or -1. */
function nextBarOrBang(text: string, from: number): number {
  const a = nextOccurrence(text, "|", from);
  const b = nextOccurrence(text, "!", from);
  return a < 0 ? b : b < 0 ? a : Math.min(a, b);
}

/**
 * `[^|\r\n]+\|(?!\|)` at `c`: the end, or -1. The run can't give a character back (the `|` would
 * have to take it), so it ends at the first `|`, `\r` or `\n` (U+2028 is in it), which has to be
 * a `|` not followed by another. Where the run ends doesn't depend on where it started: looked up.
 */
function cellEnd(text: string, c: number): number {
  let e = nextOccurrence(text, "|", c);
  if (e < 0) return -1;
  const cr = nextOccurrence(text, "\r", c);
  const lf = nextOccurrence(text, "\n", c);
  if ((cr >= 0 && cr < e) || (lf >= 0 && lf < e) || e === c) return -1;
  e++;
  return at(text, e) === BAR ? -1 : e;
}

/**
 * `((?:^|[|!])[|!])[^|\r\n]+\|(?!\|)` (m flag, lookbehind): at a line start one `|` or `!`, then
 * (backtracking) two of them.
 */
const tableTag: Matcher = (text, from) => {
  for (let g = nextBarOrBang(text, from); g >= 0; g = nextBarOrBang(text, g + 1)) {
    if (isLineStart(text, g)) {
      const e = cellEnd(text, g + 1);
      if (e >= 0) return { index: g + 1, length: e - g - 1 };
    }
    if (isBarOrBang(at(text, g + 1))) {
      const e = cellEnd(text, g + 2);
      if (e >= 0) return { index: g + 2, length: e - g - 2 };
    }
  }
  return null;
};

// --------------------------------------------------------------------------------- punctuation

/** The characters a punctuation token starts with: `{*#:;!|`. */
const PUNCTUATION = new Uint8Array(128);
for (const c of "{*#:;!|") PUNCTUATION[c.charCodeAt(0)] = 1;

/** `^(?:\{\||\|\}|\|-|[*#:;!|])|\|\||!!` (m flag) */
const punctuation: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c >= 128 || !PUNCTUATION[c]) continue;
    const d = at(text, s + 1);
    if (isLineStart(text, s)) {
      // `{|`, `|}`, `|-`, then one of `*#:;!|`
      if ((c === 0x7b && d === BAR) || (c === BAR && (d === 0x7d || d === 0x2d)))
        return { index: s, length: 2 };
      if (c !== 0x7b) return { index: s, length: 1 };
    }
    // `||`, `!!`
    if ((c === BAR || c === BANG) && d === c) return { index: s, length: 2 };
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

/** markup's own tag grammar (Prism's `Prism.languages.markup['tag'].inside`). */
const markupTagInside = (markup.tag as Pattern).inside!;

export const wiki: Grammar = {};

Object.assign(wiki, {
  comment: markup.comment,
  prolog: markup.prolog,
  // markup's, but its internal subset is wiki here (Prism's copy refers to the copy)
  doctype: { ...(markup.doctype as Pattern), inside: doctypeInside(wiki) },
  style: markup.style,
  script: markup.script,
  cdata: markup.cdata,
  nowiki: {
    match: nowiki,
    inside: { tag: { match: nowikiTag, inside: markupTagInside } },
  },
  tag: markup.tag,
  entity: markup.entity,
  "block-comment": { match: blockComment, alias: "comment" },
  heading: { match: heading, inside: headingInside },
  emphasis: { match: emphasis, inside: emphasisInside },
  hr: { match: hr, alias: "punctuation" },
  url: [{ match: urlCode }, { match: link }],
  variable: [{ match: magicWord }, { match: braces(3) }, { match: braces(2) }],
  symbol: [{ match: redirect }, { match: signature }],
  "table-tag": {
    match: tableTag,
    inside: {
      // `\|$`
      "table-bar": {
        match: (text, from) => {
          const s = text.length - 1;
          return s >= from && text.charCodeAt(s) === BAR ? { index: s, length: 1 } : null;
        },
        alias: "punctuation",
      },
      rest: markupTagInside,
    },
  },
  punctuation: { match: punctuation },
} satisfies Grammar);

export const definition: LanguageDefinition = { prism: "wiki", grammar: wiki };
