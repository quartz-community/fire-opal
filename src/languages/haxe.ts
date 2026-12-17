// Haxe as Obsidian has it: prism-haxe.js, which extends clike (no other component changes it).
// Token types in Obsidian's order (`scripts/dump-grammar.ts haxe 3`): clike's comments, Haxe's
// `string-interpolation` (greedy, apostrophes, with `$name` and `${…}` whose expression is Haxe
// again), `string` (greedy, double quotes), `regex` (greedy, `~/…/flags`), two `class-name`
// patterns, `preprocessor`, `metadata`, `reification`, `keyword`, clike's `boolean`, Haxe's
// `function` (greedy, `i` flag), clike's `number`, Haxe's `operator` and clike's `punctuation`.
// Obsidian loads `regex` after `haxe`, so `regex-source` has no inside grammar.
import { at, isDigit, isLineTerminator, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import { clikeMatchers } from "./clike";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const QUOTE = 0x22;
const DOLLAR = 0x24;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const SLASH = 0x2f;
const DOT = 0x2e;

/** The end of the `\w*` run from `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `[A-Z]` (no `i` flag) */
function isUpper(c: number): boolean {
  return c >= 0x41 && c <= 0x5a;
}

/** `[a-z]` (no `i` flag) */
function isLower(c: number): boolean {
  return c >= 0x61 && c <= 0x7a;
}

// -------------------------------------------------------------------------------------- strings

/**
 * `(?:[^q\\]|\\[\s\S])*q` from `k` (after the opening quote `q`): the position of the closing
 * quote, or -1 (a backslash at the end, or no closing quote). Line breaks are fine. The units
 * have no choices (giving one back puts a backslash or a non-quote next), so where the body from
 * a position ends doesn't depend on where the string started: memoized, one memo per quote kind.
 */
function bodyClose(text: string, q: number, k: number): number {
  // a step runs to the next quote or backslash: the positions after escapes are where scans
  // from different starts meet
  return memoized(memo(text, q === QUOTE ? "haxe-dq" : "haxe-sq"), k, (i) => {
    const n = text.length;
    for (; i < n; i++) {
      const c = text.charCodeAt(i);
      if (c === q) return { done: i };
      if (c === BACKSLASH) return i + 1 >= n ? { done: -1 } : i + 2;
    }
    return { done: -1 };
  });
}

/**
 * `q(?:[^q\\]|\\[\s\S])*q` (greedy): the first quote `q` that starts a closed string. When one
 * doesn't, every later quote is the escaped character of an escape in its body (else the body
 * would have closed there), so the body from after it is the same scan's rest and fails too.
 */
function quoted(quote: string): Matcher {
  const q = quote.charCodeAt(0);
  return (text, from) => {
    const p = nextOccurrence(text, quote, from);
    if (p < 0) return null;
    const close = bodyClose(text, q, p + 1);
    return close < 0 ? null : { index: p, length: close + 1 - p };
  };
}

// -------------------------------------------------------------------------------- interpolation

/**
 * `(^|[^\\])\$(?:\w+|\{[^{}]+\})` (lookbehind): a `$` at the start of the text (when `from` is 0)
 * or after a character that isn't a backslash, at `from` or later; then a word, or braces around
 * at least one character that is no brace. The regex's starts (the character before each `$`)
 * are in the order of the `$`s.
 */
const interpolation: Matcher = (text, from) => {
  for (let p = text.indexOf("$", from); p >= 0; p = text.indexOf("$", p + 1)) {
    if (p === 0 ? from !== 0 : p - 1 < from || text.charCodeAt(p - 1) === BACKSLASH) continue;
    const c = at(text, p + 1);
    if (c >= 0 && isWord(c)) return { index: p, length: wordEnd(text, p + 2) - p };
    if (c !== OPEN_BRACE) continue;
    let j = p + 2;
    while (j < text.length) {
      const d = text.charCodeAt(j);
      if (d === OPEN_BRACE || d === CLOSE_BRACE) break;
      j++;
    }
    if (j > p + 2 && at(text, j) === CLOSE_BRACE) return { index: p, length: j + 1 - p };
  }
  return null;
};

/** `^\$\{?|\}$` (no `m` flag): a `$` (and a `{`) at the start of the text, else a final `}`. */
const interpolationPunctuation: Matcher = (text, from) => {
  if (from === 0 && at(text, 0) === DOLLAR)
    return { index: 0, length: at(text, 1) === OPEN_BRACE ? 2 : 1 };
  const last = text.length - 1;
  if (last >= from && text.charCodeAt(last) === CLOSE_BRACE) return { index: last, length: 1 };
  return null;
};

/** `[\s\S]+` */
const rest: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

// ---------------------------------------------------------------------------------------- regex

/**
 * `~\/(?:[^\/\\\r\n]|\\.)+\/[a-z]*` at `q` (a `~/`): the end, or -1. The body stops at the first
 * `/` that isn't escaped (it needs a unit before it), at a CR or LF (U+2028 and U+2029 are body
 * characters), or at a backslash before a line terminator (all four) or the end: no unit ends
 * where a `/` would be next if given back.
 */
function regexEnd(text: string, q: number): number {
  let k = q + 2;
  for (;;) {
    if (k >= text.length) return -1;
    const c = text.charCodeAt(k);
    if (c === SLASH) break;
    if (c === BACKSLASH) {
      if (k + 1 >= text.length || isLineTerminator(text.charCodeAt(k + 1))) return -1;
      k += 2;
    } else if (c === 0x0a || c === 0x0d) return -1;
    else k++;
  }
  if (k === q + 2) return -1;
  k++;
  while (k < text.length && isLower(text.charCodeAt(k))) k++;
  return k;
}

/**
 * `regex` (greedy): the first `~/` that starts one. Searched again after every match, so the
 * search from a position is memoized on the whole text: the first match from a position doesn't
 * depend on where the search started.
 */
const regex: Matcher = (text, from) => {
  let end = -1;
  const start = memoized(memo(text, "haxe-regex"), from, (k) => {
    const q = nextOccurrence(text, "~/", k);
    if (q < 0) return { done: -1 };
    const e = regexEnd(text, q);
    if (e < 0) return q + 1;
    end = e;
    return { done: q };
  });
  if (start < 0) return null;
  if (end < 0) end = regexEnd(text, start);
  return { index: start, length: end - start };
};

/**
 * `\b[a-z]+$` (no `m` flag): the run of lower-case letters that ends the text, from its start,
 * which has to be `from` or later and a `\b` (a later start has a letter before it).
 */
const regexFlags: Matcher = (text, from) => {
  let r = text.length;
  while (r > 0 && isLower(text.charCodeAt(r - 1))) r--;
  if (r === text.length || r < from || isWord(at(text, r - 1))) return null;
  return { index: r, length: text.length - r };
};

/**
 * `^(~\/)[\s\S]+(?=\/$)` (lookbehind, no `m` flag): from 0 only; the greedy body gives back to
 * the last character, which has to be a `/`, and keeps at least one.
 */
const regexSource: Matcher = (text, from) => {
  const n = text.length;
  if (from !== 0 || !text.startsWith("~/") || n < 4 || text.charCodeAt(n - 1) !== SLASH)
    return null;
  return { index: 2, length: n - 3 };
};

/** `^~\/|\/$` (no `m` flag) */
const regexDelimiter: Matcher = (text, from) => {
  if (from === 0 && text.startsWith("~/")) return { index: 0, length: 2 };
  const last = text.length - 1;
  if (last >= from && text.charCodeAt(last) === SLASH) return { index: last, length: 1 };
  return null;
};

// ---------------------------------------------------------------------------------- class names

const CLASS_KEYWORDS = [
  "abstract",
  "class",
  "enum",
  "extends",
  "implements",
  "interface",
  "new",
  "typedef",
];

/**
 * `(\b(?:abstract|class|enum|extends|implements|interface|new|typedef)\s+)[A-Z_]\w*`
 * (lookbehind): a keyword at a word start (no `\b` after it, but `\s+` has to follow), spaces,
 * then a capital or `_` and the rest of the word. None of the keywords is a prefix of another,
 * so one at most matches at a start; giving spaces back puts a space where the name starts.
 */
const classNameAfterKeyword: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const first = text.charCodeAt(s);
    if (!isWord(first)) continue;
    if (s === 0 || !isWord(text.charCodeAt(s - 1))) {
      for (const kw of CLASS_KEYWORDS) {
        if (!text.startsWith(kw, s)) continue;
        const k = s + kw.length;
        if (!isSpace(at(text, k))) break;
        const q = skipSpace(text, k);
        const c = at(text, q);
        if (isUpper(c) || c === 0x5f) return { index: q, length: wordEnd(text, q + 1) - q };
        break;
      }
    }
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

/** `\b[A-Z]\w*`: the first word that starts with a capital. */
const capitalized: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const e = wordEnd(text, s + 1);
    if (isUpper(c) && (s === 0 || !isWord(text.charCodeAt(s - 1))))
      return { index: s, length: e - s };
    s = e - 1;
  }
  return null;
};

