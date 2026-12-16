// JavaScript as Obsidian has it: prism-javascript.js, changed by prism-js-extras.js (method,
// imports, known-class-name, …), prism-jsdoc.js (doc-comment) and prism-js-templates.js (tagged
// template strings, highlighted by an after-tokenize hook). Token types in Obsidian's order.
import {
  at,
  isBoundary,
  isDigit,
  isIdPart,
  isIdPartLoose,
  isIdStart,
  isLineStart,
  isLineTerminator,
  isSpace,
  isWord,
  lineEnd,
  skipSpace,
  wordAt,
} from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { afterStartOrAt, literal, oneOf, search, words } from "../core/match";
import { createJsdoc } from "./jsdoc";
import { memo, memoized, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";

const BACKTICK = 0x60;
const BACKSLASH = 0x5c;

/** Whether `text[i]` is `c` (a one-character string). */
function is(text: string, i: number, c: string): boolean {
  return i < text.length && text.charCodeAt(i) === c.charCodeAt(0);
}

// ---------------------------------------------------------------------------------- shared parts

/**
 * `#?(?!\s)[_$a-zA-Z\xA0-\uFFFF](?:(?!\s)[$\w\xA0-\uFFFF])*` at `i` (without the `#?` unless
 * `hash`): the end, or -1. Greedy, and nothing after it can make a shorter one match (the next
 * character would be part of the name), so the longest is the only one.
 */
export function identEnd(text: string, i: number, hash = false): number {
  if (hash && is(text, i, "#")) {
    const end = identEnd(text, i + 1);
    if (end >= 0) return end;
  }
  if (i >= text.length || !isIdStart(text.charCodeAt(i))) return -1;
  let k = i + 1;
  while (k < text.length && isIdPart(text.charCodeAt(k))) k++;
  return k;
}

/** `[^$\w\xA0-\uFFFF]` */
const notIdLoose = (c: number) => !isIdPartLoose(c);

/**
 * `\$\{(?:[^{}]|\{(?:[^{}]|\{[^}]*\})*\})+\}` at `i`: an interpolation with up to two levels of
 * braces inside. The end, or -1.
 */
export function interpolationEnd(text: string, i: number): number {
  if (!(is(text, i, "$") && is(text, i + 1, "{"))) return -1;
  let k = i + 2;
  const start = k;
  for (;;) {
    const c = at(text, k);
    if (c < 0 || c === 0x7d) break;
    if (c === 0x7b) {
      const end = braceGroup2(text, k);
      if (end < 0) break;
      k = end;
    } else k++;
  }
  return k > start && is(text, k, "}") ? k + 1 : -1;
}

/** `\{(?:[^{}]|\{[^}]*\})*\}` at `i`. */
function braceGroup2(text: string, i: number): number {
  let k = i + 1;
  for (;;) {
    const c = at(text, k);
    if (c < 0) return -1;
    if (c === 0x7d) return k + 1;
    if (c === 0x7b) {
      const close = text.indexOf("}", k + 1);
      if (close < 0) return -1;
      k = close + 1;
    } else k++;
  }
}

/**
 * `` `(?:\\[\s\S]|\$\{…\}|(?!\$\{)[^\\`])*` `` at `i`: a template string. The end, or -1.
 */
export function templateEnd(text: string, i: number): number {
  if (at(text, i) !== BACKTICK) return -1;
  // where the body from a position ends doesn't depend on where the template started: without a
  // closing backtick, every backtick would scan the rest of the text
  return memoized(memo(text, "template"), i + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === BACKSLASH) return k + 1 < text.length ? k + 2 : { done: -1 };
    if (c === BACKTICK) return { done: k + 1 };
    if (c === 0x24 && is(text, k + 1, "{")) {
      const end = interpolationEnd(text, k);
      return end < 0 ? { done: -1 } : end;
    }
    return k + 1;
  });
}

/**
 * `(["'])(?:\\(?:\r\n|[\s\S])|(?!\1)[^\\\r\n])*\1` at `i`: a quoted string. The end, or -1.
 */
export function quotedEnd(text: string, i: number): number {
  const q = at(text, i);
  if (q !== 0x22 && q !== 0x27) return -1;
  // where the body from a position ends doesn't depend on where the string started: with every
  // later quote escaped, each quote would scan to the end of the line
  return memoized(memo(text, q === 0x22 ? "string-dq" : "string-sq"), i + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === BACKSLASH) {
      if (k + 1 >= text.length) return { done: -1 };
      return k + (text.startsWith("\r\n", k + 1) ? 3 : 2);
    }
    if (c === q) return { done: k + 1 };
    return c === 0x0a || c === 0x0d ? { done: -1 } : k + 1;
  });
}

/**
 * `(?!\s)(?:[^()\s]|\s+(?![\s)])|\([^()]*\))+` at `i`: a parameter list's inside, longest. The end,
 * or -1. Every pattern that uses it needs `\s*\)` right after, which only the longest can have.
 */
export function paramsEnd(text: string, i: number): number {
  if (i >= text.length || isSpace(text.charCodeAt(i))) return -1;
  let k = i;
  while (k < text.length) {
    const c = text.charCodeAt(k);
    if (isSpace(c)) {
      const r = skipSpace(text, k);
      if (r < text.length && text.charCodeAt(r) === 0x29) break;
      k = r;
    } else if (c === 0x28) {
      let m = k + 1;
      while (m < text.length && text.charCodeAt(m) !== 0x28 && text.charCodeAt(m) !== 0x29) m++;
      if (!is(text, m, ")")) break;
      k = m + 1;
    } else if (c === 0x29) break;
    else k++;
  }
  return k > i ? k : -1;
}

/** `\((?:[^()]|\([^()]*\))*\)` at `i`. */
function parensEnd(text: string, i: number): number {
  if (!is(text, i, "(")) return -1;
  let k = i + 1;
  for (;;) {
    const c = at(text, k);
    if (c < 0) return -1;
    if (c === 0x29) return k + 1;
    if (c === 0x28) {
      let m = k + 1;
      while (m < text.length && text.charCodeAt(m) !== 0x28 && text.charCodeAt(m) !== 0x29) m++;
      if (!is(text, m, ")")) return -1;
      k = m + 1;
    } else k++;
  }
}

/** `\s*=>` at `i`. */
function arrowAfter(text: string, i: number): boolean {
  return text.startsWith("=>", skipSpace(text, i));
}

/**
 * `(?=\s*[=:]\s*(?:async\s*)?(?:\bfunction\b|(?:\((?:[^()]|\([^()]*\))*\)|IDENT)\s*=>))` at `i`:
 * what follows a name bound to a function.
 */
function functionValueAfter(text: string, i: number): boolean {
  let k = skipSpace(text, i);
  const c = at(text, k);
  if (c !== 0x3d && c !== 0x3a) return false;
  k = skipSpace(text, k + 1);
  const value = (v: number) => {
    if (text.startsWith("function", v) && isBoundary(text, v) && isBoundary(text, v + 8))
      return true;
    const p = parensEnd(text, v);
    if (p >= 0 && arrowAfter(text, p)) return true;
    const e = identEnd(text, v);
    return e >= 0 && arrowAfter(text, e);
  };
  if (text.startsWith("async", k) && value(skipSpace(text, k + 5))) return true;
  return value(k);
}

