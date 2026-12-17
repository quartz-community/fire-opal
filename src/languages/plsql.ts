// PL/SQL as Obsidian has it: prism-plsql.js (`Prism.languages.extend('sql', …)`: `comment`,
// `keyword` and `operator` replaced; `label` inserted before `operator`). The effective grammar
// is `scripts/dump-grammar.ts plsql 3`. Token types in Obsidian's order.
//
// SQL's grammar objects are reused where they are fast enough (`variable`, `punctuation`, the
// inside of `identifier`) and SQL's quoted-text scan (`quotedEnd`, memoized); `string`,
// `identifier`, `function`, `boolean` and `number` have the same regexes as SQL's but matchers
// that jump (to the next quote, from word to word) instead of trying every position: SQL's were
// most of the time on PL/SQL's corpus (2.6x Prism's).
import { at, isBoundary, isDigit, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { memo, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { quotedEnd, sql } from "./sql";

/**
 * `\/\*[\s\S]*?\*\/|--.*` (greedy): the first block comment that has its `*\/`, or line comment.
 * A block comment without a close means none after it has one either: only `--` is left then.
 */
function findComment(text: string, from: number): Match | null {
  const block = nextOccurrence(text, "/*", from);
  const line = nextOccurrence(text, "--", from);
  if (block >= 0 && (line < 0 || block < line)) {
    const close = nextBlockClose(text, block + 2);
    if (close >= 0) return { index: block, length: close + 2 - block };
  }
  if (line < 0) return null;
  return { index: line, length: nextLineEnd(text, line + 2) - line };
}

/**
 * `findComment`, remembered by position for a long text: a rematch cascade (`/*\/*'` repeated)
 * walks every text node to the end of the text once per rematch, asking from the same positions
 * each time (three lookups each otherwise; 2x Prism's time before this).
 */
const comment: Matcher = (text, from) => {
  const starts = memo(text, "plsql-comment")();
  if (!starts) return findComment(text, from);
  const known = starts.get(from);
  if (known !== undefined) {
    return known < 0
      ? null
      : { index: known, length: memo(text, "plsql-comment-end")()!.get(from)! - known };
  }
  const found = findComment(text, from);
  starts.set(from, found ? found.index : -1);
  if (found) memo(text, "plsql-comment-end")()!.set(from, found.index + found.length);
  return found;
};

// prism-plsql.js's keyword alternatives (i flag: lower case here), in the order its regex tries
// them.
const KEYWORDS = (
  "A|ACCESSIBLE|ADD|AGENT|AGGREGATE|ALL|ALTER|AND|ANY|ARRAY|AS|ASC|AT|ATTRIBUTE|AUTHID|AVG|" +
  "BEGIN|BETWEEN|BFILE_BASE|BINARY|BLOB_BASE|BLOCK|BODY|BOTH|BOUND|BULK|BY|BYTE|C|CALL|CALLING|" +
  "CASCADE|CASE|CHAR|CHARACTER|CHARSET|CHARSETFORM|CHARSETID|CHAR_BASE|CHECK|CLOB_BASE|CLONE|" +
  "CLOSE|CLUSTER|CLUSTERS|COLAUTH|COLLECT|COLUMNS|COMMENT|COMMIT|COMMITTED|COMPILED|COMPRESS|" +
  "CONNECT|CONSTANT|CONSTRUCTOR|CONTEXT|CONTINUE|CONVERT|COUNT|CRASH|CREATE|CREDENTIAL|CURRENT|" +
  "CURSOR|CUSTOMDATUM|DANGLING|DATA|DATE|DATE_BASE|DAY|DECLARE|DEFAULT|DEFINE|DELETE|DESC|" +
  "DETERMINISTIC|DIRECTORY|DISTINCT|DOUBLE|DROP|DURATION|ELEMENT|ELSE|ELSIF|EMPTY|END|ESCAPE|" +
  "EXCEPT|EXCEPTION|EXCEPTIONS|EXCLUSIVE|EXECUTE|EXISTS|EXIT|EXTERNAL|FETCH|FINAL|FIRST|FIXED|" +
  "FLOAT|FOR|FORALL|FORCE|FROM|FUNCTION|GENERAL|GOTO|GRANT|GROUP|HASH|HAVING|HEAP|HIDDEN|HOUR|" +
  "IDENTIFIED|IF|IMMEDIATE|IMMUTABLE|IN|INCLUDING|INDEX|INDEXES|INDICATOR|INDICES|INFINITE|" +
  "INSERT|INSTANTIABLE|INT|INTERFACE|INTERSECT|INTERVAL|INTO|INVALIDATE|IS|ISOLATION|JAVA|" +
  "LANGUAGE|LARGE|LEADING|LENGTH|LEVEL|LIBRARY|LIKE|LIKE2|LIKE4|LIKEC|LIMIT|LIMITED|LOCAL|LOCK|" +
  "LONG|LOOP|MAP|MAX|MAXLEN|MEMBER|MERGE|MIN|MINUS|MINUTE|MOD|MODE|MODIFY|MONTH|MULTISET|" +
  "MUTABLE|NAME|NAN|NATIONAL|NATIVE|NCHAR|NEW|NOCOMPRESS|NOCOPY|NOT|NOWAIT|NULL|NUMBER_BASE|" +
  "OBJECT|OCICOLL|OCIDATE|OCIDATETIME|OCIDURATION|OCIINTERVAL|OCILOBLOCATOR|OCINUMBER|OCIRAW|" +
  "OCIREF|OCIREFCURSOR|OCIROWID|OCISTRING|OCITYPE|OF|OLD|ON|ONLY|OPAQUE|OPEN|OPERATOR|OPTION|OR|" +
  "ORACLE|ORADATA|ORDER|ORGANIZATION|ORLANY|ORLVARY|OTHERS|OUT|OVERLAPS|OVERRIDING|PACKAGE|" +
  "PARALLEL_ENABLE|PARAMETER|PARAMETERS|PARENT|PARTITION|PASCAL|PERSISTABLE|PIPE|PIPELINED|" +
  "PLUGGABLE|POLYMORPHIC|PRAGMA|PRECISION|PRIOR|PRIVATE|PROCEDURE|PUBLIC|RAISE|RANGE|RAW|READ|" +
  "RECORD|REF|REFERENCE|RELIES_ON|REM|REMAINDER|RENAME|RESOURCE|RESULT|RESULT_CACHE|RETURN|" +
  "RETURNING|REVERSE|REVOKE|ROLLBACK|ROW|SAMPLE|SAVE|SAVEPOINT|SB1|SB2|SB4|SECOND|SEGMENT|" +
  "SELECT|SELF|SEPARATE|SEQUENCE|SERIALIZABLE|SET|SHARE|SHORT|SIZE|SIZE_T|SOME|SPARSE|SQL|" +
  "SQLCODE|SQLDATA|SQLNAME|SQLSTATE|STANDARD|START|STATIC|STDDEV|STORED|STRING|STRUCT|STYLE|" +
  "SUBMULTISET|SUBPARTITION|SUBSTITUTABLE|SUBTYPE|SUM|SYNONYM|TABAUTH|TABLE|TDO|THE|THEN|TIME|" +
  "TIMESTAMP|TIMEZONE_ABBR|TIMEZONE_HOUR|TIMEZONE_MINUTE|TIMEZONE_REGION|TO|TRAILING|" +
  "TRANSACTION|TRANSACTIONAL|TRUSTED|TYPE|UB1|UB2|UB4|UNDER|UNION|UNIQUE|UNPLUG|UNSIGNED|" +
  "UNTRUSTED|UPDATE|USE|USING|VALIST|VALUE|VALUES|VARIABLE|VARIANCE|VARRAY|VARYING|VIEW|VIEWS|" +
  "VOID|WHEN|WHERE|WHILE|WITH|WORK|WRAPPED|WRITE|YEAR|ZONE"
)
  .toLowerCase()
  .split("|");

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

/**
 * `(^|[^@\\])` + a quoted text in one of `quotes` (SQL's `string` and `identifier`, greedy): the
 * quotes in order (a match that starts at `s` has its quote at `s + 1`, or at 0 for `^`), each
 * after a character that isn't `@` or `\`.
 */
function quoted(quotes: string[]): Matcher {
  return (text, from) => {
    const next = quotes.map((q) => nextOccurrence(text, q, from === 0 ? 0 : from + 1));
    for (;;) {
      let k = -1;
      for (let j = 0; j < next.length; j++) {
        if (next[j]! >= 0 && (k < 0 || next[j]! < next[k]!)) k = j;
      }
      if (k < 0) return null;
      const q = next[k]!;
      next[k] = nextOccurrence(text, quotes[k]!, q + 1);
      if (q > 0) {
        const c = text.charCodeAt(q - 1);
        if (c === 0x40 || c === 0x5c) continue;
      }
      const end = quotedEnd(text, q, quotes[k]!);
      if (end >= 0) return { index: q, length: end - q };
    }
  };
}

/**
 * `\b(?:w1|w2|…)` followed by what `after` accepts (i flag), the first in the list's order: from
 * word start to word start (only there is a `\b` before a word character).
 */
function wordsI(list: string[], after: (text: string, end: number) => boolean): Matcher {
  const byFirst: Array<string[] | undefined> = [];
  for (const w of list) (byFirst[w.charCodeAt(0)] ??= []).push(w);
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      const c = text.charCodeAt(i);
      if (!isWord(c)) continue;
      const candidates = byFirst[lower(c)];
      if (candidates && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
        for (const w of candidates) {
          if (startsWithI(text, w, i) && after(text, i + w.length))
            return { index: i, length: w.length };
        }
      }
      while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
    }
    return null;
  };
}