// ------------------------------------------------------------- preprocessor, metadata, reification

const DIRECTIVES = ["else", "elseif", "end", "if"];

/**
 * `#(?:else|elseif|end|if)\b.*`: the alternatives in order, each needing a `\b` after it
 * (`#elseif` fails `else` and takes `elseif`), then the rest of the line.
 */
const preprocessor: Matcher = (text, from) => {
  for (let p = text.indexOf("#", from); p >= 0; p = text.indexOf("#", p + 1)) {
    for (const d of DIRECTIVES) {
      const k = p + 1 + d.length;
      if (text.startsWith(d, p + 1) && !isWord(at(text, k)))
        return { index: p, length: nextLineEnd(text, k) - p };
    }
  }
  return null;
};

/** `[\w.]` */
function isNameChar(c: number): boolean {
  return isWord(c) || c === DOT;
}

/**
 * `@:?[\w.]+`: the `:` is taken when it is there (giving it back puts a `:` where `[\w.]` has to
 * be), then the run.
 */
const metadata: Matcher = (text, from) => {
  for (let p = text.indexOf("@", from); p >= 0; p = text.indexOf("@", p + 1)) {
    let k = p + 1;
    if (at(text, k) === 0x3a) k++;
    let e = k;
    while (e < text.length && isNameChar(text.charCodeAt(e))) e++;
    if (e > k) return { index: p, length: e - p };
  }
  return null;
};

