// FreeMarker (FTL) as Obsidian has it: prism-ftl.js (no other component changes it). Under its id
// the markup-templating hooks apply: each FreeMarker tag (`<#--…-->`, `<#name …>` / `</@name …>`
// up to the first `>` outside an expression's strings, parentheses and comments, `${…}` up to the
// first such `}`) becomes a placeholder, the code is tokenized as markup, and each tag is put back
// as an `ftl` token of its own, tokenized with the grammar below (see markup-templating.ts).
//
// prism-ftl.js builds its expression pattern (`FTL_EXPR`) by nesting a template in itself: one
// item of an expression is a character other than `<()"'`, a `<` that doesn't open a comment, a
// comment, a quoted string, or parentheses holding items one level down, four levels deep (the
// innermost parentheses are empty). Every item starts with a different character, a string, a
// comment and parentheses end at one place or none, and giving an item back leaves the start of
// another item next (never the closing character the pattern waits for): each scan below is the
// regex's only way through, and where it fails the regex fails.
import { at, isDigit, isLineTerminator, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { located, memo, memoized, nextOccurrence, type MemoHandle } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { tokenizeTemplating } from "./markup-templating";

const QUOTE = 0x22;
const HASH = 0x23;
const DOLLAR = 0x24;
const APOSTROPHE = 0x27;
const OPEN_PAREN = 0x28;
const CLOSE_PAREN = 0x29;
const DOT = 0x2e;
const SLASH = 0x2f;
const LESS = 0x3c;
const GREATER = 0x3e;
const QUESTION = 0x3f;
const AT = 0x40;
const BACKSLASH = 0x5c;
const LOWER_R = 0x72;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;

/** How deep `FTL_EXPR` nests parentheses (the template is put into itself twice: 1 → 2 → 4). */
const DEPTH = 4;

/** `[a-z]` / `[a-zA-Z]` with the `i` flag (no `u`: ASCII letters only). */
function isAsciiLetter(c: number): boolean {
  return (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
}

/**
 * Where the expression scans of one text keep their results: per-position memos by kind, and the
 * next `-->` from a position. The grammar's matchers use the text index (memos exist inside a
 * tokenize, for long texts); the tag pattern runs before the tokenize, on the code, with tables
 * of its own.
 */
interface Scans {
  handle(text: string, kind: string): MemoHandle;
  /** The first `-->` in `text` at or after `from`, or -1. */
  commentClose(text: string, from: number): number;
}

const GRAMMAR_SCANS: Scans = {
  handle: (text, kind) => memo(text, "ftl-" + kind),
  commentClose: (text, from) => nextOccurrence(text, "-->", from),
};

/**
 * Where a quoted string whose body starts at `k` ends (the closing quote + 1), or -1:
 * `(?:[^\\"]|\\.)*"` (FTL_EXPR's strings) and `(?:(?!\1)[^\\]|\\.)*\1` (raw strings) alike. A
 * backslash takes the next character unless it is a line terminator (`.`) or there is none (then
 * nothing takes the backslash); any other character but the quote is body, line breaks too. The
 * first unescaped quote closes it. The same from a position wherever the string started: memoized.
 */
function quotedEnd(text: string, k: number, quote: number, scans: Scans): number {
  const n = text.length;
  return memoized(
    scans.handle(text, quote === QUOTE ? "quoted-double" : "quoted-single"),
    k,
    (i) => {
      if (i >= n) return { done: -1 };
      const c = text.charCodeAt(i);
      if (c === quote) return { done: i + 1 };
      if (c === BACKSLASH) {
        return i + 1 < n && !isLineTerminator(text.charCodeAt(i + 1)) ? i + 2 : { done: -1 };
      }
      return i + 1;
    },
  );
}

/**
 * The end of one item of the expression at nesting `level` (FTL_EXPR is level 4) that starts at
 * `i`, or -1: `[^<()"']`, `\((?:<level - 1>)*\)`, `<(?!#--)`, `<#--(?:[^-]|-(?!->))*-->` (to the
 * first `-->` after `<#--`), or a quoted string. A `)` starts no item.
 */
function itemEnd(text: string, i: number, level: number, scans: Scans): number {
  const c = text.charCodeAt(i);
  if (c === OPEN_PAREN) return parenEnd(text, i + 1, level, scans);
  if (c === CLOSE_PAREN) return -1;
  if (c === LESS) {
    if (!text.startsWith("#--", i + 1)) return i + 1;
    const close = scans.commentClose(text, i + 4);
    return close < 0 ? -1 : close + 3;
  }
  if (c === QUOTE || c === APOSTROPHE) return quotedEnd(text, i + 1, c, scans);
  return i + 1;
}

/**
 * The end of parentheses at `level` whose body starts at `k` (after the `(`), or -1:
 * `(?:<level - 1>)*\)`. At level 1 the body is empty (`[^\s\S]` in place of a level 0).
 */
function parenEnd(text: string, k: number, level: number, scans: Scans): number {
  const n = text.length;
  return memoized(scans.handle(text, "paren" + level), k, (i) => {
    if (i >= n) return { done: -1 };
    if (text.charCodeAt(i) === CLOSE_PAREN) return { done: i + 1 };
    if (level === 1) return { done: -1 };
    const e = itemEnd(text, i, level - 1, scans);
    return e < 0 ? { done: -1 } : e;
  });
}

/**
 * Where an expression from `k` reaches `close` (`>` or `}`) between items, or -1: the tag
 * pattern's lazy `(?:<expr>)*?>` / `(?:<expr>)*?\}` and the strings' `(?:(?!\})(?:<expr>))*\}`
 * alike (the first `close` between items; an item that fails fails it). The position of `close`.
 */
function exprEnd(text: string, k: number, close: number, scans: Scans): number {
  const n = text.length;
  return memoized(scans.handle(text, close === GREATER ? "expr-tag" : "expr-brace"), k, (i) => {
    if (i >= n) return { done: -1 };
    if (text.charCodeAt(i) === close) return { done: i };
    const e = itemEnd(text, i, DEPTH, scans);
    return e < 0 ? { done: -1 } : e;
  });
}

/** The next `"` or `'` at or after `from`, or -1 (by lookup: greedy patterns search again). */
function nextQuote(text: string, from: number): number {
  const a = nextOccurrence(text, '"', from);
  const b = nextOccurrence(text, "'", from);
  return a < 0 ? b : b < 0 ? a : Math.min(a, b);
}

// --- the language's grammar (on each tag) ---

/** `^<#--[\s\S]*` (no `m`): a tag that starts a comment, to the end. */
const ftlComment: Matcher = (text, from) =>
  from === 0 && text.startsWith("<#--") ? { index: 0, length: text.length } : null;

/** `^<[\s\S]+>$` (no `m`): the whole text, `<` and `>` with at least one character between. */
const ftlDirective: Matcher = (text, from) => {
  const n = text.length;
  return from === 0 && n >= 3 && text.charCodeAt(0) === LESS && text.charCodeAt(n - 1) === GREATER
    ? { index: 0, length: n }
    : null;
};

/** `^\$\{[\s\S]*\}$` (no `m`): the whole text, `${` and `}` (`${}` too). */
const ftlInterpolation: Matcher = (text, from) => {
  const n = text.length;
  return from === 0 && n >= 3 && text.startsWith("${") && text.charCodeAt(n - 1) === CLOSE_BRACE
    ? { index: 0, length: n }
    : null;
};

/**
 * `(^<\/?)[#@][a-z]\w*` (`i`, lookbehind): only from the start of the text. With a `/` after the
 * `<`, the `/` is taken (without it, `[#@]` would have to be the `/`).
 */
const directive: Matcher = (text, from) => {
  if (from !== 0 || text.charCodeAt(0) !== LESS) return null;
  const k = text.charCodeAt(1) === SLASH ? 2 : 1;
  const c = at(text, k);
  if ((c !== HASH && c !== AT) || !isAsciiLetter(at(text, k + 1))) return null;
  let e = k + 2;
  while (e < text.length && isWord(text.charCodeAt(e))) e++;
  return { index: k, length: e - k };
};

/**
 * `^<\/?|\/?>$` (no `m`): `<` (and a `/`) at the start, else the leftmost start of `/>` or `>`
 * at the end (`/>` one character before `>`).
 */
const directivePunctuation: Matcher = (text, from) => {
  const n = text.length;
  if (from === 0 && text.charCodeAt(0) === LESS) {
    return { index: 0, length: text.charCodeAt(1) === SLASH ? 2 : 1 };
  }
  if (n === 0 || text.charCodeAt(n - 1) !== GREATER) return null;
  if (n - 2 >= from && text.charCodeAt(n - 2) === SLASH) return { index: n - 2, length: 2 };
  return n - 1 >= from ? { index: n - 1, length: 1 } : null;
};

/** `^\$\{|\}$` (no `m`): `${` at the start, else `}` at the end. */
const interpolationPunctuation: Matcher = (text, from) => {
  if (from === 0 && text.startsWith("${")) return { index: 0, length: 2 };
  const n = text.length;
  return n - 1 >= from && text.charCodeAt(n - 1) === CLOSE_BRACE
    ? { index: n - 1, length: 1 }
    : null;
};

/**
 * `\s*\S[\s\S]*`: from `from` to the end if anything but spaces follows (giving spaces back
 * leaves a space next, no `\S`), else nothing (and nothing later either).
 */
const content: Matcher = (text, from) =>
  skipSpace(text, from) < text.length ? { index: from, length: text.length - from } : null;

// --- the expression grammar (`ftl` in prism-ftl.js) ---

/** `<#--[\s\S]*?-->`: the first `<#--` and the first `-->` after it (a later one closes there too). */
const comment: Matcher = (text, from) => {
  const p = nextOccurrence(text, "<#--", from);
  if (p < 0) return null;
  const close = nextOccurrence(text, "-->", p + 4);
  return close < 0 ? null : { index: p, length: close + 3 - p };
};

/**
 * `\br("|')(?:(?!\1)[^\\]|\\.)*\1` (greedy): the first quote with an `r` before it at a word
 * start (`\b` may look before `from`) that opens a closed string.
 */
const rawString: Matcher = (text, from) => {
  for (let q = nextQuote(text, from + 1); q >= 0; q = nextQuote(text, q + 1)) {
    if (text.charCodeAt(q - 1) !== LOWER_R || isWord(at(text, q - 2))) continue;
    const e = quotedEnd(text, q + 1, text.charCodeAt(q), GRAMMAR_SCANS);
    if (e >= 0) return { index: q - 1, length: e - q + 1 };
  }
  return null;
};

/**
 * The end of a string body (after the opening `quote`) from `k`, or -1:
 * `(?:(?!\1|\$\{)[^\\]|\\.|\$\{(?:(?!\})(?:<expr>))*\})*\1`. A `${` has to be an interpolation
 * (no other item takes it); a backslash takes the next character but a line terminator. The same
 * from a position wherever the string started: memoized.
 */
function stringEnd(text: string, k: number, quote: number): number {
  const n = text.length;
  return memoized(
    GRAMMAR_SCANS.handle(text, quote === QUOTE ? "string-double" : "string-single"),
    k,
    (i) => {
      if (i >= n) return { done: -1 };
      const c = text.charCodeAt(i);
      if (c === quote) return { done: i + 1 };
      if (c === BACKSLASH) {
        return i + 1 < n && !isLineTerminator(text.charCodeAt(i + 1)) ? i + 2 : { done: -1 };
      }
      if (c === DOLLAR && text.charCodeAt(i + 1) === OPEN_BRACE) {
        const close = exprEnd(text, i + 2, CLOSE_BRACE, GRAMMAR_SCANS);
        return close < 0 ? { done: -1 } : close + 1;
      }
      return i + 1;
    },
  );
}

/** The string pattern with interpolations (greedy): the first quote that opens a closed string. */
const string: Matcher = (text, from) => {
  for (let q = nextQuote(text, from); q >= 0; q = nextQuote(text, q + 1)) {
    const e = stringEnd(text, q + 1, text.charCodeAt(q));
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

/**
 * `((?:^|[^\\])(?:\\\\)*)\$\{(?:(?!\})(?:<expr>))*\}` (lookbehind): a `${` after an even run of
 * backslashes that has a character other than a backslash before it (at `from` or later) or the
 * start of the text. The lookbehind's starts grow with the `${`, so the first that closes wins.
 * The expression is scanned on the text this fragment is part of (strings are cut into
 * fragments by each interpolation): an end inside the fragment stands, one past it is none here
 * (the fragment's scan would reach its end first, where every scan fails).
 */
const interpolation: Matcher = (text, from) => {
  const n = text.length;
  let root: string | undefined;
  let offset = 0;
  for (let q = text.indexOf("${", from); q >= 0; q = text.indexOf("${", q + 1)) {
    let r = q;
    while (r > from && text.charCodeAt(r - 1) === BACKSLASH) r--;
    if ((q - r) % 2 !== 0) continue;
    // the run's start needs a non-backslash before it at `from` or later, or the text's start
    if (r === from && (r > 0 || from > 0)) continue;
    if (root === undefined) [root, offset] = located(text);
    const close = exprEnd(root, q + 2 + offset, CLOSE_BRACE, GRAMMAR_SCANS);
    if (close >= 0 && close < offset + n) return { index: q, length: close + 1 - offset - q };
  }
  return null;
};

/**
 * `((?:^|[^?])\?\s*)\w+` (lookbehind): a `?` at the start of the text, or after a character other
 * than `?` (at `from` or later), then spaces and a word (spaces never give back to a word).
 */
const builtinFunction: Matcher = (text, from) => {
  const n = text.length;
  for (let q = text.indexOf("?", from); q >= 0; q = text.indexOf("?", q + 1)) {
    if (q > 0 && (q - 1 < from || text.charCodeAt(q - 1) === QUESTION)) continue;
    const w = skipSpace(text, q + 1);
    if (w < n && isWord(text.charCodeAt(w))) {
      let e = w + 1;
      while (e < n && isWord(text.charCodeAt(e))) e++;
      return { index: w, length: e - w };
    }
  }
  return null;
};

/**
 * `\b\w+(?=\s*\()`: a whole word (giving characters back leaves a word character next, no `\s*\(`)
 * with a `(` after its spaces.
 */
const func: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    if (!isWord(text.charCodeAt(p))) continue;
    let e = p + 1;
    while (e < n && isWord(text.charCodeAt(e))) e++;
    // inside a word (`from` in the middle of one) there is no `\b`
    if (!isWord(at(text, p - 1)) && text.charCodeAt(skipSpace(text, e)) === OPEN_PAREN) {
      return { index: p, length: e - p };
    }
    p = e;
  }
  return null;
};

function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `\b\d+(?:\.\d+)?\b`: at a word that starts with a digit, the digits, then `.` and digits if a
 * non-word character follows them, else the digits alone if a non-word character follows them
 * (giving digits back leaves a digit next: no `\b`).
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    const c = text.charCodeAt(p);
    if (!isWord(c)) continue;
    if (isDigit(c) && !isWord(at(text, p - 1))) {
      const e = digitsEnd(text, p + 1);
      if (text.charCodeAt(e) === DOT && isDigit(at(text, e + 1))) {
        const f = digitsEnd(text, e + 2);
        if (!isWord(at(text, f))) return { index: p, length: f - p };
      }
      if (!isWord(at(text, e))) return { index: p, length: e - p };
    }
    // the rest of the word: no boundary inside it
    while (p + 1 < n && isWord(text.charCodeAt(p + 1))) p++;
  }
  return null;
};