/**
 * The lookbehind `((?:^|[,{])[ \t]*)` (multiline): a match can start at a line start or at a
 * `,` / `{`, then spaces and tabs. Calls `core` at the position after them; leftmost first.
 */
/**
 * Whether `q` is preceded by `(?:^|[,{])[ \t]*` (m flag) starting at `from` or later.
 */
function afterLineStartOrSeparatorAt(text: string, q: number, from: number): boolean {
  let r = q;
  while (r > 0 && (text.charCodeAt(r - 1) === 0x20 || text.charCodeAt(r - 1) === 0x09)) r--;
  return (
    (r >= from && isLineStart(text, r)) ||
    (r - 1 >= from && (text.charCodeAt(r - 1) === 0x2c || text.charCodeAt(r - 1) === 0x7b))
  );
}

/**
 * `((?:^|[,{])[ \t]*)IDENT(?=\s*:)` (m flag): a name before a colon, at a line start or after
 * `,` or `{`. At each colon: the name before it (and spaces) has to start where the lookbehind
 * ends, so only its first character can start the match. Only spaces lie between a name and its
 * colon, so colons in order give the matches in order.
 */
const literalProperty: Matcher = (text, from) => {
  for (let c = text.indexOf(":", from); c >= 0; c = text.indexOf(":", c + 1)) {
    let p = c - 1;
    while (p >= from && isSpace(text.charCodeAt(p))) p--;
    if (p < from || !isIdPart(text.charCodeAt(p))) continue;
    let r = p;
    while (r > 0 && isIdPart(text.charCodeAt(r - 1))) r--;
    if (r < from || !isIdStart(text.charCodeAt(r))) continue;
    if (afterLineStartOrSeparatorAt(text, r, from)) return { index: r, length: p + 1 - r };
  }
  return null;
};

/** A matcher from a function that returns the end of a match starting at `i`, or -1. */
function anywhere(core: (text: string, i: number) => number): Matcher {
  // the template starts at a backtick
  return (text, from) => {
    for (let i = text.indexOf("`", from); i >= 0; i = text.indexOf("`", i + 1)) {
      const end = core(text, i);
      if (end >= 0) return { index: i, length: end - i };
    }
    return null;
  };
}

/**
 * A name anywhere, then `follows(text, end)`: `#?IDENT(?=…)` without a lookbehind. Every start
 * inside one name has the same end, so after one fails the rest of the name is skipped.
 */
function nameThen(follows: (text: string, end: number) => boolean): Matcher {
  return (text, from) => {
    for (let i = from; i < text.length;) {
      const c = text.charCodeAt(i);
      if (c !== 0x23 && !isIdStart(c)) {
        i++;
        continue;
      }
      const e = identEnd(text, i, true);
      if (e < 0) {
        i++;
        continue;
      }
      if (follows(text, e)) return { index: i, length: e - i };
      i = e;
    }
    return null;
  };
}

/** `^…` without the m flag: a match only at the very start (with `from` 0). */
function atStart(core: (text: string, i: number) => number): Matcher {
  return (text, from) => {
    if (from !== 0) return null;
    const end = core(text, 0);
    return end >= 0 ? { index: 0, length: end } : null;
  };
}

/** `[\s\S]+`: the whole rest. */
const everything: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

// ------------------------------------------------------------------------------------- comments

/** `(^|[^\\])\/\*\*[^/][\s\S]*?(?:\*\/|$)` */
const docComment: Matcher = (text, from) => {
  // the core can only start at `/**`: from one to the next by lookup
  for (
    let q = nextOccurrence(text, "/**", from === 0 ? 0 : from + 1);
    q >= 0;
    q = nextOccurrence(text, "/**", q + 1)
  ) {
    if (q > 0 && text.charCodeAt(q - 1) === BACKSLASH) continue;
    if (q + 3 >= text.length || text.charCodeAt(q + 3) === 0x2f) continue;
    const close = nextBlockClose(text, q + 4);
    return { index: q, length: (close < 0 ? text.length : close + 2) - q };
  }
  return null;
};

/** `(^|[^\\])\/\*[\s\S]*?(?:\*\/|$)` */
const blockComment = afterStartOrAt(
  "/",
  (c) => c !== BACKSLASH,
  (text, q) => {
    if (!is(text, q + 1, "*")) return -1;
    const close = nextBlockClose(text, q + 2);
    return close < 0 ? text.length : close + 2;
  },
);

/** `(^|[^\\:])\/\/.*` */
const lineComment = afterStartOrAt(
  "/",
  (c) => c !== BACKSLASH && c !== 0x3a,
  (text, q) => (is(text, q + 1, "/") ? nextLineEnd(text, q + 2) : -1),
);

/** `^#!.*` */
const hashbang = atStart((text) => (text.startsWith("#!") ? lineEnd(text, 2) : -1));

// ------------------------------------------------------------------------------ template strings

/**
 * A tagged template: `((?:TAG)\s*)` + template string, where `tag(text, s)` ends a tag at `s`.
 * `first` lists the characters a tag can start with.
 */
function taggedTemplate(first: string, tag: (text: string, s: number) => number): Matcher {
  const starts = new Uint8Array(128);
  for (const c of first) starts[c.charCodeAt(0)] = 1;
  return (text, from) => {
    // the template's backtick comes after the tag
    const last = text.lastIndexOf("`");
    if (last < from) return null;
    for (let s = from; s < last; s++) {
      const c = text.charCodeAt(s);
      if (c >= 128 || !starts[c]) continue;
      const t = tag(text, s);
      if (t < 0) continue;
      const q = skipSpace(text, t);
      const end = templateEnd(text, q);
      if (end >= 0) return { index: q, length: end - q };
    }
    return null;
  };
}

/** `\([^)]*\)` at `i`. */
function callEnd(text: string, i: number): number {
  if (!is(text, i, "(")) return -1;
  const close = text.indexOf(")", i + 1);
  return close < 0 ? -1 : close + 1;
}

/** `\w+` at `i`. */
function wordEnd(text: string, i: number): number {
  let k = i;
  while (k < text.length && isWord(text.charCodeAt(k))) k++;
  return k > i ? k : -1;
}

/**
 * `\b(?:styled(?:\([^)]*\))?(?:\s*\.\s*\w+(?:\([^)]*\))*)*|css(?:\s*\.\s*(?:global|resolve))?|
 * createGlobalStyle|keyframes)`
 */
function cssTag(text: string, s: number): number {
  if (!isBoundary(text, s)) return -1;
  if (text.startsWith("styled", s)) {
    let k = s + 6;
    const call = callEnd(text, k);
    if (call >= 0) k = call;
    for (;;) {
      const dot = skipSpace(text, k);
      if (!is(text, dot, ".")) break;
      const w = wordEnd(text, skipSpace(text, dot + 1));
      if (w < 0) break;
      k = w;
      for (let c = callEnd(text, k); c >= 0; c = callEnd(text, k)) k = c;
    }
    return k;
  }
  if (text.startsWith("css", s)) {
    const dot = skipSpace(text, s + 3);
    if (is(text, dot, ".")) {
      const name = skipSpace(text, dot + 1);
      if (text.startsWith("global", name)) return name + 6;
      if (text.startsWith("resolve", name)) return name + 7;
    }
    return s + 3;
  }
  if (text.startsWith("createGlobalStyle", s)) return s + 17;
  if (text.startsWith("keyframes", s)) return s + 9;
  return -1;
}

