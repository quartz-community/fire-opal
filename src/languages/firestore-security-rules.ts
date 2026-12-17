// Firestore security rules as Obsidian has them: prism-firestore-security-rules.js, which extends
// clike (replacing `comment`, `keyword` and `operator`), deletes `class-name` and inserts `path`
// and `method` before `keyword`. No other component modifies it, and it has no hook. Token types
// in Obsidian's order (`scripts/dump-grammar.ts firestore-security-rules 3`): the line comment
// (not greedy, no lookbehind), clike's string, `path`, `method`, the keywords, clike's `boolean`,
// `function` and `number`, the operators, clike's `punctuation`.
import { at, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { literal, oneOf, words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import { clikeMatchers } from "./clike";
import type { LanguageDefinition } from "./definition";

const SLASH = 0x2f;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const DOLLAR = 0x24;
const OPEN_PAREN = 0x28;
const CLOSE_PAREN = 0x29;
const DOT = 0x2e;

// -------------------------------------------------------------------------------------- comment

/**
 * `\/\/.*`: no lookbehind and not greedy (the extension replaces clike's two comments), so a
 * block comment is no comment and `\//` is one. `.` stops at any line terminator.
 */
const comment: Matcher = (text, from) => {
  const i = nextOccurrence(text, "//", from);
  if (i < 0) return null;
  return { index: i, length: nextLineEnd(text, i + 2) - i };
};

// ----------------------------------------------------------------------------------------- path

/** `[\w\xA0-￿]`: a name character of a path (by UTF-16 code unit: no `u` flag). */
function isName(c: number): boolean {
  return c >= 0xa0 || isWord(c);
}

/** `[\w\xA0-￿]+` from `i` (memoized: a long name is scanned once): its end. */
function namesEnd(text: string, i: number): number {
  return memoized(memo(text, "fsr-name"), i, (k) =>
    k < text.length && isName(text.charCodeAt(k)) ? k + 1 : { done: k },
  );
}

/** `[\w\xA0-￿.]+` from `i` (memoized): its end. */
function namesOrDotsEnd(text: string, i: number): number {
  return memoized(memo(text, "fsr-name-dot"), i, (k) => {
    if (k >= text.length) return { done: k };
    const c = text.charCodeAt(k);
    return isName(c) || c === DOT ? k + 1 : { done: k };
  });
}

/**
 * `\{[\w\xA0-￿]+(?:=\*\*)?\}|\$\([\w\xA0-￿.]+\)` at `i`: the end, or -1. A name run
 * gives back nothing that `=`, `}` or `)` could take, and `(?:=\*\*)?` is tried first, then
 * without it (`{a=*}` fails either way: `=` is no `}`).
 */
function variableEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c === OPEN_BRACE) {
    if (!isName(at(text, i + 1))) return -1;
    let k = namesEnd(text, i + 2);
    if (text.startsWith("=**", k)) k += 3;
    return at(text, k) === CLOSE_BRACE ? k + 1 : -1;
  }
  if (c === DOLLAR) {
    if (at(text, i + 1) !== OPEN_PAREN) return -1;
    const c2 = at(text, i + 2);
    if (!(isName(c2) || c2 === DOT)) return -1;
    const k = namesOrDotsEnd(text, i + 3);
    return at(text, k) === CLOSE_PAREN ? k + 1 : -1;
  }
  return -1;
}

/**
 * `\/(?:[\w\xA0-￿]+|\{…\}|\$\(…\))` at `k`: one segment of a path, its end or -1. The three
 * alternatives start with different characters, and nothing follows the path, so the greedy
 * choice is the one taken.
 */
function segmentEnd(text: string, k: number): number {
  if (at(text, k) !== SLASH) return -1;
  const c = at(text, k + 1);
  if (c < 0) return -1;
  if (isName(c)) return namesEnd(text, k + 2);
  return variableEnd(text, k + 1);
}

/** `(?:\/…)+` from a first segment's end `k`: the end of the segments that follow (memoized). */
function segmentsEnd(text: string, k: number): number {
  return memoized(memo(text, "fsr-path"), k, (p) => {
    const e = segmentEnd(text, p);
    return e < 0 ? { done: p } : e;
  });
}

/** `[\s(),]`: what may come before a path. */
function beforePath(c: number): boolean {
  return c === OPEN_PAREN || c === CLOSE_PAREN || c === 0x2c || isSpace(c);
}

/**
 * `(^|[\s(),])(?:\/(?:[\w\xA0-￿]+|\{[\w\xA0-￿]+(?:=\*\*)?\}|\$\([\w\xA0-￿.]+\)))+`
 * (greedy, lookbehind): from one `/` to the next. The lookbehind character must be at `from` or
 * later (`^` is the start of the text). A path needs at least one segment and takes as many as
 * follow (nothing after it could make the regex give one back).
 */
