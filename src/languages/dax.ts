// DAX as Obsidian has it: prism-dax.js (no component modifies it, no inside grammars, no hooks).
// Token types in Obsidian's order.
import { at, isBoundary, isDigit, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, memoized, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** Whether `text` has `word` (lower case, ASCII) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

/** The first of `needles` in `text` at or after `from`, by lookup, or -1. */
function nextOf(text: string, needles: readonly string[], from: number): number {
  let best = -1;
  for (const n of needles) {
    const i = nextOccurrence(text, n, from);
    if (i >= 0 && (best < 0 || i < best)) best = i;
  }
  return best;
}

/** `\w` for ASCII. */
const WORD = new Uint8Array(128);
for (let c = 0; c < 128; c++) WORD[c] = isWord(c) ? 1 : 0;

/**
 * A matcher that tries `match(text, i)` at each word start (`\b` before a `\w`) from `from` on
 * whose first character is one of `firsts` (ASCII letters, either case: the `i` flag); the first
 * match wins. A word's other characters are no word starts, so it is skipped as a whole.
 */
function atWordStarts(firsts: string, match: (text: string, i: number) => Match | null): Matcher {
  const table = new Uint8Array(128);
  for (const ch of firsts) {
    table[ch.toLowerCase().charCodeAt(0)] = 1;
    table[ch.toUpperCase().charCodeAt(0)] = 1;
  }
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      const c = text.charCodeAt(i);
      if (c >= 128 || !WORD[c]) continue;
      if (table[c] && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
        const m = match(text, i);
        if (m) return m;
      }
      for (i++; i < n; i++) {
        const d = text.charCodeAt(i);
        if (d >= 128 || !WORD[d]) break;
      }
    }
    return null;
  };
}

const COMMENT_OPENERS = ["/*", "--", "//"];

/**
 * `(^|[^\\])(?:\/\*[\s\S]*?\*\/|(?:--|\/\/).*)`: a block comment (it needs its `*\/`) or a line
 * comment, after the start of the text or any character but a backslash.
 */
const comment: Matcher = (text, from) => {
  // the comments' starts, in order (a match starts at the character before, or at 0 with `^`)
  for (
    let q = nextOf(text, COMMENT_OPENERS, from);
    q >= 0;
    q = nextOf(text, COMMENT_OPENERS, q + 1)
  ) {
    if (q === 0 ? from !== 0 : q - 1 < from || text.charCodeAt(q - 1) === 0x5c) continue;
    if (text.charCodeAt(q) === 0x2f && text.charCodeAt(q + 1) === 0x2a) {
      const close = nextBlockClose(text, q + 2);
      if (close >= 0) return { index: q, length: close + 2 - q };
      // an unclosed `/*` is no line comment either
      continue;
    }
    return { index: q, length: nextLineEnd(text, q + 2) - q };
  }
  return null;
};

/**
 * The end of `Q(?:[^Q]|QQ)*Q(?!Q)` at the quote `i`, or -1: the loop takes doubled quotes, so it
 * stops only at a lone quote (which closes, and the lookahead holds) or at the end of the text
 * (and giving back never helps: each earlier stop lies before a doubled quote or another
 * character, where `Q(?!Q)` fails). The scan goes from quote to quote; where it ends from a
 * position doesn't depend on where it started: memoized, one memo per quote kind.
 */
function quotedEnd(text: string, i: number, quote: string, name: string): number {
  const q = quote.charCodeAt(0);
  return memoized(memo(text, name), i + 1, (k) => {
    const j = nextOccurrence(text, quote, k);
    if (j < 0) return { done: -1 };
    return text.charCodeAt(j + 1) === q ? j + 2 : { done: j + 1 };
  });
}

/** `[ \w\xA0-\uFFFF]` */
const isMeasureChar = (c: number) => c === 0x20 || c >= 0xa0 || isWord(c);

/** `\[[ \w\xA0-\uFFFF]+\]` at `i`: the end, or -1. */
function bracketEnd(text: string, i: number): number {
  if (text.charCodeAt(i) !== 0x5b) return -1;
  let k = i + 1;
  while (k < text.length && isMeasureChar(text.charCodeAt(k))) k++;
  return k > i + 1 && text.charCodeAt(k) === 0x5d ? k + 1 : -1;
}

/**
 * `'(?:[^']|'')*'(?!')(?:\[[ \w\xA0-\uFFFF]+\])?|\w+\[[ \w\xA0-\uFFFF]+\]`: a quoted table name
 * with an optional column, or a table name and a column. `\w+` can't give back (a `\w` is no
 * `[`), so the second alternative is the whole run of word characters from its start: all starts
 * in one run share its end, and only the first can match.
 */