/** `\bhtml|\.\s*(?:inner|outer)HTML\s*\+?=` */
function htmlTag(text: string, s: number): number {
  if (text.startsWith("html", s) && isBoundary(text, s)) return s + 4;
  if (is(text, s, ".")) {
    const k = skipSpace(text, s + 1);
    if (text.startsWith("innerHTML", k) || text.startsWith("outerHTML", k)) {
      let e = skipSpace(text, k + 9);
      if (is(text, e, "+")) e++;
      if (is(text, e, "=")) return e + 1;
    }
  }
  return -1;
}

const wordTag = (word: string) => (text: string, s: number) =>
  text.startsWith(word, s) && isBoundary(text, s) ? s + word.length : -1;

/** `\b(?:gql|graphql(?:\s*\.\s*experimental)?)` */
function graphqlTag(text: string, s: number): number {
  if (!isBoundary(text, s)) return -1;
  if (text.startsWith("gql", s)) return s + 3;
  if (text.startsWith("graphql", s)) {
    const dot = skipSpace(text, s + 7);
    if (is(text, dot, ".")) {
      const name = skipSpace(text, dot + 1);
      if (text.startsWith("experimental", name)) return name + 12;
    }
    return s + 7;
  }
  return -1;
}

/** `^`|`$`: a template's opening or closing backtick. */
const templatePunctuation: Matcher = (text, from) => {
  if (from === 0 && at(text, 0) === BACKTICK) return { index: 0, length: 1 };
  const last = text.length - 1;
  return last >= from && at(text, last) === BACKTICK ? { index: last, length: 1 } : null;
};

function embedded(language: string): Grammar {
  return {
    "template-punctuation": { match: templatePunctuation, alias: "string" },
    "embedded-code": { match: everything, alias: language },
  };
}

/**
 * `((?:^|[^\\])(?:\\{2})*)\$\{…\}`: an interpolation that isn't escaped. The lookbehind starts at
 * the text's start or at a character that isn't a backslash, and is followed by an even number of
 * backslashes (pairs: an odd run escapes the `$`).
 */
const interpolation: Matcher = (text, from) => {
  for (let q = text.indexOf("${", from); q >= 0; q = text.indexOf("${", q + 1)) {
    let b = q;
    while (b > 0 && text.charCodeAt(b - 1) === BACKSLASH) b--;
    if ((q - b) % 2 !== 0) continue;
    // the match starts at the character before the backslashes (or the text's start)
    if (b === 0 ? from !== 0 : b - 1 < from) continue;
    const end = interpolationEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

// ------------------------------------------------------------------------------------- strings

/** `((?:^|[,{])[ \t]*)(["'])(…)*\2(?=\s*:)` (multiline) */
const stringProperty: Matcher = (text, from) => {
  // the token starts at a quote, after `[ \t]*` that starts a line or follows `,` or `{` (the
  // lookbehind has to start at `from` or later); quotes in ascending order give the lookbehinds
  // in ascending order too
  let dq = text.indexOf('"', from);
  let sq = text.indexOf("'", from);
  while (dq >= 0 || sq >= 0) {
    let q: number;
    if (sq < 0 || (dq >= 0 && dq < sq)) {
      q = dq;
      dq = text.indexOf('"', dq + 1);
    } else {
      q = sq;
      sq = text.indexOf("'", sq + 1);
    }
    if (!afterLineStartOrSeparatorAt(text, q, from)) continue;
    const end = quotedEnd(text, q);
    if (end >= 0 && is(text, skipSpace(text, end), ":")) return { index: q, length: end - q };
  }
  return null;
};

const string: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c !== 0x22 && c !== 0x27) continue;
    const end = quotedEnd(text, i);
    if (end >= 0) return { index: i, length: end - i };
  }
  return null;
};

// ---------------------------------------------------------------------------------- class names

const CLASS_KEYWORDS = ["class", "extends", "implements", "instanceof", "interface", "new"];

/** `(\b(?:class|extends|implements|instanceof|interface|new)\s+)[\w.\\]+` */
const classNameAfterKeyword: Matcher = (text, from) =>
  search(text, from, (s) => {
    const first = at(text, s);
    // c(lass), e(xtends), i(mplements|nstanceof|nterface), n(ew)
    if (first !== 0x63 && first !== 0x65 && first !== 0x69 && first !== 0x6e) return null;
    if (!isBoundary(text, s)) return null;
    for (const kw of CLASS_KEYWORDS) {
      if (!text.startsWith(kw, s)) continue;
      const k = s + kw.length;
      if (!isSpace(at(text, k))) return null;
      const q = skipSpace(text, k);
      let e = q;
      while (e < text.length) {
        const c = text.charCodeAt(e);
        if (isWord(c) || c === 0x2e || c === BACKSLASH) e++;
        else break;
      }
      return e > q ? { index: q, length: e - q } : null;
    }
    return null;
  });

/** `(^|[^$\w\xA0-\uFFFF])(?!\s)[_$A-Z\xA0-\uFFFF](?:(?!\s)[$\w\xA0-\uFFFF])*(?=\.(?:constructor|prototype))` */
const classNameBeforePrototype = lookbehindIdOrStart((text, q) => {
  const c = at(text, q);
  if (c < 0 || (c < 0xa0 && c !== 0x5f && c !== 0x24 && !(c >= 0x41 && c <= 0x5a))) return -1;
  if (isSpace(c)) return -1;
  let e = q + 1;
  while (e < text.length && isIdPart(text.charCodeAt(e))) e++;
  return text.startsWith(".constructor", e) || text.startsWith(".prototype", e) ? e : -1;
}, isIdStart);

/**
 * The lookbehind `(^|[^$\w\xA0-\uFFFF])`: `core` at the start of the text, or after a character
 * that can't be part of a name.
 */
function lookbehindIdOrStart(
  core: (text: string, at: number) => number,
  first: (c: number) => boolean,
): Matcher {
  // `core` only where `first` accepts the character (its own first test): at the start, or after
  // a character that can't be part of a name
  return (text, from) => {
    if (from === 0 && text.length > 0 && first(text.charCodeAt(0))) {
      const end = core(text, 0);
      if (end >= 0) return { index: 0, length: end };
    }
    for (let s = from; s + 1 < text.length; s++) {
      if (!notIdLoose(text.charCodeAt(s)) || !first(text.charCodeAt(s + 1))) continue;
      const end = core(text, s + 1);
      if (end >= 0) return { index: s + 1, length: end - s - 1 };
    }
    return null;
  };
}

// ---------------------------------------------------------------------------------------- regex

const REGEX_FLAGS = "dgimyus";

/** `[dgimyus]{0,7}` at `i`, longest: the end. */
function flagsEnd(text: string, i: number): number {
  let k = i;
  while (k < text.length && k - i < 7 && REGEX_FLAGS.includes(text[k]!)) k++;
  return k;
}

/**
 * `(?=(?:\s|\/\*(?:[^*]|\*(?!\/))*\*\/)*(?:$|[\r\n,.;:})\]]|\/\/))` at `i`: spaces and block
 * comments, then the end, a line break, `,.;:})]` or `//`. The loop can stop at any of its spaces,
 * so a line break among them is enough.
 */