/** `[-+*\/%!=<>]` */
const OPERATOR_CHAR = new Uint8Array(128);
for (const ch of "-+*/%!=<>") OPERATOR_CHAR[ch.charCodeAt(0)] = 1;

/** `gt|gte|lt|lte` with `\b` after: the whole word. */
function isComparison(text: string, p: number, e: number): boolean {
  const len = e - p;
  const c = text.charCodeAt(p);
  if ((c !== 0x67 && c !== 0x6c) || text.charCodeAt(p + 1) !== 0x74) return false;
  return len === 2 || (len === 3 && text.charCodeAt(p + 2) === 0x65);
}

/**
 * `\.\.[<*!]?|->|--|\+\+|&&|\|\||\?{1,2}|[-+*\/%!=<>]=?|\b(?:gt|gte|lt|lte)\b`: at the leftmost
 * character that starts one, the first alternative that matches there.
 */
const operator: Matcher = (text, from): Match | null => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    const c = text.charCodeAt(p);
    const d = at(text, p + 1);
    switch (c) {
      case DOT:
        if (d === DOT) {
          const e = at(text, p + 2);
          return { index: p, length: e === LESS || e === 0x2a || e === 0x21 ? 3 : 2 };
        }
        continue;
      case 0x2d: // -
        if (d === GREATER || d === 0x2d) return { index: p, length: 2 };
        break;
      case 0x2b: // +
        if (d === 0x2b) return { index: p, length: 2 };
        break;
      case 0x26: // &
        if (d === 0x26) return { index: p, length: 2 };
        continue;
      case 0x7c: // |
        if (d === 0x7c) return { index: p, length: 2 };
        continue;
      case QUESTION:
        return { index: p, length: d === QUESTION ? 2 : 1 };
    }
    if (c < 128 && OPERATOR_CHAR[c]) return { index: p, length: d === 0x3d ? 2 : 1 };
    if (isWord(c)) {
      let e = p + 1;
      while (e < n && isWord(text.charCodeAt(e))) e++;
      if (!isWord(at(text, p - 1)) && isComparison(text, p, e)) return { index: p, length: e - p };
      p = e - 1;
    }
  }
  return null;
};

