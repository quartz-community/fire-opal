// Groovy as Obsidian has it: prism-groovy.js, which extends clike (no other component changes it,
// and in prismjs 1.30.0 it has no hook). Token types in Obsidian's order
// (`scripts/dump-grammar.ts groovy 3`): clike's comments, `shebang` and `interpolation-string`
// (inserted before `string`), Groovy's `string`, clike's `class-name`, Groovy's `keyword`, clike's
// `boolean`, `annotation` (inserted before `function`), clike's `function`, Groovy's `number` and
// `operator`, `spock-block` (inserted before `punctuation`) and Groovy's `punctuation`.
import { at, isBoundary, isDigit, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import { clikeMatchers } from "./clike";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const QUOTE = 0x22;
const APOSTROPHE = 0x27;
const SLASH = 0x2f;
const DOLLAR = 0x24;
const DOT = 0x2e;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;

// --------------------------------------------------------------------------------------- shebang

/** `#!.+` (greedy): a `#!` with at least one character of its line after it, to the line's end. */
const shebang: Matcher = (text, from) => {
  for (let p = nextOccurrence(text, "#!", from); p >= 0; p = nextOccurrence(text, "#!", p + 1)) {
    const c = at(text, p + 2);
    if (c < 0 || isLineTerminator(c)) continue;
    return { index: p, length: nextLineEnd(text, p + 3) - p };
  }
  return null;
};

// -------------------------------------------------------------------------------------- strings

/** The memo names of the scans, by quote character. */
const TRIPLE_MEMO: Record<number, string> = {
  [QUOTE]: "groovy-triple-dq",
  [APOSTROPHE]: "groovy-triple-sq",
};
const QUOTED_MEMO: Record<number, string> = {
  [QUOTE]: "groovy-dq",
  [APOSTROPHE]: "groovy-sq",
  [SLASH]: "groovy-slash",
};

/**
 * `QQQ(?:[^\\]|\\[\s\S])*?QQQ` at `p` (three quotes `q`): the end, or -1. A unit is a backslash
 * and any character, or any other character, so the units have no choices; the lazy loop tries
 * the closing quotes before each unit: the first three quotes the units reach close it. A
 * backslash at the end of the text, or no closing quotes, fails it. Where the body from a position
 * ends doesn't depend on where the string started: memoized.
 */
function tripleQuotedEnd(text: string, p: number, q: number): number {
  return memoized(memo(text, TRIPLE_MEMO[q]!), p + 3, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === q && at(text, k + 1) === q && at(text, k + 2) === q) return { done: k + 3 };
    if (c !== BACKSLASH) return k + 1;
    return k + 1 < text.length ? k + 2 : { done: -1 };
  });
}

/**
 * `Q(?:\\.|(?!Q)[^\\\r\n])*Q` at `p` (a quote `q`: `"`, `'` or `/`): the end, or -1. A backslash
 * takes any character but a line terminator (`.`; U+2028 too), so a backslash before one, or at
 * the end, fails it, as does a CR or LF (a bare U+2028 is fine). No unit is an unescaped quote, so
 * giving units back can't put one next: the first one the units reach closes it. Memoized.
 */
function quotedEnd(text: string, p: number, q: number): number {
  return memoized(memo(text, QUOTED_MEMO[q]!), p + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === q) return { done: k + 1 };
    if (c === BACKSLASH) {
      if (k + 1 >= text.length || isLineTerminator(text.charCodeAt(k + 1))) return { done: -1 };
      return k + 2;
    }
    return c === 0x0a || c === 0x0d ? { done: -1 } : k + 1;
  });
}

/**
 * `\$\/(?:[^/$]|\$(?:[/$]|(?![/$]))|\/(?!\$))*\/\$` at `p` (a `$/`): the end, or -1. The units
 * have no choices (a `$` takes the `/` or `$` after it, else is alone; a `/` is one unless a `$`
 * follows), and the loop can only stop at a `/$` that starts a unit, which closes the string, or
 * at the end of the text: giving units back reaches no other `/$` at a unit's start. Memoized.
 */
