// Apex as Obsidian has it: prism-apex.js (it requires clike and sql; no other component changes
// it, no hook). Token types in Obsidian's order (`scripts/dump-grammar.ts apex 3`). `comment` and
// `string` are clike's own patterns; `sql` (SOQL in brackets) is tokenized with Prism's SQL. Every
// pattern but the first three runs on the text between tokens. The `i` flag without `u` folds
// ASCII letters only (`\w` and `[a-z]` are ASCII).
import { at, isDigit, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, memoized, nextOccurrence } from "../core/textindex";
import { clikeMatchers as clike } from "./clike";
import type { LanguageDefinition } from "./definition";
import { sql } from "./sql";

const OPEN_BRACKET = 0x5b; // [
const CLOSE_BRACKET = 0x5d; // ]
const LT = 0x3c; // <
const GT = 0x3e; // >

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** `[a-z]` with the `i` flag: an ASCII letter. */
function isLetter(c: number): boolean {
  const l = lower(c);
  return l >= 0x61 && l <= 0x7a;
}

/** `[A-Z_]` / `[a-z_]` with the `i` flag: the first character of a name. */
function isNameStart(c: number): boolean {
  return c === 0x5f || isLetter(c);
}

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

/** The end of the `\w` run that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** The word at `s` in lower case (ASCII: `\w` is ASCII), if it isn't longer than `max`. */
function lowerWord(text: string, s: number, e: number, max: number): string | undefined {
  return e - s > max ? undefined : text.slice(s, e).toLowerCase();
}

/**
 * Calls `visit(s)` at each word start `s` (a `\b` before a word character) from `from` on, until
 * it returns a match or a position to go on from (past `s`); the rest of the word is skipped
 * otherwise (no `\b` inside a word).
 */
function eachWordStart(
  text: string,
  from: number,
  visit: (s: number) => Match | number | null,
): Match | null {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    if (s === 0 || !isWord(text.charCodeAt(s - 1))) {
      const r = visit(s);
      if (r !== null) {
        if (typeof r !== "number") return r;
        s = r - 1;
        continue;
      }
    }
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
}

// -------------------------------------------------------------------------------------- keywords

/** The keywords that need nothing after them but `\b` (lower case). */
const PLAIN_KEYWORDS = new Set([
  "abstract",
  "activate",
  "and",
  "any",
  "array",
  "as",
  "asc",
  "autonomous",
  "begin",
  "bigdecimal",
  "blob",
  "boolean",
  "break",
  "bulk",
  "by",
  "byte",
  "case",
  "cast",
  "catch",
  "char",
  "class",
  "collect",
  "commit",
  "const",
  "continue",
  "currency",
  "date",
  "datetime",
  "decimal",
  "default",
  "delete",
  "desc",
  "do",
  "double",
  "else",
  "end",
  "enum",
  "exception",
  "exit",
  "export",
  "extends",
  "final",
  "finally",
  "float",
  "for",
  "from",
  "global",
  "goto",
  "group",
  "having",
  "hint",
  "if",
  "implements",
  "import",
  "in",
  "inner",
  "insert",
  "instanceof",
  "int",
  "integer",
  "interface",
  "into",
  "join",
  "like",
  "limit",
  "list",
  "long",
  "loop",
  "map",
  "merge",
  "new",
  "not",
  "null",
  "nulls",
  "number",
  "object",
  "of",
  "on",
  "or",
  "outer",
  "override",
  "package",
  "parallel",
  "pragma",
  "private",
  "protected",
  "public",
  "retrieve",
  "return",
  "rollback",
  "select",
  "set",
  "short",
  "sobject",
  "sort",
  "static",
  "string",
  "super",
  "switch",
  "synchronized",
  "system",
  "testmethod",
  "then",
  "this",
  "throw",
  "time",
  "transaction",
  "transient",
  "trigger",
  "try",
  "undelete",
  "update",
  "upsert",
  "using",
  "virtual",
  "void",
  "webservice",
  "when",
  "where",
  "while",
]);

/** The longest word a keyword alternative can start with. */
const LONGEST_KEYWORD = 12;