/** `\b(?:AVG|…|UCASE)(?=\s*\()` (i flag) */
const fn = wordsI(
  [
    "avg",
    "count",
    "first",
    "format",
    "last",
    "lcase",
    "len",
    "max",
    "mid",
    "min",
    "mod",
    "now",
    "round",
    "sum",
    "ucase",
  ],
  (text, k) => {
    while (k < text.length && isSpace(text.charCodeAt(k))) k++;
    return text.charCodeAt(k) === 0x28;
  },
);

/** `\b(?:A|ACCESSIBLE|…|ZONE)\b` (i flag) */
const keyword = wordsI(KEYWORDS, isBoundary);

/** `\b(?:FALSE|NULL|TRUE)\b` (i flag) */
const boolean = wordsI(["false", "null", "true"], isBoundary);

const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/**
 * `\b0x[\da-f]+\b|\b\d+(?:\.\d*)?|\B\.\d+\b` (i flag): a digit at a word's start, or a `.` after
 * no word character with a digit after it. Words that start with a letter are skipped.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (isWord(c)) {
      if (isDigit(c) && (s === 0 || !isWord(text.charCodeAt(s - 1)))) {
        if (c === 0x30 && lower(at(text, s + 1)) === 0x78) {
          let e = s + 2;
          while (e < n && isHex(text.charCodeAt(e))) e++;
          if (e > s + 2 && !isWord(at(text, e))) return { index: s, length: e - s };
        }
        let e = s + 1;
        while (e < n && isDigit(text.charCodeAt(e))) e++;
        if (text.charCodeAt(e) === 0x2e) {
          e++;
          while (e < n && isDigit(text.charCodeAt(e))) e++;
        }
        return { index: s, length: e - s };
      }
      while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
      continue;
    }
    // \B before a `.`: no word character before it
    if (c === 0x2e && !isWord(at(text, s - 1)) && isDigit(at(text, s + 1))) {
      let e = s + 2;
      while (e < n && isDigit(text.charCodeAt(e))) e++;
      if (!isWord(at(text, e))) return { index: s, length: e - s };
    }
  }
  return null;
};

/**
 * `<<\s*\w+\s*>>`. `\s` and `\w` share no character, so the quantifiers have nothing to give
 * back: spaces, a name, spaces, then `>>` or no match at this `<<`.
 */
