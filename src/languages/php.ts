// PHP as Obsidian has it: prism-php.js, then prism-php-extras.js (`this`, `global`, `scope`
// before `variable`), prism-javadoclike.js and prism-phpdoc.js (`doc-comment` before `comment`,
// with phpdoc inside as `rest`). Token types in Obsidian's order (`scripts/dump-grammar.ts php 3`).
// Under its id, the markup-templating hooks apply when the code holds `<?`: each PHP block
// becomes a placeholder, the code is tokenized as markup, and each block is put back as a `php`
// token tokenized with this grammar (see markup-templating.ts). Without `<?`, or under another
// name, the grammar runs on the whole code.
import { at, isDigit, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { tokenize } from "../core/tokenize";
import {
  memo,
  memoized,
  nextBlockClose,
  nextLineEnd,
  nextOccurrence,
  type MemoHandle,
} from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { jsMatchers } from "./javascript";
import { tagKeyword } from "./jsdoc";
import { buildPlaceholders, tokenizePlaceholders } from "./markup-templating";
import { markup } from "./markup";

const LF = 0x0a;
const CR = 0x0d;
const BANG = 0x21;
const QUOTE = 0x22;
const HASH = 0x23;
const DOLLAR = 0x24;
const PERCENT = 0x25;
const AMPERSAND = 0x26;
const APOSTROPHE = 0x27;
const OPEN_PAREN = 0x28;
const CLOSE_PAREN = 0x29;
const STAR = 0x2a;
const PLUS = 0x2b;
const COMMA = 0x2c;
const MINUS = 0x2d;
const DOT = 0x2e;
const SLASH = 0x2f;
const COLON = 0x3a;
const SEMICOLON = 0x3b;
const LESS = 0x3c;
const EQUALS = 0x3d;
const GREATER = 0x3e;
const QUESTION = 0x3f;
const OPEN_BRACKET = 0x5b;
const BACKSLASH = 0x5c;
const CLOSE_BRACKET = 0x5d;
const CARET = 0x5e;
const UNDERSCORE = 0x5f;
const BACKTICK = 0x60;
const OPEN_BRACE = 0x7b;
const PIPE = 0x7c;
const CLOSE_BRACE = 0x7d;
const TILDE = 0x7e;

// ------------------------------------------------------------------------------------ characters

/** `[a-z_]` with the `i` flag (no `u`: only ASCII letters fold onto each other). */
function isNameStart(c: number): boolean {
  return (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === UNDERSCORE;
}

/** `[a-zA-Z]` */
function isLetter(c: number): boolean {
  return (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
}

/** An ASCII letter in lower case. */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** The end of the `\w` run from `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i < 0 || i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

/**
 * How a backreference with the `i` flag (no `u`) compares characters: Canonicalize, upper case
 * by `toUpperCase` when that is one code unit, except that nothing outside ASCII becomes ASCII.
 * Unlike `[a-z]` with `i`, this folds non-ASCII letters too (é and É, µ and μ).
 */
function canonicalize(c: number): number {
  if (c < 128) return c >= 0x61 && c <= 0x7a ? c - 0x20 : c;
  const u = String.fromCharCode(c).toUpperCase();
  if (u.length !== 1) return c;
  const cu = u.charCodeAt(0);
  return cu < 128 ? c : cu;
}

/** `\s*` then `c`, from `i`. */
function followedBy(text: string, i: number, c: number): boolean {
  return at(text, skipSpace(text, i)) === c;
}

/** A set of lower-case words (the alternatives of `\b(?:…)\b` with the `i` flag). */
class WordSet {
  /** The words by first character. */
  private readonly byFirst: Array<string[] | undefined> = [];
  constructor(list: readonly string[]) {
    for (const w of list) (this.byFirst[w.charCodeAt(0)] ??= []).push(w);
  }
  /** Whether the word `text[s, e)` (ASCII `\w` characters) is one of them, ignoring case. */
  has(text: string, s: number, e: number): boolean {
    const candidates = this.byFirst[lower(text.charCodeAt(s))];
    if (!candidates) return false;
    const length = e - s;
    next: for (const w of candidates) {
      if (w.length !== length) continue;
      for (let k = 1; k < length; k++) {
        if (lower(text.charCodeAt(s + k)) !== w.charCodeAt(k)) continue next;
      }
      return true;
    }
    return false;
  }
}

/**
 * Each word (a `\w` run) that starts at `from` or later with a `\b` before it, in order: the
 * first `test(s, e)` returns wins. A word `from` is inside of has no boundary before it.
 */
function eachWord(
  text: string,
  from: number,
  test: (s: number, e: number) => Match | null,
): Match | null {
  const n = text.length;
  let i = from;
  if (i > 0 && isWord(at(text, i - 1))) i = wordEnd(text, i);
  while (i < n) {
    if (!isWord(text.charCodeAt(i))) {
      i++;
      continue;
    }
    const e = wordEnd(text, i + 1);
    const m = test(i, e);
    if (m) return m;
    i = e;
  }
  return null;
}

/**
 * A greedy pattern's search: the candidates from `from` on (`next(text, i)`: the first at `i` or
 * later, -1 if none), each tested by `test(text, c)`: the match, or where the next candidate may
 * be. Whether a candidate matches doesn't depend on `from`. A greedy pattern is searched again
 * after every match, and in Prism's rematches from each match on, mostly from later and later
 * positions: the last search's run is remembered (under `name`, on the whole text) as the
 * candidate it started at and the one it found (-1: none), so that a search starting inside
 * that run, or reaching it, has its result without testing the same candidates again.
 */
function greedySearch(
  name: string,
  next: (text: string, i: number) => number,
  test: (text: string, c: number) => Match | number,
): Matcher {
  return (text, from) => {
    let c = next(text, from);
    if (c < 0) return null;
    const m = memo(text, name)();
    const start = m?.get(-1) ?? Infinity;
    const known = m?.get(-2) ?? -1;
    const inRun = (k: number) => k >= start && (known < 0 || k <= known);
    if (inRun(c)) return known < 0 ? null : (test(text, known) as Match);
    const first = c;
    let found: Match | null = null;
    for (;;) {
      const r = test(text, c);
      if (typeof r !== "number") {
        found = r;
        break;
      }
      c = next(text, r);
      if (c < 0) break;
      if (inRun(c)) {
        if (known >= 0) found = test(text, known) as Match;
        c = known;
        break;
      }
    }
    if (m) {
      m.set(-1, first);
      m.set(-2, found ? c : -1);
    }
    return found;
  };
}

/**
 * The first word start (a word character with a `\b` before it) at `i` or later and before
 * `limit` (the end of the text by default), or -1.
 */
function nextWordStart(text: string, i: number, limit = text.length): number {
  if (i > 0 && isWord(at(text, i - 1))) i = wordEnd(text, i);
  while (i < limit && !isWord(text.charCodeAt(i))) i++;
  return i < limit ? i : -1;
}

/** {@link greedySearch} over words: `test(text, s, e)` for each word `text[s, e)`. */
function wordSearch(
  name: string,
  test: (text: string, s: number, e: number) => Match | null,
): Matcher {
  return greedySearch(name, nextWordStart, (text, s) => {
    const e = wordEnd(text, s + 1);
    return test(text, s, e) ?? e;
  });
}

/** The first of `chars` at `i` or later, or -1 (by lookup: one table per character). */
function nextOf(chars: string): (text: string, i: number) => number {
  const list = [...chars];
  return (text, i) => {
    let best = -1;
    for (const ch of list) {
      const k = nextOccurrence(text, ch, i);
      if (k >= 0 && (best < 0 || k < best)) best = k;
    }
    return best;
  };
}

/**
 * `(?:\\?\b[a-z_]\w*)+` at `p`: its end, or -1. The first part takes a backslash if a name
 * follows it; each next part needs one (after a whole word, `\b[a-z_]` can't hold). Giving
 * characters back never helps the patterns that follow it: a part can only end at a word's end.
 */
function chainEnd(text: string, p: number): number {
  let e: number;
  const c = at(text, p);
  if (c === BACKSLASH) {
    if (!isNameStart(at(text, p + 1))) return -1;
    e = wordEnd(text, p + 2);
  } else {
    if (!isNameStart(c) || isWord(at(text, p - 1))) return -1;
    e = wordEnd(text, p + 1);
  }
  while (at(text, e) === BACKSLASH && isNameStart(at(text, e + 1))) e = wordEnd(text, e + 2);
  return e;
}

/**
 * The leftmost start at `from` or later of a chain `(?:\\?\b[a-z_]\w*)+` that ends at `t` (where
 * no part follows), or -1: its parts walked back from `t`. Each part's backslash and the word
 * after it are starts whose chain ends there too.
 */
function chainStartBefore(text: string, t: number, from: number): number {
  let w = t;
  while (w > 0 && isWord(text.charCodeAt(w - 1))) w--;
  if (w === t || !isNameStart(text.charCodeAt(w))) return -1;
  let best = w >= from ? w : -1;
  while (w > 0 && text.charCodeAt(w - 1) === BACKSLASH && w - 1 >= from) {
    best = w - 1;
    let v = w - 1;
    while (v > 0 && isWord(text.charCodeAt(v - 1))) v--;
    if (v === w - 1 || v < from || !isNameStart(text.charCodeAt(v))) break;
    best = w = v;
  }
  return best;
}

/**
 * `(?:\\?\b[a-z_]\w*)+(?=\s*NEEDLE)` (and `\b` before the lookahead, which holds): the chain
 * before each `needle` and the spaces before it. Chains before later needles start after this
 * one, so needles in order give the matches in order.
 */
function chainThen(name: string, needle: string): Matcher {
  const search = greedySearch(
    name,
    (text, i) => nextOccurrence(text, needle, i),
    (text, b) => {
      let t = b;
      while (t > 0 && isSpace(text.charCodeAt(t - 1))) t--;
      const s = chainStartBefore(text, t, 0);
      return s >= 0 ? { index: s, length: t - s } : b + 1;
    },
  );
  return (text, from) => {
    const m = search(text, from);
    if (!m || m.index >= from) return m;
    // the chain before the first needle starts before `from`: its first start from `from` on
    const t = m.index + m.length;
    const s = chainStartBefore(text, t, from);
    return s >= 0 ? { index: s, length: t - s } : search(text, skipSpace(text, t) + 1);
  };
}

/**
 * `\b[a-z_]\w*` followed by `\s*` and `needle` (a lookahead): the word before each `needle`
 * (and the spaces before it), if it starts with a name character at `from` or later. Giving
 * characters back leaves a word character next, so it is the whole word.
 */
function wordBefore(name: string, needle: string, accept?: WordSet): Matcher {
  const search = greedySearch(
    name,
    (text, i) => nextOccurrence(text, needle, i),
    (text, b) => {
      let t = b;
      while (t > 0 && isSpace(text.charCodeAt(t - 1))) t--;
      let w = t;
      while (w > 0 && isWord(text.charCodeAt(w - 1))) w--;
      if (w < t && (accept ? accept.has(text, w, t) : isNameStart(text.charCodeAt(w))))
        return { index: w, length: t - w };
      return b + 1;
    },
  );
  return (text, from) => {
    const m = search(text, from);
    if (!m || m.index >= from) return m;
    // the word before the first needle starts before `from`, where the regex can't start; the
    // words before later needles start after this needle
    return search(text, skipSpace(text, m.index + m.length) + 1);
  };
}

// -------------------------------------------------------------------------------------- comments

/** `\?>$|^<\?(?:php(?=\s)|=)?` (i): `<?`, `<?php` or `<?=` at the start, else `?>` at the end. */
const delimiter: Matcher = (text, from) => {
  const n = text.length;
  if (from === 0 && at(text, 0) === LESS && at(text, 1) === QUESTION) {
    if (startsWithI(text, "php", 2) && isSpace(at(text, 5))) return { index: 0, length: 5 };
    return { index: 0, length: at(text, 2) === EQUALS ? 3 : 2 };
  }
  if (n - 2 >= from && at(text, n - 2) === QUESTION && at(text, n - 1) === GREATER)
    return { index: n - 2, length: 2 };
  return null;
};

/** `\/\*[\s\S]*?\*\/|\/\/.*|#(?!\[).*`: a block comment needs its `*\/`. */
const comment: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    const c = text.charCodeAt(p);
    if (c === SLASH) {
      const d = at(text, p + 1);
      if (d === STAR) {
        const close = nextBlockClose(text, p + 2);
        if (close >= 0) return { index: p, length: close + 2 - p };
      } else if (d === SLASH) {
        return { index: p, length: nextLineEnd(text, p + 2) - p };
      }
    } else if (c === HASH && at(text, p + 1) !== OPEN_BRACKET) {
      return { index: p, length: nextLineEnd(text, p + 1) - p };
    }
  }
  return null;
};

// --------------------------------------------------------------------------------------- strings

const QUOTE_MEMOS: Record<number, string> = {
  [QUOTE]: "php-string-double",
  [APOSTROPHE]: "php-string-single",
  [BACKTICK]: "php-string-backtick",
};

/**
 * `(?:\\[\s\S]|[^\\Q])*Q` from `k`: the end after the closing quote, or -1. A backslash takes the
 * next character; the first quote it reaches closes (giving back leaves a backslash or another
 * character next). Where the body from a position ends doesn't depend on where it started.
 */
function quotedEnd(text: string, k: number, quote: number): number {
  return memoized(memo(text, QUOTE_MEMOS[quote]!), k, (i) => {
    if (i >= text.length) return { done: -1 };
    const c = text.charCodeAt(i);
    if (c === quote) return { done: i + 1 };
    if (c === BACKSLASH) return i + 1 >= text.length ? { done: -1 } : i + 2;
    return i + 1;
  });
}

/** `Q(?:\\[\s\S]|[^\\Q])*Q` (greedy): the first quote, if its string is closed. */
function quoted(quote: number): Matcher {
  const ch = String.fromCharCode(quote);
  return (text, from) => {
    // a quote whose string isn't closed scans to the end: every later quote was escaped in that
    // scan, and its own scan follows the same steps
    const q = nextOccurrence(text, ch, from);
    if (q < 0) return null;
    const e = quotedEnd(text, q + 1, quote);
    return e < 0 ? null : { index: q, length: e - q };
  };
}

/**
 * `[\r\n](?:.*[\r\n])*?\1;` after a heredoc's label, from `p` (just after the first line
 * break): the end after `label;` at the first line start that has it, or -1. A line is `.*`
 * then CR or LF: a U+2028 or U+2029 ends `.*` without `[\r\n]` after it, so nothing passes it.
 * `same(text, k)` tests the label at `k`. The scan from a line start ends the same for every
 * heredoc with this label: memoized under `name`.
 */
function heredocEnd(
  text: string,
  p: number,
  length: number,
  same: (text: string, k: number) => boolean,
  name: string,
): number {
  return memoized(memo(text, name), p, (k) => {
    if (same(text, k) && at(text, k + length) === SEMICOLON) return { done: k + length + 1 };
    const e = nextLineEnd(text, k);
    if (e >= text.length) return { done: -1 };
    const c = text.charCodeAt(e);
    return c === LF || c === CR ? e + 1 : { done: -1 };
  });
}

/** Whether the label (`[^']+`, `[^"]+` or a name) is followed by CR or LF. */
function lineBreakAt(text: string, i: number): boolean {
  const c = at(text, i);
  return c === LF || c === CR;
}

/** `<<<'([^']+)'[\r\n](?:.*[\r\n])*?\1;` (greedy, no `i`: the label repeats exactly). */
const nowdoc = greedySearch(
  "php-nowdoc-starts",
  (text, i) => nextOccurrence(text, "<<<'", i),
  (text, q) => {
    const close = nextOccurrence(text, "'", q + 4);
    if (close < 0) return text.length;
    if (close === q + 4 || !lineBreakAt(text, close + 1)) return q + 1;
    const label = text.slice(q + 4, close);
    const e = heredocEnd(
      text,
      close + 2,
      label.length,
      (t, k) => t.startsWith(label, k),
      "php-nowdoc\0" + label,
    );
    return e >= 0 ? { index: q, length: e - q } : q + 1;
  },
);

/** The label `text[s, e)` in Canonicalize's terms (see `canonicalize`). */
function canonical(text: string, s: number, e: number): string {
  let out = "";
  for (let i = s; i < e; i++) out += String.fromCharCode(canonicalize(text.charCodeAt(i)));
  return out;
}

/** A heredoc whose label is `text[s, e)` and whose first line starts at `p`: its end, or -1. */
function heredocFrom(text: string, s: number, e: number, p: number): number {
  const label = canonical(text, s, e);
  return heredocEnd(
    text,
    p,
    label.length,
    (t, k) => {
      if (k + label.length > t.length) return false;
      for (let i = 0; i < label.length; i++) {
        if (canonicalize(t.charCodeAt(k + i)) !== label.charCodeAt(i)) return false;
      }
      return true;
    },
    "php-heredoc\0" + label,
  );
}

/**
 * `<<<(?:"([^"]+)"[\r\n](?:.*[\r\n])*?\1;|([a-z_]\w*)[\r\n](?:.*[\r\n])*?\2;)` (greedy, `i`):
 * the backreference compares with the `i` flag (`<<<EOT` closes with `eot;`).
 */
const heredoc = greedySearch(
  "php-heredoc-starts",
  (text, i) => nextOccurrence(text, "<<<", i),
  (text, q) => {
    const c = at(text, q + 3);
    let e = -1;
    if (c === QUOTE) {
      const close = nextOccurrence(text, '"', q + 4);
      if (close > q + 4 && lineBreakAt(text, close + 1))
        e = heredocFrom(text, q + 4, close, close + 2);
    } else if (isNameStart(c)) {
      const w = wordEnd(text, q + 4);
      if (lineBreakAt(text, w)) e = heredocFrom(text, q + 3, w, w + 1);
    }
    return e >= 0 ? { index: q, length: e - q } : q + 1;
  },
);

/**
 * A heredoc's or nowdoc's `delimiter`: `^<<<'[^']+'|[a-z_]\w*;$` (nowdoc) or
 * `^<<<(?:"[^"]+"|[a-z_]\w*)|[a-z_]\w*;$` (heredoc), with `i`. The head at the start, else
 * a name and `;` at the end of the text: the leftmost name character in the `\w` run before it.
 */
function docDelimiter(quote: number, names: boolean): Matcher {
  const ch = String.fromCharCode(quote);
  return (text, from) => {
    const n = text.length;
    if (from === 0 && text.startsWith("<<<")) {
      const c = at(text, 3);
      if (c === quote) {
        const close = text.indexOf(ch, 4);
        if (close > 4) return { index: 0, length: close + 1 };
      } else if (names && isNameStart(c)) {
        return { index: 0, length: wordEnd(text, 4) };
      }
    }
    if (at(text, n - 1) !== SEMICOLON) return null;
    let a = n - 1;
    while (a > from && isWord(text.charCodeAt(a - 1))) a--;
    for (let s = a; s < n - 1; s++) {
      if (isNameStart(text.charCodeAt(s))) return { index: s, length: n - s };
    }
    return null;
  };
}

/** `^<<<Q?|[Q;]$` */
function docDelimiterPunctuation(quote: number): Matcher {
  return (text, from) => {
    if (from === 0 && text.startsWith("<<<"))
      return { index: 0, length: at(text, 3) === quote ? 4 : 3 };
    const n = text.length;
    const c = at(text, n - 1);
    return n - 1 >= from && (c === quote || c === SEMICOLON) ? { index: n - 1, length: 1 } : null;
  };
}

/** `[^\r\n\[\]]` */
function isIndexChar(c: number): boolean {
  return c !== LF && c !== CR && c !== OPEN_BRACKET && c !== CLOSE_BRACKET;
}

/** `[^{}]` */
function isNotBrace(c: number): boolean {
  return c !== OPEN_BRACE && c !== CLOSE_BRACE;
}

/**
 * `(?:\{(?:\{[^{}]+\}|[^{}]+)\}|[^{}])+\}` from `p` (after `{$`): the end, or -1. Each part
 * matches one way; the loop stops at a brace that starts no part, and only a `}` there ends it
 * (no earlier boundary has a `}` next).
 */
function interpolationBraceEnd(text: string, p: number): number {
  const n = text.length;
  let i = p;
  for (;;) {
    if (i >= n) return -1;
    const c = text.charCodeAt(i);
    if (c === CLOSE_BRACE) return i > p ? i + 1 : -1;
    if (c === OPEN_BRACE) {
      const nested = at(text, i + 1) === OPEN_BRACE;
      let j = nested ? i + 2 : i + 1;
      const start = j;
      while (j < n && isNotBrace(text.charCodeAt(j))) j++;
      if (j === start || at(text, j) !== CLOSE_BRACE) return -1;
      if (nested) {
        if (at(text, j + 1) !== CLOSE_BRACE) return -1;
        i = j + 2;
      } else {
        i = j + 1;
      }
      continue;
    }
    i++;
  }
}

/**
 * `\{\$(?:…)+\}|(^|[^\\{])\$+(?:\w+(?:\[[^\r\n\[\]]+\]|->\w+)?)` (lookbehind): from each `$`,
 * `{$…}` if a `{` is before it, else a run of `$` (after a character other than `\` and `{`, or
 * at the start) and a word, with an index or a property. A run without a word after it fails
 * from each of its `$`s.
 */
const interpolation: Matcher = (text, from) => {
  const n = text.length;
  for (let d = text.indexOf("$", from === 0 ? 0 : from + 1); d >= 0; d = text.indexOf("$", d + 1)) {
    const before = at(text, d - 1);
    if (before === OPEN_BRACE) {
      const e = interpolationBraceEnd(text, d + 1);
      if (e >= 0) return { index: d - 1, length: e - d + 1 };
      continue;
    }
    if (before === BACKSLASH) continue;
    let r = d + 1;
    while (at(text, r) === DOLLAR) r++;
    if (!isWord(at(text, r))) {
      d = r - 1;
      continue;
    }
    let e = wordEnd(text, r + 1);
    const c = at(text, e);
    if (c === OPEN_BRACKET) {
      let j = e + 1;
      while (j < n && isIndexChar(text.charCodeAt(j))) j++;
      if (j > e + 1 && at(text, j) === CLOSE_BRACKET) e = j + 1;
    } else if (c === MINUS && at(text, e + 1) === GREATER && isWord(at(text, e + 2))) {
      e = wordEnd(text, e + 3);
    }
    return { index: d, length: e - d };
  }
  return null;
};

// ------------------------------------------------------------------------------------ attributes

/**
 * One part of an attribute at `p`: `[^"'\/#]`, `\/(?![*\/])`, `\/\/.*$`, `#(?!\[).*$`,
 * `\/\*(?:[^*]|\*(?!\/))*\*\/`, or a string: where it ends, or -1 (none matches). Each matches
 * at most one way.
 */
function attributePart(text: string, p: number): number {
  const c = text.charCodeAt(p);
  switch (c) {
    case QUOTE:
    case APOSTROPHE:
      return quotedEnd(text, p + 1, c);
    case SLASH: {
      const d = at(text, p + 1);
      if (d === STAR) {
        const close = nextBlockClose(text, p + 2);
        return close < 0 ? -1 : close + 2;
      }
      return d === SLASH ? nextLineEnd(text, p + 2) : p + 1;
    }
    case HASH:
      return at(text, p + 1) === OPEN_BRACKET ? -1 : nextLineEnd(text, p + 1);
    default:
      return p + 1;
  }
}

/** `\](?=\s*[a-z$#])` (i) at `k`. */
function attributeCloses(text: string, k: number): boolean {
  if (text.charCodeAt(k) !== CLOSE_BRACKET) return false;
  const c = at(text, skipSpace(text, k + 1));
  return isLetter(c) || c === DOLLAR || c === HASH;
}

/**
 * The last part boundary from `start` on (itself included) where `]` closes the attribute, or
 * -1: the greedy loop takes every part it can, then gives them back one at a time until a `]`
 * that closes follows. Parts from a position are the same whichever attribute they are in, so
 * long scans are remembered: for each position passed, the last closing `]` from it (-1 for the
 * positions after the last one).
 */
function lastAttributeClose(text: string, start: number): number {
  const handle = memo(text, "php-attribute");
  let m: Map<number, number> | undefined;
  let path: number[] | undefined;
  let steps = 0;
  let last = -1;
  let rest = -1;
  for (let k = start; ;) {
    if (++steps > 64) {
      if (steps === 65) m = handle();
      if (m) {
        const v = m.get(k);
        if (v !== undefined) {
          rest = v;
          break;
        }
        (path ??= []).push(k);
      }
    }
    if (k >= text.length) break;
    if (attributeCloses(text, k)) last = k;
    const next = attributePart(text, k);
    if (next < 0) break;
    k = next;
  }
  const result = rest >= 0 ? rest : last;
  if (m && path) for (const p of path) m.set(p, rest >= 0 || p <= last ? result : -1);
  return result;
}

/**
 * `#\[(?:…)+\](?=\s*[a-z$#])` (greedy, `im`): at each `#[`, the last boundary of its parts
 * (after the first) with a closing `]`.
 */
const attribute = greedySearch(
  "php-attribute-starts",
  (text, i) => nextOccurrence(text, "#[", i),
  (text, q) => {
    if (q + 2 >= text.length) return text.length;
    const first = attributePart(text, q + 2);
    if (first < 0) return q + 1;
    const close = lastAttributeClose(text, first);
    return close >= 0 ? { index: q, length: close + 1 - q } : q + 1;
  },
);

/** `^(#\[)[\s\S]+(?=\]$)` (lookbehind) */
const attributeContent: Matcher = (text, from) => {
  const n = text.length;
  return from === 0 && text.startsWith("#[") && n >= 4 && text.charCodeAt(n - 1) === CLOSE_BRACKET
    ? { index: 2, length: n - 3 }
    : null;
};

/** `^#\[|\]$` */
const attributeDelimiter: Matcher = (text, from) => {
  if (from === 0 && text.startsWith("#[")) return { index: 0, length: 2 };
  const n = text.length;
  return n - 1 >= from && at(text, n - 1) === CLOSE_BRACKET ? { index: n - 1, length: 1 } : null;
};

/**
 * `([^:]|^)\b[a-z_]\w*(?!\\)\b` (greedy, lookbehind, `i`): a name at a word start after a
 * character other than `:` (or at the start), not followed by a backslash (giving characters
 * back leaves a word character next, where `\b` fails).
 */
const attributeClassName: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c !== COLON && !isWord(c) && isNameStart(at(text, s + 1))) {
      const e = wordEnd(text, s + 2);
      if (at(text, e) !== BACKSLASH) return { index: s + 1, length: e - s - 1 };
    }
    if (s === 0 && isNameStart(c)) {
      const e = wordEnd(text, 1);
      if (at(text, e) !== BACKSLASH) return { index: 0, length: e };
    }
  }
  return null;
};