function regexFollows(text: string, i: number): boolean {
  // the spaces and comments skipped lead to the same answer from each position on the way
  return (
    memoized(memo(text, "regex-follows"), i, (k) => {
      if (k < text.length && isSpace(text.charCodeAt(k))) {
        const c = text.charCodeAt(k);
        return c === 0x0d || c === 0x0a ? { done: 1 } : k + 1;
      }
      if (text.startsWith("/*", k)) {
        const close = nextBlockClose(text, k + 2);
        if (close >= 0) return close + 2;
      }
      if (k >= text.length) return { done: 1 };
      const c = text.charCodeAt(k);
      const ok =
        c === 0x2c ||
        c === 0x2e ||
        c === 0x3b ||
        c === 0x3a ||
        c === 0x7d ||
        c === 0x29 ||
        c === 0x5d ||
        text.startsWith("//", k);
      return { done: ok ? 1 : 0 };
    }) === 1
  );
}

/** `\\.`: a backslash and a character other than a line terminator, at `i`. The end, or -1. */
function escapeEnd(text: string, i: number): number {
  return is(text, i, "\\") && i + 1 < text.length && !isLineTerminator(text.charCodeAt(i + 1))
    ? i + 2
    : -1;
}

/** A character `[^…\\\r\n]` excludes, other than the ones listed in `also`. */
function plain(c: number, also: string): boolean {
  return c !== BACKSLASH && c !== 0x0d && c !== 0x0a && !also.includes(String.fromCharCode(c));
}

/** `\[(?:[^\]\\\r\n]|\\.)*\]` at `i`. */
function classEnd(text: string, i: number): number {
  if (!is(text, i, "[")) return -1;
  // inside a class, from each position: the same end whichever `[` it started at
  return memoized(memo(text, "class"), i + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === 0x5d) return { done: k + 1 };
    const e = escapeEnd(text, k);
    if (e >= 0) return e;
    if (plain(c, "]")) return k + 1;
    return { done: -1 };
  });
}

/** The `v`-flag character class with up to three levels of nesting, at `i`. */
function nestedClassEnd(text: string, i: number, depth: number): number {
  if (!is(text, i, "[")) return -1;
  return memoized(memo(text, `class-v${depth}`), i + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === 0x5d) return { done: k + 1 };
    const e = escapeEnd(text, k);
    if (e >= 0) return e;
    if (plain(c, "[]")) return k + 1;
    if (c === 0x5b && depth > 1) {
      const inner = nestedClassEnd(text, k, depth - 1);
      return inner < 0 ? { done: -1 } : inner;
    }
    return { done: -1 };
  });
}

/** A regex literal's body and closing `/` at `i` (after the opening `/`): the end, or -1. */
function regexBodyEnd(text: string, i: number, v: boolean): number {
  // the body needs at least one item
  if (i >= text.length || is(text, i, "/")) return -1;
  return memoized(memo(text, v ? "body-v" : "body"), i, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === 0x5b) {
      const e = v ? nestedClassEnd(text, k, 3) : classEnd(text, k);
      return e < 0 ? { done: -1 } : e;
    }
    const e = escapeEnd(text, k);
    if (e >= 0) return e;
    if (plain(c, "/[")) return k + 1;
    return { done: c === 0x2f ? k + 1 : -1 };
  });
}

/** A regex literal at `q` (its opening `/`), with flags and what must follow: the end, or -1. */
function regexLiteralEnd(text: string, q: number): number {
  if (!is(text, q, "/")) return -1;
  const body = regexBodyEnd(text, q + 1, false);
  if (body >= 0) {
    const end = flagsEnd(text, body);
    if (regexFollows(text, end)) return end;
  }
  const vBody = regexBodyEnd(text, q + 1, true);
  if (vBody >= 0) {
    const before = flagsEnd(text, vBody);
    if (is(text, before, "v")) {
      const end = flagsEnd(text, before + 1);
      if (regexFollows(text, end)) return end;
    }
  }
  return -1;
}

const REGEX_PRECEDER_EXCLUDED = new Set(Array.from("$.\"']) ", (c) => c.charCodeAt(0)));

/**
 * Where the lookbehind of a regex literal at `q` starts:
 * `(?:^|[^$\w\xA0-\uFFFF."'\])\s]|\b(?:return|yield))\s*` before it. -1 when nothing may
 * precede it there. (`\s*` takes every space before `q`: none of the three can be a space.)
 */
function regexStart(text: string, q: number): number {
  let p = q - 1;
  while (p >= 0 && isSpace(text.charCodeAt(p))) p--;
  if (p < 0) return 0;
  const c = text.charCodeAt(p);
  if (!isIdPartLoose(c) && !REGEX_PRECEDER_EXCLUDED.has(c)) return p;
  for (const w of ["return", "yield"]) {
    const s = p + 1 - w.length;
    if (s >= 0 && text.startsWith(w, s) && isBoundary(text, s)) return s;
  }
  return -1;
}

/**
 * `((?:^|[^$\w\xA0-\uFFFF."'\])\s]|\b(?:return|yield))\s*)` + regex literal: a regex where an
 * expression can start.
 *
 * The first `/` from a position that starts a literal and may be preceded by what's before it
 * doesn't depend on where the search started, so it is remembered (a search that finds none
 * would otherwise cross the rest of the text each time: TypeScript's rematches run it after
 * every generic call). Only the lookbehind has to start at `from` or later.
 */
const regex: Matcher = (text, from) => {
  const handle = memo(text, "regex");
  for (let x = from; ;) {
    const q = memoized(handle, x, (k) => {
      if (!is(text, k, "/")) {
        const next = nextOccurrence(text, "/", k);
        return next < 0 ? { done: -1 } : next;
      }
      return regexStart(text, k) >= 0 && regexLiteralEnd(text, k) >= 0 ? { done: k } : k + 1;
    });
    if (q < 0) return null;
    if (regexStart(text, q) >= from) return { index: q, length: regexLiteralEnd(text, q) - q };
    x = q + 1;
  }
};

/** `^(\/)[\s\S]+(?=\/[a-z]*$)` */
const regexSource: Matcher = (text, from) => {
  if (from !== 0 || !is(text, 0, "/")) return null;
  const close = text.lastIndexOf("/");
  for (let k = close + 1; k < text.length; k++) {
    const c = text.charCodeAt(k);
    if (c < 0x61 || c > 0x7a) return null;
  }
  return close >= 2 ? { index: 1, length: close - 1 } : null;
};

/** `^\/|\/$` */
const regexDelimiter: Matcher = (text, from) => {
  if (from === 0 && is(text, 0, "/")) return { index: 0, length: 1 };
  const last = text.length - 1;
  return last >= from && is(text, last, "/") ? { index: last, length: 1 } : null;
};

/** `^[a-z]+$` */
const regexFlags: Matcher = (text, from) => {
  if (from !== 0 || text.length === 0) return null;
  for (let k = 0; k < text.length; k++) {
    const c = text.charCodeAt(k);
    if (c < 0x61 || c > 0x7a) return null;
  }
  return { index: 0, length: text.length };
};

// ------------------------------------------------------------------------------------ functions

/** `^[A-Z][\s\S]*` */
const maybeClassNameInside: Matcher = (text, from) => {
  const c = at(text, 0);
  return from === 0 && c >= 0x41 && c <= 0x5a ? { index: 0, length: text.length } : null;
};

