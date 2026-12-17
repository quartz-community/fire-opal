// GAP as Obsidian has it: prism-gap.js. Token types in Obsidian's order. A shell session's
// `gap>` input (and its `>` continuation lines) is GAP again: the grammar is inside itself.
import {
  at,
  isDigit,
  isLineStart,
  isLineTerminator,
  isWord,
  lineEnd,
  skipSpace,
} from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

function is(text: string, i: number, c: string): boolean {
  return i >= 0 && i < text.length && text.charCodeAt(i) === c.charCodeAt(0);
}

/**
 * The first `gap>` at or after `from` that starts a line (`^gap>` with the `m` flag), or -1.
 * In a long text, the prompts are listed once (in the memo: `-1` → their number, `i` → the
 * `i`th) and looked up. Not a walk memoized per position: a shell's input is GAP again, so
 * `gap>gap>…` nests one level per prompt, each level a new text, and a per-position memo in
 * each would take memory quadratic in the nesting (it ran out at 16,000 levels).
 */
function nextPrompt(text: string, from: number): number {
  const m = memo(text, "gap-prompts")();
  if (!m) {
    for (let q = text.indexOf("gap>", from); q >= 0; q = text.indexOf("gap>", q + 1)) {
      if (isLineStart(text, q)) return q;
    }
    return -1;
  }
  let count = m.get(-1);
  if (count === undefined) {
    count = 0;
    for (let q = text.indexOf("gap>"); q >= 0; q = text.indexOf("gap>", q + 4)) {
      if (isLineStart(text, q)) m.set(count++, q);
    }
    m.set(-1, count);
  }
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (m.get(mid)! < from) lo = mid + 1;
    else hi = mid;
  }
  return lo < count ? m.get(lo)! : -1;
}

/**
 * `^gap>[\s\S]*?(?=^gap>|$(?![\s\S]))` (m flag): a prompt at a line start, up to the next one
 * (a line start can't come before the prompt's `>`) or the end of the text.
 */
const shell: Matcher = (text, from) => {
  const s = nextPrompt(text, from);
  if (s < 0) return null;
  const e = nextPrompt(text, s + 4);
  return { index: s, length: (e < 0 ? text.length : e) - s };
};

/**
 * `^(gap>).+(?:(?:\r(?:\n|(?!\n))|\n)>.*)*` (lookbehind): the input after the prompt, with its
 * `>` continuation lines (after `\r\n`, `\r` or `\n`; not U+2028).
 */
const shellInput: Matcher = (text, from) => {
  if (from !== 0 || !text.startsWith("gap>")) return null;
  let e = lineEnd(text, 4);
  if (e === 4) return null;
  for (;;) {
    let k: number;
    if (is(text, e, "\r")) k = is(text, e + 1, "\n") ? e + 2 : e + 1;
    else if (is(text, e, "\n")) k = e + 1;
    else break;
    if (!is(text, k, ">")) break;
    e = lineEnd(text, k + 1);
  }
  return { index: 4, length: e - 4 };
};

/** `^gap>` */
const prompt: Matcher = (text, from) =>
  from === 0 && text.startsWith("gap>") ? { index: 0, length: 4 } : null;

/** `#.*` */
const comment: Matcher = (text, from) => {
  const q = nextOccurrence(text, "#", from);
  return q < 0 ? null : { index: q, length: nextLineEnd(text, q + 1) - q };
};

/** `'(?:[^\r\n\\']|\\.){1,10}'` at `q`: the end, or -1. */
function charEnd(text: string, q: number): number {
  let k = q + 1;
  let n = 0;
  while (n < 10) {
    if (k >= text.length) return -1;
    const c = text.charCodeAt(k);
    if (c === 0x27) break;
    if (c === 0x0d || c === 0x0a) return -1;
    if (c === 0x5c) {
      const d = at(text, k + 1);
      if (d < 0 || isLineTerminator(d)) return -1;
      k += 2;
    } else k++;
    n++;
  }
  return n >= 1 && is(text, k, "'") ? k + 1 : -1;
}

/**
 * `"(?:[^\r\n\\"]|\\.)*"(?!")` at `q`, then `"""[\s\S]*?"""`: the end, or -1. The body's scan
 * ends where it ends wherever it started: memoized.
 */
function stringEnd(text: string, q: number): number {
  const close = memoized(memo(text, "gap-dq"), q + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === 0x22) return { done: k };
    if (c === 0x0d || c === 0x0a) return { done: -1 };
    if (c === 0x5c) {
      const d = at(text, k + 1);
      return d < 0 || isLineTerminator(d) ? { done: -1 } : k + 2;
    }
    return k + 1;
  });
  if (close >= 0 && !is(text, close + 1, '"')) return close + 1;
  if (!text.startsWith('"""', q)) return -1;
  const end = nextOccurrence(text, '"""', q + 3);
  return end < 0 ? -1 : end + 3;
}

/**
 * `(^|[^\\'"])(?:'…'|"…"(?!")|"""…""")` (lookbehind): a quote at the start, or after a
 * character that is no backslash or quote.
 */