/**
 * `([^:]|^)(?:\\?\b[a-z_]\w*)+` (greedy, lookbehind, `i`): `[^:]` is tried first, so at the
 * start a name after one character comes before one at 0.
 */
const attributeQualifiedName: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (text.charCodeAt(s) !== COLON) {
      const e = chainEnd(text, s + 1);
      if (e >= 0) return { index: s + 1, length: e - s - 1 };
    }
    if (s === 0) {
      const e = chainEnd(text, 0);
      if (e >= 0) return { index: 0, length: e };
    }
  }
  return null;
};

// ------------------------------------------------------------------------------------- variables

/** `\$this\b` */
const thisVariable: Matcher = (text, from) => {
  for (let p = text.indexOf("$this", from); p >= 0; p = text.indexOf("$this", p + 1)) {
    if (!isWord(at(text, p + 5))) return { index: p, length: 5 };
  }
  return null;
};

const GLOBALS = [
  "GLOBALS",
  "HTTP_RAW_POST_DATA",
  "_COOKIE",
  "_ENV",
  "_FILES",
  "_GET",
  "_POST",
  "_REQUEST",
  "_SERVER",
  "_SESSION",
  "argc",
  "argv",
  "http_response_header",
  "php_errormsg",
];

/** `\$(?:GLOBALS|…|php_errormsg)\b` */
const globalVariable: Matcher = (text, from) => {
  for (let p = text.indexOf("$", from); p >= 0; p = text.indexOf("$", p + 1)) {
    for (const g of GLOBALS) {
      if (text.startsWith(g, p + 1) && !isWord(at(text, p + 1 + g.length)))
        return { index: p, length: g.length + 1 };
    }
  }
  return null;
};

