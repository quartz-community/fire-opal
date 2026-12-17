// ANTLR4 as Obsidian has it: prism-antlr4.js (`antlr4`, alias `g4`). No other component modifies
// it, and it has no hook. Token types in Obsidian's order.
import { at, isBoundary, isLineTerminator, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const isUpper = (c: number) => c >= 0x41 && c <= 0x5a;
const isLower = (c: number) => c >= 0x61 && c <= 0x7a;
const isHex = (c: number) =>
  (c >= 0x30 && c <= 0x39) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

function is(text: string, i: number, c: string): boolean {
  return i < text.length && text.charCodeAt(i) === c.charCodeAt(0);
}

/** `\w*` at `i`: the end. */
function wordsEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `\/\/.*|\/\*[\s\S]*?(?:\*\/|$)`: a line comment, or a block comment to its `*\/` or the end. */
const comment: Matcher = (text, from) => {
  for (let q = text.indexOf("/", from); q >= 0; q = text.indexOf("/", q + 1)) {
    const n = at(text, q + 1);
    if (n === 0x2f) return { index: q, length: nextLineEnd(text, q + 2) - q };
    if (n === 0x2a) {
      const close = nextBlockClose(text, q + 2);
      return { index: q, length: (close < 0 ? text.length : close + 2) - q };
    }
  }
  return null;
};

/**
 * `O(?:\\.|[^\\C\r\n])*C` for an opener at `open`: the end, or -1. The loop's items start with a
 * backslash or with a character that isn't the closer, so giving items back never ends on the
 * closer: no backtracking. Where the scan from a position ends doesn't depend on where it began,
 * so it is memoized (one memo per closer).
 */
function quotedEnd(text: string, open: number, close: number, name: string): number {
  return memoized(memo(text, name), open + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === close) return { done: k + 1 };
    if (c === 0x0a || c === 0x0d) return { done: -1 };
    if (c === BACKSLASH) {
      // `\\.`: any character but a line terminator after the backslash
      if (k + 1 >= text.length || isLineTerminator(text.charCodeAt(k + 1))) return { done: -1 };
      return k + 2;
    }
    return k + 1;
  });
}

/** A greedy quoted token from `opener` to `closer` (see `quotedEnd`), found by lookup. */
function quoted(opener: string, closer: string, name: string): Matcher {
  const close = closer.charCodeAt(0);
  return (text, from) => {
    for (
      let s = nextOccurrence(text, opener, from);
      s >= 0;
      s = nextOccurrence(text, opener, s + 1)
    ) {
      const end = quotedEnd(text, s, close, name);
      if (end >= 0) return { index: s, length: end - s };
    }
    return null;
  };
}

/** `'(?:\\.|[^\\'\r\n])*'` */
const string = quoted("'", "'", "antlr4-string");

/** `\[(?:\\.|[^\\\]\r\n])*\]` */
const characterClass = quoted("[", "]", "antlr4-class");

/**
 * `([^[]|(?:^|[^\\])(?:\\\\)*\\\[)-(?!\])`: a `-` not followed by `]`, after a character other
 * than `[` (the lookbehind starts one before), or after a `[` escaped by an odd run of
 * backslashes (the lookbehind starts at the character before the run, or at the start of the
 * text for a run that starts there). The lookbehind has to start at `from` or later. A later
 * `-` never has an earlier start, so the `-`s in order give the matches in order.
 */
const range: Matcher = (text, from) => {
  for (let p = text.indexOf("-", from + 1); p >= 0; p = text.indexOf("-", p + 1)) {
    if (is(text, p + 1, "]")) continue;
    if (text.charCodeAt(p - 1) !== 0x5b) return { index: p, length: 1 };
    // `\[` before: the run of backslashes before the `[`
    let b = p - 1;
    while (b > 0 && text.charCodeAt(b - 1) === BACKSLASH) b--;
    const run = p - 1 - b;
    if (run % 2 === 1 && (b >= from + 1 || (b === 0 && from === 0))) {
      return { index: p, length: 1 };
    }
  }
  return null;
};