const label: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "<<", from); q >= 0; q = nextOccurrence(text, "<<", q + 1)) {
    let k = q + 2;
    while (k < text.length && isSpace(text.charCodeAt(k))) k++;
    const name = k;
    while (k < text.length && isWord(text.charCodeAt(k))) k++;
    if (k === name) continue;
    while (k < text.length && isSpace(text.charCodeAt(k))) k++;
    if (text.startsWith(">>", k)) return { index: q, length: k + 2 - q };
  }
  return null;
};

/** `:=?|=>|[<>^~!]=|\.\.|\|\||\*\*|[-+*\/%<>=@]` at `s`: the length, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text[s]!;
  const n = text[s + 1];
  switch (c) {
    case ":":
      return n === "=" ? 2 : 1;
    case "=":
      return n === ">" ? 2 : 1;
    case "<":
    case ">":
      return n === "=" ? 2 : 1;
    case "^":
    case "~":
    case "!":
      return n === "=" ? 2 : 0;
    case ".":
      return n === "." ? 2 : 0;
    case "|":
      return n === "|" ? 2 : 0;
    case "*":
      return n === "*" ? 2 : 1;
    case "-":
    case "+":
    case "/":
    case "%":
    case "@":
      return 1;
    default:
      return 0;
  }
}

const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const length = operatorLength(text, s);
    if (length) return { index: s, length };
  }
  return null;
};

export const plsql: Grammar = {
  comment: { match: comment, greedy: true },
  variable: sql.variable!,
  string: { match: quoted(['"', "'"]), greedy: true },
  identifier: { ...(sql.identifier as Pattern), match: quoted(["`"]) },
  function: { match: fn },
  keyword: { match: keyword },
  boolean: { match: boolean },
  number: { match: number },
  label: { match: label, alias: "symbol" },
  operator: { match: operator },
  punctuation: sql.punctuation!,
};

export const definition: LanguageDefinition = { prism: "plsql", grammar: plsql };