/** `\$(?:\w+|(?=\{))`: a `$` and a word, or a `$` alone before a `{`. */
const reification: Matcher = (text, from) => {
  for (let p = text.indexOf("$", from); p >= 0; p = text.indexOf("$", p + 1)) {
    const c = at(text, p + 1);
    if (c >= 0 && isWord(c)) return { index: p, length: wordEnd(text, p + 2) - p };
    if (c === OPEN_BRACE) return { index: p, length: 1 };
  }
  return null;
};

// -------------------------------------------------------------------------------------- keyword

const KEYWORDS = new Set([
  "abstract",
  "as",
  "break",
  "case",
  "cast",
  "catch",
  "class",
  "continue",
  "default",
  "do",
  "dynamic",
  "else",
  "enum",
  "extends",
  "extern",
  "final",
  "for",
  "from",
  "function",
  "if",
  "implements",
  "import",
  "in",
  "inline",
  "interface",
  "macro",
  "new",
  "null",
  "operator",
  "overload",
  "override",
  "package",
  "private",
  "public",
  "return",
  "static",
  "super",
  "switch",
  "throw",
  "to",
  "try",
  "typedef",
  "untyped",
  "using",
  "var",
  "while",
]);

/**
 * `\bthis\b|\b(?:abstract|…|while)(?!\.)\b`: at a word start, every alternative needs a `\b`
 * after it, so only the whole word can match: `this` always, a listed word unless a `.` follows.
 * The listed words all start with a lower-case letter.
 */
const keyword: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const e = wordEnd(text, s + 1);
    if (isLower(c) && e - s <= 10 && (s === 0 || !isWord(text.charCodeAt(s - 1)))) {
      const w = text.slice(s, e);
      if (w === "this" || (at(text, e) !== DOT && KEYWORDS.has(w)))
        return { index: s, length: e - s };
    }
    s = e - 1;
  }
  return null;
};

// ------------------------------------------------------------------------------------- function

/**
 * Whether `\b[a-z_]\w*(?=\s*(?:<[^<>]*>\s*)?\()` (`i` flag: ASCII letters of either case) has a
 * match at `s`. The word is all of it (giving any back puts a word character where the
 * lookahead needs a space, `<` or `(`), and so are the spaces. `[^<>]*` runs to the next angle
 * bracket, which has to be the `>`; nothing given back puts a `>` or `(` next, and without the
 * group the `<` is no `(`.
 */
function functionAt(text: string, s: number): boolean {
  const c = text.charCodeAt(s);
  if (isDigit(c) || (s > 0 && isWord(text.charCodeAt(s - 1)))) return false;
  let t = skipSpace(text, wordEnd(text, s + 1));
  if (at(text, t) === 0x3c) {
    const lt = nextOccurrence(text, "<", t + 1);
    const gt = nextOccurrence(text, ">", t + 1);
    if (gt < 0 || (lt >= 0 && lt < gt)) return false;
    t = skipSpace(text, gt + 1);
  }
  return at(text, t) === 0x28;
}

