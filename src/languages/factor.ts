// Factor as Obsidian has it: prism-factor.js (no other component changes it, no hook). Token
// types in Obsidian's order. Almost every pattern is a whole word: `(^|\s)` (or `(\s)`) before
// it, `(?=\s|$)` after it, and nothing but non-whitespace in it, so a matcher walks the words
// after `from` and checks each one.
import { isBoundary, isDigit, isSpace, isWord, lineEnd } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { COMBINATORS, KERNEL, MATH, OTHER_SYNTAX, SEQUENCES } from "./factor-words";

const space = (text: string, i: number) => i < text.length && isSpace(text.charCodeAt(i));
/** `(?=\s|$)` at `i` (`$` without `m`: the end of the text). */
const endsWord = (text: string, i: number) => i >= text.length || isSpace(text.charCodeAt(i));
/** The end of the `\S*` at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && !isSpace(text.charCodeAt(i))) i++;
  return i;
}
/** The end of the `\s*` at `i`. */
function spaceEnd(text: string, i: number): number {
  while (i < text.length && isSpace(text.charCodeAt(i))) i++;
  return i;
}
/** The end of the run at `i` of characters `ok` accepts. */
function runEnd(text: string, i: number, end: number, ok: (c: number) => boolean): number {
  while (i < end && ok(text.charCodeAt(i))) i++;
  return i;
}
/** An ASCII letter in lower case (`i` without `u` folds only ASCII letters onto each other). */
const lower = (c: number) => (c >= 0x41 && c <= 0x5a ? c + 0x20 : c);
const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);
const isBin = (c: number) => c === 0x30 || c === 0x31;
const isOct = (c: number) => c >= 0x30 && c <= 0x37;
/** `[A-Z0-9\-]` */
const isUpperName = (c: number) => (c >= 0x41 && c <= 0x5a) || isDigit(c) || c === 0x2d;
/** `[idmsr]` */
const isFlag = (c: number) => c === 0x69 || c === 0x64 || c === 0x6d || c === 0x73 || c === 0x72;

/** Any character but `"` can start the word (non-ASCII ones too). */
const NOT_QUOTE = null;

/**
 * `(^|\s)core` (`caret`) or `(\s)core`: the leftmost start. Every core starts with a character
 * out of `first` (ASCII; `NOT_QUOTE`: anything but whitespace and `"`), so only those after
 * whitespace at `from` or later (or at 0 for `^`) are tried. `core(text, s)` returns the end of a
 * match at `s`, or -1.
 */
function afterSpace(
  first: string | null,
  core: (text: string, s: number) => number,
  caret = true,
): Matcher {
  const table = new Uint8Array(128);
  if (first === null) {
    table.fill(1);
    table[0x22] = 0;
  } else for (const ch of first) table[ch.charCodeAt(0)] = 1;
  const high = first === null;
  return (text, from) => {
    const n = text.length;
    let start = caret && from === 0;
    for (let s = from; s < n; s++) {
      const c = text.charCodeAt(s);
      if (c <= 0x20 ? c === 0x20 || (c >= 0x09 && c <= 0x0d) : c >= 0xa0 && isSpace(c)) {
        start = true;
        continue;
      }
      if (start && (c < 128 ? table[c] : high)) {
        const e = core(text, s);
        if (e >= 0) return { index: s, length: e - s };
      }
      start = false;
    }
    return null;
  };
}

/**
 * `(^|\s)word(?=\s|$)` where `word` holds no whitespace and starts with a character out of
 * `first`: the whole word at `s` (`[s, e)`), if `ok` accepts it. `spaceAfter`: `(?=\s)` (not at
 * the end).
 */
function wholeWord(
  first: string | null,
  ok: (text: string, s: number, e: number) => boolean,
  caret = true,
  spaceAfter = false,
): Matcher {
  return afterSpace(
    first,
    (text, s) => {
      const e = wordEnd(text, s);
      if (spaceAfter && e >= text.length) return -1;
      return ok(text, s, e) ? e : -1;
    },
    caret,
  );
}