/** `\\(?:u(?:[a-fA-F\d]{4}|\{[a-fA-F\d]+\})|[pP]\{[=\w-]+\}|[^\r\nupP])` at the backslash `s`. */
function escapeEnd(text: string, s: number): number {
  const c = at(text, s + 1);
  if (c < 0) return -1;
  if (c === 0x75) {
    // u
    let k = s + 2;
    while (k < s + 6 && isHex(at(text, k))) k++;
    if (k === s + 6) return k;
    if (!is(text, s + 2, "{")) return -1;
    k = s + 3;
    while (isHex(at(text, k))) k++;
    return k > s + 3 && is(text, k, "}") ? k + 1 : -1;
  }
  if (c === 0x70 || c === 0x50) {
    // p, P
    if (!is(text, s + 2, "{")) return -1;
    let k = s + 3;
    for (;;) {
      const d = at(text, k);
      if (d >= 0 && (isWord(d) || d === 0x3d || d === 0x2d)) k++;
      else break;
    }
    return k > s + 3 && is(text, k, "}") ? k + 1 : -1;
  }
  return c === 0x0a || c === 0x0d ? -1 : s + 2;
}

const escape: Matcher = (text, from) => {
  for (let s = text.indexOf("\\", from); s >= 0; s = text.indexOf("\\", s + 1)) {
    const end = escapeEnd(text, s);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/**
 * `\{(?:[^{}]|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})*\}`: braces nested at most four deep
 * (the outer pair included). Each nested group matches one way or not at all, and a loop
 * stopped at a `{` can't end on a `}` by giving back, so a brace too deep or no closing brace
 * fails the match. The result from a `{` is memoized on its position (long scans only).
 */
function actionEnd(text: string, s: number): number {
  const handle = memo(text, "antlr4-action");
  let m: Map<number, number> | undefined;
  let depth = 1;
  let k = s + 1;
  let result = -1;
  for (let steps = 0; k < text.length; k++, steps++) {
    if (steps === 64) {
      m = handle();
      const known = m?.get(s);
      if (known !== undefined) return known;
    }
    const c = text.charCodeAt(k);
    if (c === 0x7b) {
      if (++depth > 4) break;
    } else if (c === 0x7d) {
      if (--depth === 0) {
        result = k + 1;
        break;
      }
    }
  }
  m?.set(s, result);
  return result;
}

const action: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "{", from); s >= 0; s = nextOccurrence(text, "{", s + 1)) {
    const end = actionEnd(text, s);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/** `(\{)[\s\S]+(?=\})`: from after the first `{` to the last `}`, at least one character. */
const actionContent: Matcher = (text, from) => {
  const i = text.indexOf("{", from);
  if (i < 0) return null;
  const last = text.lastIndexOf("}");
  return last >= i + 2 ? { index: i + 1, length: last - i - 1 } : null;
};

/**
 * One item of `(?:\s*(?:,\s*)?\b[a-z]\w*(?:\s*\([^()\r\n]*\))?)` (i flag) at `k`: the end, or -1.
 * Every part matches one way: a word is taken whole (giving back leaves a word character,
 * which nothing after it accepts), and the parenthesized part is taken when it can be (without
 * it, the `(` stops everything after).
 */
function commandItemEnd(text: string, k: number): number {
  let j = skipSpace(text, k);
  if (is(text, j, ",")) j = skipSpace(text, j + 1);
  const c = at(text, j);
  if (!(isLower(c) || isUpper(c)) || isWord(at(text, j - 1))) return -1;
  const e = wordsEnd(text, j + 1);
  const q = skipSpace(text, e);
  if (is(text, q, "(")) {
    let r = q + 1;
    for (;;) {
      const d = at(text, r);
      if (d < 0 || d === 0x28 || d === 0x29 || d === 0x0a || d === 0x0d) break;
      r++;
    }
    if (is(text, r, ")")) return r + 1;
  }
  return e;
}

/**
 * `(->\s*(?!\s))(?:ITEM)+(?=\s*;)` (i flag): the items after `->` and its spaces, as many as
 * there are; the `;` lookahead can only hold after the last (an item can't start at a `;`).
 */
const command: Matcher = (text, from) => {
  for (let p = text.indexOf("->", from); p >= 0; p = text.indexOf("->", p + 1)) {
    const g = skipSpace(text, p + 2);
    let k = commandItemEnd(text, g);
    if (k < 0) continue;
    for (let next = commandItemEnd(text, k); next >= 0; next = commandItemEnd(text, k)) k = next;
    if (is(text, skipSpace(text, k), ";")) return { index: g, length: k - g };
  }
  return null;
};

/** `\b\w+(?=\s*(?:[,(]|$))`: a whole word, then `,`, `(` or the end of the text. */
const commandFunction: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    const e = wordsEnd(text, s);
    if (isBoundary(text, s)) {
      const q = skipSpace(text, e);
      if (q === text.length || is(text, q, ",") || is(text, q, "("))
        return { index: s, length: e - s };
    }
    s = e - 1;
  }
  return null;
};

