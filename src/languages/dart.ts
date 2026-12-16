// Dart as Obsidian has it: prism-dart.js, which extends clike (no other component changes it).
// Token types in Obsidian's order (`scripts/dump-grammar.ts dart 3`): clike's comments, Dart's
// `string-literal` (greedy, with interpolations whose expression is Dart again), `metadata`,
// `generics`, two `class-name` patterns, two `keyword` patterns, clike's `boolean`, `function`
// and `number`, Dart's `operator`, and clike's `punctuation`. clike's `string` is set to
// undefined by `insertBefore` (the key stays, Prism skips it), so it is left out here.
import { at, isLineTerminator, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextOccurrence } from "../core/textindex";
import { clikeMatchers } from "./clike";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const QUOTE = 0x22;
const DOLLAR = 0x24;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const DOT = 0x2e;

/** `[a-z]` (no `i` flag) */
function isLower(c: number): boolean {
  return c >= 0x61 && c <= 0x7a;
}

/** `[A-Z]` (no `i` flag) */
function isUpper(c: number): boolean {
  return c >= 0x41 && c <= 0x5a;
}

/** The end of the `\w*` run from `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

// -------------------------------------------------------------------------------------- strings

/**
 * `(["'])(?:\\.|(?!\2)[^\\\r\n])*` from `k` (after the opening quote): the position of the quote
 * the body stops at, or -1 (a CR or LF, a backslash before a line terminator, U+2028 included, or
 * the end). The units have no choices, so where the body from a position stops doesn't depend on
 * where the string started: memoized, one memo per quote kind.
 */
function bodyStop(text: string, q: number, k: number): number {
  return memoized(memo(text, q === QUOTE ? "dart-dq" : "dart-sq"), k, (i) => {
    if (i >= text.length) return { done: -1 };
    const c = text.charCodeAt(i);
    if (c === q) return { done: i };
    if (c === BACKSLASH) {
      if (i + 1 >= text.length || isLineTerminator(text.charCodeAt(i + 1))) return { done: -1 };
      return i + 2;
    }
    return c === 0x0a || c === 0x0d ? { done: -1 } : i + 1;
  });
}

/**
 * `(?:("""|''')[\s\S]*?\1|(["'])(?:\\.|(?!\2)[^\\\r\n])*\2(?!\2))` at `q` (a quote): the end, or
 * -1. A triple quote closes at the next triple quote of its kind (lazy); without one, the second
 * alternative takes the empty string `""`, which the third quote then fails (`(?!\2)`). A single
 * quote closes at the quote its body stops at, unless another of its kind follows: giving units
 * back can't put a quote next (no unit starts with one).
 */
function stringEnd(text: string, q: number): number {
  const c = text.charCodeAt(q);
  if (at(text, q + 1) === c && at(text, q + 2) === c) {
    const close = nextOccurrence(text, c === QUOTE ? '"""' : "'''", q + 3);
    return close < 0 ? -1 : close + 3;
  }
  const stop = bodyStop(text, c, q + 1);
  return stop >= 0 && at(text, stop + 1) !== c ? stop + 1 : -1;
}

/** The first `"` or `'` at `from` or later (by lookup: the pattern is greedy), or -1. */
function nextQuote(text: string, from: number): number {
  const d = nextOccurrence(text, '"', from);
  const s = nextOccurrence(text, "'", from);
  return d < 0 ? s : s < 0 ? d : Math.min(d, s);
}

/**
 * `string-literal` (greedy): `r?` and a string. The `r` is taken when it is there (at `from` or
 * later) and the string after it matches; otherwise the match starts at the quote. Starts are
 * an `r` right before a quote, or the quote, so they come in the order of the quotes.
 */
const stringLiteral: Matcher = (text, from) => {
  for (let q = nextQuote(text, from); q >= 0; q = nextQuote(text, q + 1)) {
    const end = stringEnd(text, q);
    if (end < 0) continue;
    const start = q - 1 >= from && text.charCodeAt(q - 1) === 0x72 ? q - 1 : q;
    return { index: start, length: end - start };
  }
  return null;
};

// -------------------------------------------------------------------------------- interpolation

/**
 * `\{(?:[^{}]|\{[^{}]*\})*\}` at `k` (a `{`): the end, or -1. The loop takes characters that
 * aren't braces and inner `{…}` that hold no brace; it stops at a `}` (the end) or at a `{`
 * whose next brace is another `{` (no match: giving units back puts no `}` next).
 */