const dataField: Matcher = (text, from) => {
  let q = nextOccurrence(text, "'", from);
  let b = nextOccurrence(text, "[", from);
  for (;;) {
    // the next `[` after a word character (the run starts at `from` at the earliest), looked for
    // only up to the next quote: a run before a `[` past the quote starts past the quote too
    while (b >= 0 && (q < 0 || b < q) && (b === from || !isWord(text.charCodeAt(b - 1))))
      b = nextOccurrence(text, "[", b + 1);
    if (b >= 0 && (q < 0 || b < q)) {
      let r = b - 1;
      while (r > from && isWord(text.charCodeAt(r - 1))) r--;
      const end = bracketEnd(text, b);
      if (end >= 0) return { index: r, length: end - r };
      b = nextOccurrence(text, "[", b + 1);
      continue;
    }
    if (q < 0) return null;
    const end = quotedEnd(text, q, "'", "dax-sq");
    if (end >= 0) {
      const column = bracketEnd(text, end);
      return { index: q, length: (column >= 0 ? column : end) - q };
    }
    q = nextOccurrence(text, "'", q + 1);
  }
};

/** `\[[ \w\xA0-\uFFFF]+\]` */
const measure: Matcher = (text, from) => {
  for (let b = nextOccurrence(text, "[", from); b >= 0; b = nextOccurrence(text, "[", b + 1)) {
    const end = bracketEnd(text, b);
    if (end >= 0) return { index: b, length: end - b };
  }
  return null;
};