/** `(^|\s)(?:a|b|…)(?=\s|$)`: the words hold no whitespace, so a word of the text is one of them. */
function wordList(list: readonly string[]): Matcher {
  const set = new Set(list);
  const max = Math.max(...list.map((w) => w.length));
  const firsts = new Set(list.map((w) => w.charCodeAt(0)));
  return wholeWord(
    String.fromCharCode(...firsts),
    (text, s, e) => e - s <= max && firsts.has(text.charCodeAt(s)) && set.has(text.slice(s, e)),
  );
}

const is = (text: string, i: number, c: number) => i < text.length && text.charCodeAt(i) === c;

// ---- comments

/** The `\b(?:…)\b` word of a comment at `i` (`\b` before it holds): its end, or -1. */
function commentWordEnd(text: string, i: number): number {
  const first = (...ws: string[]) => {
    for (const w of ws)
      if (text.startsWith(w, i) && isBoundary(text, i + w.length)) return i + w.length;
    return -1;
  };
  switch (text.charCodeAt(i)) {
    case 0x42: // B
      return first("BUGS", "BUG");
    case 0x46: // F
      return first("FIXMES", "FIXME", "FIX");
    case 0x4e: // N
      return first("NOTES", "NOTE");
    case 0x54: // T
      return first("TODOS", "TODO");
    case 0x48: // H
      return first("HACKS", "HACK");
    case 0x57: // W
      return first("WARNING", "WARN");
    case 0x58: // X: `XX+`; between two X's is no boundary, so only the whole run
    case 0x3f: // ?: `\?{2,}`
    case 0x21: {
      // !: `!{2,}`
      const c = text.charCodeAt(i);
      const e = runEnd(text, i, text.length, (d) => d === c);
      return e - i >= 2 && isBoundary(text, e) ? e : -1;
    }
  }
  return -1;
}

/** `\b(?:BUGS?|FIX(?:MES?)?|NOTES?|TODOS?|XX+|HACKS?|WARN(?:ING)?|\?{2,}|!{2,})\b` */
const commentFunction: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    if (!isBoundary(text, i)) continue;
    const e = commentWordEnd(text, i);
    if (e >= 0) return { index: i, length: e - i };
  }
  return null;
};

const commentInside: Grammar = { function: { match: commentFunction } };

/** `(^|\s)(?:! .*|!$)` */
const lineComment = afterSpace("!", (text, s) => {
  if (!is(text, s, 0x21)) return -1;
  if (is(text, s + 1, 0x20)) return nextLineEnd(text, s + 2);
  return s + 1 === text.length ? s + 1 : -1;
});

/**
 * The end of the first `close` at `from` or later that is followed by whitespace or the end
 * (`[\s\S]*?close(?=\s|$)`), or -1. Where it ends doesn't depend on where the scan started: memoized.
 */
function closeFollowedBySpace(text: string, from: number, close: string): number {
  return memoized(memo(text, `factor-close-${close}`), from, (k) => {
    const p = nextOccurrence(text, close, k);
    if (p < 0) return { done: -1 };
    if (endsWord(text, p + close.length)) return { done: p + close.length };
    return p + 1;
  });
}

/**
 * A greedy `(^|\s)opener…`: the occurrences of `opener` (by lookup), with whitespace before them
 * at `from` or later (or the start); `core(text, q)` returns the end of a match at `q`, or -1.
 */
function greedyAfterSpace(opener: string, core: (text: string, q: number) => number): Matcher {
  return (text, from) => {
    for (
      let q = nextOccurrence(text, opener, from);
      q >= 0;
      q = nextOccurrence(text, opener, q + 1)
    ) {
      if (q === 0 ? from !== 0 : q - 1 < from || !isSpace(text.charCodeAt(q - 1))) continue;
      const e = core(text, q);
      if (e >= 0) return { index: q, length: e - q };
    }
    return null;
  };
}