const string: Matcher = (text, from) => {
  let sq = nextOccurrence(text, "'", from);
  let dq = nextOccurrence(text, '"', from);
  while (sq >= 0 || dq >= 0) {
    const q = sq < 0 ? dq : dq < 0 ? sq : Math.min(sq, dq);
    if (q === sq) sq = nextOccurrence(text, "'", q + 1);
    else dq = nextOccurrence(text, '"', q + 1);
    if (q === 0 ? from !== 0 : q - 1 < from) continue;
    if (q > 0) {
      const b = text.charCodeAt(q - 1);
      if (b === 0x5c || b === 0x27 || b === 0x22) continue;
    }
    const end = text.charCodeAt(q) === 0x27 ? charEnd(text, q) : stringEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** `([\r\n])>` (lookbehind) */
const continuation: Matcher = (text, from) => {
  for (let q = text.indexOf(">", from + 1); q >= 0; q = text.indexOf(">", q + 1)) {
    const c = text.charCodeAt(q - 1);
    if (c === 0x0d || c === 0x0a) return { index: q, length: 1 };
  }
  return null;
};

const isNameStart = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;

/** `\b[a-z_]\w*(?=\s*\()` (i flag): a whole word (giving back word characters can't help). */
const fn: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    if (!isWord(text.charCodeAt(i))) continue;
    const start = i;
    while (i < n && isWord(text.charCodeAt(i))) i++;
    if (
      (start === 0 || !isWord(text.charCodeAt(start - 1))) &&
      isNameStart(text.charCodeAt(start))
    ) {
      if (is(text, skipSpace(text, i), "(")) return { index: start, length: i - start };
    }
  }
  return null;
};

function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `(?=$|[^\w.]|\.\.)` at `e` */
function numberFollows(text: string, e: number): boolean {
  if (e >= text.length) return true;
  const c = text.charCodeAt(e);
  if (c !== 0x2e) return !isWord(c);
  return is(text, e + 1, ".");
}

/**
 * `(?:[eE][+-]?\d+)?(?:_[a-z]?)?(?=$|[^\w.]|\.\.)` at `i`, in the regex's order: the end, or -1.
 * Digits are taken whole (giving one back leaves a digit next, which nothing after accepts).
 */
function numberTail(text: string, i: number): number {
  const exps: number[] = [];
  const e = at(text, i);
  if (e === 0x65 || e === 0x45) {
    let k = i + 1;
    if (is(text, k, "+") || is(text, k, "-")) k++;
    const d = digitsEnd(text, k);
    if (d > k) exps.push(d);
  }
  exps.push(i);
  for (const x of exps) {
    if (is(text, x, "_")) {
      const l = at(text, x + 1);
      if (l >= 0x61 && l <= 0x7a && numberFollows(text, x + 2)) return x + 2;
      if (numberFollows(text, x + 1)) return x + 1;
    }
    if (numberFollows(text, x)) return x;
  }
  return -1;
}

/** `(?:\d+(?:\.\d*)?|\.\d+)` + {@link numberTail} at `c`: the end, or -1. */
function numberEnd(text: string, c: number): number {
  if (isDigit(at(text, c))) {
    const d = digitsEnd(text, c);
    if (is(text, d, ".")) {
      const end = numberTail(text, digitsEnd(text, d + 1));
      if (end >= 0) return end;
    }
    return numberTail(text, d);
  }
  if (is(text, c, ".") && isDigit(at(text, c + 1))) return numberTail(text, digitsEnd(text, c + 1));
  return -1;
}

/** `(^|[^\w.]|\.\.)` + a number (lookbehind), by the lookbehind's start in order. */
const number: Matcher = (text, from) => {
  const n = text.length;
  const found = (c: number): Match | null => {
    const end = numberEnd(text, c);
    return end >= 0 ? { index: c, length: end - c } : null;
  };
  for (let p = from; p < n; p++) {
    if (p === 0) {
      const m = found(0);
      if (m) return m;
    }
    const c = text.charCodeAt(p);
    if (c === 0x2e) {
      if (is(text, p + 1, ".")) {
        const m = found(p + 2);
        if (m) return m;
      }
    } else if (!isWord(c)) {
      const m = found(p + 1);
      if (m) return m;
    }
  }
  return null;
};

/** `->|[-+*\/^~=!]|<>|[<>]=?|:=|\.\.` */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text[s]!;
    const d = text[s + 1];
    if (c === "-") return { index: s, length: d === ">" ? 2 : 1 };
    if ("+*/^~=!".includes(c)) return { index: s, length: 1 };
    if (c === "<") return { index: s, length: d === ">" || d === "=" ? 2 : 1 };
    if (c === ">") return { index: s, length: d === "=" ? 2 : 1 };
    if (c === ":" && d === "=") return { index: s, length: 2 };
    if (c === "." && d === ".") return { index: s, length: 2 };
  }
  return null;
};

const continuationPattern = { match: continuation, alias: "punctuation" };

const shellInputPattern: { match: Matcher; inside?: Grammar } = { match: shellInput };

export const gap: Grammar = {
  shell: {
    match: shell,
    greedy: true,
    inside: { gap: shellInputPattern, punctuation: { match: prompt } },
  },
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true, inside: { continuation: continuationPattern } },
  keyword: {
    match: words([
      "Assert",
      "Info",
      "IsBound",
      "QUIT",
      "TryNextMethod",
      "Unbind",
      "and",
      "atomic",
      "break",
      "continue",
      "do",
      "elif",
      "else",
      "end",
      "fi",
      "for",
      "function",
      "if",
      "in",
      "local",
      "mod",
      "not",
      "od",
      "or",
      "quit",
      "readonly",
      "readwrite",
      "rec",
      "repeat",
      "return",
      "then",
      "until",
      "while",
    ]),
  },
  boolean: { match: words(["false", "true"]) },
  function: { match: fn },
  number: { match: number },
  continuation: continuationPattern,
  operator: { match: operator },
  punctuation: { match: oneOf("()[]{},;.:") },
};
shellInputPattern.inside = gap;

export const definition: LanguageDefinition = { prism: "gap", grammar: gap };