/** `"(?:[^"]|"")*"(?!")` (greedy) */
const string: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, '"', from); s >= 0; s = nextOccurrence(text, '"', s + 1)) {
    const end = quotedEnd(text, s, '"', "dax-dq");
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

// prism-dax.js's function names, lower case, in the regex's order
const FUNCTIONS = [
  "abs",
  "acos",
  "acosh",
  "acot",
  "acoth",
  "addcolumns",
  "addmissingitems",
  "all",
  "allcrossfiltered",
  "allexcept",
  "allnoblankrow",
  "allselected",
  "and",
  "approximatedistinctcount",
  "asin",
  "asinh",
  "atan",
  "atanh",
  "average",
  "averagea",
  "averagex",
  "beta.dist",
  "beta.inv",
  "blank",
  "calculate",
  "calculatetable",
  "calendar",
  "calendarauto",
  "ceiling",
  "chisq.dist",
  "chisq.dist.rt",
  "chisq.inv",
  "chisq.inv.rt",
  "closingbalancemonth",
  "closingbalancequarter",
  "closingbalanceyear",
  "coalesce",
  "combin",
  "combina",
  "combinevalues",
  "concatenate",
  "concatenatex",
  "confidence.norm",
  "confidence.t",
  "contains",
  "containsrow",
  "containsstring",
  "containsstringexact",
  "convert",
  "cos",
  "cosh",
  "cot",
  "coth",
  "count",
  "counta",
  "countax",
  "countblank",
  "countrows",
  "countx",
  "crossfilter",
  "crossjoin",
  "currency",
  "currentgroup",
  "customdata",
  "datatable",
  "date",
  "dateadd",
  "datediff",
  "datesbetween",
  "datesinperiod",
  "datesmtd",
  "datesqtd",
  "datesytd",
  "datevalue",
  "day",
  "degrees",
  "detailrows",
  "distinct",
  "distinctcount",
  "distinctcountnoblank",
  "divide",
  "earlier",
  "earliest",
  "edate",
  "endofmonth",
  "endofquarter",
  "endofyear",
  "eomonth",
  "error",
  "even",
  "exact",
  "except",
  "exp",
  "expon.dist",
  "fact",
  "false",
  "filter",
  "filters",
  "find",
  "firstdate",
  "firstnonblank",
  "firstnonblankvalue",
  "fixed",
  "floor",
  "format",
  "gcd",
  "generate",
  "generateall",
  "generateseries",
  "geomean",
  "geomeanx",
  "groupby",
  "hasonefilter",
  "hasonevalue",
  "hour",
  "if",
  "if.eager",
  "iferror",
  "ignore",
  "int",
  "intersect",
  "isblank",
  "iscrossfiltered",
  "isempty",
  "iserror",
  "iseven",
  "isfiltered",
  "isinscope",
  "islogical",
  "isnontext",
  "isnumber",
  "iso.ceiling",
  "isodd",
  "isonorafter",
  "isselectedmeasure",
  "issubtotal",
  "istext",
  "keepfilters",
  "keywordmatch",
  "lastdate",
  "lastnonblank",
  "lastnonblankvalue",
  "lcm",
  "left",
  "len",
  "ln",
  "log",
  "log10",
  "lookupvalue",
  "lower",
  "max",
  "maxa",
  "maxx",
  "median",
  "medianx",
  "mid",
  "min",
  "mina",
  "minute",
  "minx",
  "mod",
  "month",
  "mround",
  "naturalinnerjoin",
  "naturalleftouterjoin",
  "nextday",
  "nextmonth",
  "nextquarter",
  "nextyear",
  "nonvisual",
  "norm.dist",
  "norm.inv",
  "norm.s.dist",
  "norm.s.inv",
  "not",
  "now",
  "odd",
  "openingbalancemonth",
  "openingbalancequarter",
  "openingbalanceyear",
  "or",
  "parallelperiod",
  "path",
  "pathcontains",
  "pathitem",
  "pathitemreverse",
  "pathlength",
  "percentile.exc",
  "percentile.inc",
  "percentilex.exc",
  "percentilex.inc",
  "permut",
  "pi",
  "poisson.dist",
  "power",
  "previousday",
  "previousmonth",
  "previousquarter",
  "previousyear",
  "product",
  "productx",
  "quarter",
  "quotient",
  "radians",
  "rand",
  "randbetween",
  "rank.eq",
  "rankx",
  "related",
  "relatedtable",
  "removefilters",
  "replace",
  "rept",
  "right",
  "rollup",
  "rollupaddissubtotal",
  "rollupgroup",
  "rollupissubtotal",
  "round",
  "rounddown",
  "roundup",
  "row",
  "sameperiodlastyear",
  "sample",
  "search",
  "second",
  "selectcolumns",
  "selectedmeasure",
  "selectedmeasureformatstring",
  "selectedmeasurename",
  "selectedvalue",
  "sign",
  "sin",
  "sinh",
  "sqrt",
  "sqrtpi",
  "startofmonth",
  "startofquarter",
  "startofyear",
  "stdev.p",
  "stdev.s",
  "stdevx.p",
  "stdevx.s",
  "substitute",
  "substitutewithindex",
  "sum",
  "summarize",
  "summarizecolumns",
  "sumx",
  "switch",
  "t.dist",
  "t.dist.2t",
  "t.dist.rt",
  "t.inv",
  "t.inv.2t",
  "tan",
  "tanh",
  "time",
  "timevalue",
  "today",
  "topn",
  "topnperlevel",
  "topnskip",
  "totalmtd",
  "totalqtd",
  "totalytd",
  "treatas",
  "trim",
  "true",
  "trunc",
  "unichar",
  "unicode",
  "union",
  "upper",
  "userelationship",
  "username",
  "userobjectid",
  "userprincipalname",
  "utcnow",
  "utctoday",
  "value",
  "values",
  "var.p",
  "var.s",
  "varx.p",
  "varx.s",
  "weekday",
  "weeknum",
  "xirr",
  "xnpv",
  "year",
  "yearfrac",
];
const FUNCTION_SET = new Set(FUNCTIONS);
const LONGEST_FUNCTION = Math.max(...FUNCTIONS.map((f) => f.length));

/** `[\w.]`: the characters of a run that holds a function's name */
const isNameChar = (c: number) => c === 0x2e || isWord(c);

/**
 * `\b(?:ABS|…|YEARFRAC)(?=\s*\()` (i flag). A name holds only letters, digits and dots, and must
 * be followed by `\s*\(`: so it ends where a run of `[\w.]` ends, right before the spaces before
 * a `(`. Found from the `(`s, in order (the runs before them are in the same order): in each,
 * the word starts from `from` on, leftmost first, whose rest of the run is a name.
 */
const fn: Matcher = (text, from) => {
  for (let p = nextOccurrence(text, "(", from); p >= 0; p = nextOccurrence(text, "(", p + 1)) {
    let e = p;
    while (e > from && isSpace(text.charCodeAt(e - 1))) e--;
    let r = e;
    while (r > from && isNameChar(text.charCodeAt(r - 1))) r--;
    for (let t = Math.max(r, e - LONGEST_FUNCTION); t < e; t++) {
      if (!isWord(text.charCodeAt(t)) || (t > 0 && isWord(text.charCodeAt(t - 1)))) continue;
      if (FUNCTION_SET.has(text.slice(t, e).toLowerCase())) return { index: t, length: e - t };
    }
  }
  return null;
};

/** `\s+` at `i`, then `word` (lower case) and a `\b`: the end, or -1. */
function spacedWord(text: string, i: number, word: string): number {
  const k = skipSpace(text, i);
  return k > i && startsWithI(text, word, k) && isBoundary(text, k + word.length)
    ? k + word.length
    : -1;
}

const KEYWORDS: readonly (readonly [string, string?])[] = [
  ["define"],
  ["evaluate"],
  ["measure"],
  ["order", "by"],
  ["return"],
  ["var"],
  ["start", "at"],
  ["asc"],
  ["desc"],
];

/** `\b(?:DEFINE|EVALUATE|MEASURE|ORDER\s+BY|RETURN|VAR|START\s+AT|ASC|DESC)\b` (i flag) */
const keyword = atWordStarts("demorvsa", (text, s) => {
  for (const [w, second] of KEYWORDS) {
    if (!startsWithI(text, w, s)) continue;
    const e = second
      ? spacedWord(text, s + w.length, second)
      : isBoundary(text, s + w.length)
        ? s + w.length
        : -1;
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
});

/** `\b(?:a|b|…)\b` (i flag) for lower-case `list` */
function wordsI(list: readonly string[]): Matcher {
  return atWordStarts(list.map((w) => w[0]).join(""), (text, s) => {
    for (const w of list) {
      if (startsWithI(text, w, s) && isBoundary(text, s + w.length))
        return { index: s, length: w.length };
    }
    return null;
  });
}

/** `\b(?:FALSE|NULL|TRUE)\b` (i flag) */
const boolean = wordsI(["false", "null", "true"]);

/** `\b\d+(?:\.\d*)?|\B\.\d+\b` */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c < 128 && WORD[c]) {
      if (isDigit(c) && (s === 0 || !isWord(text.charCodeAt(s - 1)))) {
        let e = s + 1;
        while (e < n && isDigit(text.charCodeAt(e))) e++;
        if (text.charCodeAt(e) === 0x2e) {
          e++;
          while (e < n && isDigit(text.charCodeAt(e))) e++;
        }
        return { index: s, length: e - s };
      }
      // the rest of the word: no `\b` before its digits
      while (s + 1 < n && text.charCodeAt(s + 1) < 128 && WORD[text.charCodeAt(s + 1)]) s++;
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

/** The symbol alternatives of the operator at `s`: the length, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  switch (c) {
    case 0x3a: // :
      return n === 0x3d ? 2 : 0;
    case 0x2d: // -
    case 0x2b: // +
    case 0x2a: // *
    case 0x2f: // /
    case 0x3d: // =
    case 0x5e: // ^
      return 1;
    case 0x26: // &
      return n === 0x26 ? 2 : 1;
    case 0x7c: // |
      return n === 0x7c ? 2 : 0;
    case 0x3c: // <
      if (n === 0x3d) return at(text, s + 2) === 0x3e ? 3 : 2;
      return n === 0x3c || n === 0x3e ? 2 : 1;
    case 0x3e: // >
      return n === 0x3e || n === 0x3d ? 2 : 1;
  }
  return 0;
}

/** `:=|[-+*\/=^]|&&?|\|\||<(?:=>?|<|>)?|>[>=]?|\b(?:IN|NOT)\b` (i flag) */
const operator: Matcher = (text, from): Match | null => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c < 128 && WORD[c]) {
      // `\b(?:IN|NOT)\b` at a word start, then past the word
      if (s === 0 || !isWord(text.charCodeAt(s - 1))) {
        if (startsWithI(text, "in", s) && isBoundary(text, s + 2)) return { index: s, length: 2 };
        if (startsWithI(text, "not", s) && isBoundary(text, s + 3)) return { index: s, length: 3 };
      }
      while (s + 1 < n && text.charCodeAt(s + 1) < 128 && WORD[text.charCodeAt(s + 1)]) s++;
      continue;
    }
    const length = operatorLength(text, s);
    if (length) return { index: s, length };
  }
  return null;
};

export const dax: Grammar = {
  comment: { match: comment },
  "data-field": { match: dataField, alias: "symbol" },
  measure: { match: measure, alias: "constant" },
  string: { match: string, greedy: true },
  function: { match: fn },
  keyword: { match: keyword },
  boolean: { match: boolean, alias: "constant" },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf(";[](){}`,.") },
};

export const definition: LanguageDefinition = { prism: "dax", grammar: dax };