/** `(^|\s)\/\*\s[\s\S]*?\*\/(?=\s|$)` (greedy) */
const blockComment = greedyAfterSpace("/*", (text, q) =>
  space(text, q + 2) ? closeFollowedBySpace(text, q + 3, "*/") : -1,
);

/**
 * `\[(={0,6})\[\s[\s\S]*?\]\2\](?=\s|$)` at `q` (the first `[`): `={0,6}` gives back only to
 * a `[`, so the whole run of `=` (six at most).
 */
function bracketBlockEnd(text: string, q: number): number {
  const k = runEnd(text, q + 1, text.length, (c) => c === 0x3d) - q - 1;
  if (k > 6 || !is(text, q + 1 + k, 0x5b) || !space(text, q + 2 + k)) return -1;
  return closeFollowedBySpace(text, q + 3 + k, `]${"=".repeat(k)}]`);
}

/** `(^|\s)!\[(={0,6})\[\s[\s\S]*?\]\2\](?=\s|$)` (greedy) */
const bracketComment = greedyAfterSpace("![", (text, q) => bracketBlockEnd(text, q + 1));

// ---- numbers (each a whole word)

/** `[+-]?` at `i`: the position after it. */
const sign = (text: string, i: number) => {
  const c = text.charCodeAt(i);
  return c === 0x2b || c === 0x2d ? i + 1 : i;
};
const digitsEnd = (text: string, i: number, e: number) => runEnd(text, i, e, isDigit);

/** `[+-]?\d+` */
const integer = wholeWord("+-0123456789", (text, s, e) => {
  const k = sign(text, s);
  return k < e && digitsEnd(text, k, e) === e;
});

/** `0` and the base letter and the digits it allows (i flag) at `k`: where the digits start, or -1. */
function basePrefix(text: string, k: number, e: number): [number, (c: number) => boolean] | null {
  if (!is(text, k, 0x30) || k + 1 >= e) return null;
  switch (lower(text.charCodeAt(k + 1))) {
    case 0x62:
      return [k + 2, isBin];
    case 0x6f:
      return [k + 2, isOct];
    case 0x64:
      return [k + 2, isDigit];
    case 0x78:
      return [k + 2, isHex];
  }
  return null;
}

/** `[+-]?0(?:b[01]+|o[0-7]+|d\d+|x[\dA-F]+)` (i flag) */
const baseInteger = wholeWord("+-0", (text, s, e) => {
  const p = basePrefix(text, sign(text, s), e);
  return !!p && p[0] < e && runEnd(text, p[0], e, p[1]) === e;
});

/** `[+-]?\d+\/\d+\.?` */
const ratio = wholeWord("+-0123456789", (text, s, e) => {
  const k = sign(text, s);
  const a = digitsEnd(text, k, e);
  if (a === k || !is(text, a, 0x2f)) return false;
  const b = digitsEnd(text, a + 1, e);
  if (b === a + 1) return false;
  return b === e || (b + 1 === e && is(text, b, 0x2e));
});

/** `\d+ x \d+\/\d+` after `k`, `x` being `+` or `-`: whether it runs to `e`. */
function mixed(text: string, k: number, e: number, x: number): boolean {
  const a = digitsEnd(text, k, e);
  if (a === k || !is(text, a, x)) return false;
  const b = digitsEnd(text, a + 1, e);
  if (b === a + 1 || !is(text, b, 0x2f)) return false;
  const c = digitsEnd(text, b + 1, e);
  return c > b + 1 && c === e;
}

/** `\+?\d+\+\d+\/\d+` */
const positiveMixed = wholeWord("+0123456789", (text, s, e) =>
  mixed(text, is(text, s, 0x2b) ? s + 1 : s, e, 0x2b),
);

/** `-\d+-\d+\/\d+` */
const negativeMixed = wholeWord(
  "-",
  (text, s, e) => is(text, s, 0x2d) && mixed(text, s + 1, e, 0x2d),
);

