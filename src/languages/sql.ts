// SQL as Obsidian has it: prism-sql.js. Token types in Obsidian's order.
import { at, isBoundary, isDigit, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import { SQL_KEYWORDS } from "./sql-keywords";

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

/**
 * `(^|[^\\])(?:\/\*[\s\S]*?\*\/|(?:--|\/\/|#).*)`: a block comment (it needs its `*\/`) or a
 * line comment.
 */
const comment: Matcher = (text, from) => {
  // the comments' starts, by lookup (the match starts at the character before, or the start)
  const next = (q: number) =>
    Math.min(
      ...["/*", "--", "//", "#"].map((o) => {
        const i = nextOccurrence(text, o, q);
        return i < 0 ? Infinity : i;
      }),
    );
  for (let q = next(from); q !== Infinity; q = next(q + 1)) {
    if (q === 0 ? from !== 0 : q - 1 < from || text.charCodeAt(q - 1) === 0x5c) continue;
    if (text.startsWith("/*", q)) {
      const close = nextBlockClose(text, q + 2);
      if (close >= 0) return { index: q, length: close + 2 - q };
      continue;
    }
    const end = nextLineEnd(text, q + (is(text, q, "#") ? 1 : 2));
    return { index: q, length: end - q };
  }
  return null;
};

/** `@(["'`])(?:\\[\s\S]|(?!\1)[^\\])+\1` */
const quotedVariable: Matcher = (text, from) => {
  for (let s = text.indexOf("@", from); s >= 0; s = text.indexOf("@", s + 1)) {
    const q = text[s + 1];
    if (q !== '"' && q !== "'" && q !== "`") continue;
    let k = s + 2;
    while (k < text.length) {
      const c = text[k]!;
      if (c === "\\") {
        if (k + 1 >= text.length) break;
        k += 2;
      } else if (c === q) break;
      else k++;
    }
    if (k > s + 2 && text[k] === q) return { index: s, length: k + 1 - s };
  }
  return null;
};

/** `@[\w.$]+` */
const variable: Matcher = (text, from) => {
  for (let s = text.indexOf("@", from); s >= 0; s = text.indexOf("@", s + 1)) {
    let e = s + 1;
    while (e < text.length) {
      const c = text.charCodeAt(e);
      if (isWord(c) || c === 0x2e || c === 0x24) e++;
      else break;
    }
    if (e > s + 1) return { index: s, length: e - s };
  }
  return null;
};

/**
 * A quoted text at `i` whose quote is doubled inside (`''`) and escaped with a backslash:
 * `Q(?:\\[\s\S]|(?!Q)[^\\]|QQ)*Q` (`backtick`: `` `(?:\\[\s\S]|[^`\\]|``)*` ``). The loop takes
 * doubled quotes; at the end of the text without a closing quote, the regex gives the last
 * doubled quote back and closes on its first half.
 */
export function quotedEnd(text: string, i: number, q: string): number {
  // Where the scan from a position ends doesn't depend on where the text started, so long scans
  // are remembered (from the 65th step on): a closing quote's end, or, without one, the last
  // doubled quote found (stored as -(position + 2); one before the position it is read at
  // isn't on that reader's way, and it keeps its own).
  const handle = memo(text, `sql-quoted-${q}`);
  let m: Map<number, number> | undefined;
  let path: number[] | undefined;
  let k = i + 1;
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
    const c = text[k]!;
    if (c === "\\") {
      if (k + 1 >= text.length) break;
      k += 2;
    } else if (c === q) {
      if (text[k + 1] === q) {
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
 * `(^|[^@\\])` + a quoted text in one of `quotes`. Only a quote can start one, so the search goes
 * from quote to quote (the regex tries every start in order; the others fail at once). A quote at
 * `q` needs the character before it at `from` or later and not `@` or `\`, or `q` = 0 = `from`.
 */
function quoted(quotes: string): Matcher {
  const chars = [...quotes];
  return (text, from) => {
    // the next quote of each kind at or after a position
    const next = chars.map((c) => text.indexOf(c, from));
    for (;;) {
      let q = -1;
      let k = -1;
      for (let j = 0; j < next.length; j++) {
        if (next[j]! >= 0 && (q < 0 || next[j]! < q)) {
          q = next[j]!;
          k = j;
        }
      }
      if (q < 0) return null;
      next[k] = text.indexOf(chars[k]!, q + 1);
      if (q === 0 ? from !== 0 : q - 1 < from) continue;
      if (q > 0) {
        const b = text.charCodeAt(q - 1);
        if (b === 0x40 || b === 0x5c) continue;
      }
      const end = quotedEnd(text, q, chars[k]!);
      if (end >= 0) return { index: q, length: end - q };
    }
  };
}

/**
 * The first word start at or after `from` (a word character with no word character before it)
 * whose `at` gives a match; the rest of each word is skipped (`\b` can't hold inside a word).
 */
function atWordStarts(
  text: string,
  from: number,
  at: (s: number, c: number) => Match | null,
): Match | null {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (s === 0 || !isWord(text.charCodeAt(s - 1))) {
      const m = at(s, c);
      if (m) return m;
    }
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
}

/** `^`|`$` */
const backtickPunctuation: Matcher = (text, from) => {
  if (from === 0 && is(text, 0, "`")) return { index: 0, length: 1 };
  const last = text.length - 1;
  return last >= from && is(text, last, "`") ? { index: last, length: 1 } : null;
};

const FUNCTIONS = [
  "avg",
  "count",
  "first",
  "format",
  "last",
  "lcase",
  "len",
  "max",
  "mid",
  "min",
  "mod",
  "now",
  "round",
  "sum",
  "ucase",
];

/** Words (lower case) by their first letter, in the regex's order; every one starts with a-z. */
function byFirstLetter(list: readonly string[]): Array<readonly string[] | undefined> {
  const by: string[][] = [];
  for (const w of list) (by[w.charCodeAt(0)] ??= []).push(w);
  return by;
}

const FUNCTIONS_BY_FIRST = byFirstLetter(FUNCTIONS);

/**
 * `\b(?:AVG|…|UCASE)(?=\s*\()` (i flag). Every name starts with a letter, so only word starts can
 * match (a `\b` before a letter is a word start).
 */
const fn: Matcher = (text, from) =>
  atWordStarts(text, from, (s, c) => {
    const candidates = FUNCTIONS_BY_FIRST[lower(c)];
    if (!candidates) return null;
    for (const f of candidates) {
      if (!startsWithI(text, f, s)) continue;
      let k = s + f.length;
      while (k < text.length && isSpace(text.charCodeAt(k))) k++;
      if (is(text, k, "(")) return { index: s, length: f.length };
    }
    return null;
  });

// the keywords by first letter, in the regex's order
const KEYWORDS_BY_FIRST = byFirstLetter(SQL_KEYWORDS);

/**
 * `\b(?:KEYWORDS)\b` (i flag): the first keyword, in the regex's order, ending at a `\b`. Every
 * keyword starts with a letter: only word starts can match.
 */
const keyword: Matcher = (text, from) =>
  atWordStarts(text, from, (s, c) => {
    const candidates = KEYWORDS_BY_FIRST[lower(c)];
    if (!candidates) return null;
    for (const k of candidates) {
      if (startsWithI(text, k, s) && isBoundary(text, s + k.length))
        return { index: s, length: k.length };
    }
    return null;
  });

const BOOLEANS_BY_FIRST = byFirstLetter(["false", "null", "true"]);

/** `\b(?:FALSE|NULL|TRUE)\b` (i flag): only word starts can match. */
const boolean: Matcher = (text, from) =>
  atWordStarts(text, from, (s, c) => {
    for (const w of BOOLEANS_BY_FIRST[lower(c)] ?? []) {
      if (startsWithI(text, w, s) && isBoundary(text, s + w.length))
        return { index: s, length: w.length };
    }
    return null;
  });

const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/** `\b0x[\da-f]+\b|\b\d+(?:\.\d*)?|\B\.\d+\b` (i flag) */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (isDigit(c) && isBoundary(text, s)) {
      if (c === 0x30 && lower(at(text, s + 1)) === 0x78) {
        let e = s + 2;
        while (e < text.length && isHex(text.charCodeAt(e))) e++;
        if (e > s + 2 && !isWord(at(text, e))) return { index: s, length: e - s };
      }
      let e = s + 1;
      while (e < text.length && isDigit(text.charCodeAt(e))) e++;
      if (is(text, e, ".")) {
        e++;
        while (e < text.length && isDigit(text.charCodeAt(e))) e++;
      }
      return { index: s, length: e - s };
    }
    // \B before a `.`: no word character before it
    if (c === 0x2e && !isWord(at(text, s - 1)) && isDigit(at(text, s + 1))) {
      let e = s + 2;
      while (e < text.length && isDigit(text.charCodeAt(e))) e++;
      if (!isWord(at(text, e))) return { index: s, length: e - s };
    }
  }
  return null;
};

const WORD_OPERATORS = [
  "and",
  "between",
  "div",
  "ilike",
  "in",
  "is",
  "like",
  "not",
  "or",
  "regexp",
  "rlike",
  "sounds like",
  "xor",
];

const WORD_OPERATORS_BY_FIRST = byFirstLetter(WORD_OPERATORS);

/** prism-sql.js's symbol operators at `s` (character `c`): the length, or 0. */
function symbolLength(text: string, s: number, c: number): number {
  switch (c) {
    case 0x2d: // - + * / = % ^ ~
    case 0x2b:
    case 0x2a:
    case 0x2f:
    case 0x3d:
    case 0x25:
    case 0x5e:
    case 0x7e:
      return 1;
    case 0x26: // &
      return at(text, s + 1) === 0x26 ? 2 : 1;
    case 0x7c: // |
      return at(text, s + 1) === 0x7c ? 2 : 1;
    case 0x21: // !
      return at(text, s + 1) === 0x3d ? 2 : 1;
    case 0x3c: {
      // <
      const n = at(text, s + 1);
      if (n === 0x3d) return at(text, s + 2) === 0x3e ? 3 : 2;
      return n === 0x3c || n === 0x3e ? 2 : 1;
    }
    case 0x3e: {
      // >
      const n = at(text, s + 1);
      return n === 0x3e || n === 0x3d ? 2 : 1;
    }
    default:
      return 0;
  }
}

/**
 * prism-sql.js's operator alternatives, leftmost: a symbol anywhere, or a word operator at a word
 * start (they all start with a letter; a `\b` before a letter is a word start). Inside a word there
 * is neither, so the rest of a word is skipped.
 */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) {
      const length = symbolLength(text, s, c);
      if (length) return { index: s, length };
      continue;
    }
    if (s === 0 || !isWord(text.charCodeAt(s - 1))) {
      for (const w of WORD_OPERATORS_BY_FIRST[lower(c)] ?? []) {
        if (startsWithI(text, w, s) && isBoundary(text, s + w.length))
          return { index: s, length: w.length };
      }
    }
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

export const sql: Grammar = {
  comment: { match: comment },
  variable: [{ match: quotedVariable, greedy: true }, { match: variable }],
  string: { match: quoted("\"'"), greedy: true },
  identifier: {
    match: quoted("`"),
    greedy: true,
    inside: { punctuation: { match: backtickPunctuation } },
  },
  function: { match: fn },
  keyword: { match: keyword },
  boolean: { match: boolean },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf(";[]()`,.") },
};