const maybeClassNameGrammar: Grammar = { "maybe-class-name": { match: maybeClassNameInside } };

/** `(\.\s*)` + `core`: `core` after a dot and spaces. */
function afterDot(core: (text: string, at: number) => number): Matcher {
  return (text, from) => {
    for (let d = text.indexOf(".", from); d >= 0; d = text.indexOf(".", d + 1)) {
      const q = skipSpace(text, d + 1);
      const end = core(text, q);
      if (end >= 0) return { index: q, length: end - q };
    }
    return null;
  };
}

/** A name bound to a function: `IDENT(?=\s*[=:]\s*…)` at `q`. */
function functionVariableEnd(text: string, q: number): number {
  const e = identEnd(text, q, true);
  return e >= 0 && functionValueAfter(text, e) ? e : -1;
}

/** `(?=\s*(?:\.\s*(?:apply|bind|call)\s*)?\()` at `i` */
function callFollows(text: string, i: number): boolean {
  const k = skipSpace(text, i);
  if (is(text, k, ".")) {
    const n = skipSpace(text, k + 1);
    for (const w of ["apply", "bind", "call"]) {
      if (text.startsWith(w, n) && is(text, skipSpace(text, n + w.length), "(")) return true;
    }
  }
  return is(text, k, "(");
}

/** A called name: `IDENT(?=\s*(?:\.\s*(?:apply|bind|call)\s*)?\()` at `q`. */
function calledEnd(text: string, q: number): number {
  const e = identEnd(text, q, true);
  return e >= 0 && callFollows(text, e) ? e : -1;
}

/** `(function(?:\s+IDENT)?\s*\(\s*)PARAMS(?=\s*\))` */
const parameterOfFunction: Matcher = (text, from) => {
  for (let s = text.indexOf("function", from); s >= 0; s = text.indexOf("function", s + 1)) {
    const k = s + 8;
    const paramsAt = (open: number): Match | null => {
      if (!is(text, open, "(")) return null;
      const p = skipSpace(text, open + 1);
      const e = paramsEnd(text, p);
      return e >= 0 && is(text, skipSpace(text, e), ")") ? { index: p, length: e - p } : null;
    };
    if (isSpace(at(text, k))) {
      const n = identEnd(text, skipSpace(text, k));
      if (n >= 0) {
        const m = paramsAt(skipSpace(text, n));
        if (m) return m;
      }
    }
    const m = paramsAt(skipSpace(text, k));
    if (m) return m;
  }
  return null;
};

/** `(^|[^$\w\xA0-\uFFFF])IDENT(?=\s*=>)` (i flag) */
const parameterBeforeArrow = lookbehindIdOrStart((text, q) => {
  const e = identEnd(text, q);
  return e >= 0 && arrowAfter(text, e) ? e : -1;
}, isIdStart);

/** `(\(\s*)PARAMS(?=\s*\)\s*=>)` */
const parameterOfArrow: Matcher = (text, from) => {
  for (let o = text.indexOf("(", from); o >= 0; o = text.indexOf("(", o + 1)) {
    const p = skipSpace(text, o + 1);
    const e = paramsEnd(text, p);
    if (e < 0) continue;
    const close = skipSpace(text, e);
    if (is(text, close, ")") && arrowAfter(text, close + 1)) return { index: p, length: e - p };
  }
  return null;
};

const METHOD_EXCLUDED = [
  "as",
  "async",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "else",
  "enum",
  "export",
  "extends",
  "finally",
  "for",
  "from",
  "function",
  "get",
  "if",
  "implements",
  "import",
  "in",
  "instanceof",
  "interface",
  "let",
  "new",
  "null",
  "of",
  "package",
  "private",
  "protected",
  "public",
  "return",
  "set",
  "static",
  "super",
  "switch",
  "this",
  "throw",
  "try",
  "typeof",
  "undefined",
  "var",
  "void",
  "while",
  "with",
  "yield",
];

/**
 * `((?:\b|\s|^)(?!KEYWORD(?![$\w\xA0-\uFFFF]))(?:IDENT\s*)\(\s*|\]\s*\(\s*)PARAMS(?=\s*\)\s*\{)`:
 * a method's parameters.
 */
const parameterOfMethod: Matcher = (text, from) => {
  // At each `(`: a name or `]` before it (and spaces), then the parameters. Only spaces and the
  // name lie between the lookbehind's start and the `(`, so `(`s in order give the matches in
  // order. In the name, the match can start at its first character (after `\b`, a space or the
  // text's start) or at a later one where `\b` holds (`$a(`: at `a`).
  for (let o = text.indexOf("(", from); o >= 0; o = text.indexOf("(", o + 1)) {
    let p = o - 1;
    while (p >= from && isSpace(text.charCodeAt(p))) p--;
    if (p < from) continue;
    const last = text.charCodeAt(p);
    let named = last === 0x5d;
    if (!named && isIdPart(last)) {
      let r = p;
      while (r > 0 && isIdPart(text.charCodeAt(r - 1))) r--;
      for (let q = Math.max(r, from); q <= p && !named; q++) {
        if (!isIdStart(text.charCodeAt(q))) continue;
        const starts =
          isBoundary(text, q) ||
          (q === r && ((q - 1 >= from && isSpace(text.charCodeAt(q - 1))) || q === 0));
        if (starts && !methodExcludedAt(text, q)) named = true;
      }
    }
    if (!named) continue;
    const start = skipSpace(text, o + 1);
    const e = paramsEnd(text, start);
    if (e < 0) continue;
    const close = skipSpace(text, e);
    if (is(text, close, ")") && is(text, skipSpace(text, close + 1), "{"))
      return { index: start, length: e - start };
  }
  return null;
};

/** `(?!KEYWORD(?![$\w\xA0-\uFFFF]))` at `p`: whether a whole excluded keyword is there. */
function methodExcludedAt(text: string, p: number): boolean {
  for (const kw of METHOD_EXCLUDED) {
    if (text.startsWith(kw, p)) {
      const after = at(text, p + kw.length);
      if (after < 0 || !isIdPartLoose(after)) return true;
    }
  }
  return false;
}

// --------------------------------------------------------------------------------- module names