/** `[\w\\]` */
function isWordOrBackslash(c: number): boolean {
  return isWord(c) || c === BACKSLASH;
}

/**
 * `\b[\w\\]+::`: the run of word characters and backslashes before a `::`, from its first
 * position with a `\b` (giving characters back leaves one of them next, not `:`).
 */
const scope: Matcher = (text, from) => {
  for (let b = text.indexOf("::", from + 1); b >= 0; b = text.indexOf("::", b + 1)) {
    let a = b;
    while (a > from && isWordOrBackslash(text.charCodeAt(a - 1))) a--;
    for (let s = a; s < b; s++) {
      if (isWord(at(text, s - 1)) !== isWord(text.charCodeAt(s)))
        return { index: s, length: b + 2 - s };
    }
  }
  return null;
};

/** `::|\\` */
const scopePunctuation: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    const c = text.charCodeAt(p);
    if (c === BACKSLASH) return { index: p, length: 1 };
    if (c === COLON && at(text, p + 1) === COLON) return { index: p, length: 2 };
  }
  return null;
};

/**
 * `\$+(?:\w+\b|(?=\{))`: a run of `$` and a word or a `{` after it (giving `$`s back leaves a
 * `$` next: a run that fails, fails from each of its `$`s).
 */
const variable: Matcher = (text, from) => {
  for (let s = text.indexOf("$", from); s >= 0;) {
    let e = s + 1;
    while (at(text, e) === DOLLAR) e++;
    const c = at(text, e);
    if (isWord(c)) return { index: s, length: wordEnd(text, e + 1) - s };
    if (c === OPEN_BRACE) return { index: s, length: e - s };
    s = text.indexOf("$", e);
  }
  return null;
};