function dollarSlashyEnd(text: string, p: number): number {
  return memoized(memo(text, "groovy-dollar-slashy"), p + 2, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    const next = at(text, k + 1);
    if (c === SLASH) return next === DOLLAR ? { done: k + 2 } : k + 1;
    if (c === DOLLAR) return next === SLASH || next === DOLLAR ? k + 2 : k + 1;
    return k + 1;
  });
}

/** The end of an `interpolation-string` that starts at `p` (a `"`, `/` or `$`), or -1. */
function interpolationStringEnd(text: string, p: number): number {
  const c = text.charCodeAt(p);
  if (c === DOLLAR) return at(text, p + 1) === SLASH ? dollarSlashyEnd(text, p) : -1;
  if (c === QUOTE && at(text, p + 1) === QUOTE && at(text, p + 2) === QUOTE) {
    const end = tripleQuotedEnd(text, p, QUOTE);
    if (end >= 0) return end;
  }
  return quotedEnd(text, p, c);
}

/**
 * `interpolation-string` (greedy): `"""…"""`, then `"…"` or `/…/` (the same body), or `$/…/$`;
 * the first `"`, `/` or `$/` that starts one. The three are found by lookup (searched again after
 * every match).
 */
const interpolationString: Matcher = (text, from) => {
  let quote = nextOccurrence(text, '"', from);
  let slash = nextOccurrence(text, "/", from);
  let dollar = nextOccurrence(text, "$/", from);
  for (;;) {
    let p = -1;
    for (const c of [quote, slash, dollar]) if (c >= 0 && (p < 0 || c < p)) p = c;
    if (p < 0) return null;
    const end = interpolationStringEnd(text, p);
    if (end >= 0) return { index: p, length: end - p };
    if (quote === p) quote = nextOccurrence(text, '"', p + 1);
    if (slash === p) slash = nextOccurrence(text, "/", p + 1);
    if (dollar === p) dollar = nextOccurrence(text, "$/", p + 1);
  }
};

/** `string` (greedy): `'''…'''`, then `'…'`; the first `'` that starts one. */
const string: Matcher = (text, from) => {
  for (let p = nextOccurrence(text, "'", from); p >= 0; p = nextOccurrence(text, "'", p + 1)) {
    if (at(text, p + 1) === APOSTROPHE && at(text, p + 2) === APOSTROPHE) {
      const end = tripleQuotedEnd(text, p, APOSTROPHE);
      if (end >= 0) return { index: p, length: end - p };
    }
    const end = quotedEnd(text, p, APOSTROPHE);
    if (end >= 0) return { index: p, length: end - p };
  }
  return null;
};

// -------------------------------------------------------------------------------- interpolation

/**
 * `\{[^{}]*\}` at `k` (a `{`): the end, or -1. `[^{}]*` takes everything up to the next brace
 * (line breaks and quotes too), which has to be a `}`.
 */
function bracedEnd(text: string, k: number): number {
  const open = nextOccurrence(text, "{", k + 1);
  const close = nextOccurrence(text, "}", k + 1);
  if (close < 0 || (open >= 0 && open < close)) return -1;
  return close + 1;
}

/**
 * `interpolation`: `((?:^|[^\\$])(?:\\{2})*)\$(?:\w+|\{[^{}]*\})` (lookbehind). The group is one
 * character that is neither a backslash nor a `$` (or the start of the text) and an even number
 * of backslashes: for a `$` at `p` after a run of `b` backslashes (the whole run: a shorter one
 * leaves a backslash before it), `b` has to be even, the character before the run no `$`, and the
 * match starts there (or at 0 when the run reaches the start), which has to be `from` or later.
 * Those starts are in the order of the `$`s. Then a word (all of it), or braces with no brace
 * inside.
 */