/** An interpolation in a string: its `${` and `}`, and the expression (`rest`, set below). */
const interpolationInside: Grammar = {
  "interpolation-punctuation": { match: interpolationPunctuation, alias: "punctuation" },
};

/** prism-ftl.js's `ftl`: an expression (a directive's or an interpolation's content). */
export const ftlExpression: Grammar = {
  comment: { match: comment },
  string: [
    { match: rawString, greedy: true },
    {
      match: string,
      greedy: true,
      inside: { interpolation: { match: interpolation, inside: interpolationInside } },
    },
  ],
  keyword: { match: words(["as"]) },
  boolean: { match: words(["false", "true"]) },
  "builtin-function": { match: builtinFunction, alias: "function" },
  function: { match: func },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf(",;.:()[]{}") },
};
interpolationInside.rest = ftlExpression;

/** `Prism.languages.ftl`: what each tag is tokenized with. */
export const ftl: Grammar = {
  "ftl-comment": { match: ftlComment, alias: "comment" },
  "ftl-directive": {
    match: ftlDirective,
    inside: {
      directive: { match: directive, alias: "keyword" },
      punctuation: { match: directivePunctuation },
      content: { match: content, alias: "ftl", inside: ftlExpression },
    },
  },
  "ftl-interpolation": {
    match: ftlInterpolation,
    inside: {
      punctuation: { match: interpolationPunctuation },
      content: { match: content, alias: "ftl", inside: ftlExpression },
    },
  },
};

