// N1QL (Couchbase SQL) as Obsidian has it: prism-n1ql.js (no other component changes it, no
// hook). Token types in Obsidian's order.
import { at, isDigit, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { quotedEnd } from "./sql";

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** The ASCII-lower-cased text of `[s, e)` (other characters as they are). */
function lowered(text: string, s: number, e: number): string {
  let out = "";
  for (let k = s; k < e; k++) out += String.fromCharCode(lower(text.charCodeAt(k)));
  return out;
}

/** The end of the run of `\w` characters at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** The first of the two needles from `from`, by lookup, or -1. */
function nextOf(text: string, a: string, b: string, from: number): number {
  const i = nextOccurrence(text, a, from);
  const j = nextOccurrence(text, b, from);
  return i < 0 ? j : j < 0 ? i : Math.min(i, j);
}

/** Characters scanned before a search falls back to the text's tables. */
const NEARBY = 32;

/**
 * The first of the two-character needles `a1 a2` and `b1 b2` that starts within the next
 * `NEARBY` characters from `from`, -1 when the text ends first, or undefined (look it up). A
 * rematch cascade searches again right after each change, where the answer is usually close: a
 * few comparisons instead of table lookups.
 */
function nearby(
  text: string,
  from: number,
  a1: number,
  a2: number,
  b1: number,
  b2: number,
): number | undefined {
  const end = Math.min(text.length - 1, from + NEARBY);
  for (let i = from; i < end; i++) {
    const c = text.charCodeAt(i);
    const d = text.charCodeAt(i + 1);
    if ((c === a1 && d === a2) || (c === b1 && d === b2)) return i;
  }
  return end === text.length - 1 || from >= text.length - 1 ? -1 : undefined;
}

/**
 * `\/\*[\s\S]*?(?:$|\*\/)|--.*` (greedy, no `m`): a block comment to its first `*\/` or to the
 * end of the text, or a line comment.
 */
const comment: Matcher = (text, from) => {
  const q = nearby(text, from, 0x2f, 0x2a, 0x2d, 0x2d) ?? nextOf(text, "/*", "--", from);
  if (q < 0) return null;
  if (text.charCodeAt(q) === 0x2f) {
    const near = nearby(text, q + 2, 0x2a, 0x2f, 0x2a, 0x2f);
    const close = near ?? nextOccurrence(text, "*/", q + 2);
    return { index: q, length: (close < 0 ? text.length : close + 2) - q };
  }
  return { index: q, length: nextLineEnd(text, q + 2) - q };
};

/** `(["'])(?:\\[\s\S]|(?!\1)[^\\]|\1\1)*\1` (greedy): the first quote that opens a string. */
const string: Matcher = (text, from) => {
  for (let q = nextOf(text, '"', "'", from); q >= 0; q = nextOf(text, '"', "'", q + 1)) {
    const end = quotedEnd(text, q, text[q]!);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** `` `(?:\\[\s\S]|[^\\`]|``)*` `` (greedy) */
const identifier: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "`", from); q >= 0; q = nextOccurrence(text, "`", q + 1)) {
    const end = quotedEnd(text, q, "`");
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** `\$[\w.]+` */
const parameter: Matcher = (text, from) => {
  for (let s = text.indexOf("$", from); s >= 0; s = text.indexOf("$", s + 1)) {
    let e = s + 1;
    while (e < text.length) {
      const c = text.charCodeAt(e);
      if (isWord(c) || c === 0x2e) e++;
      else break;
    }
    if (e > s + 1) return { index: s, length: e - s };
  }
  return null;
};

/**
 * `\b(?:w1|w2|…)\b` (i flag) for words of `\w` characters only: a match is a whole run of word
 * characters (it starts and ends at `\b`), so the run's lower-cased text is looked up.
 */
function wordsI(list: readonly string[]): Matcher {
  const set = new Set(list.map((w) => w.toLowerCase()));
  let longest = 0;
  for (const w of list) longest = Math.max(longest, w.length);
  return (text, from) => {
    const n = text.length;
    let i = from;
    // a run that started before `from` has no `\b` at `from`
    if (i > 0 && isWord(at(text, i - 1))) i = wordEnd(text, i);
    for (; i < n; i++) {
      if (!isWord(text.charCodeAt(i))) continue;
      const e = wordEnd(text, i);
      if (e - i <= longest && set.has(lowered(text, i, e))) return { index: i, length: e - i };
      i = e;
    }
    return null;
  };
}

// prettier-ignore
export const KEYWORDS = [
  "ADVISE", "ALL", "ALTER", "ANALYZE", "AS", "ASC", "AT", "BEGIN", "BINARY", "BOOLEAN", "BREAK",
  "BUCKET", "BUILD", "BY", "CALL", "CAST", "CLUSTER", "COLLATE", "COLLECTION", "COMMIT",
  "COMMITTED", "CONNECT", "CONTINUE", "CORRELATE", "CORRELATED", "COVER", "CREATE", "CURRENT",
  "DATABASE", "DATASET", "DATASTORE", "DECLARE", "DECREMENT", "DELETE", "DERIVED", "DESC",
  "DESCRIBE", "DISTINCT", "DO", "DROP", "EACH", "ELEMENT", "EXCEPT", "EXCLUDE", "EXECUTE",
  "EXPLAIN", "FETCH", "FILTER", "FLATTEN", "FLUSH", "FOLLOWING", "FOR", "FORCE", "FROM", "FTS",
  "FUNCTION", "GOLANG", "GRANT", "GROUP", "GROUPS", "GSI", "HASH", "HAVING", "IF", "IGNORE",
  "ILIKE", "INCLUDE", "INCREMENT", "INDEX", "INFER", "INLINE", "INNER", "INSERT", "INTERSECT",
  "INTO", "IS", "ISOLATION", "JAVASCRIPT", "JOIN", "KEY", "KEYS", "KEYSPACE", "KNOWN",
  "LANGUAGE", "LAST", "LEFT", "LET", "LETTING", "LEVEL", "LIMIT", "LSM", "MAP", "MAPPING",
  "MATCHED", "MATERIALIZED", "MERGE", "MINUS", "MISSING", "NAMESPACE", "NEST", "NL", "NO",
  "NTH_VALUE", "NULL", "NULLS", "NUMBER", "OBJECT", "OFFSET", "ON", "OPTION", "OPTIONS", "ORDER",
  "OTHERS", "OUTER", "OVER", "PARSE", "PARTITION", "PASSWORD", "PATH", "POOL", "PRECEDING",
  "PREPARE", "PRIMARY", "PRIVATE", "PRIVILEGE", "PROBE", "PROCEDURE", "PUBLIC", "RANGE", "RAW",
  "REALM", "REDUCE", "RENAME", "RESPECT", "RETURN", "RETURNING", "REVOKE", "RIGHT", "ROLE",
  "ROLLBACK", "ROW", "ROWS", "SATISFIES", "SAVEPOINT", "SCHEMA", "SCOPE", "SELECT", "SELF",
  "SEMI", "SET", "SHOW", "SOME", "START", "STATISTICS", "STRING", "SYSTEM", "TIES", "TO", "TRAN",
  "TRANSACTION", "TRIGGER", "TRUNCATE", "UNBOUNDED", "UNDER", "UNION", "UNIQUE", "UNKNOWN",
  "UNNEST", "UNSET", "UPDATE", "UPSERT", "USE", "USER", "USING", "VALIDATE", "VALUE", "VALUES",
  "VIA", "VIEW", "WHERE", "WHILE", "WINDOW", "WITH", "WORK", "XOR",
];

/** `\b[a-z_]\w*(?=\s*\()` (i flag): a whole word (giving characters back leaves a `\w` after it). */
const fn: Matcher = (text, from) => {
  const n = text.length;
  let i = from;
  if (i > 0 && isWord(at(text, i - 1))) i = wordEnd(text, i);
  for (; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    const e = wordEnd(text, i);
    if (!isDigit(c)) {
      let k = e;
      while (k < n && isSpace(text.charCodeAt(k))) k++;
      if (k < n && text.charCodeAt(k) === 0x28) return { index: i, length: e - i };
    }
    i = e;
  }
  return null;
};

/** `\d+` from `i`: its end. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `\d+e[+\-]?\d+\b` (i flag) at `i`: its end, or -1. */
function exponentTail(text: string, i: number): number {
  const d = digitsEnd(text, i);
  if (d === i || lower(at(text, d)) !== 0x65) return -1;
  let k = d + 1;
  const sign = at(text, k);
  if (sign === 0x2b || sign === 0x2d) k++;
  const e = digitsEnd(text, k);
  return e > k && !isWord(at(text, e)) ? e : -1;
}

/** `(?:\b\d+\.|\B\.)\d+e[+\-]?\d+\b|\b\d+(?:\.\d*)?|\B\.\d+\b` (i flag) */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (isDigit(c)) {
      if (isWord(at(text, s - 1))) continue;
      const d = digitsEnd(text, s);
      if (at(text, d) === 0x2e) {
        const e = exponentTail(text, d + 1);
        if (e >= 0) return { index: s, length: e - s };
        return { index: s, length: digitsEnd(text, d + 1) - s };
      }
      return { index: s, length: d - s };
    }
    // `\B` before a `.`: no word character before it
    if (c === 0x2e && !isWord(at(text, s - 1))) {
      const e = exponentTail(text, s + 1);
      if (e >= 0) return { index: s, length: e - s };
      const d = digitsEnd(text, s + 1);
      if (d > s + 1 && !isWord(at(text, d))) return { index: s, length: d - s };
    }
  }
  return null;
};