// -------------------------------------------------------------------------------- names, keywords

/** `(?:\\?\b[a-z_]\w*)+\b(?!\\)` at `p`: the end, or -1 (a chain followed by a backslash). */
function nameEnd(text: string, p: number): number {
  const e = chainEnd(text, p);
  return e >= 0 && at(text, e) !== BACKSLASH ? e : -1;
}

/**
 * `(namespace\s+|use\s+(?:function\s+)?)(?:\\?\b[a-z_]\w*)+\b(?!\\)` (lookbehind, `i`): no `\b`
 * before the keyword. After `use function`, if the name fails, `function` itself is the name.
 */
const packageName: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = lower(text.charCodeAt(s));
    if (c === 0x6e && startsWithI(text, "namespace", s)) {
      if (!isSpace(at(text, s + 9))) continue;
      const p = skipSpace(text, s + 9);
      const e = nameEnd(text, p);
      if (e >= 0) return { index: p, length: e - p };
    } else if (c === 0x75 && startsWithI(text, "use", s)) {
      if (!isSpace(at(text, s + 3))) continue;
      const p = skipSpace(text, s + 3);
      if (startsWithI(text, "function", p) && isSpace(at(text, p + 8))) {
        const q = skipSpace(text, p + 8);
        const e = nameEnd(text, q);
        if (e >= 0) return { index: q, length: e - q };
      }
      const e = nameEnd(text, p);
      if (e >= 0) return { index: p, length: e - p };
    }
  }
  return null;
};

const DEFINITION_KEYWORDS = new WordSet(["class", "enum", "interface", "trait"]);

/**
 * `\s+` then `\b[a-z_]\w*(?!\\)\b` at `k` (after a keyword): the name's start and end, or
 * undefined. The name is a whole word not followed by a backslash.
 */
function plainNameAfterSpace(text: string, k: number): [p: number, e: number] | undefined {
  if (!isSpace(at(text, k))) return undefined;
  const p = skipSpace(text, k);
  if (!isNameStart(at(text, p))) return undefined;
  const e = wordEnd(text, p + 1);
  return at(text, e) === BACKSLASH ? undefined : [p, e];
}

/** `(\b(?:class|enum|interface|trait)\s+)\b[a-z_]\w*(?!\\)\b` (lookbehind, `i`) */
const classNameDefinition: Matcher = (text, from) =>
  eachWord(text, from, (s, e) => {
    if (!DEFINITION_KEYWORDS.has(text, s, e)) return null;
    const name = plainNameAfterSpace(text, e);
    return name ? { index: name[0], length: name[1] - name[0] } : null;
  });

const FUNCTION = new WordSet(["function"]);

/** `(\bfunction\s+)[a-z_]\w*(?=\s*\()` (lookbehind, `i`) */
const functionDefinition: Matcher = (text, from) =>
  eachWord(text, from, (s, e) => {
    if (!FUNCTION.has(text, s, e) || !isSpace(at(text, e))) return null;
    const p = skipSpace(text, e);
    if (!isNameStart(at(text, p))) return null;
    const w = wordEnd(text, p + 1);
    return followedBy(text, w, OPEN_PAREN) ? { index: p, length: w - p } : null;
  });

/** The end of the word at `p` (after a non-word character, so a `\b` holds), or -1. */
function wordAt(text: string, p: number): number {
  return isWord(at(text, p)) ? wordEnd(text, p + 1) : -1;
}

