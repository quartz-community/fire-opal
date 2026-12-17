// Turtle (and TriG) as Obsidian has it: prism-turtle.js. Token types in Obsidian's order.
// SPARQL extends this grammar (prism-sparql.js): the matchers are exported for it.
import { at, isDigit, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const isLetter = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

/** The earliest of `needles` at or after `from` (by lookup), or -1. */
function nextOf(text: string, needles: readonly string[], from: number): number {
  let best = -1;
  for (const n of needles) {
    const i = nextOccurrence(text, n, from);
    if (i >= 0 && (best < 0 || i < best)) best = i;
  }
  return best;
}

/**
 * A greedy matcher that remembers its last answer: the leftmost match from `from` is also the
 * leftmost from any later start up to its index. Prism's rematch cascades search again and again
 * from starts in between (each search is cheap, but there are as many as Prism makes).
 */
export function lastAnswer(m: Matcher): Matcher {
  let lastText: string | undefined;
  let lastFrom = 0;
  let last: Match | null = null;
  return (text, from) => {
    if (text === lastText && from >= lastFrom && (last === null || from <= last.index)) return last;
    lastText = text;
    lastFrom = from;
    return (last = m(text, from));
  };
}

/** `#.*` */
export const comment: Matcher = (text, from) => {
  const s = nextOccurrence(text, "#", from);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 1) - s };
};

/** One step of the loop of `Q{3}(?:(?:QQ?)?(?:[^Q\\]|\\.))*Q{3}` from `k`: the next position, or -1 - end. */
function tripleStep(text: string, k: number, q: number): number {
  let p = k;
  while (p < k + 3 && at(text, p) === q) p++;
  if (p === k + 3) return -1 - p;
  if (p >= text.length) return 0;
  if (text.charCodeAt(p) === 0x5c) {
    const n = at(text, p + 1);
    return n < 0 || isLineTerminator(n) ? 0 : p + 2;
  }
  return p + 1;
}

/**
 * The body and close of `Q{3}(?:(?:QQ?)?(?:[^Q\\]|\\.))*Q{3}` from `i` (after the opening
 * quotes): the end, or -1. Each loop step takes at most two quotes and then a character that is
 * no quote, so the loop stops only at three quotes (the close: giving steps back leaves no three
 * quotes) or where nothing fits (no match). The end from a position doesn't depend on where the
 * scan started: a long scan remembers it for every position it passed (all of them, as the next
 * opener's scan joins this one within a step or two, `\"""` repeated), and every scan in a long
 * text looks its positions up.
 */
function tripleBodyEnd(text: string, i: number, q: number): number {
  const m = memo(text, q === 0x22 ? "turtle-triple-dq" : "turtle-triple-sq")();
  let k = i;
  let steps = 0;
  let result: number;
  for (;;) {
    if (m && m.size > 0) {
      const known = m.get(k);
      if (known !== undefined) {
        result = known;
        break;
      }
    }
    const next = tripleStep(text, k, q);
    steps++;
    if (next <= 0) {
      result = next === 0 ? -1 : -1 - next;
      break;
    }
    k = next;
  }
  if (m && steps > 64) {
    for (let p = i; p > 0 && p !== k; p = tripleStep(text, p, q)) m.set(p, result);
    m.set(k, result);
  }
  return result;
}

/** `"""(?:(?:""?)?(?:[^"\\]|\\.))*"""|'''(?:(?:''?)?(?:[^'\\]|\\.))*'''` */
export const multilineString: Matcher = (text, from) => {
  for (
    let s = nextOf(text, ['"""', "'''"], from);
    s >= 0;
    s = nextOf(text, ['"""', "'''"], s + 1)
  ) {
    const end = tripleBodyEnd(text, s + 3, text.charCodeAt(s));
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/** The body and close of `Q(?:[^\\Q\r\n]|\\.)*Q` from `i` (after the quote): the end, or -1. */
function stringBodyEnd(text: string, i: number, q: number): number {
  return memoized(memo(text, q === 0x22 ? "turtle-string-dq" : "turtle-string-sq"), i, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === q) return { done: k + 1 };
    if (c === 0x0a || c === 0x0d) return { done: -1 };
    if (c === 0x5c) {
      const n = at(text, k + 1);
      return n < 0 || isLineTerminator(n) ? { done: -1 } : k + 2;
    }
    return k + 1;
  });
}