const interpolation: Matcher = (text, from) => {
  for (let p = text.indexOf("$", from); p >= 0; p = text.indexOf("$", p + 1)) {
    let r = p;
    while (r > 0 && text.charCodeAt(r - 1) === BACKSLASH) r--;
    if ((p - r) % 2 !== 0) continue;
    // the start: the character before the run, or the start of the text (`^`)
    if (r === 0 ? from > 0 : r - 1 < from || text.charCodeAt(r - 1) === DOLLAR) continue;
    const c = at(text, p + 1);
    let end = -1;
    if (c >= 0 && isWord(c)) {
      end = p + 2;
      while (end < text.length && isWord(text.charCodeAt(end))) end++;
    } else if (c === OPEN_BRACE) {
      end = bracedEnd(text, p + 1);
    }
    if (end >= 0) return { index: p, length: end - p };
  }
  return null;
};

/**
 * `^\$\{?|\}$` (no `m` flag): a `$` (and a `{`) at the start of the text, else a `}` that ends
 * it.
 */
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

// ----------------------------------------------------------------------------------- annotation

/**
 * `(^|[^.])@\w+` (lookbehind): a `@` and a word, after a character that isn't a `.` (at `from` or
 * later), or at the start of the text. All of the word (nothing follows it).
 */
const annotation: Matcher = (text, from) => {
  for (let p = text.indexOf("@", from); p >= 0; p = text.indexOf("@", p + 1)) {
    if (p > 0 && (p - 1 < from || text.charCodeAt(p - 1) === DOT)) continue;
    let end = p + 1;
    while (end < text.length && isWord(text.charCodeAt(end))) end++;
    if (end > p + 1) return { index: p, length: end - p };
  }
  return null;
};

// -------------------------------------------------------------------------------------- numbers

/** `[glidf]` (`i` flag, ASCII only without `u`) */
function isSuffix(c: number): boolean {
  const l = c | 0x20;
  return c >= 0x41 && (l === 0x67 || l === 0x6c || l === 0x69 || l === 0x64 || l === 0x66);
}

/** `[\da-f_]` (`i` flag) */
function isHexOrUnderscore(c: number): boolean {
  const l = c | 0x20;
  return isDigit(c) || c === 0x5f || (c >= 0x41 && l >= 0x61 && l <= 0x66);
}

/** `[\da-f_p\-]` (`i` flag) */
function isHexFraction(c: number): boolean {
  return isHexOrUnderscore(c) || c === 0x2d || c === 0x70 || c === 0x50;
}

const isBinaryOrUnderscore = (c: number) => c === 0x30 || c === 0x31 || c === 0x5f;
const isDigitOrUnderscore = (c: number) => isDigit(c) || c === 0x5f;

/** The end of the run of `accept` characters from `i`. */
function runEnd(text: string, i: number, accept: (c: number) => boolean): number {
  while (i < text.length && accept(text.charCodeAt(i))) i++;
  return i;
}

/** `[glidf]?\b` at `e`: the end (the suffix tried first), or -1. */
function suffixEnd(text: string, e: number): number {
  if (isSuffix(at(text, e)) && isBoundary(text, e + 1)) return e + 1;
  return isBoundary(text, e) ? e : -1;
}

/**
 * `(?:e[+-]?\d+)?[glidf]?\b` (`i` flag) at `e`: the end, or -1. The exponent is tried first,
 * longest first; then without it.
 */
function exponentEnd(text: string, e: number): number {
  const c = at(text, e);
  if (c === 0x65 || c === 0x45) {
    let k = e + 1;
    const sign = at(text, k);
    if (sign === 0x2b || sign === 0x2d) k++;
    if (isDigit(at(text, k))) {
      for (let d = runEnd(text, k, isDigit); d > k; d--) {
        const end = suffixEnd(text, d);
        if (end >= 0) return end;
      }
    }
  }
  return suffixEnd(text, e);
}

/**
 * The number at the word start `s` (a digit or `_`), or -1:
 * `0b[01_]+|0x[\da-f_]+(?:\.[\da-f_p\-]+)?|[\d_]+(?:\.[\d_]+)?(?:e[+-]?\d+)?`, then
 * `[glidf]?\b` (`i` flag). The alternatives in order, each run longest first, giving back one
 * character at a time. A fraction of the hex form may end with a `-`, before which a `\b` can
 * hold. Giving back the runs that end in a word character never reaches a `\b` before another
 * word character, but the loops try it as the regex does.
 */
