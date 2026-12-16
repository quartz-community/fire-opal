// jsdoc as Obsidian has it (prism-jsdoc.js over prism-javadoclike.js): the grammar inside a
// JavaScript doc comment. Its type expressions use TypeScript's keywords and JavaScript's
// strings and numbers, so it is built from JavaScript's parts.
import {
  at,
  isBoundary,
  isIdPartLoose,
  isLineStart,
  isSpace,
  isWord,
  lineEnd,
  skipSpace,
} from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { oneOf, search, words } from "../core/match";

function is(text: string, i: number, c: string): boolean {
  return i < text.length && text.charCodeAt(i) === c.charCodeAt(0);
}

/** `\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})+\}` at `i`: a type in braces. The end, or -1. */
function typeEnd(text: string, i: number): number {
  if (!is(text, i, "{")) return -1;
  let k = i + 1;
  const start = k;
  for (;;) {
    const c = at(text, k);
    if (c < 0 || c === 0x7d) break;
    if (c === 0x7b) {
      const end = group(text, k);
      if (end < 0) break;
      k = end;
    } else k++;
  }
  return k > start && is(text, k, "}") ? k + 1 : -1;
}

/** `\{(?:[^{}]|\{[^{}]*\})*\}` at `i`. */
function group(text: string, i: number): number {
  let k = i + 1;
  for (;;) {
    const c = at(text, k);
    if (c < 0) return -1;
    if (c === 0x7d) return k + 1;
    if (c === 0x7b) {
      let m = k + 1;
      while (m < text.length && text.charCodeAt(m) !== 0x7b && text.charCodeAt(m) !== 0x7d) m++;
      if (!is(text, m, "}")) return -1;
      k = m + 1;
    } else k++;
  }
}

/** `@(?:TAGS)\s+(?:\{TYPE\}\s+)?` at `s`: where what follows the tag starts, or -1. */
function afterTag(text: string, s: number, tags: readonly string[]): number[] {
  const out: number[] = [];
  if (!is(text, s, "@")) return out;
  for (const tag of tags) {
    const optionalBang = tag.endsWith("!?");
    const name = optionalBang ? tag.slice(0, -2) : tag;
    if (!text.startsWith(name, s + 1)) continue;
    const ends = [s + 1 + name.length];
    if (optionalBang && is(text, ends[0]!, "!")) ends.unshift(ends[0]! + 1);
    for (const e of ends) {
      if (!isSpace(at(text, e))) continue;
      const k = skipSpace(text, e);
      // the optional type, if it is there and spaces follow it, else none
      const t = typeEnd(text, k);
      if (t >= 0 && isSpace(at(text, t))) out.push(skipSpace(text, t));
      out.push(k);
    }
  }
  return out;
}

/** `(?:(?!\s)[$\w\xA0-\uFFFF.])+` at `i`, longest: the end, or -1. */
function nameEnd(text: string, i: number): number {
  let k = i;
  while (k < text.length) {
    const c = text.charCodeAt(k);
    if ((isIdPartLoose(c) || c === 0x2e) && !isSpace(c)) k++;
    else break;
  }
  return k > i ? k : -1;
}

/** `(?=\s|$)` at `i` (without the m flag: the end of the text). */
function spaceOrEnd(text: string, i: number): boolean {
  return i >= text.length || isSpace(text.charCodeAt(i));
}

const PARAM_TAGS = ["arg", "argument", "param", "property"];

/** A matcher for `(@TAG\s+(?:\{TYPE\}\s+)?)CORE`, where `core(text, at)` ends a match or is -1. */
function tagged(tags: readonly string[], core: (text: string, at: number) => number): Matcher {
  return (text, from) => {
    for (let s = text.indexOf("@", from); s >= 0; s = text.indexOf("@", s + 1)) {
      for (const q of afterTag(text, s, tags)) {
        const end = core(text, q);
        if (end >= 0) return { index: q, length: end - q };
      }
    }
    return null;
  };
}

/** `[A-Z]\w*(?:\.[A-Z]\w*)*` at `i`. */
function classPathEnd(text: string, i: number): number {
  const upper = (k: number) => {
    const c = at(text, k);
    return c >= 0x41 && c <= 0x5a;
  };
  if (!upper(i)) return -1;
  let k = i + 1;
  for (;;) {
    while (k < text.length && isWord(text.charCodeAt(k))) k++;
    if (is(text, k, ".") && upper(k + 1)) k += 2;
    else return k;
  }
}

/**
 * `(?=\s*(?:\*\s*)?(?:@\w|\*\/))` at `i`: what ends an example: the next tag or the comment's end.
 */
function exampleEnds(text: string, i: number): boolean {
  const k = skipSpace(text, i);
  const end = (p: number) =>
    (is(text, p, "@") && isWord(at(text, p + 1))) || text.startsWith("*/", p);
  if (is(text, k, "*") && end(skipSpace(text, k + 1))) return true;
  return end(k);
}