/**
 * `[+-]?(?:\d*\.\d+|\d+\.\d*|\d+)(?:e[+-]?\d+)?` (i flag) as a whole word: digits with at most
 * one `.` and at least one digit, then an optional exponent.
 */
const decimal = wholeWord("+-.0123456789", (text, s, e) => {
  const k = sign(text, s);
  const a = digitsEnd(text, k, e);
  let b = a;
  if (is(text, a, 0x2e)) b = digitsEnd(text, a + 1, e);
  if (b - k - (b > a ? 1 : 0) < 1) return false; // no digit
  if (b === e) return true;
  if (lower(text.charCodeAt(b)) !== 0x65) return false;
  const x = sign(text, b + 1);
  const d = digitsEnd(text, x, e);
  return d > x && d === e;
});

/** `NAN:\s+[\da-fA-F]+(?=\s|$)` */
const nan = afterSpace("N", (text, s) => {
  if (!text.startsWith("NAN:", s)) return -1;
  const w = spaceEnd(text, s + 4);
  if (w === s + 4) return -1;
  const h = runEnd(text, w, text.length, isHex);
  return h > w && endsWord(text, h) ? h : -1;
});

/** `[+-]?0(?:b1\.[01]*|o1\.[0-7]*|d1\.\d*|x1\.[\dA-F]*)p\d+` (i flag) */
const baseFloat = wholeWord("+-0", (text, s, e) => {
  const p = basePrefix(text, sign(text, s), e);
  if (!p || !is(text, p[0], 0x31) || !is(text, p[0] + 1, 0x2e)) return false;
  const m = runEnd(text, p[0] + 2, e, p[1]);
  if (m >= e || lower(text.charCodeAt(m)) !== 0x70) return false;
  const d = digitsEnd(text, m + 1, e);
  return d > m + 1 && d === e;
});

// ---- regexp

/**
 * `(^|\s)R\/\s(?:\\\S|[^\\/])*\/(?:[idmsr]*|[idmsr]+-[idmsr]+)(?=\s|$)`. The loop has one way
 * through (a `\` takes the next character if it isn't whitespace, anything else but `/` is
 * one), and it can't give back to a `/`, so it stops at the first `/` it doesn't take.
 */
const regexp = afterSpace("R", (text, s) => {
  if (!text.startsWith("R/", s) || !space(text, s + 2)) return -1;
  const n = text.length;
  let k = s + 3;
  while (k < n) {
    const c = text.charCodeAt(k);
    if (c === 0x5c) {
      if (k + 1 < n && !isSpace(text.charCodeAt(k + 1))) k += 2;
      else return -1;
    } else if (c === 0x2f) break;
    else k++;
  }
  if (k >= n) return -1;
  const f = runEnd(text, k + 1, n, isFlag);
  if (endsWord(text, f)) return f;
  if (f === k + 1 || !is(text, f, 0x2d)) return -1;
  const g = runEnd(text, f + 1, n, isFlag);
  return g > f + 1 && endsWord(text, g) ? g : -1;
});

/** `\\\S` */
const escaped: Matcher = (text, from) => {
  for (let i = text.indexOf("\\", from); i >= 0; i = text.indexOf("\\", i + 1)) {
    if (i + 1 < text.length && !isSpace(text.charCodeAt(i + 1))) return { index: i, length: 2 };
  }
  return null;
};

/** `(\/)[idmsr]+(?:-[idmsr]+)?` */
const regexpFlags: Matcher = (text, from) => {
  for (let i = text.indexOf("/", from); i >= 0; i = text.indexOf("/", i + 1)) {
    const f = runEnd(text, i + 1, text.length, isFlag);
    if (f === i + 1) continue;
    let e = f;
    if (is(text, f, 0x2d)) {
      const g = runEnd(text, f + 1, text.length, isFlag);
      if (g > f + 1) e = g;
    }
    return { index: i + 1, length: e - i - 1 };
  }
  return null;
};

// ---- strings