const path: Matcher = (text, from) => {
  for (
    let q = nextOccurrence(text, "/", from === 0 ? 0 : from + 1);
    q >= 0;
    q = nextOccurrence(text, "/", q + 1)
  ) {
    if (q !== 0 && !beforePath(text.charCodeAt(q - 1))) continue;
    const first = segmentEnd(text, q);
    if (first < 0) continue;
    return { index: q, length: segmentsEnd(text, first) - q };
  }
  return null;
};

/** `\{…\}|\$\(…\)` inside a path: the first variable from `from` on. */
const variable: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c !== OPEN_BRACE && c !== DOLLAR) continue;
    const end = variableEnd(text, i);
    if (end >= 0) return { index: i, length: end - i };
  }
  return null;
};

// --------------------------------------------------------------------------------------- method

/** `[a-z]`: no `i` flag. */
function isLower(c: number): boolean {
  return c >= 0x61 && c <= 0x7a;
}

/** `[a-z]+` from `i`: its end. */
function lowersEnd(text: string, i: number): number {
  while (i < text.length && isLower(text.charCodeAt(i))) i++;
  return i;
}

/**
 * The method list after an `allow` at the word start `s`: the match, or null. `\s+` and each
 * `\s*` give back nothing that the next part takes (a space is no letter or comma), and a letter
 * run given back leaves a letter where `\s*[,:;]` is needed. The `(?:…)*` loop could stop early,
 * but where another `\s*,` follows, `(?=\s*[:;])` fails: only the longest list can be followed by
 * `:` or `;`.
 */
function methodsAfterAllow(text: string, s: number): Match | null {
  const k = s + 5;
  if (!isSpace(at(text, k))) return null;
  const q = skipSpace(text, k + 1);
  if (!isLower(at(text, q))) return null;
  let e = lowersEnd(text, q + 1);
  for (;;) {
    const comma = skipSpace(text, e);
    if (at(text, comma) !== 0x2c) break;
    const next = skipSpace(text, comma + 1);
    if (!isLower(at(text, next))) break;
    e = lowersEnd(text, next + 1);
  }
  const after = at(text, skipSpace(text, e));
  return after === 0x3a || after === 0x3b ? { index: q, length: e - q } : null;
}

/**
 * `(\ballow\s+)[a-z]+(?:\s*,\s*[a-z]+)*(?=\s*[:;])` (lookbehind, not greedy): from one `allow` to
 * the next; the lookbehind starts at `allow`, so at `from` or later.
 */
const method: Matcher = (text, from) => {
  for (let s = text.indexOf("allow", from); s >= 0; s = text.indexOf("allow", s + 1)) {
    if (s > 0 && isWord(text.charCodeAt(s - 1))) continue;
    const m = methodsAfterAllow(text, s);
    if (m) return m;
  }
  return null;
};

// ------------------------------------------------------------------------------------- operator

/**
 * `&&|\|\||[<>!=]=?|[-+*\/%]|\b(?:in|is)\b`: a single `&` or `|` is none; `in` and `is` are
 * whole words (`\b` on both sides).
 */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (isWord(c)) {
      const start = i;
      while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
      if (
        i === start + 1 &&
        c === 0x69 &&
        (text.charCodeAt(i) === 0x6e || text.charCodeAt(i) === 0x73) &&
        (start === 0 || !isWord(text.charCodeAt(start - 1)))
      )
        return { index: start, length: 2 };
      continue;
    }
    switch (c) {
      case 0x26: // &
      case 0x7c: // |
        if (at(text, i + 1) === c) return { index: i, length: 2 };
        break;
      case 0x3c: // <
      case 0x3e: // >
      case 0x21: // !
      case 0x3d: // =
        return { index: i, length: at(text, i + 1) === 0x3d ? 2 : 1 };
      case 0x2d: // -
      case 0x2b: // +
      case 0x2a: // *
      case SLASH:
      case 0x25: // %
        return { index: i, length: 1 };
    }
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

const m = clikeMatchers;

export const firestoreSecurityRules: Grammar = {
  comment: { match: comment },
  string: { match: m.string, greedy: true },
  path: {
    match: path,
    greedy: true,
    inside: {
      variable: {
        match: variable,
        inside: {
          operator: { match: literal("=") },
          keyword: { match: literal("**") },
          punctuation: { match: oneOf(".$(){}") },
        },
      },
      punctuation: { match: oneOf("/") },
    },
  },
  method: { match: method, alias: "builtin", inside: { punctuation: { match: oneOf(",") } } },
  keyword: {
    match: words([
      "allow",
      "function",
      "if",
      "match",
      "null",
      "return",
      "rules_version",
      "service",
    ]),
  },
  boolean: { match: m.boolean },
  function: { match: m.function },
  number: { match: m.number },
  operator: { match: operator },
  punctuation: { match: m.punctuation },
};

export const definition: LanguageDefinition = {
  prism: "firestore-security-rules",
  grammar: firestoreSecurityRules,
};