/**
 * The keyword regex (`i`) at the word start `s`: its end, or -1. Every alternative needs the
 * whole word (a `\b` follows each, or a lookahead that sees a space or `{};` next), so at most one
 * alternative matches at a start and the regex's order doesn't decide:
 * - `(?:after|before)(?=\s+[a-z])`: a letter after the spaces,
 * - `get(?=\s*[{};])`,
 * - `(?:inherited|with|without)\s+sharing\b`: up to the end of `sharing`,
 * - every other word as it is.
 */
function keywordEnd(text: string, s: number): number {
  const e = wordEnd(text, s);
  const w = lowerWord(text, s, e, LONGEST_KEYWORD);
  if (w === undefined) return -1;
  if (PLAIN_KEYWORDS.has(w)) return e;
  switch (w) {
    case "after":
    case "before":
      return isSpace(at(text, e)) && isLetter(at(text, skipSpace(text, e))) ? e : -1;
    case "get": {
      const c = at(text, skipSpace(text, e));
      return c === 0x7b || c === 0x7d || c === 0x3b ? e : -1;
    }
    case "inherited":
    case "with":
    case "without": {
      if (!isSpace(at(text, e))) return -1;
      const k = skipSpace(text, e);
      return startsWithI(text, "sharing", k) && !isWord(at(text, k + 7)) ? k + 7 : -1;
    }
    default:
      return -1;
  }
}

/** The keyword pattern: the first word start where a keyword alternative matches. */
const keyword: Matcher = (text, from) =>
  eachWordStart(text, from, (s) => {
    if (!isLetter(text.charCodeAt(s))) return null;
    const e = keywordEnd(text, s);
    return e < 0 ? null : { index: s, length: e - s };
  });

// ----------------------------------------------------------------------------------- class names

/**
 * `<CLASS-NAME>`'s start at `i` (a word start, `\b`, with `[A-Z_]`):
 * `(?:(?=[a-z_]\w*\s*[<\[])|(?!<keyword>))`. Both branches consume nothing, so the name holds
 * when either does: a word followed by `<` or `[`, or no keyword here.
 */
function nameMayStart(text: string, i: number): boolean {
  const c = at(text, skipSpace(text, wordEnd(text, i)));
  if (c === LT || c === OPEN_BRACKET) return true;
  return keywordEnd(text, i) < 0;
}

/**
 * `[A-Z_]\w*(?:\s*\.\s*[A-Z_]\w*)*\b` at the name start `i`: its end. Each `\w*` is the whole word
 * (giving one back leaves no `\b` and no `.` next), and the loop takes every `.name` it can: a
 * shorter chain leaves a `.` next, which neither the generics nor any lookahead after a name
 * accepts, and `\b` holds at the end of a word.
 */
function chainEnd(text: string, i: number): number {
  let e = wordEnd(text, i);
  for (;;) {
    const k = skipSpace(text, e);
    if (at(text, k) !== 0x2e) return e;
    const q = skipSpace(text, k + 1);
    if (!isNameStart(at(text, q))) return e;
    e = wordEnd(text, q);
  }
}

/**
 * `<(?:[^<>]|<(?:[^<>]|<[^<>]*>)*>)*>` at the `<` at `k` (`level` 1 to 3): its end, or -1. `[^<>]`
 * and `<` exclude each other, so each loop stops at the only place it can: a `>` closes, a `<`
 * nests (at most three levels deep), a nested group that fails fails the whole group.
 */
function angleEnd(text: string, k: number, level: number): number {
  for (let j = k + 1; j < text.length;) {
    const c = text.charCodeAt(j);
    if (c === GT) return j + 1;
    if (c === LT) {
      if (level === 3) return -1;
      j = angleEnd(text, j, level + 1);
      if (j < 0) return -1;
    } else j++;
  }
  return -1;
}

/**
 * `(?:\s*(?:\[\s*\]|<…>))*` at `e`: its end. Each round is taken when it matches; a round given
 * back leaves a `[` or `<` next, which no lookahead after a name accepts.
 */
