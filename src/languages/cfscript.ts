// CFScript as Obsidian has it: prism-cfscript.js, which extends clike. Its block comment is not
// greedy (clike's is) and has `annotation` inside; `function-variable` (inserted before `keyword`)
// is JavaScript's older form (no `#?`, no `async`, and the first character may be whitespace
// such as U+00A0); `keyword` has the lookahead `(?!\s*=)`; `class-name` is deleted; `operator`
// is two patterns; `scope` and `type` come last. Token types in Obsidian's order
// (`scripts/dump-grammar.ts cfscript 3`). No hook. Prism knows it as `cfscript` and `cfc`.
import { at, isBoundary, isIdPart, isIdStart, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextBlockClose, nextOccurrence } from "../core/textindex";
import { clikeMatchers } from "./clike";
import type { LanguageDefinition } from "./definition";

const { lineComment, string, boolean, function: functionName, number } = clikeMatchers;

/** Whether `text[i]` is `c` (a one-character string). */
function is(text: string, i: number, c: string): boolean {
  return i < text.length && text.charCodeAt(i) === c.charCodeAt(0);
}

// ------------------------------------------------------------------------------------- comments

/**
 * `(^|[^\\])\/\*[\s\S]*?(?:\*\/|$)`, not greedy (clike's is): a block comment, to the end if
 * unclosed. From one `/*` to the next by lookup: the pattern runs again on every fragment a
 * greedy string or line comment leaves (`'//'` repeated), where a scan from one `/` to the next
 * would cross the whole fragment each time.
 */
const blockComment: Matcher = (text, from) => {
  for (
    let q = nextOccurrence(text, "/*", from === 0 ? 0 : from + 1);
    q >= 0;
    q = nextOccurrence(text, "/*", q + 1)
  ) {
    if (q > 0 && text.charCodeAt(q - 1) === 0x5c) continue;
    const close = nextBlockClose(text, q + 2);
    return { index: q, length: (close < 0 ? text.length : close + 2) - q };
  }
  return null;
};

// ----------------------------------------------------------------------------------- annotation

/** `[\w\.]` */
const isWordOrDot = (c: number) => c === 0x2e || isWord(c);

/**
 * `(?:^|[^.])@[\w\.]+` (no lookbehind: the character before `@` is part of the token). From one
 * `@` to the next: each `@` gives one start (the character before it, or the `@` itself at the
 * fragment's start), so `@`s in order give the matches in order. At the start, `^@` is tried
 * before `[^.]@` (`@@a` from 0 is `@@a` either way, `@a` takes `^`).
 */
const annotation: Matcher = (text, from) => {
  for (let p = text.indexOf("@", from); p >= 0; p = text.indexOf("@", p + 1)) {
    // `^@` at the fragment's start, else `[^.]@` (its character at `from` or later)
    const start = p === 0 ? 0 : p - 1 >= from && text.charCodeAt(p - 1) !== 0x2e ? p - 1 : -1;
    if (start < 0 || !isWordOrDot(at(text, p + 1))) continue;
    let e = p + 2;
    while (e < text.length && isWordOrDot(text.charCodeAt(e))) e++;
    return { index: start, length: e - start };
  }
  return null;
};

// ---------------------------------------------------------------------------- function-variable

/** `[_$a-zA-Z\xA0-\uFFFF]`: a name's first character (whitespace above U+009F included). */
function isNameStart(c: number): boolean {
  return (
    c >= 0xa0 || c === 0x24 || c === 0x5f || (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a)
  );
}

/** `(?:(?!\s)[$\w\xA0-\uFFFF])*` at `i`: the end. */
function idPartsEnd(text: string, i: number): number {
  while (i < text.length && isIdPart(text.charCodeAt(i))) i++;
  return i;
}

/** `(?!\s)[_$a-zA-Z\xA0-\uFFFF](?:(?!\s)[$\w\xA0-\uFFFF])*` at `i`: the end, or -1. */
function identEnd(text: string, i: number): number {
  return i < text.length && isIdStart(text.charCodeAt(i)) ? idPartsEnd(text, i + 1) : -1;
}

/** `\((?:[^()]|\([^()]*\))*\)` at `i`: the end, or -1 (no quantifier has another choice). */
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

/**
 * `\s*` at `i`: the end. Memoized: a run of whitespace above U+009F (U+00A0, U+2028, …) is a
 * run of names, each of which skips the rest of the run.
 */
function spaceEnd(text: string, i: number): number {
  return memoized(memo(text, "cfscript-space"), i, (k) =>
    k < text.length && isSpace(text.charCodeAt(k)) ? k + 1 : { done: k },
  );
}

/** `\s*=>` at `i`. */
function arrowAfter(text: string, i: number): boolean {
  return text.startsWith("=>", skipSpace(text, i));
}

/**
 * `(?=\s*[=:]\s*(?:\bfunction\b|(?:\((?:[^()]|\([^()]*\))*\)|IDENT)\s*=>))` at `i`. The `\s*`s
 * give back only whitespace, which nothing after them accepts, so the longest is the only choice;
 * the `\b` before `function` holds (a `=`, `:` or whitespace precedes it).
 */
function functionValueAfter(text: string, i: number): boolean {
  const k = spaceEnd(text, i);
  const c = at(text, k);
  return (c === 0x3d || c === 0x3a) && valueAfter(text, k + 1);
}