function numberEnd(text: string, s: number): number {
  if (text.charCodeAt(s) === 0x30) {
    const x = at(text, s + 1);
    if (x === 0x62 || x === 0x42) {
      for (let e = runEnd(text, s + 2, isBinaryOrUnderscore); e > s + 2; e--) {
        const end = suffixEnd(text, e);
        if (end >= 0) return end;
      }
    } else if (x === 0x78 || x === 0x58) {
      for (let h = runEnd(text, s + 2, isHexOrUnderscore); h > s + 2; h--) {
        if (at(text, h) === DOT) {
          for (let f = runEnd(text, h + 1, isHexFraction); f > h + 1; f--) {
            const end = suffixEnd(text, f);
            if (end >= 0) return end;
          }
        }
        const end = suffixEnd(text, h);
        if (end >= 0) return end;
      }
    }
  }
  for (let a = runEnd(text, s, isDigitOrUnderscore); a > s; a--) {
    if (at(text, a) === DOT) {
      for (let f = runEnd(text, a + 1, isDigitOrUnderscore); f > a + 1; f--) {
        const end = exponentEnd(text, f);
        if (end >= 0) return end;
      }
    }
    const end = exponentEnd(text, a);
    if (end >= 0) return end;
  }
  return -1;
}

/** `number`: at a word start (`\b`) that is a digit or `_`. */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    if ((isDigit(c) || c === 0x5f) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      const end = numberEnd(text, i);
      if (end >= 0) return { index: i, length: end - i };
    }
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

// ------------------------------------------------------------------------------------ operators

/**
 * `~|==?~?|\?[.:]?|\*(?:[.=]|\*=?)?|\.[@&]|\.\.<|\.\.(?!\.)|-[-=>]?|\+[+=]?|!=?|<(?:<=?|=>?)?|
 * >(?:>>?=?|=)?|&[&=]?|\|[|=]?|\/=?|\^=?|%=?` at `i`: the length, or 0.
 */
function operatorLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const next = at(text, i + 1);
  switch (c) {
    case 0x7e: // ~
      return 1;
    case 0x3d: // =
      if (next === 0x3d) return at(text, i + 2) === 0x7e ? 3 : 2;
      return next === 0x7e ? 2 : 1;
    case 0x3f: // ?
      return next === DOT || next === 0x3a ? 2 : 1;
    case 0x2a: // *
      if (next === DOT || next === 0x3d) return 2;
      if (next === 0x2a) return at(text, i + 2) === 0x3d ? 3 : 2;
      return 1;
    case DOT:
      if (next === 0x40 || next === 0x26) return 2;
      if (next !== DOT) return 0;
      if (at(text, i + 2) === 0x3c) return 3;
      return at(text, i + 2) === DOT ? 0 : 2;
    case 0x2d: // -
      return next === 0x2d || next === 0x3d || next === 0x3e ? 2 : 1;
    case 0x2b: // +
      return next === 0x2b || next === 0x3d ? 2 : 1;
    case 0x21: // !
      return next === 0x3d ? 2 : 1;
    case 0x3c: // <
      if (next === 0x3c) return at(text, i + 2) === 0x3d ? 3 : 2;
      if (next === 0x3d) return at(text, i + 2) === 0x3e ? 3 : 2;
      return 1;
    case 0x3e: {
      // >
      if (next === 0x3d) return 2;
      if (next !== 0x3e) return 1;
      let k = i + 2;
      if (at(text, k) === 0x3e) k++;
      if (at(text, k) === 0x3d) k++;
      return k - i;
    }
    case 0x26: // &
    case 0x7c: // |
      return next === c || next === 0x3d ? 2 : 1;
    case SLASH:
    case 0x5e: // ^
    case 0x25: // %
      return next === 0x3d ? 2 : 1;
    default:
      return 0;
  }
}

/**
 * `operator`: `(^|[^.])(?:…)` (lookbehind): an operator after a character that isn't a `.` (at
 * `from` or later), or at the start of the text.
 */
const operator: Matcher = (text, from) => {
  for (let i = from === 0 ? 0 : from + 1; i < text.length; i++) {
    if (i > 0 && text.charCodeAt(i - 1) === DOT) continue;
    const length = operatorLength(text, i);
    if (length > 0) return { index: i, length };
  }
  return null;
};