function bracesEnd(text: string, k: number): number {
  for (let i = k + 1; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === CLOSE_BRACE) return i + 1;
    if (c !== OPEN_BRACE) continue;
    let j = i + 1;
    while (j < text.length) {
      const d = text.charCodeAt(j);
      if (d === OPEN_BRACE || d === CLOSE_BRACE) break;
      j++;
    }
    if (at(text, j) !== CLOSE_BRACE) return -1;
    i = j;
  }
  return -1;
}

/**
 * `((?:^|[^\\])(?:\\{2})*)\$(?:\w+|\{(?:[^{}]|\{[^{}]*\})*\})` (lookbehind). The group is one
 * character that isn't a backslash (or the start of the text) and an even number of
 * backslashes: for a `$` at `p` after a run of backslashes (the whole run: a shorter one leaves a
 * backslash before it), the run has to be even, and the match starts at the character before it
 * (or at 0 when the run reaches the start), which has to be `from` or later. Those starts are in
 * the order of the `$`s.
 */
const interpolation: Matcher = (text, from) => {
  for (let p = text.indexOf("$", from); p >= 0; p = text.indexOf("$", p + 1)) {
    let r = p;
    while (r > 0 && text.charCodeAt(r - 1) === BACKSLASH) r--;
    if ((p - r) % 2 !== 0) continue;
    const start = r === 0 ? 0 : r - 1;
    if (start < from) continue;
    const c = at(text, p + 1);
    if (c >= 0 && isWord(c)) return { index: p, length: wordEnd(text, p + 2) - p };
    if (c !== OPEN_BRACE) continue;
    const end = bracesEnd(text, p + 1);
    if (end >= 0) return { index: p, length: end - p };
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

// ------------------------------------------------------------------------------------- metadata

/** `@\w+` */
const metadata: Matcher = (text, from) => {
  for (let p = text.indexOf("@", from); p >= 0; p = text.indexOf("@", p + 1)) {
    const e = wordEnd(text, p + 1);
    if (e > p + 1) return { index: p, length: e - p };
  }
  return null;
};

// ------------------------------------------------------------------------------------- generics

/** `[\w\s,.&?]` */
function isGenericChar(c: number): boolean {
  return isWord(c) || isSpace(c) || c === 0x2c || c === DOT || c === 0x26 || c === 0x3f;
}

/**
 * `<(?:S|<(?:S|<(?:S|<S*>)*>)*>)*>` (`S` = `[\w\s,.&?]`) at `k` (a `<`, at nesting `level`, 1 to
 * 4): the end, or -1. A unit is a character of `S` or a nested `<…>` (below level 4). Nothing
 * that starts a unit is a `>`, and a nested `<…>` has one way to match, so the loop stops at the
 * first character it can't take: a `>` closes it, anything else (a nested `<` that fails) fails
 * it.
 */
function angleEnd(text: string, k: number, level: number): number {
  let i = k + 1;
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (c === 0x3e) return i + 1;
    if (c === 0x3c) {
      if (level === 4) return -1;
      i = angleEnd(text, i, level + 1);
      if (i < 0) return -1;
    } else if (isGenericChar(c)) i++;
    else return -1;
  }
  return -1;
}

/** `generics`: the first `<` that starts one. */
const generics: Matcher = (text, from) => {
  for (let p = text.indexOf("<", from); p >= 0; p = text.indexOf("<", p + 1)) {
    const end = angleEnd(text, p, 1);
    if (end >= 0) return { index: p, length: end - p };
  }
  return null;
};

// ---------------------------------------------------------------------------------- class names

/**
 * A unit of `(?:[a-z]\w*\s*\.\s*)*` (`upper` false) or `(?:[A-Z]\w*\s*\.\s*)*` (`upper` true)
 * at `k`: the position after it, or -1. The word is all of it and the spaces all of them (giving
 * any back puts a word character or a space where a `.`, a space or a letter has to be).
 */
function unitEnd(text: string, k: number, upper: boolean): number {
  const c = at(text, k);
  if (!(upper ? isUpper(c) : isLower(c))) return -1;
  const s = skipSpace(text, wordEnd(text, k + 1));
  return at(text, s) === DOT ? skipSpace(text, s + 1) : -1;
}

/**
 * The package prefix `(?:[a-z]\w*\s*\.\s*)*(?:[A-Z]\w*\s*\.\s*)*` from `b`: the positions the
 * name can start at, in the order backtracking tries them (the last first). The lower-case units
 * are all taken (giving one back leaves a lower-case letter where the upper-case units and the
 * name need an upper-case one); the upper-case units are given back one by one.
 */
function namePositions(text: string, b: number): number[] {
  let k = b;
  for (let e = unitEnd(text, k, false); e >= 0; e = unitEnd(text, k, false)) k = e;
  const positions = [k];
  for (let e = unitEnd(text, k, true); e >= 0; e = unitEnd(text, k, true)) {
    k = e;
    positions.push(k);
  }
  return positions;
}

/**
 * `[A-Z](?:[\d_A-Z]*[a-z]\w*)?\b` at `p`: the end, or -1. The group takes the run of digits, `_`
 * and capitals and needs a lower-case letter after it (giving back the run puts one of those
 * there), then the rest of the word, which ends at a `\b`. Without the group, `\b` has to follow
 * the capital.
 */
function nameEnd(text: string, p: number): number {
  if (!isUpper(at(text, p))) return -1;
  let r = p + 1;
  for (;;) {
    const c = at(text, r);
    if (c === 0x5f || (c >= 0x30 && c <= 0x39) || isUpper(c)) r++;
    else break;
  }
  if (isLower(at(text, r))) return wordEnd(text, r + 1);
  const next = at(text, p + 1);
  return next >= 0 && isWord(next) ? -1 : p + 1;
}

/**
 * `[A-Z]\w*(?=\s+\w+\s*[;,=()])` at `p`: the end, or -1. The word is all of it (giving any back
 * puts a word character where `\s+` needs a space); in the lookahead, the spaces, the word and
 * the spaces are all of them for the same reason.
 */
function variableTypeEnd(text: string, p: number): number {
  if (!isUpper(at(text, p))) return -1;
  const w = wordEnd(text, p + 1);
  const s = skipSpace(text, w);
  if (s === w) return -1;
  const v = wordEnd(text, s);
  if (v === s) return -1;
  const c = at(text, skipSpace(text, v));
  return c === 0x3b || c === 0x2c || c === 0x3d || c === 0x28 || c === 0x29 ? w : -1;
}

/**
 * `(^|[^\w.])` + the package prefix + a name (`name` gives its end at a position, or -1): the
 * lookbehind is the start of the text (when `from` is 0) or a character that is neither a word
 * character nor a `.`, at `from` or later, so the match starts at a word start after it. The
 * name is tried at each position the prefix leaves, the last first. A start that fails fails at
 * every later start on its prefix before the last position too (they leave the same positions,
 * or fewer), so the search moves on to the last one, which is a start of its own (lower-case
 * units may follow upper-case ones there: `A . b . C`).
 */
function className(name: (text: string, p: number) => number, lastOnly: boolean): Matcher {
  return (text, from) => {
    const n = text.length;
    for (let b = from; b < n; b++) {
      const c = text.charCodeAt(b);
      if (!isWord(c)) continue;
      const lookbehind =
        b === 0
          ? from === 0
          : b - 1 >= from && text.charCodeAt(b - 1) !== DOT && !isWord(at(text, b - 1));
      if (lookbehind && (isLower(c) || isUpper(c))) {
        const positions = namePositions(text, b);
        for (let j = positions.length - 1; j >= (lastOnly ? positions.length - 1 : 0); j--) {
          const end = name(text, positions[j]!);
          if (end >= 0) return { index: b, length: end - b } satisfies Match;
        }
        // on to the last position (where the prefix stopped: it fails there too, and quickly)
        const last = positions[positions.length - 1]!;
        if (last > b) {
          b = last - 1;
          continue;
        }
      }
      // past the word
      while (b + 1 < n && isWord(text.charCodeAt(b + 1))) b++;
    }
    return null;
  };
}

/**
 * `^[a-z]\w*(?:\s*\.\s*[a-z]\w*)*(?:\s*\.)?` (no `m` flag): at the start of the text only. Each
 * unit is a `.` between spaces and a lower-case word; then a last `.` after spaces if there is
 * one. All greedy, and everything after the first word is optional, so the first path matches.
 */
const namespace: Matcher = (text, from) => {
  if (from !== 0 || !isLower(at(text, 0))) return null;
  let k = wordEnd(text, 1);
  for (;;) {
    const s = skipSpace(text, k);
    if (at(text, s) !== DOT) return { index: 0, length: k };
    const t = skipSpace(text, s + 1);
    if (!isLower(at(text, t))) return { index: 0, length: s + 1 };
    k = wordEnd(text, t + 1);
  }
};

// -------------------------------------------------------------------------------------- keyword

/** `\b(?:async|sync|yield)\*`: one of the words at a word start, then a `*`. */
const starKeyword: Matcher = (text, from) => {
  for (let p = text.indexOf("*", from); p >= 0; p = text.indexOf("*", p + 1)) {
    for (const w of ["async", "sync", "yield"]) {
      const s = p - w.length;
      if (s >= from && text.startsWith(w, s) && !isWord(at(text, s - 1)))
        return { index: s, length: w.length + 1 };
    }
  }
  return null;
};

const KEYWORDS = [
  "abstract",
  "assert",
  "async",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "covariant",
  "default",
  "deferred",
  "do",
  "dynamic",
  "else",
  "enum",
  "export",
  "extends",
  "extension",
  "external",
  "factory",
  "final",
  "finally",
  "for",
  "get",
  "hide",
  "if",
  "implements",
  "import",
  "in",
  "interface",
  "library",
  "mixin",
  "new",
  "null",
  "on",
  "operator",
  "part",
  "rethrow",
  "return",
  "set",
  "show",
  "static",
  "super",
  "switch",
  "sync",
  "this",
  "throw",
  "try",
  "typedef",
  "var",
  "void",
  "while",
  "with",
  "yield",
];

// ------------------------------------------------------------------------------------- operator

/**
 * The symbol alternatives of `operator` at `i`: `\+\+|--|&&|\|\||<<=?|>>=?|~(?:\/=?)?|
 * [+\-*\/%&^|=!<>]=?|\?`. The length, or 0.
 */
function operatorLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const next = at(text, i + 1);
  switch (c) {
    case 0x2b: // +
    case 0x2d: // -
    case 0x26: // &
    case 0x7c: // |
      return next === c || next === 0x3d ? 2 : 1;
    case 0x3c: // <
    case 0x3e: // >
      if (next === c) return at(text, i + 2) === 0x3d ? 3 : 2;
      return next === 0x3d ? 2 : 1;
    case 0x7e: // ~
      if (next !== 0x2f) return 1;
      return at(text, i + 2) === 0x3d ? 3 : 2;
    case 0x2a: // *
    case 0x2f: // /
    case 0x25: // %
    case 0x5e: // ^
    case 0x3d: // =
    case 0x21: // !
      return next === 0x3d ? 2 : 1;
    case 0x3f: // ?
      return 1;
    default:
      return 0;
  }
}