const CASTS = new WordSet([
  "array",
  "bool",
  "boolean",
  "float",
  "int",
  "integer",
  "object",
  "string",
]);

/**
 * `(\(\s*)\b(?:array|…|string)\b(?=\s*\))` (greedy, lookbehind, `i`): the alternatives end at a
 * `\b`, so the word is one of them whole.
 */
const typeCasting = greedySearch("php-type-casting", nextOf("("), (text, q) => {
  const p = skipSpace(text, q + 1);
  const e = wordAt(text, p);
  return e >= 0 && CASTS.has(text, p, e) && followedBy(text, e, CLOSE_PAREN)
    ? { index: p, length: e - p }
    : q + 1;
});

const HINTS = new WordSet([
  "array",
  "bool",
  "callable",
  "float",
  "int",
  "iterable",
  "mixed",
  "object",
  "self",
  "static",
  "string",
]);

/**
 * `([(,?]\s*)\b(?:array(?!\s*\()|bool|…|(?:false|null)(?=\s*\|)|…|string)\b(?=\s*\$)` (greedy,
 * lookbehind, `i`): `false` and `null` would need both a `|` and a `$` next, so never match.
 */
const typeHint = greedySearch("php-type-hint", nextOf("(,?"), (text, q) => {
  const p = skipSpace(text, q + 1);
  const e = wordAt(text, p);
  return e >= 0 && HINTS.has(text, p, e) && followedBy(text, e, DOLLAR)
    ? { index: p, length: e - p }
    : q + 1;
});

const RETURN_TYPES = new WordSet([
  "array",
  "bool",
  "callable",
  "false",
  "null",
  "float",
  "int",
  "iterable",
  "mixed",
  "never",
  "object",
  "self",
  "static",
  "string",
  "void",
]);

/**
 * `\)\s*:\s*(?:\?\s*)?` from `q` (a `)`): where what follows starts, or -1. Giving back the
 * `?` or spaces leaves a non-word character before and after, so nothing after it can start.
 */
function afterReturnColon(text: string, q: number): number {
  const k = skipSpace(text, q + 1);
  if (at(text, k) !== COLON) return -1;
  let p = skipSpace(text, k + 1);
  if (at(text, p) === QUESTION) p = skipSpace(text, p + 1);
  return p;
}

const FALSE_NULL = new WordSet(["false", "null"]);

/** `false` or `null` (`(?:false|null)(?=\s*\|)`) and `array` (`array(?!\s*\()`) conditions. */
function typeWordAllowed(text: string, s: number, e: number): boolean {
  if (startsWithI(text, "array", s) && e - s === 5) return !followedBy(text, e, OPEN_PAREN);
  if (FALSE_NULL.has(text, s, e)) return followedBy(text, e, PIPE);
  return true;
}

/** `(\)\s*:\s*(?:\?\s*)?)\b(?:array(?!\s*\()|…|void)\b` (greedy, lookbehind, `i`) */
const returnType = afterReturn("php-return-type", (text, p) => {
  const e = wordAt(text, p);
  return e >= 0 && RETURN_TYPES.has(text, p, e) && typeWordAllowed(text, p, e) ? e : -1;
});

const DECLARATIONS = new WordSet([
  "array",
  "bool",
  "float",
  "int",
  "iterable",
  "mixed",
  "object",
  "string",
  "void",
]);

/** `\b(?:array(?!\s*\()|bool|float|int|iterable|mixed|object|string|void)\b` (greedy, `i`) */
const typeDeclaration = wordSearch("php-type-declaration", (text, s, e) =>
  DECLARATIONS.has(text, s, e) && typeWordAllowed(text, s, e) ? { index: s, length: e - s } : null,
);

/**
 * `(\|\s*)(?:false|null)\b|\b(?:false|null)(?=\s*\|)` (greedy, lookbehind, `i`): after a `|`, or
 * before one; the lookahead needs a non-word character next, so either way it is a whole word.
 */
const falseNullType = greedySearch(
  "php-false-null-type",
  (text, i) => {
    // a word start before the next `|` (the scan stops there), else the `|`
    const pipe = nextOccurrence(text, "|", i);
    const word = nextWordStart(text, i, pipe < 0 ? text.length : pipe);
    return word >= 0 ? word : pipe;
  },
  (text, s) => {
    if (text.charCodeAt(s) === PIPE) {
      const p = skipSpace(text, s + 1);
      const e = wordAt(text, p);
      return e >= 0 && FALSE_NULL.has(text, p, e) ? { index: p, length: e - p } : s + 1;
    }
    const e = wordEnd(text, s + 1);
    return FALSE_NULL.has(text, s, e) && followedBy(text, e, PIPE)
      ? { index: s, length: e - s }
      : e;
  },
);

/** `\b(?:parent|self|static)(?=\s*::)` (greedy, `i`) */
const staticContext = wordBefore(
  "php-static-context",
  "::",
  new WordSet(["parent", "self", "static"]),
);

const YIELD = new WordSet(["yield"]);

/** `(\byield\s+)from\b` (lookbehind, `i`) */
const yieldFrom: Matcher = (text, from) =>
  eachWord(text, from, (s, e) => {
    if (!YIELD.has(text, s, e) || !isSpace(at(text, e))) return null;
    const p = skipSpace(text, e);
    return startsWithI(text, "from", p) && !isWord(at(text, p + 4))
      ? { index: p, length: 4 }
      : null;
  });

const CLASS = new WordSet(["class"]);

const KEYWORDS = new WordSet([
  "abstract",
  "and",
  "array",
  "as",
  "break",
  "callable",
  "case",
  "catch",
  "clone",
  "const",
  "continue",
  "declare",
  "default",
  "die",
  "do",
  "echo",
  "else",
  "elseif",
  "empty",
  "enddeclare",
  "endfor",
  "endforeach",
  "endif",
  "endswitch",
  "endwhile",
  "enum",
  "eval",
  "exit",
  "extends",
  "final",
  "finally",
  "fn",
  "for",
  "foreach",
  "function",
  "global",
  "goto",
  "if",
  "implements",
  "include",
  "include_once",
  "instanceof",
  "insteadof",
  "interface",
  "isset",
  "list",
  "match",
  "namespace",
  "never",
  "new",
  "or",
  "parent",
  "print",
  "private",
  "protected",
  "public",
  "readonly",
  "require",
  "require_once",
  "return",
  "self",
  "static",
  "switch",
  "throw",
  "trait",
  "try",
  "unset",
  "use",
  "var",
  "while",
  "xor",
  "yield",
  "__halt_compiler",
]);

/**
 * `((?:^|[^\s>:]|(?:^|[^-])>|(?:^|[^:]):)\s*)\b(?:abstract|…)\b` (lookbehind, `i`): a keyword
 * that isn't after `->` or `::` (and spaces). The lookbehind ends at the last non-space before
 * the keyword (`\s*` reaches the keyword only from there); its start, which has to be at `from`
 * or later, is that character, or the one before it for `>` and `:`, or the start of the text.
 */
const keyword: Matcher = (text, from) =>
  eachWord(text, from, (s, e) => {
    if (!KEYWORDS.has(text, s, e)) return null;
    let t = s;
    while (t > 0 && isSpace(text.charCodeAt(t - 1))) t--;
    let start: number;
    if (t === 0) start = 0;
    else {
      const c = text.charCodeAt(t - 1);
      if (c === GREATER || c === COLON) {
        if (t - 1 === 0) start = 0;
        else if (text.charCodeAt(t - 2) === (c === GREATER ? MINUS : COLON)) return null;
        else start = t - 2;
      } else start = t - 1;
    }
    return start >= from ? { index: s, length: e - s } : null;
  });

/** `([(,]\s*)\b[a-z_]\w*(?=\s*:(?!:))` (lookbehind, `i`) */
const argumentName: Matcher = (text, from) => {
  const n = text.length;
  for (let q = from; q < n; q++) {
    const c = text.charCodeAt(q);
    if (c !== OPEN_PAREN && c !== COMMA) continue;
    const p = skipSpace(text, q + 1);
    if (!isNameStart(at(text, p))) continue;
    const e = wordEnd(text, p + 1);
    const k = skipSpace(text, e);
    if (at(text, k) === COLON && at(text, k + 1) !== COLON) return { index: p, length: e - p };
  }
  return null;
};

const CLASS_KEYWORDS = new WordSet(["extends", "implements", "instanceof", "new", "catch"]);