// ---------------------------------------------------------------------------------- spock-block

const SPOCK_BLOCKS = new Set([
  "and",
  "cleanup",
  "expect",
  "given",
  "setup",
  "then",
  "when",
  "where",
]);

/**
 * `\b(?:and|cleanup|expect|given|setup|then|when|where):`: one of the words right before a `:`.
 * `\b` before it: the whole word run before the `:` (a word that reaches `from` may continue before
 * it). From one `:` to the next: the words before them are in order.
 */
const spockBlock: Matcher = (text, from) => {
  for (let p = text.indexOf(":", from); p >= 0; p = text.indexOf(":", p + 1)) {
    let r = p;
    while (r > from && isWord(text.charCodeAt(r - 1))) r--;
    if (r === p || (r > 0 && isWord(text.charCodeAt(r - 1)))) continue;
    if (SPOCK_BLOCKS.has(text.slice(r, p))) return { index: r, length: p + 1 - r };
  }
  return null;
};

// ---------------------------------------------------------------------------------- punctuation

const PUNCTUATION = new Uint8Array(128);
for (const ch of "{}[];(),:$") PUNCTUATION[ch.charCodeAt(0)] = 1;

/** `\.+|[{}[\];(),:$]`: a run of dots (all of it), or one of the characters. */
const punctuation: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === DOT) {
      let k = i + 1;
      while (k < text.length && text.charCodeAt(k) === DOT) k++;
      return { index: i, length: k - i };
    }
    if (c < 128 && PUNCTUATION[c]) return { index: i, length: 1 };
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

const KEYWORDS = [
  "abstract",
  "as",
  "assert",
  "boolean",
  "break",
  "byte",
  "case",
  "catch",
  "char",
  "class",
  "const",
  "continue",
  "def",
  "default",
  "do",
  "double",
  "else",
  "enum",
  "extends",
  "final",
  "finally",
  "float",
  "for",
  "goto",
  "if",
  "implements",
  "import",
  "in",
  "instanceof",
  "int",
  "interface",
  "long",
  "native",
  "new",
  "package",
  "private",
  "protected",
  "public",
  "return",
  "short",
  "static",
  "strictfp",
  "super",
  "switch",
  "synchronized",
  "this",
  "throw",
  "throws",
  "trait",
  "transient",
  "try",
  "void",
  "volatile",
  "while",
];

/** Groovy's matchers. */
export const groovyMatchers = {
  shebang,
  interpolationString,
  string,
  interpolation,
  interpolationPunctuation,
  rest,
  keyword: words(KEYWORDS),
  annotation,
  number,
  operator,
  spockBlock,
  punctuation,
};

const c = clikeMatchers;
const g = groovyMatchers;

/** The expression of an interpolation: Groovy again (set below, once `groovy` exists). */
const expression: Pattern = { match: g.rest };

export const groovy: Grammar = {
  comment: [
    { match: c.blockComment, greedy: true },
    { match: c.lineComment, greedy: true },
  ],
  shebang: { match: g.shebang, greedy: true, alias: "comment" },
  "interpolation-string": {
    match: g.interpolationString,
    greedy: true,
    inside: {
      interpolation: {
        match: g.interpolation,
        inside: {
          "interpolation-punctuation": { match: g.interpolationPunctuation, alias: "punctuation" },
          expression,
        },
      },
      string: { match: g.rest },
    },
  },
  string: { match: g.string, greedy: true },
  "class-name": {
    match: c.classNameAfterKeyword,
    inside: { punctuation: { match: c.classNamePunctuation } },
  },
  keyword: { match: g.keyword },
  boolean: { match: c.boolean },
  annotation: { match: g.annotation, alias: "punctuation" },
  function: { match: c.function },
  number: { match: g.number },
  operator: { match: g.operator },
  "spock-block": { match: g.spockBlock },
  punctuation: { match: g.punctuation },
};

expression.inside = groovy;

export const definition: LanguageDefinition = { prism: "groovy", grammar: groovy };