function genericsEnd(text: string, e: number): number {
  for (;;) {
    const k = skipSpace(text, e);
    const c = at(text, k);
    if (c === OPEN_BRACKET) {
      const q = skipSpace(text, k + 1);
      if (at(text, q) !== CLOSE_BRACKET) return e;
      e = q + 1;
    } else if (c === LT) {
      const g = angleEnd(text, k, 1);
      if (g < 0) return e;
      e = g;
    } else return e;
  }
}

/** `<CLASS-NAME>` at `i` (`\b` before it is the caller's): its end, or -1. */
function classNameEnd(text: string, i: number): number {
  if (!isNameStart(at(text, i)) || !nameMayStart(text, i)) return -1;
  return genericsEnd(text, chainEnd(text, i));
}

/** Whether `text` has the word `w` (lower case, the whole `\w` run) at `s`, ignoring case. */
function wordIs(text: string, s: number, e: number, w: string): boolean {
  return e - s === w.length && startsWithI(text, w, s);
}

const CLASS_KEYWORDS = new Set([
  "class",
  "enum",
  "extends",
  "implements",
  "instanceof",
  "interface",
  "new",
]);

/**
 * The name's start after the lookbehind at the word start `s`:
 * `\b(?:class|enum|extends|implements|instanceof|interface|new|trigger\s+\w+\s+on)\s+` (`i`), or
 * -1. Each `\s+` and `\w+` is followed by what it can't take, so it takes its whole run (a `\b`
 * before the name needs a word character after the spaces).
 */
function afterClassKeyword(text: string, s: number): number {
  const e = wordEnd(text, s);
  if (!isSpace(at(text, e))) return -1;
  const w = lowerWord(text, s, e, 10);
  if (w === undefined) return -1;
  if (CLASS_KEYWORDS.has(w)) return skipSpace(text, e);
  if (w !== "trigger") return -1;
  const k = skipSpace(text, e);
  if (!isWord(at(text, k))) return -1;
  const k2 = wordEnd(text, k);
  if (!isSpace(at(text, k2))) return -1;
  const on = skipSpace(text, k2);
  if (!startsWithI(text, "on", on) || !isSpace(at(text, on + 2))) return -1;
  return skipSpace(text, on + 2);
}

/** `class-name[0]`: the name after `class`, `new`, `trigger x on`, … */
const classNameAfterKeyword: Matcher = (text, from) =>
  eachWordStart(text, from, (s) => {
    const q = afterClassKeyword(text, s);
    if (q < 0) return null;
    const end = classNameEnd(text, q);
    return end < 0 ? null : { index: q, length: end - q };
  });

/** `(?=\s*\)\s*[\w(])` at `k` */
function castFollows(text: string, k: number): boolean {
  k = skipSpace(text, k);
  if (at(text, k) !== 0x29) return false;
  const c = at(text, skipSpace(text, k + 1));
  return c === 0x28 || (c >= 0 && isWord(c));
}

/**
 * `class-name[1]` (cast): `(\(\s*)<CLASS-NAME>(?=\s*\)\s*[\w(])`. One candidate per `(`: the
 * spaces after it are all taken (`\b` needs the name's first character next).
 */
const castClassName: Matcher = (text, from) => {
  for (let p = text.indexOf("(", from); p >= 0; p = text.indexOf("(", p + 1)) {
    const q = skipSpace(text, p + 1);
    const end = classNameEnd(text, q);
    if (end >= 0 && castFollows(text, end)) return { index: q, length: end - q };
  }
  return null;
};

/** `(?=\s*\w+\s*[;=,(){:])` at `k` */
function declarationFollows(text: string, k: number): boolean {
  k = skipSpace(text, k);
  if (!isWord(at(text, k))) return false;
  const c = at(text, skipSpace(text, wordEnd(text, k)));
  return (
    c === 0x3b || // ;
    c === 0x3d || // =
    c === 0x2c || // ,
    c === 0x28 || // (
    c === 0x29 || // )
    c === 0x7b || // {
    c === 0x3a // :
  );
}