/**
 * `(\b(?:extends|implements|instanceof|new(?!\s+self|\s+static))\s+|\bcatch\s*\()` ending a word
 * `text[s, e)`: where the name starts, or -1. `bounded`: `\s+self\b|\s+static\b` (the
 * fully qualified pattern's lookahead).
 */
function afterClassKeyword(text: string, s: number, e: number, bounded: boolean): number {
  if (!CLASS_KEYWORDS.has(text, s, e)) return -1;
  if (lower(text.charCodeAt(s)) === 0x63) {
    const k = skipSpace(text, e);
    return at(text, k) === OPEN_PAREN ? k + 1 : -1;
  }
  if (!isSpace(at(text, e))) return -1;
  const p = skipSpace(text, e);
  if (e - s === 3) {
    for (const w of ["self", "static"]) {
      if (startsWithI(text, w, p) && (!bounded || !isWord(at(text, p + w.length)))) return -1;
    }
  }
  return p;
}

/** class-name[0]: `(…)\b[a-z_]\w*(?!\\)\b` after `extends`, `new`, `catch (`, … */
const classAfterKeyword = wordSearch("php-class-after-keyword", (text, s, e) => {
  const p = afterClassKeyword(text, s, e, false);
  if (p < 0 || !isNameStart(at(text, p))) return null;
  const w = wordEnd(text, p + 1);
  return at(text, w) === BACKSLASH ? null : { index: p, length: w - p };
});

/** class-name[5]: `(…)(?:\\?\b[a-z_]\w*)+\b(?!\\)` after `extends`, `new`, `catch (`, … */
const qualifiedAfterKeyword = wordSearch("php-qualified-after-keyword", (text, s, e) => {
  const p = afterClassKeyword(text, s, e, true);
  if (p < 0) return null;
  const w = nameEnd(text, p);
  return w < 0 ? null : { index: p, length: w - p };
});

/** `(\|\s*)` then what `end(text, p)` ends (or -1): after each `|`. */
function afterPipe(name: string, end: (text: string, p: number) => number): Matcher {
  return greedySearch(name, nextOf("|"), (text, b) => {
    const p = skipSpace(text, b + 1);
    const e = end(text, p);
    return e >= 0 ? { index: p, length: e - p } : b + 1;
  });
}

/** `\b[a-z_]\w*(?!\\)\b` at `p` (after a non-word character): the end, or -1. */
function plainName(text: string, p: number): number {
  if (!isNameStart(at(text, p))) return -1;
  const e = wordEnd(text, p + 1);
  return at(text, e) === BACKSLASH ? -1 : e;
}

/** `[(,?]\s*` then what `end(text, p)` ends (or -1). */
function afterOpener(name: string, end: (text: string, p: number) => number): Matcher {
  return greedySearch(name, nextOf("(,?"), (text, q) => {
    const p = skipSpace(text, q + 1);
    const e = end(text, p);
    return e >= 0 ? { index: p, length: e - p } : q + 1;
  });
}

/** `(\)\s*:\s*(?:\?\s*)?)` then what `end(text, p)` ends (or -1). */
function afterReturn(name: string, end: (text: string, p: number) => number): Matcher {
  return greedySearch(name, nextOf(")"), (text, q) => {
    const p = afterReturnColon(text, q);
    const e = p < 0 ? -1 : end(text, p);
    return e >= 0 ? { index: p, length: e - p } : q + 1;
  });
}

/** `[a-z_]\w*(?=\s*\$)` at `p` (no `\b` needed after `[(,?]` and spaces) */
function nameBeforeVariable(text: string, p: number): number {
  if (!isNameStart(at(text, p))) return -1;
  const e = wordEnd(text, p + 1);
  return followedBy(text, e, DOLLAR) ? e : -1;
}

/** `(?:\\?\b[a-z_]\w*)+(?=\s*\$)` at `p` */
function chainBeforeVariable(text: string, p: number): number {
  const e = chainEnd(text, p);
  return e >= 0 && followedBy(text, e, DOLLAR) ? e : -1;
}

// ------------------------------------------------------------------------------------- constants

/** `(::\s*)\b[a-z_]\w*\b(?!\s*\()` (greedy, lookbehind, `i`) */
const classConstant = greedySearch(
  "php-class-constant",
  (text, i) => nextOccurrence(text, "::", i),
  (text, b) => {
    const p = skipSpace(text, b + 2);
    if (!isNameStart(at(text, p))) return b + 1;
    const e = wordEnd(text, p + 1);
    return followedBy(text, e, OPEN_PAREN) ? b + 1 : { index: p, length: e - p };
  },
);

const CASE_CONST = new WordSet(["case", "const"]);

/** `(\b(?:case|const)\s+)\b[a-z_]\w*(?=\s*[;=])` (greedy, lookbehind, `i`) */
const declaredConstant = wordSearch("php-declared-constant", (text, s, e) => {
  if (!CASE_CONST.has(text, s, e) || !isSpace(at(text, e))) return null;
  const p = skipSpace(text, e);
  if (!isNameStart(at(text, p))) return null;
  const w = wordEnd(text, p + 1);
  const c = at(text, skipSpace(text, w));
  return c === SEMICOLON || c === EQUALS ? { index: p, length: w - p } : null;
});

const BOOLEANS = new WordSet(["false", "true"]);
const NULL = new WordSet(["null"]);

/** `\b(?:…)\b` (`i`): a whole word in `set`. */
function wordIn(set: WordSet): Matcher {
  return (text, from) =>
    eachWord(text, from, (s, e) => (set.has(text, s, e) ? { index: s, length: e - s } : null));
}

/** `[A-Z0-9_]` */
function isUpperWord(c: number): boolean {
  return (c >= 0x41 && c <= 0x5a) || isDigit(c) || c === UNDERSCORE;
}

/**
 * `\b[A-Z_][A-Z0-9_]*\b(?!\s*\()`: a whole word of capitals, digits and `_` (not starting with a
 * digit), not called.
 */
const upperConstant: Matcher = (text, from) =>
  eachWord(text, from, (s, e) => {
    if (isDigit(text.charCodeAt(s))) return null;
    for (let i = s; i < e; i++) if (!isUpperWord(text.charCodeAt(i))) return null;
    return followedBy(text, e, OPEN_PAREN) ? null : { index: s, length: e - s };
  });

// ------------------------------------------------------------------------- functions, properties

/**
 * `\\?[a-z_](?:[\w\\]*\w)?(?=\s*\()` at `p`: the end, or -1. The run of `[\w\\]` after the first
 * character has to end with a word character right before the spaces and `(` (a shorter
 * end leaves a run character next).
 */
function calledName(text: string, p: number): number {
  const f = at(text, p) === BACKSLASH ? p + 1 : p;
  if (!isNameStart(at(text, f))) return -1;
  let r = f + 1;
  while (r < text.length && isWordOrBackslash(text.charCodeAt(r))) r++;
  if (r > f + 1 && !isWord(text.charCodeAt(r - 1))) return -1;
  return followedBy(text, r, OPEN_PAREN) ? r : -1;
}

/** `(^|[^\\\w])\\?[a-z_](?:[\w\\]*\w)?(?=\s*\()` (lookbehind, `i`): `^` tried first. */
const calledFunction: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (s === 0) {
      const e = calledName(text, 0);
      if (e >= 0) return { index: 0, length: e };
    }
    const c = text.charCodeAt(s);
    if (c === BACKSLASH || isWord(c)) continue;
    const e = calledName(text, s + 1);
    if (e >= 0) return { index: s + 1, length: e - s - 1 };
  }
  return null;
};

/** `(->\s*)\w+` (lookbehind) */
const property: Matcher = (text, from) => {
  for (let q = text.indexOf("->", from); q >= 0; q = text.indexOf("->", q + 1)) {
    const p = skipSpace(text, q + 2);
    const e = wordAt(text, p);
    if (e >= 0) return { index: p, length: e - p };
  }
  return null;
};

// --------------------------------------------------------------------------------------- numbers

/** `[01]`, `[0-7]`, `[\da-f]` (i) */
const isBinary = (c: number) => c === 0x30 || c === 0x31;
const isOctal = (c: number) => c >= 0x30 && c <= 0x37;
const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/** `D+(?:_D+)*` at `i`: the end, or -1. */
function groupedEnd(text: string, i: number, isD: (c: number) => boolean): number {
  if (!isD(at(text, i))) return -1;
  for (;;) {
    while (isD(at(text, i))) i++;
    if (at(text, i) === UNDERSCORE && isD(at(text, i + 1))) i++;
    else return i;
  }
}