/** `(@example\s+(?!\s))(?:[^@\s]|\s+(?!\s))+?(?=…)`: an example, as short as it can be. */
const example: Matcher = (text, from) => {
  for (let s = text.indexOf("@example", from); s >= 0; s = text.indexOf("@example", s + 1)) {
    if (!isSpace(at(text, s + 8))) continue;
    const q = skipSpace(text, s + 8);
    let k = q;
    while (k < text.length) {
      const c = text.charCodeAt(k);
      if (c === 0x40) break;
      k = isSpace(c) ? skipSpace(text, k) : k + 1;
      if (exampleEnds(text, k)) return { index: q, length: k - q };
    }
  }
  return null;
};

/** `^([\t ]*(?:\*\s*)?)\S.*$` (multiline): an example's line, without its leading `*`. */
const exampleLine: Matcher = (text, from) =>
  search(text, from, (s) => {
    if (!isLineStart(text, s)) return null;
    let k = s;
    while (k < text.length && (text.charCodeAt(k) === 0x20 || text.charCodeAt(k) === 0x09)) k++;
    const lineAt = (p: number): Match | null =>
      p < text.length && !isSpace(text.charCodeAt(p))
        ? { index: p, length: lineEnd(text, p) - p }
        : null;
    if (is(text, k, "*")) {
      const m = lineAt(skipSpace(text, k + 1));
      if (m) return m;
    }
    return lineAt(k);
  });

/** `@[a-z][a-zA-Z-]+\b` at `i`: the end, or -1 (backing off a trailing `-` to reach a `\b`). */
function tagNameEnd(text: string, i: number): number {
  if (!is(text, i, "@")) return -1;
  const c = at(text, i + 1);
  if (c < 0x61 || c > 0x7a) return -1;
  let k = i + 2;
  while (k < text.length) {
    const d = text.charCodeAt(k);
    if ((d >= 0x61 && d <= 0x7a) || (d >= 0x41 && d <= 0x5a) || d === 0x2d) k++;
    else break;
  }
  for (let e = k; e >= i + 3; e--) if (isBoundary(text, e)) return e;
  return -1;
}

/** `(^[\t ]*(?:\/{3}|\*|\/\*\*)\s*|\{)@[a-z][a-zA-Z-]+\b` (multiline) */
export const tagKeyword: Matcher = (text, from) => {
  // the token starts at an `@`: after `{`, or after a marker (and spaces) that starts a line
  // after spaces and tabs. Between the lookbehind's start and the `@` there is no other `@`, so
  // `@`s in order give the lookbehinds in order.
  for (let q = text.indexOf("@", from); q >= 0; q = text.indexOf("@", q + 1)) {
    const end = tagNameEnd(text, q);
    if (end < 0) continue;
    if (q - 1 >= from && text.charCodeAt(q - 1) === 0x7b) return { index: q, length: end - q };
    let p = q - 1;
    while (p >= 0 && isSpace(text.charCodeAt(p))) p--;
    // `\/{3}|\*|\/\*\*` ending at `p`
    for (const markerStart of [p - 2, p]) {
      if (markerStart < 0) continue;
      const m = text.slice(markerStart, p + 1);
      if (m !== "///" && m !== "*" && m !== "/**") continue;
      let l = markerStart;
      while (l > 0 && (text.charCodeAt(l - 1) === 0x20 || text.charCodeAt(l - 1) === 0x09)) l--;
      if (l >= from && isLineStart(text, l)) return { index: q, length: end - q };
    }
  }
  return null;
};

/** `(?=\s*(?:[…]|$))` where the class can also take a space of U+00A0 or above. */
function followedBy(text: string, i: number, ok: (c: number) => boolean): boolean {
  const end = skipSpace(text, i);
  if (end >= text.length || ok(text.charCodeAt(end))) return true;
  for (let k = i; k < end; k++)
    if (text.charCodeAt(k) >= 0xa0 && ok(text.charCodeAt(k))) return true;
  return false;
}

/** `\bWORD\b(?=LOOKAHEAD)` for each word, in order. */
function wordsFollowedBy(
  list: readonly string[],
  follows: (text: string, i: number) => boolean,
): Matcher {
  const byFirst: string[][] = [];
  for (const w of list) (byFirst[w.charCodeAt(0)] ??= []).push(w);
  return (text, from) => {
    for (let s = from; s < text.length; s++) {
      const c = text.charCodeAt(s);
      const candidates = c < 128 ? byFirst[c] : undefined;
      if (candidates && isBoundary(text, s)) {
        for (const w of candidates) {
          const e = s + w.length;
          if (text.startsWith(w, s) && isBoundary(text, e) && follows(text, e))
            return { index: s, length: w.length };
        }
      }
      // no word starts inside a word (`\b`)
      if (isWord(c)) while (s + 1 < text.length && isWord(text.charCodeAt(s + 1))) s++;
    }
    return null;
  };
}