/**
 * `operator`: at a word start, `is!` (no `\b` after it), then `as` or `is` as whole words; else a
 * symbol.
 */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (isWord(c)) {
      if (i === 0 || !isWord(text.charCodeAt(i - 1))) {
        if (c === 0x69 && at(text, i + 1) === 0x73) {
          if (at(text, i + 2) === 0x21) return { index: i, length: 3 };
          if (!isWord(at(text, i + 2))) return { index: i, length: 2 };
        }
        if (c === 0x61 && at(text, i + 1) === 0x73 && !isWord(at(text, i + 2)))
          return { index: i, length: 2 };
      }
      while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
      continue;
    }
    const length = operatorLength(text, i);
    if (length > 0) return { index: i, length };
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

/** Dart's matchers. */
export const dartMatchers = {
  stringLiteral,
  interpolation,
  interpolationPunctuation,
  rest,
  metadata,
  generics,
  className: className(nameEnd, false),
  variableType: className(variableTypeEnd, true),
  namespace,
  starKeyword,
  keyword: words(KEYWORDS),
  operator,
};

const c = clikeMatchers;
const d = dartMatchers;

/** Inside a class name: its lower-case package prefix. */
const classNameInside: Grammar = {
  namespace: { match: d.namespace, inside: { punctuation: { match: oneOf(".") } } },
};

