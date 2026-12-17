// SPARQL as Obsidian has it: prism-sparql.js, `extend('turtle', …)` and then
// `insertBefore('sparql', 'punctuation', { keyword })`. Token types in Obsidian's order:
// Turtle's, with `keyword` (SPARQL's three patterns, replacing Turtle's) moved before
// `punctuation`, `boolean` case-insensitive, and a greedy `variable` last.
import { at, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { lastAnswer, turtle } from "./turtle";

/** An ASCII letter in lower case (`i` without `u` folds only ASCII onto ASCII). */
const lower = (c: number) => (c >= 0x41 && c <= 0x5a ? c + 0x20 : c);

/**
 * `\b(?:a|b|…)\b` with the `i` flag, and `(?=\s*\()` after it when `paren`. Every alternative is
 * word characters only, so with `\b` on both sides a match is a whole run of word characters
 * (from a start with no word character before it) that is one of the words; at most one
 * alternative fits a run, so their order doesn't matter.
 */
function wordSetI(list: readonly string[], paren: boolean): Matcher {
  // the words by first letter (lower case) and length: most runs fail on these two
  const buckets = new Map<number, string[]>();
  for (const word of list) {
    const w = word.toLowerCase();
    const key = w.charCodeAt(0) * 64 + w.length;
    const bucket = buckets.get(key);
    if (bucket) bucket.push(w);
    else buckets.set(key, [w]);
  }
  const isWordOf = (text: string, i: number, e: number): boolean => {
    if (e - i >= 64) return false;
    const bucket = buckets.get(lower(text.charCodeAt(i)) * 64 + (e - i));
    if (!bucket) return false;
    for (const w of bucket) {
      let k = 1;
      while (k < w.length && lower(text.charCodeAt(i + k)) === w.charCodeAt(k)) k++;
      if (k === w.length) return true;
    }
    return false;
  };
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      if (!isWord(text.charCodeAt(i))) continue;
      let e = i + 1;
      while (e < n && isWord(text.charCodeAt(e))) e++;
      if (!isWord(at(text, i - 1)) && isWordOf(text, i, e)) {
        if (!paren) return { index: i, length: e - i };
        // `\s*` greedy before `\(`: `\s` takes no `(`, so nothing to give back
        let k = e;
        while (k < n && isSpace(text.charCodeAt(k))) k++;
        if (at(text, k) === 0x28) return { index: i, length: e - i };
      }
      i = e - 1;
    }
    return null;
  };
}

/** `[?$]\w+`: a `?` or `$` and the whole run of word characters after it. */
export const variable: Matcher = (text, from) => {
  let q = nextOccurrence(text, "?", from);
  let d = nextOccurrence(text, "$", from);
  for (;;) {
    let s: number;
    if (q >= 0 && (d < 0 || q < d)) s = q;
    else if (d >= 0) s = d;
    else return null;
    if (isWord(at(text, s + 1))) {
      let e = s + 2;
      while (isWord(at(text, e))) e++;
      return { index: s, length: e - s };
    }
    if (s === q) q = nextOccurrence(text, "?", s + 1);
    else d = nextOccurrence(text, "$", s + 1);
  }
};

const KEYWORDS = [
  "A",
  "ADD",
  "ALL",
  "AS",
  "ASC",
  "ASK",
  "BNODE",
  "BY",
  "CLEAR",
  "CONSTRUCT",
  "COPY",
  "CREATE",
  "DATA",
  "DEFAULT",
  "DELETE",
  "DESC",
  "DESCRIBE",
  "DISTINCT",
  "DROP",
  "EXISTS",
  "FILTER",
  "FROM",
  "GROUP",
  "HAVING",
  "INSERT",
  "INTO",
  "LIMIT",
  "LOAD",
  "MINUS",
  "MOVE",
  "NAMED",
  "NOT",
  "NOW",
  "OFFSET",
  "OPTIONAL",
  "ORDER",
  "RAND",
  "REDUCED",
  "SELECT",
  "SEPARATOR",
  "SERVICE",
  "SILENT",
  "STRUUID",
  "UNION",
  "USING",
  "UUID",
  "VALUES",
  "WHERE",
];

const FUNCTIONS = [
  "ABS",
  "AVG",
  "BIND",
  "BOUND",
  "CEIL",
  "COALESCE",
  "CONCAT",
  "CONTAINS",
  "COUNT",
  "DATATYPE",
  "DAY",
  "ENCODE_FOR_URI",
  "FLOOR",
  "GROUP_CONCAT",
  "HOURS",
  "IF",
  "IRI",
  "isBLANK",
  "isIRI",
  "isLITERAL",
  "isNUMERIC",
  "isURI",
  "LANG",
  "LANGMATCHES",
  "LCASE",
  "MAX",
  "MD5",
  "MIN",
  "MINUTES",
  "MONTH",
  "REGEX",
  "REPLACE",
  "ROUND",
  "sameTerm",
  "SAMPLE",
  "SECONDS",
  "SHA1",
  "SHA256",
  "SHA384",
  "SHA512",
  "STR",
  "STRAFTER",
  "STRBEFORE",
  "STRDT",
  "STRENDS",
  "STRLANG",
  "STRLEN",
  "STRSTARTS",
  "SUBSTR",
  "SUM",
  "TIMEZONE",
  "TZ",
  "UCASE",
  "URI",
  "YEAR",
];

export const sparql: Grammar = {
  comment: turtle.comment,
  "multiline-string": turtle["multiline-string"],
  string: turtle.string,
  url: turtle.url,
  function: turtle.function,
  number: turtle.number,
  keyword: [
    { match: wordSetI(KEYWORDS, false) },
    { match: wordSetI(FUNCTIONS, true) },
    { match: wordSetI(["base", "graph", "prefix"], false) },
  ],
  punctuation: turtle.punctuation,
  boolean: { match: wordSetI(["false", "true"], false) },
  tag: turtle.tag,
  variable: { match: lastAnswer(variable), greedy: true },
};

export const definition: LanguageDefinition = { prism: "sparql", grammar: sparql };
