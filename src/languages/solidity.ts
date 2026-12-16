// Solidity as Obsidian has it: prism-solidity.js, which extends clike (no other component changes
// it, no hook, no inside grammars). Token types in Obsidian's order (`scripts/dump-grammar.ts
// solidity 3`): clike's comments and string, Solidity's own `class-name` (it replaces clike's,
// without clike's inner punctuation), `builtin` (inserted before `keyword`), Solidity's
// `keyword`, clike's boolean and function, `version` (inserted before `number`, alias `number`),
// clike's number, Solidity's operator, clike's punctuation.
import { isDigit, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { words } from "../core/match";
import { clikeMatchers as clike } from "./clike";
import type { LanguageDefinition } from "./definition";

const DOLLAR = 0x24;

/** `[\w$]` */
function isNamePart(c: number): boolean {
  return c === DOLLAR || isWord(c);
}

// ---------------------------------------------------------------------------------- class names

const CLASS_KEYWORDS = ["contract", "enum", "interface", "library", "new", "struct", "using"];

/**
 * `(\b(?:contract|enum|interface|library|new|struct|using)\s+)(?!\d)[\w$]+` (lookbehind): the
 * name after a keyword. No keyword is a prefix of another, so at a word start at most one can
 * match. `\s+` takes every space, and giving one back leaves a space where the name must start,
 * so the name starts after the last space: a `[\w$]` that isn't a digit, and `[\w$]+` takes the
 * whole run (nothing follows it). Only a word's start is a `\b` before a keyword's letter.
 */
const className: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const first = text.charCodeAt(s);
    if (!isWord(first)) continue;
    const atStart = s === 0 || !isWord(text.charCodeAt(s - 1));
    if (atStart) {
      const m = afterClassKeyword(text, s);
      if (m) return m;
    }
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

/** The class name after a keyword that starts at the word start `s`, if any. */
function afterClassKeyword(text: string, s: number): Match | null {
  for (const kw of CLASS_KEYWORDS) {
    if (!text.startsWith(kw, s)) continue;
    const k = s + kw.length;
    if (k >= text.length || !isSpace(text.charCodeAt(k))) return null;
    const q = skipSpace(text, k);
    if (q >= text.length) return null;
    const c = text.charCodeAt(q);
    if (isDigit(c) || !isNamePart(c)) return null;
    let e = q + 1;
    while (e < text.length && isNamePart(text.charCodeAt(e))) e++;
    return { index: q, length: e - q };
  }
  return null;
}

// -------------------------------------------------------------------------------------- builtin

/** The sizes of `u?int(?:8|16|…|256)?`. */
const INT_SIZES: string[] = [];
for (let b = 8; b <= 256; b += 8) INT_SIZES.push(String(b));

/**
 * `\b(?:address|bool|byte|u?int(?:8|…|256)?|string|bytes(?:[1-9]|[12]\d|3[0-2])?)\b`. The `\b`
 * after a word character is only at the end of its word run, so whatever alternative and
 * backtracking the regex takes, a match is a whole word out of this set (`bytes` after `byte`
 * fails, `int2` is nothing).
 */
const BUILTINS = new Set<string>(["address", "bool", "byte", "string", "int", "uint", "bytes"]);
for (const size of INT_SIZES) {
  BUILTINS.add("int" + size);
  BUILTINS.add("uint" + size);
}
for (let k = 1; k <= 32; k++) BUILTINS.add("bytes" + k);

/** First letters of the builtins: a(ddress), b(ool|yte…), i(nt…), s(tring), u(int…). */
function builtinFirst(c: number): boolean {
  return c === 0x61 || c === 0x62 || c === 0x69 || c === 0x73 || c === 0x75;
}

const builtin: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const atStart = s === 0 || !isWord(text.charCodeAt(s - 1));
    let e = s + 1;
    while (e < n && isWord(text.charCodeAt(e))) e++;
    // the longest builtin, `address`, has 7 characters
    if (atStart && builtinFirst(c) && e - s <= 7 && BUILTINS.has(text.slice(s, e)))
      return { index: s, length: e - s };
    s = e - 1;
  }
  return null;
};

// -------------------------------------------------------------------------------------- keyword