export const WORD_OPERATORS = new Set(
  // prettier-ignore
  ["and", "any", "array", "between", "case", "else", "end", "every", "exists", "first", "in",
    "like", "not", "or", "then", "valued", "when", "within"],
);

/**
 * `[-+*\/%]|!=|==?|\|\||<[>=]?|>=?|\b(?:AND|…|WITHIN)\b` (i flag)
 */
const operator: Matcher = (text, from) => {
  const n = text.length;
  let i = from;
  if (i > 0 && isWord(at(text, i - 1))) i = wordEnd(text, i);
  for (; i < n; i++) {
    const c = text.charCodeAt(i);
    switch (c) {
      case 0x2d: // -
      case 0x2b: // +
      case 0x2a: // *
      case 0x2f: // /
      case 0x25: // %
        return { index: i, length: 1 };
      case 0x21: // !
        if (at(text, i + 1) === 0x3d) return { index: i, length: 2 };
        continue;
      case 0x3d: // =
        return { index: i, length: at(text, i + 1) === 0x3d ? 2 : 1 };
      case 0x7c: // |
        if (at(text, i + 1) === 0x7c) return { index: i, length: 2 };
        continue;
      case 0x3c: {
        // <
        const d = at(text, i + 1);
        return { index: i, length: d === 0x3e || d === 0x3d ? 2 : 1 };
      }
      case 0x3e: // >
        return { index: i, length: at(text, i + 1) === 0x3d ? 2 : 1 };
    }
    if (!isWord(c)) continue;
    const e = wordEnd(text, i);
    if (e - i <= 7 && WORD_OPERATORS.has(lowered(text, i, e))) return { index: i, length: e - i };
    i = e - 1;
  }
  return null;
};

export const n1ql: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true },
  identifier: { match: identifier, greedy: true },
  parameter: { match: parameter },
  keyword: { match: wordsI(KEYWORDS) },
  function: { match: fn },
  boolean: { match: wordsI(["FALSE", "TRUE"]) },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf(";[](),.{}:") },
};

export const definition: LanguageDefinition = { prism: "n1ql", grammar: n1ql };
