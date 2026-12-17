// Birb as Obsidian has it: prism-birb.js, `Prism.languages.extend('clike', …)` replacing
// `string`, `class-name` (two plain patterns, no inside), `keyword` and `operator`, adding
// `variable` at the end and `metadata` (greedy, alias `symbol`) before `function`. No other
// component modifies it and it has no hook. Token types in Obsidian's order
// (`scripts/dump-grammar.ts birb 3`). Comments, `boolean`, `function`, `number` and
// `punctuation` are clike's regexes unchanged: clike's matchers.
import { at, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { words } from "../core/match";
import { memo, memoized, nextOccurrence } from "../core/textindex";
import { clikeMatchers } from "./clike";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const DQ = 0x22;

/** `[A-Z]` */
function isUpper(c: number): boolean {
  return c >= 0x41 && c <= 0x5a;
}

/** `[a-z]` */
function isLower(c: number): boolean {
  return c >= 0x61 && c <= 0x7a;
}

/** The end of the `\w` run that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

// -------------------------------------------------------------------------------------- strings

/**
 * `("|')(?:\\.|(?!\1)[^\\])*\1` at the quote `q`: the end, or -1. A backslash takes the next
 * character unless it is a line terminator (`.`), where the body stops and no quote follows; any
 * other character but the quote is body, line breaks included. The body never takes an
 * unescaped quote, and giving back iterations only ends it before a backslash or a body
 * character, so the first unescaped quote closes the string or nothing does. Where the body from
 * a position ends doesn't depend on where the string started: memoized, one memo per quote.
 */
function stringEnd(text: string, q: number): number {
  const quote = text.charCodeAt(q);
  return memoized(memo(text, quote === DQ ? "birb-string-dq" : "birb-string-sq"), q + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === BACKSLASH) {
      if (k + 1 >= text.length || isLineTerminator(text.charCodeAt(k + 1))) return { done: -1 };
      return k + 2;
    }
    if (c === quote) return { done: k + 1 };
    return k + 1;
  });
}

/**
 * `r?("|')(?:\\.|(?!\1)[^\\])*\1` (greedy): the first quote that starts a closed string, with the
 * `r` before it when there is one at `from` or later (no `\b`: `bar"x"` gives `r"x"`). A start
 * at an `r` succeeds exactly when the string after it does, so the leftmost start belongs to the
 * first quote whose string closes.
 */
const string: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "'", from);
  while (dq >= 0 || sq >= 0) {
    const q = sq < 0 || (dq >= 0 && dq < sq) ? dq : sq;
    const end = stringEnd(text, q);
    if (end >= 0) {
      const start = q > from && text.charCodeAt(q - 1) === 0x72 ? q - 1 : q;
      return { index: start, length: end - start };
    }
    if (q === dq) dq = nextOccurrence(text, '"', q + 1);
    else sq = nextOccurrence(text, "'", q + 1);
  }
  return null;
};

// ---------------------------------------------------------------------------------- class names

/**
 * Calls `at(s, e)` for each `\w` run from `from` on that starts at a `\b` (a run reaching `from`
 * may continue a word before it: no `\b` there), `e` the run's end; the first match wins.
 */
function eachWord(
  text: string,
  from: number,
  at: (s: number, e: number) => Match | null,
): Match | null {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    const e = wordEnd(text, s + 1);
    if (s === 0 || !isWord(text.charCodeAt(s - 1))) {
      const m = at(s, e);
      if (m) return m;
    }
    s = e;
  }
  return null;
}

/**
 * `\b[A-Z](?:[\d_]*[a-zA-Z]\w*)?\b`: a word that starts with a capital. With a letter after the
 * capital's run of digits and `_`, the group takes the rest of the word (and `\b` holds at its
 * end); without one, only a lone capital (the word is that letter alone) is a match: `A1` and `A_`
 * are none, `A1b` is. A non-ASCII letter ends the word (`Aé` gives `A`).
 */
const classNameCapital: Matcher = (text, from) =>
  eachWord(text, from, (s, e) => {
    if (!isUpper(text.charCodeAt(s))) return null;
    if (e === s + 1) return { index: s, length: 1 };
    let k = s + 1;
    while (k < e) {
      const c = text.charCodeAt(k);
      if (c === 0x5f || (c >= 0x30 && c <= 0x39)) k++;
      else break;
    }
    return k < e ? { index: s, length: e - s } : null;
  });

