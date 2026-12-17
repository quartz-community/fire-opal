// Processing as Obsidian has it: prism-processing.js, which extends clike (no other component
// changes it, no hook). Token types in Obsidian's order (`scripts/dump-grammar.ts processing 3`):
// clike's comments (greedy), string (greedy) and `class-name` (with its inner punctuation),
// Processing's `keyword`, clike's `boolean`, Processing's `function`, `constant` and `type`
// (alias `class-name`; both inserted before `number`), clike's `number`, Processing's
// `operator`, clike's `punctuation`.
import { isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { words } from "../core/match";
import { clike, clikeMatchers as c } from "./clike";
import type { LanguageDefinition } from "./definition";

/** `[A-Z]` */
function isUpper(ch: number): boolean {
  return ch >= 0x41 && ch <= 0x5a;
}

/** `[A-Z\d_]` */
function isConstantPart(ch: number): boolean {
  return isUpper(ch) || (ch >= 0x30 && ch <= 0x39) || ch === 0x5f;
}

/**
 * A matcher for whole words that `accept(text, start, end)` takes. Patterns of the form
 * `\b…\b` whose body is word characters only: the opening `\b` before a word character is only a
 * word run's start, and the closing `\b` after one only its end, so whatever the regex's
 * backtracking tries, a match is a whole word run (a run that reaches `from` may continue before
 * it: no `\b` there).
 */
function wholeWord(accept: (text: string, s: number, e: number) => boolean): Matcher {
  return (text, from) => {
    const n = text.length;
    for (let s = from; s < n; s++) {
      if (!isWord(text.charCodeAt(s))) continue;
      const atStart = s === 0 || !isWord(text.charCodeAt(s - 1));
      let e = s + 1;
      while (e < n && isWord(text.charCodeAt(e))) e++;
      if (atStart && accept(text, s, e)) return { index: s, length: e - s };
      s = e;
    }
    return null;
  };
}

// ------------------------------------------------------------------------------------- function

/**
 * `\b\w+(?=\s*\()`: a word, any `\s` (U+00A0, U+2028, … too), then `(`. Giving back part of the
 * word leaves a word character where `\s*\(` must start, so the whole word is the only candidate.
 * A matching word is followed by the first `(` after it, so from one `(` to the next, the word
 * before each (behind its spaces) gives the matches in order.
 */
const functionName: Matcher = (text, from) => {
  for (let p = text.indexOf("(", from); p >= 0; p = text.indexOf("(", p + 1)) {
    let e = p;
    while (e > from && isSpace(text.charCodeAt(e - 1))) e--;
    let r = e;
    while (r > from && isWord(text.charCodeAt(r - 1))) r--;
    if (r === e) continue;
    // a word that reaches `from` may continue before it: no `\b` there
    if (r === from && r > 0 && isWord(text.charCodeAt(r - 1))) continue;
    return { index: r, length: e - r };
  }
  return null;
};

// ------------------------------------------------------------------------------------- constant

/**
 * `\b(?!XML\b)[A-Z][A-Z\d_]+\b`: a whole word of an uppercase ASCII letter and at least one
 * more `[A-Z\d_]` (each a word character, so the closing `\b` is the word's end), but not `XML`.
 */
const constant = wholeWord((text, s, e) => {
  if (e - s < 2 || !isUpper(text.charCodeAt(s))) return false;
  for (let k = s + 1; k < e; k++) if (!isConstantPart(text.charCodeAt(k))) return false;
  return !(e - s === 3 && text.startsWith("XML", s));
});

// ----------------------------------------------------------------------------------------- type

const TYPES = new Set(["boolean", "byte", "char", "color", "double", "float", "int"]);

/**
 * `\b(?:boolean|byte|char|color|double|float|int|[A-Z]\w*)\b`: a whole word that is one of the
 * types or starts with an uppercase ASCII letter (`\w*` takes the rest of the word).
 */
const type = wholeWord(
  (text, s, e) => isUpper(text.charCodeAt(s)) || (e - s <= 7 && TYPES.has(text.slice(s, e))),
);

// ------------------------------------------------------------------------------------- operator

/** `<[<=]?|>[>=]?|&&?|\|\|?|[%?]|[!=+\-*\/]=?` at `i`: the length, or 0. */
function operatorLength(text: string, i: number): number {
  const ch = text.charCodeAt(i);
  const d = i + 1 < text.length ? text.charCodeAt(i + 1) : -1;
  switch (ch) {
    case 0x3c: // <  (<<, <=)
    case 0x3e: // >  (>>, >=)
      return d === ch || d === 0x3d ? 2 : 1;
    case 0x26: // &
    case 0x7c: // |
      return d === ch ? 2 : 1;
    case 0x25: // %
    case 0x3f: // ?
      return 1;
    case 0x21: // !
    case 0x3d: // =
    case 0x2b: // +
    case 0x2d: // -
    case 0x2a: // *
    case 0x2f: // /
      return d === 0x3d ? 2 : 1;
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

const KEYWORDS = [
  "break",
  "case",
  "catch",
  "class",
  "continue",
  "default",
  "else",
  "extends",
  "final",
  "for",
  "if",
  "implements",
  "import",
  "new",
  "null",
  "private",
  "public",
  "return",
  "static",
  "super",
  "switch",
  "this",
  "try",
  "void",
  "while",
];

/** Processing's own matchers. */
export const processingMatchers = {
  keyword: words(KEYWORDS),
  function: functionName,
  constant,
  type,
  operator,
};

const m = processingMatchers;

export const processing: Grammar = {
  comment: [
    { match: c.blockComment, greedy: true },
    { match: c.lineComment, greedy: true },
  ],
  string: { match: c.string, greedy: true },
  "class-name": clike["class-name"],
  keyword: { match: m.keyword },
  boolean: { match: c.boolean },
  function: { match: m.function },
  constant: { match: m.constant },
  type: { match: m.type, alias: "class-name" },
  number: { match: c.number },
  operator: { match: m.operator },
  punctuation: { match: c.punctuation },
};

export const definition: LanguageDefinition = { prism: "processing", grammar: processing };