/** `"(?:[^\\"\r\n]|\\.)*"|'(?:[^\\'\r\n]|\\.)*'` */
export const string: Matcher = (text, from) => {
  for (let s = nextOf(text, ['"', "'"], from); s >= 0; s = nextOf(text, ['"', "'"], s + 1)) {
    const end = stringBodyEnd(text, s + 1, text.charCodeAt(s));
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/** `[^\x00-\x20<>"{}|^`\\]` */
function isUrlChar(c: number): boolean {
  return (
    c > 0x20 &&
    c !== 0x3c &&
    c !== 0x3e &&
    c !== 0x22 &&
    c !== 0x7b &&
    c !== 0x7d &&
    c !== 0x7c &&
    c !== 0x5e &&
    c !== 0x60 &&
    c !== 0x5c
  );
}

/** Whether `n` hex digits follow at `i`. */
function hexRun(text: string, i: number, n: number): boolean {
  for (let k = 0; k < n; k++) if (!isHex(at(text, i + k))) return false;
  return true;
}

/** `<(?:[^\x00-\x20<>"{}|^`\\]|\\(?:u[\da-fA-F]{4}|U[\da-fA-F]{8}))*>` */
export const url: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "<", from); s >= 0; s = nextOccurrence(text, "<", s + 1)) {
    let k = s + 1;
    for (;;) {
      const c = at(text, k);
      if (c === 0x5c) {
        const n = at(text, k + 1);
        if (n === 0x75 && hexRun(text, k + 2, 4)) k += 6;
        else if (n === 0x55 && hexRun(text, k + 2, 8)) k += 10;
        else break;
      } else if (c >= 0 && isUrlChar(c)) k++;
      else break;
    }
    if (at(text, k) === 0x3e) return { index: s, length: k + 1 - s };
  }
  return null;
};

/** `[\xC0-�]` with the `i` flag (without `u`): µ (U+00B5) folds to U+039C, inside it. */
const isHigh = (c: number) => (c >= 0xc0 && c <= 0xfffd) || c === 0xb5;

/** `[-.\w\xB7\xC0-�]` (i flag): a character of a prefix name. */
const isPrefixChar = (c: number) =>
  c === 0x2d || c === 0x2e || c === 0xb7 || isWord(c) || isHigh(c);

/** `[-.:\w\xC0-�]` (i flag): a character of a local name. */
const isLocalChar = (c: number) => c === 0x2d || c === 0x2e || c === 0x3a || isWord(c) || isHigh(c);

/**
 * The end of `(?:(?![-.])(?:[-.:\w\xC0-�]|%[\da-f]{2}|\\.)+)?` (i flag) at `i`: the loop
 * takes all it can (nothing follows it to give back for).
 */
function localNameEnd(text: string, i: number): number {
  const first = at(text, i);
  if (first === 0x2d || first === 0x2e) return i;
  let k = i;
  for (;;) {
    const c = at(text, k);
    if (c < 0) break;
    if (isLocalChar(c)) k++;
    else if (c === 0x25 && isHex(at(text, k + 1)) && isHex(at(text, k + 2))) k += 3;
    else if (c === 0x5c && k + 1 < text.length && !isLineTerminator(text.charCodeAt(k + 1))) k += 2;
    else break;
  }
  return k;
}

/**
 * `(?:(?![-.\d\xB7])[-.\w\xB7\xC0-�]+)?:(?:(?![-.])(?:[-.:\w\xC0-�]|%[\da-f]{2}|\\.)+)?`
 * (i flag). The prefix's characters don't include `:`, so it matches only as the whole run of
 * them before a colon: the leftmost match starts at the first allowed start in that run (or at
 * the colon), at `from` or later.
 */
export const prefixedName: Matcher = (text, from) => {
  const c = nextOccurrence(text, ":", from);
  if (c < 0) return null;
  let run = c;
  while (run > from && isPrefixChar(text.charCodeAt(run - 1))) run--;
  let s = run;
  for (; s < c; s++) {
    const d = text.charCodeAt(s);
    if (d !== 0x2d && d !== 0x2e && d !== 0xb7 && !isDigit(d)) break;
  }
  return { index: s, length: localNameEnd(text, c + 1) - s };
};

/** `([^:]*:)[\s\S]+`, lookbehind: everything after the first colon (from `from`). */
const localName: Matcher = (text, from) => {
  for (let c = text.indexOf(":", from); c >= 0; c = text.indexOf(":", c + 1)) {
    if (c + 1 < text.length) return { index: c + 1, length: text.length - c - 1 };
  }
  return null;
};