/**
 * `class-name[2]` (declarations and return types): `<CLASS-NAME>(?=\s*\w+\s*[;=,(){:])` at each
 * word start. Where the lookahead fails, it fails for every name start in the same chain too
 * (they end where this one does): the search goes on after the chain, so a long chain is read
 * once.
 */
const declaredClassName: Matcher = (text, from) =>
  eachWordStart(text, from, (s) => {
    if (!isNameStart(text.charCodeAt(s)) || !nameMayStart(text, s)) return null;
    const chain = chainEnd(text, s);
    const end = genericsEnd(text, chain);
    return declarationFollows(text, end) ? { index: s, length: end - s } : chain;
  });

/** `trigger`: `(\btrigger\s+)\w+\b` (`i`) */
const trigger: Matcher = (text, from) =>
  eachWordStart(text, from, (s) => {
    const e = wordEnd(text, s);
    if (!wordIs(text, s, e, "trigger") || !isSpace(at(text, e))) return null;
    const k = skipSpace(text, e);
    if (!isWord(at(text, k))) return null;
    return { index: k, length: wordEnd(text, k) - k };
  });

// ------------------------------------------------------------------------------------------- sql

/** The last character before `p` that isn't `\s`, or -1 (memoized: runs of spaces are shared). */
function lastNonSpaceBefore(text: string, p: number): number {
  // most brackets follow a name or a symbol right away
  if (p > 0 && !isSpace(text.charCodeAt(p - 1))) return p - 1;
  return memoized(memo(text, "apex-sql-space"), p - 1, (k) =>
    k < 0 || !isSpace(text.charCodeAt(k)) ? { done: k } : k - 1,
  );
}

/**
 * `((?:[=,({:]|\breturn)\s*)\[[^\[\]]*\]` (`i`, greedy). The lookbehind's `\s*` takes every
 * space up to the `[`, so each `[` has one candidate: the last character before it that isn't a
 * space, one of `=,({:` or the end of a whole `return` (it has to start at `from` or later).
 * Candidates in the order of their `[`s are in the order of their starts. The body is everything
 * up to the next bracket, which must be a `]`.
 */
const soql: Matcher = (text, from) => {
  for (let p = nextOccurrence(text, "[", from); p >= 0; p = nextOccurrence(text, "[", p + 1)) {
    const q = lastNonSpaceBefore(text, p);
    if (q < from) continue;
    const c = text.charCodeAt(q);
    const lookbehind =
      c === 0x3d ||
      c === 0x2c ||
      c === 0x28 ||
      c === 0x7b ||
      c === 0x3a ||
      (q - 5 >= from && startsWithI(text, "return", q - 5) && !isWord(at(text, q - 6)));
    if (!lookbehind) continue;
    const close = nextOccurrence(text, "]", p + 1);
    if (close < 0) return null;
    const open = nextOccurrence(text, "[", p + 1);
    if (open >= 0 && open < close) continue;
    return { index: p, length: close + 1 - p };
  }
  return null;
};

// ---------------------------------------------------------------------------------------- others

/** `@\w+\b`: an `@` and the whole word after it. */
const annotation: Matcher = (text, from) => {
  for (let s = text.indexOf("@", from); s >= 0; s = text.indexOf("@", s + 1)) {
    const e = wordEnd(text, s + 1);
    if (e > s + 1) return { index: s, length: e - s };
  }
  return null;
};

/**
 * `\b[a-z_]\w*(?=\s*\()` (`i`): a whole word (a shorter one leaves a word character before the
 * lookahead) followed by `(`.
 */
const functionName: Matcher = (text, from) =>
  eachWordStart(text, from, (s) => {
    if (!isNameStart(text.charCodeAt(s))) return null;
    const e = wordEnd(text, s);
    return at(text, skipSpace(text, e)) === 0x28 ? { index: s, length: e - s } : e;
  });

/** `\b(?:false|true)\b` (`i`) */
const boolean: Matcher = (text, from) =>
  eachWordStart(text, from, (s) => {
    const e = wordEnd(text, s);
    return wordIs(text, s, e, "false") || wordIs(text, s, e, "true")
      ? { index: s, length: e - s }
      : e;
  });

