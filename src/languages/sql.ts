// SQL as Obsidian has it: prism-sql.js. Token types in Obsidian's order.
import { at, isBoundary, isDigit, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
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

/** `(^|[^@\\])` + a quoted text in one of `quotes` */
function quoted(quotes: string): Matcher {
  return (text, from) => {
    for (let s = from; s <= text.length; s++) {
      const tryAt = (q: number): number => {
        const c = text[q];
        return c !== undefined && quotes.includes(c) ? quotedEnd(text, q, c) : -1;
      };
      if (s === 0) {
        const end = tryAt(0);
        if (end >= 0) return { index: 0, length: end };
      }
      if (s < text.length) {
        const c = text.charCodeAt(s);
        if (c !== 0x40 && c !== 0x5c) {
          const end = tryAt(s + 1);
          if (end >= 0) return { index: s + 1, length: end - s - 1 };
        }
      }
    }
    return null;
  };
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

/** `\b(?:AVG|…|UCASE)(?=\s*\()` (i flag) */
const fn: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = lower(text.charCodeAt(s));
    if (c < 0x61 || c > 0x7a || !isBoundary(text, s)) continue;
    for (const f of FUNCTIONS) {
      if (!startsWithI(text, f, s)) continue;
      let k = s + f.length;
      while (k < text.length && isSpace(text.charCodeAt(k))) k++;
      if (is(text, k, "(")) return { index: s, length: f.length };
    }
  }
  return null;
};

// the keywords by first letter, in the regex's order
const KEYWORDS_BY_FIRST = new Map<number, string[]>();
for (const k of SQL_KEYWORDS) {
  const c = k.charCodeAt(0);
  KEYWORDS_BY_FIRST.set(c, [...(KEYWORDS_BY_FIRST.get(c) ?? []), k]);
}

/** `\b(?:KEYWORDS)\b` (i flag): the first keyword, in the regex's order, ending at a `\b`. */
const keyword: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const candidates = KEYWORDS_BY_FIRST.get(lower(text.charCodeAt(s)));
    if (!candidates || !isBoundary(text, s)) continue;
    for (const k of candidates) {
      if (startsWithI(text, k, s) && isBoundary(text, s + k.length))
        return { index: s, length: k.length };
    }
  }
  return null;
};

/** `\b(?:FALSE|NULL|TRUE)\b` (i flag) */
const boolean: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isBoundary(text, s)) continue;
    for (const w of ["false", "null", "true"]) {
      if (startsWithI(text, w, s) && isBoundary(text, s + w.length))
        return { index: s, length: w.length };
    }
  }
  return null;
};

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

/** prism-sql.js's operator alternatives at `s`: the length, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text[s]!;
  if ("-+*/=%^~".includes(c)) return 1;
  const n = text[s + 1];
  if (c === "&") return n === "&" ? 2 : 1;
  if (c === "|") return n === "|" ? 2 : 1;
  if (c === "!") return n === "=" ? 2 : 1;
  if (c === "<") {
    if (n === "=") return text[s + 2] === ">" ? 3 : 2;
    return n === "<" || n === ">" ? 2 : 1;
  }
  if (c === ">") return n === ">" || n === "=" ? 2 : 1;
  if (isBoundary(text, s)) {
    for (const w of WORD_OPERATORS) {
      if (startsWithI(text, w, s) && isBoundary(text, s + w.length)) return w.length;
    }
  }
  return 0;
}

const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const length = operatorLength(text, s);
    if (length) return { index: s, length };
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