/** `=>|\.\.\.|[&|?:*]` */
const typeOperator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    if (text.startsWith("=>", i)) return { index: i, length: 2 };
    if (text.startsWith("...", i)) return { index: i, length: 3 };
    if ("&|?:*".includes(text[i]!)) return { index: i, length: 1 };
  }
  return null;
};

/** TypeScript's own keyword patterns (prism-typescript.js); jsdoc's type expressions use them. */
export const TS_KEYWORDS: Pattern[] = [
  { match: words(["abstract", "declare", "is", "keyof", "readonly", "require"]) },
  {
    match: wordsFollowedBy(
      ["asserts", "infer", "interface", "module", "namespace", "type"],
      (text, e) =>
        followedBy(
          text,
          e,
          (c) =>
            c === 0x7b ||
            c === 0x5f ||
            c === 0x24 ||
            c >= 0xa0 ||
            (c >= 0x61 && c <= 0x7a) ||
            (c >= 0x41 && c <= 0x5a),
        ),
    ),
  },
  {
    match: wordsFollowedBy(["type"], (text, e) => {
      const k = skipSpace(text, e);
      return k >= text.length || is(text, k, "{") || is(text, k, "*");
    }),
  },
];

export interface JavaScriptParts {
  string: Pattern;
  number: Pattern;
  catchAfterBrace: Pattern;
  keyword: Pattern;
  boolean: Pattern;
}

export function createJsdoc(javascript: Grammar, js: JavaScriptParts): Grammar {
  const dot: Grammar = { punctuation: { match: oneOf(".") } };
  return {
    parameter: {
      match: tagged(PARAM_TAGS, (text, q) => {
        const e = nameEnd(text, q);
        return e >= 0 && spaceOrEnd(text, e) ? e : -1;
      }),
      inside: dot,
    },
    "optional-parameter": {
      match: tagged(PARAM_TAGS, (text, q) => {
        if (!is(text, q, "[")) return -1;
        const n = nameEnd(text, q + 1);
        if (n < 0) return -1;
        let k = n;
        if (is(text, k, "=")) {
          let m = k + 1;
          while (m < text.length && text.charCodeAt(m) !== 0x5b && text.charCodeAt(m) !== 0x5d) m++;
          if (m > k + 1 && is(text, m, "]")) k = m;
        }
        return is(text, k, "]") && spaceOrEnd(text, k + 1) ? k + 1 : -1;
      }),
      inside: {
        // `(^\[)[$\w\xA0-\uFFFF\.]+`
        parameter: {
          match: (text, from) => {
            if (from !== 0 || !is(text, 0, "[")) return null;
            let k = 1;
            while (k < text.length && (isIdPartLoose(text.charCodeAt(k)) || is(text, k, "."))) k++;
            return k > 1 ? { index: 1, length: k - 1 } : null;
          },
          inside: dot,
        },
        // `(=)[\s\S]*(?=\]$)`
        code: {
          match: (text, from) => {
            const eq = text.indexOf("=", from);
            if (eq < 0 || !text.endsWith("]")) return null;
            return { index: eq + 1, length: text.length - 1 - (eq + 1) };
          },
          alias: "language-javascript",
          inside: javascript,
        },
        punctuation: { match: oneOf("=[]") },
      },
    },
    "class-name": [
      {
        match: tagged(
          [
            "augments",
            "class",
            "extends",
            "interface",
            "memberof!?",
            "template",
            "this",
            "typedef",
          ],
          classPathEnd,
        ),
        inside: dot,
      },
      {
        // `(@[a-z]+\s+)\{TYPE\}`
        match: (text, from) => {
          for (let s = text.indexOf("@", from); s >= 0; s = text.indexOf("@", s + 1)) {
            let k = s + 1;
            while (k < text.length && text.charCodeAt(k) >= 0x61 && text.charCodeAt(k) <= 0x7a) k++;
            if (k === s + 1 || !isSpace(at(text, k))) continue;
            const q = skipSpace(text, k);
            const end = typeEnd(text, q);
            if (end >= 0) return { index: q, length: end - q };
          }
          return null;
        },
        inside: {
          string: js.string,
          number: js.number,
          boolean: js.boolean,
          keyword: [js.catchAfterBrace, js.keyword, ...TS_KEYWORDS],
          operator: { match: typeOperator },
          punctuation: { match: oneOf(".,;=<>{}()[]") },
        },
      },
    ],
    example: {
      match: example,
      inside: { code: { match: exampleLine, alias: "language-javascript", inside: javascript } },
    },
    keyword: { match: tagKeyword },
    punctuation: { match: oneOf("{}") },
  };
}