/** `\d+` at `i`: its end. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `(?:\B\.\d+|\b\d+(?:\.\d+|L)?)\b` (`i`). `.5`: a `.` with no word character before it, its
 * digits up to a non-word character (a shorter run leaves a digit next, no `\b`). `1`: a digit
 * that starts a word, then `.5` if a `\b` follows it, else `L`/`l` if a `\b` follows it, else the
 * digits alone if a `\b` follows them (`1.5x` is `1`, `1Lx` nothing).
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x2e) {
      if (isDigit(at(text, i + 1)) && !isWord(at(text, i - 1))) {
        const e = digitsEnd(text, i + 2);
        if (!isWord(at(text, e))) return { index: i, length: e - i };
      }
      continue;
    }
    if (!isDigit(c) || isWord(at(text, i - 1))) continue;
    const e = digitsEnd(text, i + 1);
    const d = at(text, e);
    if (d === 0x2e && isDigit(at(text, e + 1))) {
      const f = digitsEnd(text, e + 2);
      if (!isWord(at(text, f))) return { index: i, length: f - i };
    }
    if ((d === 0x4c || d === 0x6c) && !isWord(at(text, e + 1)))
      return { index: i, length: e + 1 - i };
    if (d < 0 || !isWord(d)) return { index: i, length: e - i };
    // the rest of the word: no `\b` inside it
    i = wordEnd(text, e) - 1;
  }
  return null;
};

/**
 * `[!=](?:==?)?|\?\.?|&&|\|\||--|\+\+|[-+*\/^&|]=?|:|<<?=?|>{1,3}=?` at `i`: the length, or 0.
 */
function operatorLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const next = at(text, i + 1);
  switch (c) {
    case 0x21: // !
    case 0x3d: // =
      return next === 0x3d ? (at(text, i + 2) === 0x3d ? 3 : 2) : 1;
    case 0x3f: // ?
      return next === 0x2e ? 2 : 1;
    case 0x26: // &
    case 0x7c: // |
    case 0x2d: // -
    case 0x2b: // +
      return next === c || next === 0x3d ? 2 : 1;
    case 0x2a: // *
    case 0x2f: // /
    case 0x5e: // ^
      return next === 0x3d ? 2 : 1;
    case 0x3a: // :
      return 1;
    case LT: {
      let k = i + 1;
      if (at(text, k) === LT) k++;
      if (at(text, k) === 0x3d) k++;
      return k - i;
    }
    case GT: {
      let k = i + 1;
      while (k < i + 3 && at(text, k) === GT) k++;
      if (at(text, k) === 0x3d) k++;
      return k - i;
    }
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

// --------------------------------------------------------------------------------------- grammar

const keywordPattern: Pattern = { match: keyword };

const classNameInside: Grammar = {
  keyword: keywordPattern,
  punctuation: { match: oneOf("()[]{};,:.<>") },
};

/** apex's matchers, for tests and languages built on it. */
export const apexMatchers = {
  soql,
  annotation,
  classNameAfterKeyword,
  castClassName,
  declaredClassName,
  trigger,
  keyword,
  function: functionName,
  boolean,
  number,
  operator,
};

export const apex: Grammar = {
  comment: [
    { match: clike.blockComment, greedy: true },
    { match: clike.lineComment, greedy: true },
  ],
  string: { match: clike.string, greedy: true },
  sql: { match: soql, greedy: true, alias: "language-sql", inside: sql },
  annotation: { match: annotation, alias: "punctuation" },
  "class-name": [
    { match: classNameAfterKeyword, inside: classNameInside },
    { match: castClassName, inside: classNameInside },
    { match: declaredClassName, inside: classNameInside },
  ],
  trigger: { match: trigger, alias: "class-name" },
  keyword: keywordPattern,
  function: { match: functionName },
  boolean: { match: boolean },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("()[]{};,.") },
};

export const definition: LanguageDefinition = { prism: "apex", grammar: apex };