/** `(\bimport\b\s*)(?:IDENT(?:\s*,\s*(?:\*\s*as\s+IDENT|\{[^{}]*\}))?|\*\s*as\s+IDENT|\{[^{}]*\})(?=\s*\bfrom\b)` */
const imports: Matcher = (text, from) => {
  for (let s = text.indexOf("import", from); s >= 0; s = text.indexOf("import", s + 1)) {
    if (!wordAt(text, s, "import")) continue;
    const q = skipSpace(text, s + 6);
    const end = importClauseEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** `\*\s*as\s+IDENT` at `i`. */
function namespaceEnd(text: string, i: number): number {
  if (!is(text, i, "*")) return -1;
  const a = skipSpace(text, i + 1);
  if (!text.startsWith("as", a) || !isSpace(at(text, a + 2))) return -1;
  return identEnd(text, skipSpace(text, a + 2));
}

/** `\{[^{}]*\}` at `i`. */
function namedEnd(text: string, i: number): number {
  if (!is(text, i, "{")) return -1;
  let k = i + 1;
  while (k < text.length && text.charCodeAt(k) !== 0x7b && text.charCodeAt(k) !== 0x7d) k++;
  return is(text, k, "}") ? k + 1 : -1;
}

/** `\s*\bfrom\b` at `i`. */
function fromFollows(text: string, i: number): boolean {
  return wordAt(text, skipSpace(text, i), "from");
}

function importClauseEnd(text: string, q: number): number {
  const id = identEnd(text, q);
  if (id >= 0) {
    const comma = skipSpace(text, id);
    if (is(text, comma, ",")) {
      const n = skipSpace(text, comma + 1);
      const rest = namespaceEnd(text, n) >= 0 ? namespaceEnd(text, n) : namedEnd(text, n);
      if (rest >= 0 && fromFollows(text, rest)) return rest;
    }
    if (fromFollows(text, id)) return id;
  }
  const ns = namespaceEnd(text, q);
  if (ns >= 0 && fromFollows(text, ns)) return ns;
  const named = namedEnd(text, q);
  if (named >= 0 && fromFollows(text, named)) return named;
  return -1;
}

/** `(\bexport\b\s*)(?:\*(?:\s*as\s+IDENT)?(?=\s*\bfrom\b)|\{[^{}]*\})` */
const exportsMatcher: Matcher = (text, from) => {
  for (let s = text.indexOf("export", from); s >= 0; s = text.indexOf("export", s + 1)) {
    if (!wordAt(text, s, "export")) continue;
    const q = skipSpace(text, s + 6);
    if (is(text, q, "*")) {
      const a = skipSpace(text, q + 1);
      if (text.startsWith("as", a) && isSpace(at(text, a + 2))) {
        const id = identEnd(text, skipSpace(text, a + 2));
        if (id >= 0 && fromFollows(text, id)) return { index: q, length: id - q };
      }
      if (fromFollows(text, q + 1)) return { index: q, length: 1 };
    }
    const named = namedEnd(text, q);
    if (named >= 0) return { index: q, length: named - q };
  }
  return null;
};

// ------------------------------------------------------------------------------------- keywords

/** `((?:^|\})\s*)catch\b` */
const catchAfterBrace: Matcher = (text, from) => {
  // `((?:^|\})\s*)catch\b`: at each `catch`, the spaces before it start the text or follow `}`
  for (let q = text.indexOf("catch", from); q >= 0; q = text.indexOf("catch", q + 1)) {
    if (!isBoundary(text, q + 5)) continue;
    let p = q - 1;
    while (p >= 0 && isSpace(text.charCodeAt(p))) p--;
    if (p < 0 ? from === 0 : p >= from && text.charCodeAt(p) === 0x7d)
      return { index: q, length: 5 };
  }
  return null;
};

/** `(?=\s*(?:ALT))` where ALT can also match a space of U+00A0 or above (`[$\w\xA0-\uFFFF]`). */
function followedBy(
  text: string,
  i: number,
  alt: (k: number) => boolean,
  idChar: boolean,
): boolean {
  const end = skipSpace(text, i);
  if (alt(end)) return true;
  if (idChar) for (let k = i; k < end; k++) if (text.charCodeAt(k) >= 0xa0) return true;
  return false;
}

type Keyword = [word: string, follows?: (text: string, i: number) => boolean];

const KEYWORDS: Keyword[] = [
  ["as"],
  ["assert", (t, i) => is(t, skipSpace(t, i), "{")],
  [
    "async",
    (t, i) =>
      followedBy(
        t,
        i,
        (k) =>
          k >= t.length ||
          (t.startsWith("function", k) && isBoundary(t, k + 8)) ||
          is(t, k, "(") ||
          isIdPartLoose(t.charCodeAt(k)),
        true,
      ),
  ],
  ["await"],
  ["break"],
  ["case"],
  ["class"],
  ["const"],
  ["continue"],
  ["debugger"],
  ["default"],
  ["delete"],
  ["do"],
  ["else"],
  ["enum"],
  ["export"],
  ["extends"],
  [
    "finally",
    (t, i) => {
      const k = skipSpace(t, i);
      return k >= t.length || is(t, k, "{");
    },
  ],
  ["for"],
  [
    "from",
    (t, i) => {
      const k = skipSpace(t, i);
      return k >= t.length || is(t, k, '"') || is(t, k, "'");
    },
  ],
  ["function"],
  ...["get", "set"].map((w): Keyword => [
    w,
    (t, i) =>
      followedBy(
        t,
        i,
        (k) => k >= t.length || is(t, k, "#") || is(t, k, "[") || isIdPartLoose(t.charCodeAt(k)),
        true,
      ),
  ]),
  ["if"],
  ["implements"],
  ["import"],
  ["in"],
  ["instanceof"],
  ["interface"],
  ["let"],
  ["new"],
  ["null"],
  ["of"],
  ["package"],
  ["private"],
  ["protected"],
  ["public"],
  ["return"],
  ["static"],
  ["super"],
  ["switch"],
  ["this"],
  ["throw"],
  ["try"],
  ["typeof"],
  ["undefined"],
  ["var"],
  ["void"],
  ["while"],
  ["with"],
  ["yield"],
];

// the keywords by first letter, in the regex's order
const KEYWORDS_BY_FIRST: Keyword[][] = [];
for (const k of KEYWORDS) (KEYWORDS_BY_FIRST[k[0].charCodeAt(0)] ??= []).push(k);

/** `\b(?:as|assert(?=…)|…|yield)\b` at `p`: the end, or -1. */
function keywordEnd(text: string, p: number): number {
  const c = at(text, p);
  const candidates = c >= 0 && c < 128 ? KEYWORDS_BY_FIRST[c] : undefined;
  if (!candidates || !isBoundary(text, p)) return -1;
  for (const [word, follows] of candidates) {
    if (!text.startsWith(word, p)) continue;
    const e = p + word.length;
    if (follows && !follows(text, e)) continue;
    if (isBoundary(text, e)) return e;
  }
  return -1;
}

/** `(^|[^.]|\.\.\.\s*)\b(?:KEYWORDS)\b` */
const keyword: Matcher = (text, from) => {
  // at each keyword (a word start), the lookbehind: the start, a character other than `.`, or
  // `...` and spaces, starting at `from` or later
  for (let q = from; q < text.length; q++) {
    const c = text.charCodeAt(q);
    if (c >= 128 || !KEYWORDS_BY_FIRST[c]) {
      if (isWord(c)) while (q + 1 < text.length && isWord(text.charCodeAt(q + 1))) q++;
      continue;
    }
    const e = keywordEnd(text, q);
    if (e >= 0) {
      let preceded: boolean;
      if (q === 0) preceded = from === 0;
      else if (q - 1 >= from && text.charCodeAt(q - 1) !== 0x2e) preceded = true;
      else {
        let p = q - 1;
        while (p >= 0 && isSpace(text.charCodeAt(p))) p--;
        preceded = p - 2 >= from && text.startsWith("...", p - 2);
      }
      if (preceded) return { index: q, length: e - q };
    }
    // the rest of the word starts no keyword (`\b`)
    while (q + 1 < text.length && isWord(text.charCodeAt(q + 1))) q++;
  }
  return null;
};

// -------------------------------------------------------------------------------------- numbers

/** `[\da-f]`-style runs separated by single underscores: `X+(?:_X+)*` at `i`, longest. */
function digitRunEnd(text: string, i: number, ok: (c: number) => boolean): number {
  let k = i;
  while (k < text.length && ok(text.charCodeAt(k))) k++;
  if (k === i) return -1;
  while (is(text, k, "_") && k + 1 < text.length && ok(text.charCodeAt(k + 1))) {
    k += 2;
    while (k < text.length && ok(text.charCodeAt(k))) k++;
  }
  return k;
}

const isBin = (c: number) => c === 0x30 || c === 0x31;
const isOct = (c: number) => c >= 0x30 && c <= 0x37;
const isHex = (c: number) => isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);

/** `(?![\w$])` at `i` */
function notIdAfter(text: string, i: number): boolean {
  const c = at(text, i);
  return c < 0 || !(isWord(c) || c === 0x24);
}

/** `(?:[Ee][+-]?\d+(?:_\d+)*)` at `i`: the end, or -1. */
function exponentEnd(text: string, i: number): number {
  const e = at(text, i);
  if (e !== 0x45 && e !== 0x65) return -1;
  let k = i + 1;
  if (is(text, k, "+") || is(text, k, "-")) k++;
  return digitRunEnd(text, k, isDigit);
}

/** The number alternatives of prism-javascript.js at `i`, with the regex's backtracking. */
function numberEnd(text: string, i: number): number {
  const first = at(text, i);
  if (!isDigit(first) && first !== 0x2e && first !== 0x4e && first !== 0x49) return -1;
  for (const w of ["NaN", "Infinity"]) {
    if (text.startsWith(w, i) && notIdAfter(text, i + w.length)) return i + w.length;
  }
  if (is(text, i, "0")) {
    const radix = at(text, i + 1);
    const kinds: Array<[number, number, (c: number) => boolean]> = [
      [0x62, 0x42, isBin],
      [0x6f, 0x4f, isOct],
      [0x78, 0x58, isHex],
    ];
    for (const [lower, upper, ok] of kinds) {
      if (radix !== lower && radix !== upper) continue;
      let k = digitRunEnd(text, i + 2, ok);
      if (k < 0) continue;
      if (is(text, k, "n")) k++;
      if (notIdAfter(text, k)) return k;
    }
  }
  const int = digitRunEnd(text, i, isDigit);
  if (int >= 0 && is(text, int, "n") && notIdAfter(text, int + 1)) return int + 1;
  const ends = (k: number): number => {
    const exp = exponentEnd(text, k);
    if (exp >= 0 && notIdAfter(text, exp)) return exp;
    return notIdAfter(text, k) ? k : -1;
  };
  if (int >= 0) {
    if (is(text, int, ".")) {
      const frac = digitRunEnd(text, int + 1, isDigit);
      if (frac >= 0) {
        const e = ends(frac);
        if (e >= 0) return e;
      }
      const e = ends(int + 1);
      if (e >= 0) return e;
    }
    const e = ends(int);
    if (e >= 0) return e;
  }
  if (is(text, i, ".")) {
    const frac = digitRunEnd(text, i + 1, isDigit);
    if (frac >= 0) return ends(frac);
  }
  return -1;
}

/** `(^|[^\w$])(?:NUMBER)(?![\w$])` */
const number: Matcher = (text, from) =>
  search(text, from, (s) => {
    if (s === 0) {
      const end = numberEnd(text, 0);
      if (end >= 0) return { index: 0, length: end };
    }
    if (s < text.length) {
      const c = text.charCodeAt(s);
      if (!isWord(c) && c !== 0x24) {
        const end = numberEnd(text, s + 1);
        if (end >= 0) return { index: s + 1, length: end - s - 1 };
      }
    }
    return null;
  });

// ----------------------------------------------------------------------------------- operators

/** prism-javascript.js's operator alternatives at `i`: the length, or 0. */
function operatorLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const n = at(text, i + 1);
  const n2 = at(text, i + 2);
  const n3 = at(text, i + 3);
  const EQ = 0x3d;
  switch (c) {
    case 0x2d: // -
      return n === 0x2d ? 2 : n === EQ ? 2 : 1;
    case 0x2b: // +
      return n === 0x2b ? 2 : n === EQ ? 2 : 1;
    case 0x2a: // *
      if (n === 0x2a) return n2 === EQ ? 3 : 2;
      return n === EQ ? 2 : 1;
    case EQ: // =
      if (n === 0x3e) return 2;
      if (n === EQ) return n2 === EQ ? 3 : 2;
      return 1;
    case 0x26: // &
      if (n === 0x26) return n2 === EQ ? 3 : 2;
      return n === EQ ? 2 : 1;
    case 0x7c: // |
      if (n === 0x7c) return n2 === EQ ? 3 : 2;
      return n === EQ ? 2 : 1;
    case 0x21: // !
      if (n === EQ) return n2 === EQ ? 3 : 2;
      return 1;
    case 0x3c: // <
      if (n === 0x3c) return n2 === EQ ? 3 : 2;
      return n === EQ ? 2 : 1;
    case 0x3e: // >
      if (n === 0x3e) {
        if (n2 === 0x3e) return n3 === EQ ? 4 : 3;
        return n2 === EQ ? 3 : 2;
      }
      return n === EQ ? 2 : 1;
    case 0x2f: // /
    case 0x25: // %
    case 0x5e: // ^
      return n === EQ ? 2 : 1;
    case 0x2e: // .
      return n === 0x2e && n2 === 0x2e ? 3 : 0;
    case 0x3f: // ?
      if (n === 0x3f) return n2 === EQ ? 3 : 2;
      return n === 0x2e ? 2 : 1;
    case 0x7e: // ~
    case 0x3a: // :
      return 1;
    default:
      return 0;
  }
}