/**
 * The closing `"` of `(?:\\\S|[^"\\])*"` scanned from `k` (one way through: a `\` takes the
 * next character if it isn't whitespace, anything else but `"` is one), or -1. Memoized.
 */
function quoteClose(text: string, k: number): number {
  return memoized(memo(text, "factor-dq"), k, (j) => {
    const q = nextOccurrence(text, '"', j);
    const b = nextOccurrence(text, "\\", j);
    if (b < 0 || (q >= 0 && q < b)) return { done: q };
    return b + 1 < text.length && !isSpace(text.charCodeAt(b + 1)) ? b + 2 : { done: -1 };
  });
}

/** `(^|\s)[A-Z0-9\-]+"\s(?:\\\S|[^"\\])*"` (greedy): from each `"`, back over the name. */
const customString: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    let r = q;
    while (r > from && isUpperName(text.charCodeAt(r - 1))) r--;
    if (r === q || !(r === 0 ? from === 0 : r - 1 >= from && isSpace(text.charCodeAt(r - 1))))
      continue;
    if (!space(text, q + 1)) continue;
    const c = quoteClose(text, q + 2);
    if (c >= 0) return { index: r, length: c + 1 - r };
  }
  return null;
};

/** `\\\S|%\w|\/` */
const customStringNumber: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x2f) return { index: i, length: 1 };
    if (c === 0x5c && i + 1 < text.length && !isSpace(text.charCodeAt(i + 1)))
      return { index: i, length: 2 };
    if (c === 0x25 && i + 1 < text.length && isWord(text.charCodeAt(i + 1)))
      return { index: i, length: 2 };
  }
  return null;
};

/** `\\[^\s']|%\w` */
const stringNumber: Matcher = (text, from) => {
  for (let i = from; i < text.length - 1; i++) {
    const c = text.charCodeAt(i);
    const d = text.charCodeAt(i + 1);
    if (c === 0x5c && !isSpace(d) && d !== 0x27) return { index: i, length: 2 };
    if (c === 0x25 && isWord(d)) return { index: i, length: 2 };
  }
  return null;
};

const stringInside: Grammar = { number: { match: stringNumber } };

/** `(?:\n|\r\n)` at `i`: the position after it, or -1. */
function lineBreak(text: string, i: number): number {
  if (is(text, i, 0x0a)) return i + 1;
  return is(text, i, 0x0d) && is(text, i + 1, 0x0a) ? i + 2 : -1;
}

/**
 * `\s+\S+(?:\n|\r\n).*(?:\n|\r\n)` at `k`: the position after it, or -1. Each part takes all it
 * can and nothing after it could use what it would give back.
 */
function headerAndLine(text: string, k: number): number {
  const w = spaceEnd(text, k);
  if (w === k) return -1;
  const x = wordEnd(text, w);
  if (x === w) return -1;
  const l = lineBreak(text, x);
  return l < 0 ? -1 : lineBreak(text, lineEnd(text, l));
}

/** `(^|\s)STRING:\s+\S+(?:\n|\r\n).*(?:\n|\r\n)\s*;(?=\s|$)` (greedy) */
const stringDefinition = greedyAfterSpace("STRING:", (text, q) => {
  const l = headerAndLine(text, q + 7);
  if (l < 0) return -1;
  const p = spaceEnd(text, l);
  return is(text, p, 0x3b) && endsWord(text, p + 1) ? p + 1 : -1;
});

/** `(^|\s)HEREDOC:\s+\S+(?:\n|\r\n).*(?:\n|\r\n)\s*\S+(?=\s|$)` (greedy) */
const heredoc = greedyAfterSpace("HEREDOC:", (text, q) => {
  const l = headerAndLine(text, q + 8);
  if (l < 0) return -1;
  const p = spaceEnd(text, l);
  return p < text.length ? wordEnd(text, p) : -1;
});

/** `(^|\s)\[(={0,6})\[\s[\s\S]*?\]\2\](?=\s|$)` (greedy) */
const bracketString = greedyAfterSpace("[", bracketBlockEnd);