/** `[;,=()]` */
function isTypeFollower(c: number): boolean {
  return c === 0x3b || c === 0x2c || c === 0x3d || c === 0x28 || c === 0x29;
}

/**
 * `\b(?:[A-Z]\w*|(?!(?:var|void)\b)[a-z]\w*)(?=\s+\w+\s*[;,=()])`: a word that starts with a
 * letter (and isn't `var` or `void`), followed by spaces, a word, optional spaces and one of
 * `;,=()`. Giving back part of either word or of the spaces leaves a word character or a space
 * where the next element can't match, so only the whole words are tried.
 */
const classNameType: Matcher = (text, from) =>
  eachWord(text, from, (s, e) => {
    const c = text.charCodeAt(s);
    if (!isUpper(c)) {
      if (!isLower(c)) return null;
      const len = e - s;
      if ((len === 3 && text.startsWith("var", s)) || (len === 4 && text.startsWith("void", s)))
        return null;
    }
    let k = e;
    if (!isSpace(at(text, k))) return null;
    while (k < text.length && isSpace(text.charCodeAt(k))) k++;
    if (!isWord(at(text, k))) return null;
    k = wordEnd(text, k + 1);
    while (k < text.length && isSpace(text.charCodeAt(k))) k++;
    return k < text.length && isTypeFollower(text.charCodeAt(k))
      ? { index: s, length: e - s }
      : null;
  });

// ------------------------------------------------------------------------------------- metadata

/** `<\w+>` (greedy): from one `<` to the next. */
const metadata: Matcher = (text, from) => {
  for (let p = nextOccurrence(text, "<", from); p >= 0; p = nextOccurrence(text, "<", p + 1)) {
    const e = wordEnd(text, p + 1);
    if (e > p + 1 && at(text, e) === 0x3e) return { index: p, length: e + 1 - p };
  }
  return null;
};

// ----------------------------------------------------------------------------------- operators

/**
 * `\+\+|--|&&|\|\||<<=?|>>=?|~(?:\/=?)?|[+\-*\/%&^|=!<>]=?|\?|:` at `i`: the length, or 0. A
 * doubled `+ - & |` before the `X=` form (`+=` only when no `++`), `<<=`, `<<` before `<=`.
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
      if (next === 0x2f) return at(text, i + 2) === 0x3d ? 3 : 2;
      return 1;
    case 0x2a: // *
    case 0x2f: // /
    case 0x25: // %
    case 0x5e: // ^
    case 0x3d: // =
    case 0x21: // !
      return next === 0x3d ? 2 : 1;
    case 0x3f: // ?
    case 0x3a: // :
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

// ------------------------------------------------------------------------------------ variables

/** `\b[a-z_]\w*\b`: a word that starts with a lower-case letter or `_`, whole. */
const variable: Matcher = (text, from) =>
  eachWord(text, from, (s, e) => {
    const c = text.charCodeAt(s);
    return isLower(c) || c === 0x5f ? { index: s, length: e - s } : null;
  });

// -------------------------------------------------------------------------------------- grammar

const KEYWORDS = [
  "assert",
  "break",
  "case",
  "class",
  "const",
  "default",
  "else",
  "enum",
  "final",
  "follows",
  "for",
  "grab",
  "if",
  "nest",
  "new",
  "next",
  "noSeeb",
  "return",
  "static",
  "switch",
  "throw",
  "var",
  "void",
  "while",
];

const c = clikeMatchers;

export const birb: Grammar = {
  comment: [
    { match: c.blockComment, greedy: true },
    { match: c.lineComment, greedy: true },
  ],
  string: { match: string, greedy: true },
  "class-name": [{ match: classNameCapital }, { match: classNameType }],
  keyword: { match: words(KEYWORDS) },
  boolean: { match: c.boolean },
  metadata: { match: metadata, greedy: true, alias: "symbol" },
  function: { match: c.function },
  number: { match: c.number },
  operator: { match: operator },
  punctuation: { match: c.punctuation },
  variable: { match: variable },
};

export const definition: LanguageDefinition = { prism: "birb", grammar: birb };