/**
 * `function` (greedy): the first word start where {@link functionAt} holds. Searched again after
 * every match (and from every fragment after a match inside a token), so the search from a
 * position is memoized on the whole text.
 */
const functionName: Matcher = (text, from) => {
  // a step is a word (or the non-word characters before it), so scans from different starts
  // meet at word ends
  const start = memoized(memo(text, "haxe-function"), from, (k) => {
    const n = text.length;
    while (k < n && !isWord(text.charCodeAt(k))) k++;
    if (k >= n) return { done: -1 };
    if (functionAt(text, k)) return { done: k };
    return wordEnd(text, k + 1);
  });
  return start < 0 ? null : { index: start, length: wordEnd(text, start + 1) - start };
};

// ------------------------------------------------------------------------------------- operator

/**
 * `\.{3}|\+\+|--|&&|\|\||->|=>|(?:<<?|>{1,3}|[-+*\/%!=&|^])=?|[?:~]` at `i`: the length, or 0.
 */
function operatorLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const next = at(text, i + 1);
  const eq = (k: number) => (at(text, i + k) === 0x3d ? k + 1 : k);
  switch (c) {
    case DOT:
      return next === DOT && at(text, i + 2) === DOT ? 3 : 0;
    case 0x2b: // +
    case 0x26: // &
    case 0x7c: // |
      return next === c ? 2 : eq(1);
    case 0x2d: // -
      return next === c || next === 0x3e ? 2 : eq(1);
    case 0x3d: // =
      return next === 0x3e ? 2 : eq(1);
    case 0x3c: // <
      return eq(next === 0x3c ? 2 : 1);
    case 0x3e: {
      // >
      let k = 1;
      while (k < 3 && at(text, i + k) === 0x3e) k++;
      return eq(k);
    }
    case 0x2a: // *
    case SLASH:
    case 0x25: // %
    case 0x21: // !
    case 0x5e: // ^
      return eq(1);
    case 0x3f: // ?
    case 0x3a: // :
    case 0x7e: // ~
      return 1;
    default:
      return 0;
  }
}

const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const length = operatorLength(text, i);
    if (length > 0) return { index: i, length };
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

/** Haxe's matchers. */
export const haxeMatchers = {
  stringInterpolation: quoted("'"),
  interpolation,
  interpolationPunctuation,
  rest,
  string: quoted('"'),
  regex,
  regexFlags,
  regexSource,
  regexDelimiter,
  classNameAfterKeyword,
  capitalized,
  preprocessor,
  metadata,
  reification,
  keyword,
  function: functionName,
  operator,
};

const c = clikeMatchers;
const h = haxeMatchers;

/** The expression of an interpolation: Haxe again (set below, once `haxe` exists). */
const expression: Pattern = { match: h.rest };

export const haxe: Grammar = {
  comment: [
    { match: c.blockComment, greedy: true },
    { match: c.lineComment, greedy: true },
  ],
  "string-interpolation": {
    match: h.stringInterpolation,
    greedy: true,
    inside: {
      interpolation: {
        match: h.interpolation,
        inside: {
          "interpolation-punctuation": { match: h.interpolationPunctuation, alias: "punctuation" },
          expression,
        },
      },
      string: { match: h.rest },
    },
  },
  string: { match: h.string, greedy: true },
  regex: {
    match: h.regex,
    greedy: true,
    inside: {
      "regex-flags": { match: h.regexFlags },
      "regex-source": { match: h.regexSource, alias: "language-regex" },
      "regex-delimiter": { match: h.regexDelimiter },
    },
  },
  "class-name": [{ match: h.classNameAfterKeyword }, { match: h.capitalized }],
  preprocessor: { match: h.preprocessor, alias: "property" },
  metadata: { match: h.metadata, alias: "symbol" },
  reification: { match: h.reification, alias: "important" },
  keyword: { match: h.keyword },
  boolean: { match: c.boolean },
  function: { match: h.function, greedy: true },
  number: { match: c.number },
  operator: { match: h.operator },
  punctuation: { match: c.punctuation },
};

expression.inside = haxe;

export const definition: LanguageDefinition = { prism: "haxe", grammar: haxe };