/** `(?:e[+-]?\d+)?` (i) at `e`: the end. */
function exponentEnd(text: string, e: number): number {
  if (lower(at(text, e)) !== 0x65) return e;
  let k = e + 1;
  const s = at(text, k);
  if (s === PLUS || s === MINUS) k++;
  if (!isDigit(at(text, k))) return e;
  while (isDigit(at(text, k))) k++;
  return k;
}

/**
 * A number at a digit `p` with a `\b` before it: `0b`, `0o` or `0x` with their digits up to a
 * `\b` (giving digits back leaves a word character next), else the decimal alternative, which
 * always matches.
 */
function numberEnd(text: string, p: number): number {
  if (text.charCodeAt(p) === 0x30) {
    const x = lower(at(text, p + 1));
    const isD = x === 0x62 ? isBinary : x === 0x6f ? isOctal : x === 0x78 ? isHex : undefined;
    if (isD) {
      const e = groupedEnd(text, p + 2, isD);
      if (e >= 0 && !isWord(at(text, e))) return e;
    }
  }
  let e = groupedEnd(text, p, isDigit);
  if (at(text, e) === DOT) e++;
  if (isDigit(at(text, e))) e = groupedEnd(text, e, isDigit);
  return exponentEnd(text, e);
}

/** prism-php.js's `number` (i): a digit at a word start, or `.` and a digit with `\B` before. */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    const c = text.charCodeAt(p);
    if (isWord(c)) {
      if (isDigit(c) && !isWord(at(text, p - 1)))
        return { index: p, length: numberEnd(text, p) - p };
      p = wordEnd(text, p + 1) - 1;
    } else if (c === DOT && !isWord(at(text, p - 1)) && isDigit(at(text, p + 1))) {
      let e = p + 2;
      while (isDigit(at(text, e))) e++;
      return { index: p, length: exponentEnd(text, e) - p };
    }
  }
  return null;
};

// ------------------------------------------------------------------------------------- operators

/** prism-php.js's operator alternatives at `p`: the length, or 0. */
function operatorLength(text: string, p: number): number {
  const c = text.charCodeAt(p);
  const d = at(text, p + 1);
  switch (c) {
    case LESS:
      if (d === EQUALS) return at(text, p + 2) === GREATER ? 3 : 2;
      return d === LESS ? 2 : 1;
    case EQUALS:
      if (d === GREATER) return 2;
    // falls through
    case BANG:
      if (d !== EQUALS) return 1;
      return at(text, p + 2) === EQUALS ? 3 : 2;
    case QUESTION:
      if (d === QUESTION) return at(text, p + 2) === EQUALS ? 3 : 2;
      return d === MINUS && at(text, p + 2) === GREATER ? 3 : 1;
    case DOT:
      if (d === DOT && at(text, p + 2) === DOT) return 3;
      return d === EQUALS ? 2 : 1;
    case MINUS:
      return d === GREATER || d === MINUS || d === EQUALS ? 2 : 1;
    case COLON:
      return d === COLON ? 2 : 0;
    case STAR:
      if (d === STAR) return at(text, p + 2) === EQUALS ? 3 : 2;
      return d === EQUALS ? 2 : 1;
    case PLUS:
      return d === PLUS || d === EQUALS ? 2 : 1;
    case AMPERSAND:
      return d === AMPERSAND || d === EQUALS ? 2 : 1;
    case PIPE:
      return d === PIPE || d === EQUALS ? 2 : 1;
    case GREATER:
      return d === GREATER || d === EQUALS ? 2 : 1;
    case TILDE:
      return 1;
    case SLASH:
    case CARET:
    case PERCENT:
      return d === EQUALS ? 2 : 1;
    default:
      return 0;
  }
}

const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    const length = operatorLength(text, p);
    if (length) return { index: p, length };
  }
  return null;
};

// ---------------------------------------------------------------------------------------- phpdoc

/**
 * `@` and one of `tags` (prism-phpdoc.js, case-sensitive; `property` may take `-read` or
 * `-write`) then `\s+`, at `q`: where what follows starts, or -1.
 */
function afterDocTag(text: string, q: number, tags: readonly string[]): number {
  for (const tag of tags) {
    if (!text.startsWith(tag, q + 1)) continue;
    let k = q + 1 + tag.length;
    if (tag === "property") {
      for (const suffix of ["-read", "-write"]) {
        if (text.startsWith(suffix, k) && isSpace(at(text, k + suffix.length))) {
          k += suffix.length;
          break;
        }
      }
    }
    return isSpace(at(text, k)) ? skipSpace(text, k) : -1;
  }
  return -1;
}

/** `(?:\b[a-zA-Z]\w*|[|\\[\]])+` at `p`: the end (`p` if nothing matches). */
function docTypeEnd(text: string, p: number): number {
  for (;;) {
    const c = at(text, p);
    if (c === PIPE || c === BACKSLASH || c === OPEN_BRACKET || c === CLOSE_BRACKET) p++;
    else if (isLetter(c) && !isWord(at(text, p - 1))) p = wordEnd(text, p + 1);
    else return p;
  }
}

const PARAMETER_TAGS = ["global", "param", "property", "var"];
const TYPE_TAGS = [
  "global",
  "package",
  "param",
  "property",
  "return",
  "subpackage",
  "throws",
  "var",
];

/** `\$\w+` at `p`: the end, or -1. */
function docVariableEnd(text: string, p: number): number {
  return at(text, p) === DOLLAR && isWord(at(text, p + 1)) ? wordEnd(text, p + 2) : -1;
}

/**
 * `(@(?:global|param|property(?:-read|-write)?|var)\s+(?:TYPE\s+)?)\$\w+` (lookbehind): with the
 * type and spaces, else the variable right after the tag's spaces (giving back type parts or
 * spaces leaves a type character or a space next, neither a space then `$`).
 */
const docParameter: Matcher = (text, from) => {
  for (let q = text.indexOf("@", from); q >= 0; q = text.indexOf("@", q + 1)) {
    const p = afterDocTag(text, q, PARAMETER_TAGS);
    if (p < 0) continue;
    const t = docTypeEnd(text, p);
    if (t > p && isSpace(at(text, t))) {
      const v = skipSpace(text, t);
      const e = docVariableEnd(text, v);
      if (e >= 0) return { index: v, length: e - v };
    }
    const e = docVariableEnd(text, p);
    if (e >= 0) return { index: p, length: e - p };
  }
  return null;
};

/** `(@(?:global|package|…|var)\s+)(?:\b[a-zA-Z]\w*|[|\\[\]])+` (lookbehind) */
const docClassName: Matcher = (text, from) => {
  for (let q = text.indexOf("@", from); q >= 0; q = text.indexOf("@", q + 1)) {
    const p = afterDocTag(text, q, TYPE_TAGS);
    if (p < 0) continue;
    const e = docTypeEnd(text, p);
    if (e > p) return { index: p, length: e - p };
  }
  return null;
};

/** phpdoc (prism-phpdoc.js over prism-javadoclike.js): inside PHP's doc comments. */
export const phpdoc: Grammar = {
  parameter: { match: docParameter },
  "class-name": {
    match: docClassName,
    inside: {
      keyword: {
        match: words([
          "array",
          "bool",
          "boolean",
          "callback",
          "double",
          "false",
          "float",
          "int",
          "integer",
          "mixed",
          "null",
          "object",
          "resource",
          "self",
          "string",
          "true",
          "void",
        ]),
      },
      punctuation: { match: oneOf("|\\[]()") },
    },
  },
  keyword: { match: tagKeyword },
  punctuation: { match: oneOf("{}") },
};

// --------------------------------------------------------------------------------------- grammar

/** `{ punctuation: /\\/ }`, inside qualified names. */
const backslashes: Grammar = { punctuation: { match: oneOf("\\") } };

export const php: Grammar = {};

const constant: Pattern[] = [
  { match: wordIn(BOOLEANS), alias: "boolean" },
  { match: classConstant, greedy: true },
  { match: declaredConstant, greedy: true },
  { match: wordIn(NULL) },
  { match: upperConstant },
];

const numberPattern: Pattern = { match: number };
const operatorPattern: Pattern = { match: operator };
const punctuation: Pattern = { match: oneOf("{}[](),:;") };
const commentPattern: Pattern = { match: comment };

const interpolationPattern: Pattern = { match: interpolation, inside: php };