/** prism-dart.js's `className`, also inside `generics`. */
const classNamePattern: Pattern = { match: d.className, inside: classNameInside };

/** prism-dart.js's `keywords`, also inside `generics`. */
const keywords: Pattern[] = [{ match: d.starKeyword }, { match: d.keyword }];

/** The expression of an interpolation: Dart again (set below, once `dart` exists). */
const expression: Pattern = { match: d.rest };

export const dart: Grammar = {
  comment: [
    { match: c.blockComment, greedy: true },
    { match: c.lineComment, greedy: true },
  ],
  "string-literal": {
    match: d.stringLiteral,
    greedy: true,
    inside: {
      interpolation: {
        match: d.interpolation,
        inside: { punctuation: { match: d.interpolationPunctuation }, expression },
      },
      string: { match: d.rest },
    },
  },
  metadata: { match: d.metadata, alias: "function" },
  generics: {
    match: d.generics,
    inside: {
      "class-name": classNamePattern,
      keyword: keywords,
      punctuation: { match: oneOf("<>(),.:") },
      operator: { match: oneOf("?&|") },
    },
  },
  "class-name": [classNamePattern, { match: d.variableType, inside: classNameInside }],
  keyword: keywords,
  boolean: { match: c.boolean },
  function: { match: c.function },
  number: { match: c.number },
  operator: { match: d.operator },
  punctuation: { match: c.punctuation },
};

expression.inside = dart;

export const definition: LanguageDefinition = { prism: "dart", grammar: dart };