/** `@\w+(?:::\w+)*` */
const annotation: Matcher = (text, from) => {
  for (let s = text.indexOf("@", from); s >= 0; s = text.indexOf("@", s + 1)) {
    let e = wordsEnd(text, s + 1);
    if (e === s + 1) continue;
    while (is(text, e, ":") && is(text, e + 1, ":") && isWord(at(text, e + 2))) {
      e = wordsEnd(text, e + 3);
    }
    return { index: s, length: e - s };
  }
  return null;
};

/** `#[ \t]*\w+` */
const label: Matcher = (text, from) => {
  for (let s = text.indexOf("#", from); s >= 0; s = text.indexOf("#", s + 1)) {
    let k = s + 1;
    while (is(text, k, " ") || is(text, k, "\t")) k++;
    const e = wordsEnd(text, k);
    if (e > k) return { index: s, length: e - s };
  }
  return null;
};

const keyword = words([
  "catch",
  "channels",
  "finally",
  "fragment",
  "grammar",
  "import",
  "lexer",
  "locals",
  "mode",
  "options",
  "parser",
  "returns",
  "throws",
  "tokens",
]);

/**
 * Whole words (`\b` at their start) whose first character `first` accepts, ending where `end`
 * says (the end of the match, or -1): `\b[a-z]\w*(?=\s*:)` and the like.
 */
function wordMatch(
  first: (c: number) => boolean,
  end: (text: string, s: number, runEnd: number) => number,
): Matcher {
  return (text, from) => {
    for (let s = from; s < text.length; s++) {
      const c = text.charCodeAt(s);
      if (!isWord(c)) continue;
      const runEnd = wordsEnd(text, s + 1);
      if (first(c) && !isWord(at(text, s - 1))) {
        const e = end(text, s, runEnd);
        if (e >= 0) return { index: s, length: e - s };
      }
      s = runEnd - 1;
    }
    return null;
  };
}

/** `(?=\s*:)` after the whole word */
const beforeColon = (text: string, _s: number, runEnd: number) =>
  is(text, skipSpace(text, runEnd), ":") ? runEnd : -1;

/** `\b[a-z]\w*(?=\s*:)` */
const ruleDefinition = wordMatch(isLower, beforeColon);

/** `\b[A-Z]\w*(?=\s*:)` */
const tokenDefinition = wordMatch(isUpper, beforeColon);

/** `\b[A-Z][A-Z_]*\b`: a word of capitals and underscores only. */
const constant = wordMatch(isUpper, (text, s, runEnd) => {
  let k = s + 1;
  while (k < runEnd && (isUpper(text.charCodeAt(k)) || text.charCodeAt(k) === 0x5f)) k++;
  return k === runEnd ? k : -1;
});

/** `\.\.|->|[|~]|[*+?]\??` at `i`: the length, or 0. */
function operatorLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  if (c === 0x2e) return is(text, i + 1, ".") ? 2 : 0;
  if (c === 0x2d) return is(text, i + 1, ">") ? 2 : 0;
  if (c === 0x7c || c === 0x7e) return 1;
  if (c === 0x2a || c === 0x2b || c === 0x3f) return is(text, i + 1, "?") ? 2 : 1;
  return 0;
}

const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const length = operatorLength(text, i);
    if (length) return { index: i, length };
  }
  return null;
};

export const antlr4: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  "character-class": {
    match: characterClass,
    greedy: true,
    alias: "regex",
    inside: {
      range: { match: range, alias: "punctuation" },
      escape: { match: escape },
      punctuation: { match: oneOf("[]") },
    },
  },
  action: {
    match: action,
    greedy: true,
    inside: {
      content: { match: actionContent },
      punctuation: { match: oneOf("{}") },
    },
  },
  command: {
    match: command,
    inside: {
      function: { match: commandFunction },
      punctuation: { match: oneOf(",()") },
    },
  },
  annotation: { match: annotation, alias: "keyword" },
  label: { match: label, alias: "punctuation" },
  keyword: { match: keyword },
  definition: [
    { match: ruleDefinition, alias: ["rule", "class-name"] },
    { match: tokenDefinition, alias: ["token", "constant"] },
  ],
  constant: { match: constant },
  operator: { match: operator },
  punctuation: { match: oneOf(";:()=") },
};

export const definition: LanguageDefinition = { prism: "antlr4", grammar: antlr4 };