const string: Pattern[] = [
  {
    match: nowdoc,
    alias: "nowdoc-string",
    greedy: true,
    inside: {
      delimiter: {
        match: docDelimiter(APOSTROPHE, false),
        alias: "symbol",
        inside: { punctuation: { match: docDelimiterPunctuation(APOSTROPHE) } },
      },
    },
  },
  {
    match: heredoc,
    alias: "heredoc-string",
    greedy: true,
    inside: {
      delimiter: {
        match: docDelimiter(QUOTE, true),
        alias: "symbol",
        inside: { punctuation: { match: docDelimiterPunctuation(QUOTE) } },
      },
      interpolation: interpolationPattern,
    },
  },
  { match: quoted(BACKTICK), alias: "backtick-quoted-string", greedy: true },
  { match: quoted(APOSTROPHE), alias: "single-quoted-string", greedy: true },
  {
    match: quoted(QUOTE),
    alias: "double-quoted-string",
    greedy: true,
    inside: { interpolation: interpolationPattern },
  },
];

Object.assign(php, {
  delimiter: { match: delimiter, alias: "important" },
  "doc-comment": {
    match: jsMatchers.docComment,
    alias: "comment",
    inside: { rest: phpdoc },
  },
  comment: commentPattern,
  string,
  attribute: {
    match: attribute,
    greedy: true,
    inside: {
      "attribute-content": {
        match: attributeContent,
        inside: {
          comment: commentPattern,
          string,
          "attribute-class-name": [
            { match: attributeClassName, alias: "class-name", greedy: true },
            {
              match: attributeQualifiedName,
              alias: ["class-name", "class-name-fully-qualified"],
              greedy: true,
              inside: backslashes,
            },
          ],
          constant,
          number: numberPattern,
          operator: operatorPattern,
          punctuation,
        },
      },
      delimiter: { match: attributeDelimiter, alias: "punctuation" },
    },
  },
  this: { match: thisVariable, alias: "keyword" },
  global: { match: globalVariable },
  scope: {
    match: scope,
    inside: {
      keyword: { match: words(["parent", "self", "static"]) },
      punctuation: { match: scopePunctuation },
    },
  },
  variable: { match: variable },
  package: { match: packageName, inside: backslashes },
  "class-name-definition": { match: classNameDefinition, alias: "class-name" },
  "function-definition": { match: functionDefinition, alias: "function" },
  keyword: [
    { match: typeCasting, alias: "type-casting", greedy: true },
    { match: typeHint, alias: "type-hint", greedy: true },
    { match: returnType, alias: "return-type", greedy: true },
    { match: typeDeclaration, alias: "type-declaration", greedy: true },
    { match: falseNullType, alias: "type-declaration", greedy: true },
    { match: staticContext, alias: "static-context", greedy: true },
    { match: yieldFrom },
    { match: wordIn(CLASS) },
    { match: keyword },
  ],
  "argument-name": { match: argumentName },
  "class-name": [
    { match: classAfterKeyword, greedy: true },
    { match: afterPipe("php-pipe-name", plainName), greedy: true },
    { match: wordBefore("php-name-pipe", "|"), greedy: true },
    {
      match: afterPipe("php-pipe-qualified", chainEnd),
      alias: "class-name-fully-qualified",
      greedy: true,
      inside: backslashes,
    },
    {
      match: chainThen("php-qualified-pipe", "|"),
      alias: "class-name-fully-qualified",
      greedy: true,
      inside: backslashes,
    },
    {
      match: qualifiedAfterKeyword,
      alias: "class-name-fully-qualified",
      greedy: true,
      inside: backslashes,
    },
    { match: wordBefore("php-name-variable", "$"), alias: "type-declaration", greedy: true },
    {
      match: chainThen("php-qualified-variable", "$"),
      alias: ["class-name-fully-qualified", "type-declaration"],
      greedy: true,
      inside: backslashes,
    },
    { match: wordBefore("php-name-scope", "::"), alias: "static-context", greedy: true },
    {
      match: chainThen("php-qualified-scope", "::"),
      alias: ["class-name-fully-qualified", "static-context"],
      greedy: true,
      inside: backslashes,
    },
    { match: afterOpener("php-hint-name", nameBeforeVariable), alias: "type-hint", greedy: true },
    {
      match: afterOpener("php-hint-qualified", chainBeforeVariable),
      alias: ["class-name-fully-qualified", "type-hint"],
      greedy: true,
      inside: backslashes,
    },
    { match: afterReturn("php-return-name", plainName), alias: "return-type", greedy: true },
    {
      match: afterReturn("php-return-qualified", nameEnd),
      alias: ["class-name-fully-qualified", "return-type"],
      greedy: true,
      inside: backslashes,
    },
  ],
  constant,
  function: { match: calledFunction, inside: backslashes },
  property: { match: property },
  number: numberPattern,
  operator: operatorPattern,
  punctuation,
} satisfies Grammar);

// ---------------------------------------------------------------------------------- placeholders

/**
 * prism-php.js's placeholder pattern, `<\?(?:[^"'/#]|\/(?![*\/])|("|')(?:\\[\s\S]|(?!\1)[^\\])*\1|
 * (?:\/\/|#(?!\[))(?:[^?\n\r]|\?(?!>))*(?=$|\?>|[\r\n])|#\[|\/\*(?:[^*]|\*(?!\/))*(?:\*\/|$))*?
 * (?:\?>|$)` with `g`: from each `<?`, parts up to the first `?>` between parts, or the end. Each
 * part matches one way; only a quote that is never closed stops the parts, and then this `<?`
 * has no match. Where the parts from a position end doesn't depend on where they started, so
 * long scans are remembered (the code is the same for every call: one matcher per code).
 */
export function phpTags(): Matcher {
  const memos = new Map<string, Map<number, number>>();
  const handle =
    (name: string): MemoHandle =>
    () => {
      let m = memos.get(name);
      if (!m) memos.set(name, (m = new Map()));
      return m;
    };
  const tagHandle = handle("tag");
  const stringHandles: Record<number, MemoHandle> = {
    [QUOTE]: handle("double"),
    [APOSTROPHE]: handle("single"),
  };
  const stringEnd = (code: string, k: number, quote: number) =>
    memoized(stringHandles[quote]!, k, (i) => {
      if (i >= code.length) return { done: -1 };
      const c = code.charCodeAt(i);
      if (c === quote) return { done: i + 1 };
      if (c === BACKSLASH) return i + 1 >= code.length ? { done: -1 } : i + 2;
      return i + 1;
    });
  /** `(?:[^?\n\r]|\?(?!>))*` from `i`: up to a line break, `?>` or the end. */
  const lineCommentEnd = (code: string, i: number) => {
    const n = code.length;
    for (; i < n; i++) {
      const c = code.charCodeAt(i);
      if (c === LF || c === CR) return i;
      if (c === QUESTION && at(code, i + 1) === GREATER) return i;
    }
    return n;
  };
  const tagEnd = (code: string, start: number) =>
    memoized(tagHandle, start, (k) => {
      const n = code.length;
      if (k >= n) return { done: n };
      const c = code.charCodeAt(k);
      if (c === QUESTION && at(code, k + 1) === GREATER) return { done: k + 2 };
      switch (c) {
        case QUOTE:
        case APOSTROPHE: {
          const e = stringEnd(code, k + 1, c);
          return e < 0 ? { done: -1 } : e;
        }
        case SLASH: {
          const d = at(code, k + 1);
          if (d === STAR) {
            const close = code.indexOf("*/", k + 2);
            return close < 0 ? n : close + 2;
          }
          return d === SLASH ? lineCommentEnd(code, k + 2) : k + 1;
        }
        case HASH:
          return at(code, k + 1) === OPEN_BRACKET ? k + 2 : lineCommentEnd(code, k + 1);
        default:
          return k + 1;
      }
    });
  return (code, from) => {
    for (let q = code.indexOf("<?", from); q >= 0; q = code.indexOf("<?", q + 1)) {
      const e = tagEnd(code, q + 2);
      if (e >= 0) return { index: q, length: e - q };
    }
    return null;
  };
}

/**
 * PHP's tokens for a fence named `name`: prism-php.js's hooks apply under the id when the code
 * has `<?` (placeholders, markup, placeholders back); otherwise the grammar on the whole code.
 */
function tokenizePhp(text: string, name: string) {
  if (name !== "php" || text.indexOf("<?") < 0) return tokenize(text, php);
  const { code, stack } = buildPlaceholders(text, "php", phpTags());
  const tokens = tokenize(code, markup);
  tokenizePlaceholders(tokens, "php", stack, php);
  return tokens;
}

export const definition: LanguageDefinition = {
  prism: "php",
  grammar: php,
  tokenize: tokenizePhp,
};