/**
 * `\s*(?:\bfunction\b|(?:\((?:[^()]|\([^()]*\))*\)|IDENT)\s*=>)` at `k` (right after the `=` or
 * `:`). Memoized per position: it doesn't depend on the name before, and a run of names (U+00A0
 * repeated) reaches the same `=` from each of them.
 */
function valueAfter(text: string, k: number): boolean {
  const known = memo(text, "cfscript-value")();
  const r = known?.get(k);
  if (r !== undefined) return r === 1;
  const result = valueAt(text, skipSpace(text, k));
  known?.set(k, result ? 1 : 0);
  return result;
}

/** `\bfunction\b|(?:\((?:[^()]|\([^()]*\))*\)|IDENT)\s*=>` at `k`. */
function valueAt(text: string, k: number): boolean {
  if (text.startsWith("function", k) && isBoundary(text, k + 8)) return true;
  const p = parensEnd(text, k);
  if (p >= 0) return arrowAfter(text, p);
  const e = identEnd(text, k);
  return e >= 0 && arrowAfter(text, e);
}

/**
 * `[_$a-zA-Z\xA0-\uFFFF](?:(?!\s)[$\w\xA0-\uFFFF])*(?=…)`: the name is the longest (a shorter one
 * leaves a name character where the lookahead needs whitespace, `=` or `:`). A start inside a
 * name ends where it does and fails alike, so a failed name is skipped whole; the character after
 * it may start one (U+00A0 and the other whitespace above U+009F do).
 */
const functionVariable: Matcher = (text, from) => {
  for (let i = from; i < text.length;) {
    if (!isNameStart(text.charCodeAt(i))) {
      i++;
      continue;
    }
    const e = idPartsEnd(text, i + 1);
    if (functionValueAfter(text, e)) return { index: i, length: e - i };
    i = e;
  }
  return null;
};

// -------------------------------------------------------------------------------------- keyword

const KEYWORDS = [
  "abstract",
  "break",
  "catch",
  "component",
  "continue",
  "default",
  "do",
  "else",
  "extends",
  "final",
  "finally",
  "for",
  "function",
  "if",
  "in",
  "include",
  "package",
  "private",
  "property",
  "public",
  "remote",
  "required",
  "rethrow",
  "return",
  "static",
  "switch",
  "throw",
  "try",
  "var",
  "while",
  "xml",
];

const keywordWord = words(KEYWORDS);

/**
 * `\b(?:abstract|…|xml)\b(?!\s*=)`: with `\b` on both sides the alternative is the whole word, so
 * when the lookahead fails no other alternative can match there: the search goes on after it.
 */
const keyword: Matcher = (text, from) => {
  for (let m = keywordWord(text, from); m; m = keywordWord(text, m.index + m.length)) {
    if (!is(text, skipSpace(text, m.index + m.length), "=")) return m;
  }
  return null;
};

// ------------------------------------------------------------------------------------- operator

/**
 * `\+\+|--|&&|\|\||::|=>|[!=]==|[-+*\/%&|^!=<>]=?|\?(?:\.|:)?|:` at `i`: the length, or 0.
 * Alternatives in order: doubled `+ - & | :`, `=>`, `!==` / `===`, then one character with an
 * optional `=`, `?` with an optional `.` or `:`, `:`.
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
    case 0x3a: // :
      return next === 0x3a ? 2 : 1;
    case 0x3d: // =
      if (next === 0x3e) return 2;
    // falls through
    case 0x21: // !
      return next === 0x3d ? (is(text, i + 2, "=") ? 3 : 2) : 1;
    case 0x2a: // *
    case 0x2f: // /
    case 0x25: // %
    case 0x5e: // ^
    case 0x3c: // <
    case 0x3e: // >
      return next === 0x3d ? 2 : 1;
    case 0x3f: // ?
      return next === 0x2e || next === 0x3a ? 2 : 1;
    default:
      return 0;
  }
}

const operatorSymbol: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const length = operatorLength(text, i);
    if (length > 0) return { index: i, length };
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

/** CFScript's own matchers (the rest are clike's). */
export const cfscriptMatchers = {
  annotation,
  functionVariable,
  keyword,
  operatorSymbol,
};

export const cfscript: Grammar = {
  comment: [
    {
      match: blockComment,
      inside: { annotation: { match: annotation, alias: "punctuation" } },
    },
    { match: lineComment, greedy: true },
  ],
  string: { match: string, greedy: true },
  "function-variable": { match: functionVariable, alias: "function" },
  keyword: { match: keyword },
  boolean: { match: boolean },
  function: { match: functionName },
  number: { match: number },
  operator: [
    { match: operatorSymbol },
    {
      match: words([
        "and",
        "contains",
        "eq",
        "equal",
        "eqv",
        "gt",
        "gte",
        "imp",
        "is",
        "lt",
        "lte",
        "mod",
        "not",
        "or",
        "xor",
      ]),
    },
  ],
  punctuation: { match: oneOf("{}[];(),.:") },
  scope: {
    match: words([
      "application",
      "arguments",
      "cgi",
      "client",
      "cookie",
      "local",
      "session",
      "super",
      "this",
      "variables",
    ]),
    alias: "global",
  },
  type: {
    match: words([
      "any",
      "array",
      "binary",
      "boolean",
      "date",
      "guid",
      "numeric",
      "query",
      "string",
      "struct",
      "uuid",
      "void",
      "xml",
    ]),
    alias: "builtin",
  },
};

export const definition: LanguageDefinition = { prism: "cfscript", grammar: cfscript };