const KEYWORDS = [
  "_",
  "anonymous",
  "as",
  "assembly",
  "assert",
  "break",
  "calldata",
  "case",
  "constant",
  "constructor",
  "continue",
  "contract",
  "default",
  "delete",
  "do",
  "else",
  "emit",
  "enum",
  "event",
  "external",
  "for",
  "from",
  "function",
  "if",
  "import",
  "indexed",
  "inherited",
  "interface",
  "internal",
  "is",
  "let",
  "library",
  "mapping",
  "memory",
  "modifier",
  "new",
  "payable",
  "pragma",
  "private",
  "public",
  "pure",
  "require",
  "return",
  "returns",
  "revert",
  "selfdestruct",
  "solidity",
  "storage",
  "struct",
  "suicide",
  "switch",
  "this",
  "throw",
  "using",
  "var",
  "view",
  "while",
];

// -------------------------------------------------------------------------------------- version

/** The end of the `\d+` at `i`, or -1 if there's no digit. */
function digitsAt(text: string, i: number): number {
  if (i >= text.length || !isDigit(text.charCodeAt(i))) return -1;
  i++;
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `([<>]=?|\^)\d+\.\d+\.\d+\b` (lookbehind) with the lookbehind group at `i`: the match after
 * it, or null. `=?` given back leaves `=` where a digit must be, so a `=` is always taken. Each
 * `\d+` is followed by a `.` or `\b`, and giving back a digit puts a digit there: each run is
 * whole, and the last one must not be followed by a word character.
 */
function versionAt(text: string, i: number): Match | null {
  const c = text.charCodeAt(i);
  let q: number;
  if (c === 0x5e) q = i + 1;
  else if (c === 0x3c || c === 0x3e) q = text.charCodeAt(i + 1) === 0x3d ? i + 2 : i + 1;
  else return null;
  let k = digitsAt(text, q);
  for (let part = 0; part < 2; part++) {
    if (k < 0 || text.charCodeAt(k) !== 0x2e) return null;
    k = digitsAt(text, k + 1);
  }
  if (k < 0 || (k < text.length && isWord(text.charCodeAt(k)))) return null;
  return { index: q, length: k - q };
}

const version: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const m = versionAt(text, i);
    if (m) return m;
  }
  return null;
};

// ------------------------------------------------------------------------------------- operator

/**
 * `=>|->|:=|=:|\*\*|\+\+|--|\|\||&&|<<=?|>>=?|[-+*\/%^&|<>!=]=?|[~?]` at `i`: the length, or 0.
 * The alternatives in order: a two-character one first, then the class with an optional `=`.
 */
function operatorLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const d = i + 1 < text.length ? text.charCodeAt(i + 1) : -1;
  switch (c) {
    case 0x3d: // =  (=>, =:, ==, =)
      return d === 0x3e || d === 0x3a || d === 0x3d ? 2 : 1;
    case 0x2d: // -  (->, --, -=, -)
      return d === 0x3e || d === 0x2d || d === 0x3d ? 2 : 1;
    case 0x3a: // :  (:=)
      return d === 0x3d ? 2 : 0;
    case 0x2a: // *
    case 0x2b: // +
    case 0x7c: // |
    case 0x26: // &  (doubled, or with =)
      return d === c || d === 0x3d ? 2 : 1;
    case 0x3c: // <
    case 0x3e: // >  (<<=, <<, <=, <)
      if (d === c) return i + 2 < text.length && text.charCodeAt(i + 2) === 0x3d ? 3 : 2;
      return d === 0x3d ? 2 : 1;
    case 0x2f: // /
    case 0x25: // %
    case 0x5e: // ^
    case 0x21: // !
      return d === 0x3d ? 2 : 1;
    case 0x7e: // ~
    case 0x3f: // ?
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

/** Solidity's own matchers. */
export const solidityMatchers = {
  className,
  builtin,
  keyword: words(KEYWORDS),
  version,
  operator,
};

export const solidity: Grammar = {
  comment: [
    { match: clike.blockComment, greedy: true },
    { match: clike.lineComment, greedy: true },
  ],
  string: { match: clike.string, greedy: true },
  "class-name": { match: className },
  builtin: { match: builtin },
  keyword: { match: solidityMatchers.keyword },
  boolean: { match: clike.boolean },
  function: { match: clike.function },
  version: { match: version, alias: "number" },
  number: { match: clike.number },
  operator: { match: operator },
  punctuation: { match: clike.punctuation },
};

export const definition: LanguageDefinition = { prism: "solidity", grammar: solidity };