/** `([\r\n][ \t]*);(?=\s|$)` */
const lineSemicolon: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c !== 0x0a && c !== 0x0d) continue;
    const k = runEnd(text, i + 1, text.length, (d) => d === 0x20 || d === 0x09);
    if (is(text, k, 0x3b) && endsWord(text, k + 1)) return { index: k, length: 1 };
  }
  return null;
};

/** `"(?:\\\S|[^"\\])*"` (greedy) */
const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    const c = quoteClose(text, q + 1);
    if (c >= 0) return { index: q, length: c + 1 - q };
  }
  return null;
};

// ---- USING:

/** The next position of the loop `(?:\s\S+)*` after `p` (one whitespace, a whole word), or -1. */
function usingStep(text: string, p: number): number {
  if (!space(text, p) || p + 1 >= text.length || isSpace(text.charCodeAt(p + 1))) return -1;
  return wordEnd(text, p + 1);
}

/** `(?=\s+;(?:\s|$))` at `p` */
function beforeSemicolon(text: string, p: number): boolean {
  const w = spaceEnd(text, p);
  return w > p && is(text, w, 0x3b) && endsWord(text, w + 1);
}

/**
 * `(?:\s\S+)*(?=\s+;(?:\s|$))` from `p0`: the loop takes words as long as it can, then gives
 * them back until the lookahead holds, so the match ends at the last position of the loop's
 * chain where it holds (-1: none). Chains from different starts join, so the answer for each
 * position (the last one at or after it) is memoized.
 */
function usingEnd(text: string, p0: number): number {
  const handle = memo(text, "factor-using");
  let m: Map<number, number> | undefined;
  const path: number[] = [];
  let k = p0;
  let tail = -1;
  for (let steps = 1; ; steps++) {
    if (steps > 64) {
      if (steps === 65) m = handle();
      const known = m?.get(k);
      if (known !== undefined) {
        tail = known;
        break;
      }
    }
    path.push(k);
    const next = usingStep(text, k);
    if (next < 0) break;
    k = next;
  }
  let last = tail;
  for (let j = path.length - 1; j >= 0; j--) {
    const p = path[j]!;
    if (last < 0 && beforeSemicolon(text, p)) last = p;
    m?.set(p, last);
  }
  return last;
}

/** `(^|\s)USING:(?:\s\S+)*(?=\s+;(?:\s|$))` */
const using = afterSpace("U", (text, s) =>
  text.startsWith("USING:", s) ? usingEnd(text, s + 6) : -1,
);

/** `(\s)[^:\s]+` */
const usingName: Matcher = (text, from) => {
  for (let i = from; i < text.length - 1; i++) {
    if (!isSpace(text.charCodeAt(i))) continue;
    const e = runEnd(text, i + 1, text.length, (c) => c !== 0x3a && !isSpace(c));
    if (e > i + 1) return { index: i + 1, length: e - i - 1 };
  }
  return null;
};

// ---- stack effects, words

/** `(^|\s)(?:call|eval|execute)?\((?=\s)` */
const effectOpen = afterSpace("(ce", (text, s) => {
  for (const w of ["call", "eval", "execute"]) {
    if (text.startsWith(w, s) && is(text, s + w.length, 0x28) && space(text, s + w.length + 1))
      return s + w.length + 1;
  }
  return is(text, s, 0x28) && space(text, s + 1) ? s + 1 : -1;
});

/** `(\s)word(?=\s)` or `(\s)word(?=\s|$)` for a fixed word. */
const exactWord = (word: string, caret = false, spaceAfter = false) =>
  wholeWord(
    word[0]!,
    (text, s, e) => e - s === word.length && text.startsWith(word, s),
    caret,
    spaceAfter,
  );