/** The `-->` positions of a code, listed once (the tag pattern looks them up again and again). */
function commentCloses(code: string): Int32Array {
  const found: number[] = [];
  for (let i = code.indexOf("-->"); i >= 0; i = code.indexOf("-->", i + 1)) found.push(i);
  return Int32Array.from(found);
}

/**
 * The hook's pattern, `<#--[\s\S]*?-->|<\/?[#@][a-zA-Z](?:<expr>)*?>|\$\{(?:<expr>)*?\}` (`gi`):
 * at the first `<` or `$` from which one matches, a comment (to the first `-->` after `<#--`),
 * else a directive up to the first `>` between items, else an interpolation up to the first `}`
 * between items. Its scans are memoized for the code (a failed tag's scan is the scan a later
 * start rejoins: `${${${…` without a `}`).
 */
export function ftlTags(): Matcher {
  const memos = new Map<string, Map<number, number>>();
  let closes: Int32Array | undefined;
  let code = "";
  const scans: Scans = {
    handle: (_text, kind) => () => {
      let m = memos.get(kind);
      if (!m) memos.set(kind, (m = new Map()));
      return m;
    },
    commentClose: (_text, from) => {
      closes ??= commentCloses(code);
      let lo = 0;
      let hi = closes.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (closes[mid]! < from) lo = mid + 1;
        else hi = mid;
      }
      return lo < closes.length ? closes[lo]! : -1;
    },
  };
  let lt = -2;
  let dollar = -2;
  return (text, from): Match | null => {
    code = text;
    for (;;) {
      if (lt !== -1 && lt < from) lt = text.indexOf("<", from);
      if (dollar !== -1 && dollar < from) dollar = text.indexOf("$", from);
      const p = lt < 0 ? dollar : dollar < 0 ? lt : Math.min(lt, dollar);
      if (p < 0) return null;
      from = p + 1;
      if (p === lt) {
        if (text.startsWith("#--", p + 1)) {
          const close = scans.commentClose(text, p + 4);
          if (close >= 0) return { index: p, length: close + 3 - p };
        }
        const k = text.charCodeAt(p + 1) === SLASH ? p + 2 : p + 1;
        const c = at(text, k);
        if ((c === HASH || c === AT) && isAsciiLetter(at(text, k + 1))) {
          const close = exprEnd(text, k + 2, GREATER, scans);
          if (close >= 0) return { index: p, length: close + 1 - p };
        }
      } else if (text.charCodeAt(p + 1) === OPEN_BRACE) {
        const close = exprEnd(text, p + 2, CLOSE_BRACE, scans);
        if (close >= 0) return { index: p, length: close + 1 - p };
      }
    }
  };
}

export const definition: LanguageDefinition = {
  prism: "ftl",
  grammar: ftl,
  tokenize: (text, name) => tokenizeTemplating(text, name, "ftl", ftl, ftlTags),
};