const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const length = operatorLength(text, i);
    if (length) return { index: i, length };
  }
  return null;
};

// -------------------------------------------------------------------------------------- the rest

/** `\b(?:[A-Z]\w*)Error\b` */
const errorClassName: Matcher = (text, from) =>
  search(text, from, (s) => {
    const c = at(text, s);
    if (c < 0x41 || c > 0x5a || !isBoundary(text, s)) return null;
    let e = s + 1;
    while (e < text.length && isWord(text.charCodeAt(e))) e++;
    return e - s >= 6 && text.startsWith("Error", e - 5) ? { index: s, length: e - s } : null;
  });

/** `\b[A-Z](?:[A-Z_]|\dx?)*\b` */
const constant: Matcher = (text, from) =>
  search(text, from, (s) => {
    const c = at(text, s);
    if (c < 0x41 || c > 0x5a || !isBoundary(text, s)) return null;
    let e = s + 1;
    for (;;) {
      const d = at(text, e);
      if ((d >= 0x41 && d <= 0x5a) || d === 0x5f) e++;
      else if (isDigit(d)) e += is(text, e + 1, "x") ? 2 : 1;
      else break;
    }
    return isBoundary(text, e) ? { index: s, length: e - s } : null;
  });

/** `(^|[^$\w\xA0-\uFFFF])[A-Z][$\w\xA0-\uFFFF]+` */
const maybeClassName = lookbehindIdOrStart(
  (text, q) => {
    const c = at(text, q);
    if (c < 0x41 || c > 0x5a) return -1;
    let e = q + 1;
    while (e < text.length && isIdPartLoose(text.charCodeAt(e))) e++;
    return e > q + 1 ? e : -1;
  },
  (c) => c >= 0x41 && c <= 0x5a,
);