/** `[\s\S]+` */
const all: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

/** `[+-]?\b\d+(?:\.\d*)?(?:e[+-]?\d+)?` (i flag) */
export const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    let d: number;
    if ((c === 0x2b || c === 0x2d) && isDigit(at(text, s + 1))) d = s + 1;
    else if (isDigit(c) && !isWord(at(text, s - 1))) d = s;
    else continue;
    let e = d + 1;
    while (isDigit(at(text, e))) e++;
    if (at(text, e) === 0x2e) {
      e++;
      while (isDigit(at(text, e))) e++;
    }
    const x = at(text, e);
    if (x === 0x65 || x === 0x45) {
      let k = e + 1;
      const sign = at(text, k);
      if (sign === 0x2b || sign === 0x2d) k++;
      if (isDigit(at(text, k))) {
        while (isDigit(at(text, k))) k++;
        e = k;
      }
    }
    return { index: s, length: e - s };
  }
  return null;
};

/** `[{}.,;()[\]]|\^\^` */
export const punctuation: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (
      c === 0x7b ||
      c === 0x7d ||
      c === 0x2e ||
      c === 0x2c ||
      c === 0x3b ||
      c === 0x28 ||
      c === 0x29 ||
      c === 0x5b ||
      c === 0x5d
    )
      return { index: s, length: 1 };
    if (c === 0x5e && at(text, s + 1) === 0x5e) return { index: s, length: 2 };
  }
  return null;
};

/** `(?:\ba|@prefix|@base)\b|=` */
export const keyword: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x3d) return { index: s, length: 1 };
    if (c === 0x61) {
      if (!isWord(at(text, s - 1)) && !isWord(at(text, s + 1))) return { index: s, length: 1 };
    } else if (c === 0x40) {
      if (text.startsWith("@prefix", s) && !isWord(at(text, s + 7))) return { index: s, length: 7 };
      if (text.startsWith("@base", s) && !isWord(at(text, s + 5))) return { index: s, length: 5 };
    }
  }
  return null;
};

/** An ASCII letter in lower case. */
const lower = (c: number) => (c >= 0x41 && c <= 0x5a ? c + 0x20 : c);

/** `\b(?:a|b|…)\b` with the `i` flag (without `u`: only ASCII letters fold onto each other). */
export function wordsI(list: readonly string[]): Matcher {
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      if (!isWord(text.charCodeAt(i))) continue;
      if (!isWord(at(text, i - 1))) {
        for (const w of list) {
          if (i + w.length > n || isWord(at(text, i + w.length))) continue;
          let k = 0;
          while (k < w.length && lower(text.charCodeAt(i + k)) === w.charCodeAt(k)) k++;
          if (k === w.length) return { index: i, length: w.length };
        }
      }
      while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
    }
    return null;
  };
}

/** `@[a-z]+(?:-[a-z\d]+)*` (i flag) */
export const tag: Matcher = (text, from) => {
  for (let s = text.indexOf("@", from); s >= 0; s = text.indexOf("@", s + 1)) {
    if (!isLetter(at(text, s + 1))) continue;
    let e = s + 2;
    while (isLetter(at(text, e))) e++;
    while (at(text, e) === 0x2d) {
      let k = e + 1;
      while (isLetter(at(text, k)) || isDigit(at(text, k))) k++;
      if (k === e + 1) break;
      e = k;
    }
    return { index: s, length: e - s };
  }
  return null;
};

export const turtle: Grammar = {
  comment: { match: lastAnswer(comment), greedy: true },
  "multiline-string": {
    match: lastAnswer(multilineString),
    greedy: true,
    alias: "string",
    inside: { comment: { match: comment } },
  },
  string: { match: lastAnswer(string), greedy: true },
  url: { match: lastAnswer(url), greedy: true, inside: { punctuation: { match: oneOf("<>") } } },
  function: {
    match: prefixedName,
    inside: {
      "local-name": { match: localName },
      prefix: { match: all, inside: { punctuation: { match: oneOf(":") } } },
    },
  },
  number: { match: number },
  punctuation: { match: punctuation },
  boolean: { match: words(["false", "true"]) },
  keyword: [{ match: keyword }, { match: wordsI(["base", "graph", "prefix"]) }],
  tag: { match: tag, inside: { punctuation: { match: oneOf("@") } } },
};

export const definition: LanguageDefinition = { prism: "turtle", grammar: turtle };