/** `(^|\s)<(?!=+>|-+>)\S+>(?=\s|$)` */
const constructorWord = wholeWord("<", (text, s, e) => {
  if (!is(text, s, 0x3c) || e - s < 3 || !is(text, e - 1, 0x3e)) return false;
  for (const c of [0x3d, 0x2d]) {
    const r = runEnd(text, s + 1, e, (d) => d === c);
    if (r > s + 1 && is(text, r, 0x3e)) return false;
  }
  return true;
});

/** Whether `[i, e)` has no character out of `chars`. */
function none(text: string, i: number, e: number, a: number, b = a): boolean {
  for (; i < e; i++) {
    const c = text.charCodeAt(i);
    if (c === a || c === b) return false;
  }
  return true;
}

/** Exactly one `>` in `[s, e)`, with a character before and after it. */
function oneInnerArrow(text: string, s: number, e: number): boolean {
  let g = s;
  while (g < e && text.charCodeAt(g) !== 0x3e) g++;
  return g > s && g < e - 1 && none(text, g + 1, e, 0x3e);
}

/**
 * `(^|\s)(?!")(?:(?:change|new|set|with)-\S+|\$\S+|>[^>\s]+|[^:>\s]+>|[^>\s]+>[^>\s]+|
 * \+[^+\s]+\+|[^?\s]+\?|\?[^?\s]+|[^>\s]+>>|>>[^>\s]+|[^<\s]+<<|\([^()\s]+\)|[^!\s]+!|
 * [^*\s]\S*\*|[^.\s]\S*\.)(?=\s|$)`: every alternative is a whole word, so the word is in one.
 */
const conventionalWord = wholeWord(NOT_QUOTE, (text, s, e) => {
  const len = e - s;
  const first = text.charCodeAt(s);
  const last = text.charCodeAt(e - 1);
  if (first === 0x22) return false;
  for (const p of ["change-", "new-", "set-", "with-"]) {
    if (len > p.length && text.startsWith(p, s)) return true;
  }
  if (len < 2) return false;
  if (first === 0x24) return true; // $
  if (first === 0x3e && none(text, s + 1, e, 0x3e)) return true; // >x
  if (last === 0x3e && none(text, s, e - 1, 0x3a, 0x3e)) return true; // x>
  if (oneInnerArrow(text, s, e)) return true; // x>y
  if (len >= 3 && first === 0x2b && last === 0x2b && none(text, s + 1, e - 1, 0x2b)) return true;
  if (last === 0x3f && none(text, s, e - 1, 0x3f)) return true; // x?
  if (first === 0x3f && none(text, s + 1, e, 0x3f)) return true; // ?x
  if (len >= 3) {
    if (text.startsWith(">>", e - 2) && none(text, s, e - 2, 0x3e)) return true;
    if (text.startsWith(">>", s) && none(text, s + 2, e, 0x3e)) return true;
    if (text.startsWith("<<", e - 2) && none(text, s, e - 2, 0x3c)) return true;
    if (first === 0x28 && last === 0x29 && none(text, s + 1, e - 1, 0x28, 0x29)) return true;
  }
  if (last === 0x21 && none(text, s, e - 1, 0x21)) return true; // x!
  if (last === 0x2a && first !== 0x2a) return true; // x*
  return last === 0x2e && first !== 0x2e; // x.
});

/**
 * `(^|\s)(?:[A-Z0-9\-]+#?)?:{1,2}\s+(?:;\S+|(?!;)\S+)(?=\s|$)` (greedy). Each part takes all
 * it can and can't give back to what follows, so a match is decided at its first `:`: the
 * name before it (and its `#`), or whitespace right before it.
 */