/** `\bconsole(?=\s*\.)` */
const consoleMatcher: Matcher = (text, from) => {
  for (let s = text.indexOf("console", from); s >= 0; s = text.indexOf("console", s + 1)) {
    if (isBoundary(text, s) && is(text, skipSpace(text, s + 7), "."))
      return { index: s, length: 7 };
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

export const javascript: Grammar = {};

/** Parts the js-templates hook reuses (prism-js-templates.js reads them from the grammar). */
export const templateParts = {
  /** The interpolation pattern without its inside: `((?:^|[^\\])(?:\\{2})*)\$\{…\}`. */
  interpolation: (text: string, from: number) => interpolation(text, from),
  /** `^\$\{|\}$`, aliased `punctuation`. */
  interpolationPunctuation: undefined as unknown as Pattern,
};

const interpolationGrammar: Grammar = {
  "interpolation-punctuation": { match: interpolationPunctuationMatcher(), alias: "punctuation" },
  rest: javascript,
};

/** `^\$\{|\}$` */
function interpolationPunctuationMatcher(): Matcher {
  return (text, from) => {
    if (from === 0 && text.startsWith("${")) return { index: 0, length: 2 };
    const last = text.length - 1;
    return last >= from && is(text, last, "}") ? { index: last, length: 1 } : null;
  };
}

templateParts.interpolationPunctuation = interpolationGrammar[
  "interpolation-punctuation"
] as Pattern;

const templateLiteral: Pattern = {
  match: anywhere(templateEnd),
  greedy: true,
  inside: {
    "template-punctuation": { match: templatePunctuation, alias: "string" },
    interpolation: { match: interpolation, inside: interpolationGrammar },
    string: { match: everything },
  },
};

const functionInside = { inside: maybeClassNameGrammar };

/** Parts of JavaScript other grammars reuse (jsdoc, TypeScript). */
export const parts = {
  string: { match: string, greedy: true } as Pattern,
  number: { match: number } as Pattern,
  catchAfterBrace: { match: catchAfterBrace } as Pattern,
  keyword: { match: keyword } as Pattern,
  boolean: { match: words(["false", "true"]) } as Pattern,
};

export const jsdoc = createJsdoc(javascript, parts);

Object.assign(javascript, {
  "doc-comment": { match: docComment, alias: "comment", inside: { rest: jsdoc } },
  comment: [
    { match: blockComment, greedy: true },
    { match: lineComment, greedy: true },
  ],
  hashbang: { match: hashbang, greedy: true, alias: "comment" },
  "template-string": [
    { match: taggedTemplate("sck", cssTag), greedy: true, inside: embedded("css") },
    { match: taggedTemplate("h.", htmlTag), greedy: true, inside: embedded("html") },
    { match: taggedTemplate("s", wordTag("svg")), greedy: true, inside: embedded("svg") },
    { match: taggedTemplate("g", graphqlTag), greedy: true, inside: embedded("graphql") },
    { match: taggedTemplate("s", wordTag("sql")), greedy: true, inside: embedded("sql") },
    templateLiteral,
  ],
  "string-property": { match: stringProperty, greedy: true, alias: "property" },
  string: { match: string, greedy: true },
  "class-name": [
    { match: classNameAfterKeyword, inside: { punctuation: { match: oneOf(".\\") } } },
    { match: classNameBeforePrototype },
  ],
  regex: {
    match: regex,
    greedy: true,
    inside: {
      // Obsidian loads `regex` after `javascript`: the source has no `inside`
      "regex-source": { match: regexSource, alias: "language-regex" },
      "regex-delimiter": { match: regexDelimiter },
      "regex-flags": { match: regexFlags },
    },
  },
  "method-variable": {
    match: afterDot(functionVariableEnd),
    alias: ["function-variable", "method", "function", "property-access"],
    ...functionInside,
  },
  "function-variable": {
    match: nameThen(functionValueAfter),
    alias: "function",
    ...functionInside,
  },
  parameter: [
    { match: parameterOfFunction, inside: javascript },
    { match: parameterBeforeArrow, inside: javascript },
    { match: parameterOfArrow, inside: javascript },
    { match: parameterOfMethod, inside: javascript },
  ],
  "known-class-name": [
    {
      match: words([
        ...[
          "Float32",
          "Float64",
          "Int8",
          "Int16",
          "Int32",
          "Uint8",
          "Uint16",
          "Uint32",
          "Uint8Clamped",
          "",
        ].map((p) => `${p}Array`),
        "ArrayBuffer",
        "BigInt",
        "Boolean",
        "DataView",
        "Date",
        "Error",
        "Function",
        "Intl",
        "JSON",
        "WeakMap",
        "WeakSet",
        "Map",
        "Set",
        "Math",
        "Number",
        "Object",
        "Promise",
        "Proxy",
        "Reflect",
        "RegExp",
        "String",
        "Symbol",
        "WebAssembly",
      ]),
      alias: "class-name",
    },
    { match: errorClassName, alias: "class-name" },
  ],
  constant: { match: constant },
  imports: { match: imports, inside: javascript },
  exports: { match: exportsMatcher, inside: javascript },
  keyword: [
    { match: words(["as", "default", "export", "from", "import"]), alias: "module" },
    {
      match: words([
        "await",
        "break",
        "catch",
        "continue",
        "do",
        "else",
        "finally",
        "for",
        "if",
        "return",
        "switch",
        "throw",
        "try",
        "while",
        "yield",
      ]),
      alias: "control-flow",
    },
    { match: words(["null"]), alias: ["null", "nil"] },
    { match: words(["undefined"]), alias: "nil" },
    { match: catchAfterBrace },
    { match: keyword },
  ],
  boolean: { match: words(["false", "true"]) },
  method: {
    match: afterDot(calledEnd),
    alias: ["function", "property-access"],
    ...functionInside,
  },
  function: { match: nameThen(callFollows), ...functionInside },
  number: { match: number },
  "literal-property": {
    match: literalProperty,
    alias: "property",
  },
  spread: { match: literal("..."), alias: "operator" },
  arrow: { match: literal("=>"), alias: "operator" },
  operator: { match: operator },
  "property-access": { match: afterDot((text, q) => identEnd(text, q, true)), ...functionInside },
  "maybe-class-name": { match: maybeClassName },
  dom: {
    match: words([
      "document",
      "localStorage",
      "sessionStorage",
      "location",
      "navigator",
      "performance",
      "window",
    ]),
    alias: "variable",
  },
  console: { match: consoleMatcher, alias: "class-name" },
  punctuation: { match: oneOf("{}[];(),.:") },
} satisfies Grammar);

/** JavaScript's matchers, for the languages built from it (TypeScript, JSX, TSX). */
export const jsMatchers = {
  docComment,
  blockComment,
  lineComment,
  hashbang,
  template: anywhere(templateEnd),
  templatePunctuation,
  interpolation,
  interpolationPunctuation: interpolationPunctuationMatcher(),
  everything,
  stringProperty,
  string,
  regex,
  regexSource,
  regexDelimiter,
  regexFlags,
  functionVariable: nameThen(functionValueAfter),
  called: nameThen(callFollows),
  constant,
  catchAfterBrace,
  keyword,
  number,
  operator,
};