const colonSyntax: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, ":", from); q >= 0; q = nextOccurrence(text, ":", q + 1)) {
    let s = q;
    const before = q > 0 ? text.charCodeAt(q - 1) : -1;
    if (before === 0x23 || (before >= 0 && isUpperName(before))) {
      const p = before === 0x23 ? q - 1 : q;
      s = p;
      while (s > from && isUpperName(text.charCodeAt(s - 1))) s--;
      if (s === p) continue;
    } else if (before >= 0 && !isSpace(before)) continue;
    if (!(s === 0 ? from === 0 : s - 1 >= from && isSpace(text.charCodeAt(s - 1)))) continue;
    const c = runEnd(text, q, Math.min(text.length, q + 3), (d) => d === 0x3a);
    if (c - q > 2) continue;
    const w = spaceEnd(text, c);
    if (w === c || w >= text.length) continue;
    const t = is(text, w, 0x3b) ? w + 1 : w;
    const e = wordEnd(text, t);
    if (e > t) return { index: s, length: e - s };
  }
  return null;
};

const isLetter = (c: number) => lower(c) >= 0x61 && lower(c) <= 0x7a;

export const factor: Grammar = {
  comment: [
    { match: lineComment, inside: commentInside },
    { match: blockComment, greedy: true, inside: commentInside },
    { match: bracketComment, greedy: true, inside: commentInside },
  ],
  number: [
    { match: integer },
    { match: baseInteger },
    { match: ratio },
    { match: positiveMixed },
    { match: negativeMixed },
    { match: decimal },
    { match: nan },
    { match: baseFloat },
  ],
  regexp: {
    match: regexp,
    alias: "number",
    inside: {
      variable: { match: escaped },
      keyword: { match: oneOf("+?*[]^$(){}.|") },
      operator: { match: regexpFlags },
    },
  },
  boolean: {
    match: wholeWord("tf", (text, s, e) => e === s + 1 && (is(text, s, 0x74) || is(text, s, 0x66))),
  },
  "custom-string": {
    match: customString,
    greedy: true,
    alias: "string",
    inside: { number: { match: customStringNumber } },
  },
  "multiline-string": [
    {
      match: stringDefinition,
      greedy: true,
      alias: "string",
      inside: {
        number: { match: stringNumber },
        "semicolon-or-setlocal": { match: lineSemicolon, alias: "function" },
      },
    },
    { match: heredoc, greedy: true, alias: "string", inside: stringInside },
    { match: bracketString, greedy: true, alias: "string", inside: stringInside },
  ],
  "special-using": {
    match: using,
    alias: "function",
    inside: { string: { match: usingName } },
  },
  "stack-effect-delimiter": [
    { match: effectOpen, alias: "operator" },
    { match: exactWord("--", false, true), alias: "operator" },
    { match: exactWord(")"), alias: "operator" },
  ],
  combinators: { match: wordList(COMBINATORS), alias: "keyword" },
  "kernel-builtin": { match: wordList(KERNEL), alias: "variable" },
  "sequences-builtin": { match: wordList(SEQUENCES), alias: "variable" },
  "math-builtin": { match: wordList(MATH), alias: "variable" },
  "constructor-word": { match: constructorWord, alias: "keyword" },
  "other-builtin-syntax": { match: wordList(OTHER_SYNTAX), alias: "operator" },
  "conventionally-named-word": { match: conventionalWord, alias: "keyword" },
  "colon-syntax": { match: colonSyntax, greedy: true, alias: "function" },
  "semicolon-or-setlocal": {
    match: wholeWord(
      ";:",
      (text, s, e) =>
        (e === s + 1 && is(text, s, 0x3b)) || (e === s + 2 && text.startsWith(":>", s)),
      false,
    ),
    alias: "function",
  },
  "curly-brace-literal-delimiter": [
    {
      match: wholeWord(
        "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ{",
        (text, s, e) => is(text, e - 1, 0x7b) && runEnd(text, s, e - 1, isLetter) === e - 1,
        true,
        true,
      ),
      alias: "operator",
    },
    { match: exactWord("}"), alias: "operator" },
  ],
  "quotation-delimiter": [
    { match: exactWord("[", true, true), alias: "operator" },
    { match: exactWord("]"), alias: "operator" },
  ],
  "normal-word": { match: wholeWord(NOT_QUOTE, () => true) },
  string: { match: string, greedy: true, inside: stringInside },
};

export const definition: LanguageDefinition = { prism: "factor", grammar: factor };
