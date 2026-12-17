// AL (Microsoft Dynamics 365 Business Central) as Obsidian has it: prism-al.js (no other
// component changes it, no hook). Token types in Obsidian's order. Only `string` is greedy, and
// no pattern has an `inside` grammar.
import { at, isBoundary, isDigit, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import {
  INDEX_MIN_LENGTH,
  located,
  memo,
  memoized,
  nextBlockClose,
  nextLineEnd,
  nextOccurrence,
} from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** `\w` for ASCII (no other character is one). */
const WORD = new Uint8Array(128);
for (let c = 0; c < 128; c++) WORD[c] = isWord(c) ? 1 : 0;
const word = (c: number) => c < 128 && WORD[c] === 1;

/** The end of the `\w*` run at `i`. */
function wordEnd(text: string, i: number): number {
  const n = text.length;
  while (i < n && word(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the `\d*` run at `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `[a-z_]` (i flag) */
const isNameStart = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;

/** `[\da-f]` (i flag) */
const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/**
 * A lookup of `\b(?:a|b|…)\b` for words of `\w` characters only: whether the word `[s, e)` (a
 * whole word) is one of them (in any ASCII case when `foldCase`). The `\b` at the end makes the
 * alternatives' order irrelevant: only the one as long as the word can match.
 */
function wordLookup(
  list: readonly string[],
  foldCase: boolean,
): (text: string, s: number, e: number) => boolean {
  // by first character (lower case when folding) and length
  const table: Array<string[] | undefined> = [];
  for (const w of list) {
    const listed = foldCase ? w.toLowerCase() : w;
    (table[listed.charCodeAt(0) * 64 + listed.length] ??= []).push(listed);
  }
  return (text, s, e) => {
    const length = e - s;
    if (length >= 64) return false;
    const c = text.charCodeAt(s);
    const candidates = table[(foldCase ? lower(c) : c) * 64 + length];
    if (!candidates) return false;
    for (const w of candidates) {
      let k = 1;
      if (foldCase) while (k < length && lower(text.charCodeAt(s + k)) === w.charCodeAt(k)) k++;
      else while (k < length && text.charCodeAt(s + k) === w.charCodeAt(k)) k++;
      if (k === length) return true;
    }
    return false;
  };
}

/**
 * Every `wordsMatcher`'s words in one table, by first character (lower case) and length: each
 * entry is a word (lower case) and the lists it is in, in any case (`folded`) and, for a list
 * that keeps case, as written (`exact`, with the list's bit).
 */
interface Listed {
  word: string;
  folded: number;
  exact: Array<[word: string, bit: number]>;
}
const LISTED: Array<Listed[] | undefined> = [];
let lists = 0;

function register(list: readonly string[], foldCase: boolean): number {
  const kind = lists++;
  for (const w of list) {
    const l = w.toLowerCase();
    const bucket = (LISTED[l.charCodeAt(0) * 64 + l.length] ??= []);
    let entry = bucket.find((x) => x.word === l);
    if (!entry) bucket.push((entry = { word: l, folded: 0, exact: [] }));
    if (foldCase) entry.folded |= 1 << kind;
    else entry.exact.push([w, 1 << kind]);
  }
  return kind;
}

/** The lists (bits) the word `[s, e)` is in. */
function listsOf(text: string, s: number, e: number): number {
  const length = e - s;
  if (length >= 64) return 0;
  const bucket = LISTED[lower(text.charCodeAt(s)) * 64 + length];
  if (!bucket) return 0;
  for (const { word: w, folded, exact } of bucket) {
    let k = 1;
    while (k < length && lower(text.charCodeAt(s + k)) === w.charCodeAt(k)) k++;
    if (k < length) continue;
    let bits = folded;
    for (const [x, bit] of exact) if (text.startsWith(x, s)) bits |= bit;
    return bits;
  }
  return 0;
}

/** A text's listed words: for each list, the starts and ends of its words, ascending. */
interface WordTables {
  starts: Int32Array[];
  ends: Int32Array[];
}

/** The last text's tables (they depend on its value only, so they never go stale). */
let tablesText: string | undefined;
let tablesOfText: WordTables | undefined;

/**
 * The listed words of a text: one pass for all the lists, where each list's matcher would
 * otherwise scan every fragment again (five lists, ~200 words).
 */
function wordTables(root: string): WordTables {
  if (root === tablesText) return tablesOfText!;
  const starts: number[][] = [];
  const ends: number[][] = [];
  for (let k = 0; k < lists; k++) {
    starts.push([]);
    ends.push([]);
  }
  const n = root.length;
  for (let s = 0; s < n; s++) {
    if (!word(root.charCodeAt(s))) continue;
    const e = wordEnd(root, s + 1);
    let bits = listsOf(root, s, e);
    for (let k = 0; bits; k++, bits >>= 1) {
      if (bits & 1) {
        starts[k]!.push(s);
        ends[k]!.push(e);
      }
    }
    s = e;
  }
  tablesText = root;
  tablesOfText = {
    starts: starts.map((a) => Int32Array.from(a)),
    ends: ends.map((a) => Int32Array.from(a)),
  };
  return tablesOfText;
}

/** The index of the first value in `sorted` at or after `from` (`sorted.length` if none). */
function firstFrom(sorted: Int32Array, from: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < from) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * `\b(?:a|b|…)\b` for words of `\w` characters: the first word start whose word is listed. In a
 * fragment of a long text, looked up in the text's tables: the fragment's words are the text's
 * unless a fragment edge cuts a word (then the `\b` there differs, and the fragment is scanned).
 */
function wordsMatcher(list: readonly string[], foldCase: boolean): Matcher {
  const lookup = wordLookup(list, foldCase);
  const kind = register(list, foldCase);
  return (text, from) => {
    const n = text.length;
    const [root, offset] = located(text);
    const t = root.length >= INDEX_MIN_LENGTH ? wordTables(root) : undefined;
    if (
      t &&
      !(offset > 0 && word(root.charCodeAt(offset - 1)) && word(root.charCodeAt(offset))) &&
      !(
        offset + n < root.length &&
        word(root.charCodeAt(offset + n - 1)) &&
        word(root.charCodeAt(offset + n))
      )
    ) {
      const starts = t.starts[kind]!;
      const i = firstFrom(starts, offset + from);
      if (i < starts.length && starts[i]! < offset + n)
        return { index: starts[i]! - offset, length: t.ends[kind]![i]! - starts[i]! };
      return null;
    }
    let s = from;
    // inside a word: no `\b` before the next one
    if (s > 0 && word(text.charCodeAt(s - 1))) s = wordEnd(text, s);
    for (; s < n; s++) {
      if (!word(text.charCodeAt(s))) continue;
      const e = wordEnd(text, s + 1);
      if (lookup(text, s, e)) return { index: s, length: e - s };
      s = e;
    }
    return null;
  };
}

/** `\/\/.*|\/\*[\s\S]*?\*\/`: a line comment, or a block comment (it needs its `*\/`). */
const comment: Matcher = (text, from) => {
  for (let q = text.indexOf("/", from); q >= 0; q = text.indexOf("/", q + 1)) {
    const n = text.charCodeAt(q + 1);
    if (n === 0x2f) return { index: q, length: nextLineEnd(text, q + 2) - q };
    if (n === 0x2a) {
      const close = nextBlockClose(text, q + 2);
      if (close >= 0) return { index: q, length: close + 2 - q };
    }
  }
  return null;
};

/**
 * The end of `Q(?:QQ|[^Q\r\n])*Q(?!Q)` after its opening quote (at `k`), or -1. The loop is
 * deterministic (`QQ` and the class exclude each other), and giving back never helps: before a
 * doubled quote the closing quote would be followed by a quote. A run of quotes is taken in
 * pairs; an odd one closes on its last quote; a `\r` or `\n` before the next quote ends it
 * without a match. The scan goes from quote to quote (by lookup), and from a position it doesn't
 * depend on where the string started, so long ones are remembered (one memo per quote).
 */
function quotedEnd(text: string, k: number, q: string): number {
  const handle = memo(text, q === "'" ? "al-string-single" : "al-string-double");
  return memoized(handle, k, (i) => {
    const close = nextOccurrence(text, q, i);
    if (close < 0) return { done: -1 };
    const lf = nextOccurrence(text, "\n", i);
    const cr = nextOccurrence(text, "\r", i);
    if ((lf >= 0 && lf < close) || (cr >= 0 && cr < close)) return { done: -1 };
    return text.charCodeAt(close + 1) === q.charCodeAt(0) ? close + 2 : { done: close + 1 };
  });
}

/** `'(?:''|[^'\r\n])*'(?!')|"(?:""|[^"\r\n])*"(?!")` (greedy) */
const string: Matcher = (text, from) => {
  let single = nextOccurrence(text, "'", from);
  let double = nextOccurrence(text, '"', from);
  while (single >= 0 || double >= 0) {
    if (single >= 0 && (double < 0 || single < double)) {
      const end = quotedEnd(text, single + 1, "'");
      if (end >= 0) return { index: single, length: end - single };
      single = nextOccurrence(text, "'", single + 1);
    } else {
      const end = quotedEnd(text, double + 1, '"');
      if (end >= 0) return { index: double, length: end - double };
      double = nextOccurrence(text, '"', double + 1);
    }
  }
  return null;
};

/**
 * `[a-z_]\w*(?=\s*\()` (i flag) at `i`: the end, or -1. Giving back never helps: a shorter name
 * is followed by a word character, neither a space nor `(`.
 */
function nameEnd(text: string, i: number): number {
  if (!isNameStart(at(text, i))) return -1;
  const e = wordEnd(text, i + 1);
  let k = e;
  while (k < text.length && isSpace(text.charCodeAt(k))) k++;
  return text.charCodeAt(k) === 0x28 ? e : -1;
}

/**
 * `(\b(?:event|procedure|trigger)\s+|(?:^|[^.])\.\s*)[a-z_]\w*(?=\s*\()` (i flag, lookbehind).
 * The lookbehind's start `p` decides (leftmost); at one start the keyword comes first. Its `\s+`
 * and `\s*` give back nothing that helps: a space is no `[a-z_]`.
 */
/** `\b(?:event|procedure|trigger)` followed by `\s` (i flag): a whole word. */
const functionKeyword = wordsMatcher(["event", "procedure", "trigger"], true);

const fn: Matcher = (text, from) => {
  const n = text.length;
  /** The name after the `\s*` at `i`, if a `(` follows it. */
  const nameAfter = (i: number) => {
    while (i < n && isSpace(text.charCodeAt(i))) i++;
    const e = nameEnd(text, i);
    return e >= 0 ? { index: i, length: e - i } : null;
  };
  // starts in order: a keyword's start and the character before a `.` (the `.` alternative,
  // `^\.` at 0); at the same start the keyword comes first
  let d = text.indexOf(".", from);
  let keyword = functionKeyword(text, from);
  for (;;) {
    const before = keyword ? keyword.index : n + 1;
    for (; d >= 0 && (d === 0 ? 0 : d - 1) < before; d = text.indexOf(".", d + 1)) {
      if (d === 0 ? from !== 0 : d - 1 < from || text.charCodeAt(d - 1) === 0x2e) continue;
      const m = nameAfter(d + 1);
      if (m) return m;
    }
    if (!keyword) return null;
    // the keyword is a whole word, as a space follows it
    const k = keyword.index + keyword.length;
    if (k < n && isSpace(text.charCodeAt(k))) {
      const m = nameAfter(k + 1);
      if (m) return m;
    }
    keyword = functionKeyword(text, k);
  }
};

const keyword: Matcher[] = [
  wordsMatcher(
    [
      "array",
      "asserterror",
      "begin",
      "break",
      "case",
      "do",
      "downto",
      "else",
      "end",
      "event",
      "exit",
      "for",
      "foreach",
      "function",
      "if",
      "implements",
      "in",
      "indataset",
      "interface",
      "internal",
      "local",
      "of",
      "procedure",
      "program",
      "protected",
      "repeat",
      "runonclient",
      "securityfiltering",
      "suppressdispose",
      "temporary",
      "then",
      "to",
      "trigger",
      "until",
      "var",
      "while",
      "with",
      "withevents",
    ],
    true,
  ),
  wordsMatcher(
    [
      "action",
      "actions",
      "addafter",
      "addbefore",
      "addfirst",
      "addlast",
      "area",
      "assembly",
      "chartpart",
      "codeunit",
      "column",
      "controladdin",
      "cuegroup",
      "customizes",
      "dataitem",
      "dataset",
      "dotnet",
      "elements",
      "enum",
      "enumextension",
      "extends",
      "field",
      "fieldattribute",
      "fieldelement",
      "fieldgroup",
      "fieldgroups",
      "fields",
      "filter",
      "fixed",
      "grid",
      "group",
      "key",
      "keys",
      "label",
      "labels",
      "layout",
      "modify",
      "moveafter",
      "movebefore",
      "movefirst",
      "movelast",
      "page",
      "pagecustomization",
      "pageextension",
      "part",
      "profile",
      "query",
      "repeater",
      "report",
      "requestpage",
      "schema",
      "separator",
      "systempart",
      "table",
      "tableelement",
      "tableextension",
      "textattribute",
      "textelement",
      "type",
      "usercontrol",
      "value",
      "xmlport",
    ],
    true,
  ),
];

/** `(?:F|LL?|U(?:LL?)?)?\b` (i flag) at `i`: the end, or -1. */
function suffixEnd(text: string, i: number): number {
  const a = lower(at(text, i));
  const b = lower(at(text, i + 1));
  const c = lower(at(text, i + 2));
  const ends: number[] = [];
  if (a === 0x66) ends.push(i + 1);
  else if (a === 0x6c) {
    if (b === 0x6c) ends.push(i + 2);
    ends.push(i + 1);
  } else if (a === 0x75) {
    if (b === 0x6c) {
      if (c === 0x6c) ends.push(i + 3);
      ends.push(i + 2);
    }
    ends.push(i + 1);
  }
  ends.push(i);
  for (const e of ends) if (isBoundary(text, e)) return e;
  return -1;
}

/** `(?:e[+-]?\d+)?` then the suffix, at `m` (after the mantissa): the end, or -1. */
function afterMantissa(text: string, m: number): number {
  if (lower(at(text, m)) === 0x65) {
    let j = m + 1;
    const sign = at(text, j);
    if (sign === 0x2b || sign === 0x2d) j++;
    const d = digitsEnd(text, j);
    for (let e = d; e > j; e--) {
      const r = suffixEnd(text, e);
      if (r >= 0) return r;
    }
  }
  return suffixEnd(text, m);
}

/** The number at `s` (after its `\b`): the end, or -1. Every choice in the regex's order. */
function numberEnd(text: string, s: number): number {
  const c = text.charCodeAt(s);
  if (c === 0x2e) {
    // `\.\d+`
    const d = digitsEnd(text, s + 1);
    for (let e = d; e > s + 1; e--) {
      const r = afterMantissa(text, e);
      if (r >= 0) return r;
    }
    return -1;
  }
  // `0x[\da-f]+`
  if (c === 0x30 && lower(at(text, s + 1)) === 0x78) {
    let h = s + 2;
    while (h < text.length && isHex(text.charCodeAt(h))) h++;
    for (let e = h; e > s + 2; e--) {
      const r = suffixEnd(text, e);
      if (r >= 0) return r;
    }
  }
  // `\d+(?:\.\d*)?`
  const d = digitsEnd(text, s);
  for (let e = d; e > s; e--) {
    if (text.charCodeAt(e) === 0x2e) {
      const f = digitsEnd(text, e + 1);
      for (let g = f; g > e; g--) {
        const r = afterMantissa(text, g);
        if (r >= 0) return r;
      }
    }
    const r = afterMantissa(text, e);
    if (r >= 0) return r;
  }
  return -1;
}

/** `\b(?:0x[\da-f]+|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(?:F|LL?|U(?:LL?)?)?\b` (i flag) */
const number: Matcher = (text, from) => {
  const n = text.length;
  let s = from;
  // inside a word: no `\b` before a digit
  if (s > 0 && word(text.charCodeAt(s - 1))) s = wordEnd(text, s);
  while (s < n) {
    const c = text.charCodeAt(s);
    if (word(c)) {
      // a word start
      if (isDigit(c)) {
        const e = numberEnd(text, s);
        if (e >= 0) return { index: s, length: e - s };
      }
      s = wordEnd(text, s + 1);
      continue;
    }
    // `\b` before a `.`: a word character before it
    if (c === 0x2e && s > 0 && word(text.charCodeAt(s - 1)) && isDigit(at(text, s + 1))) {
      const e = numberEnd(text, s);
      if (e >= 0) return { index: s, length: e - s };
    }
    s++;
  }
  return null;
};

const boolean = wordsMatcher(["false", "true"], true);

/** `\b(?:Curr(?:FieldNo|Page|Report)|x?Rec|RequestOptionsPage)\b` (case-sensitive) */
const variable = wordsMatcher(
  ["CurrFieldNo", "CurrPage", "CurrReport", "xRec", "Rec", "RequestOptionsPage"],
  false,
);

const className = wordsMatcher(
  [
    "automation",
    "biginteger",
    "bigtext",
    "blob",
    "boolean",
    "byte",
    "char",
    "clienttype",
    "code",
    "completiontriggererrorlevel",
    "connectiontype",
    "database",
    "dataclassification",
    "datascope",
    "date",
    "dateformula",
    "datetime",
    "decimal",
    "defaultlayout",
    "dialog",
    "dictionary",
    "dotnetassembly",
    "dotnettypedeclaration",
    "duration",
    "errorinfo",
    "errortype",
    "executioncontext",
    "executionmode",
    "fieldclass",
    "fieldref",
    "fieldtype",
    "file",
    "filterpagebuilder",
    "guid",
    "httpclient",
    "httpcontent",
    "httpheaders",
    "httprequestmessage",
    "httpresponsemessage",
    "instream",
    "integer",
    "joker",
    "jsonarray",
    "jsonobject",
    "jsontoken",
    "jsonvalue",
    "keyref",
    "list",
    "moduledependencyinfo",
    "moduleinfo",
    "none",
    "notification",
    "notificationscope",
    "objecttype",
    "option",
    "outstream",
    "pageresult",
    "record",
    "recordid",
    "recordref",
    "reportformat",
    "securityfilter",
    "sessionsettings",
    "tableconnectiontype",
    "tablefilter",
    "testaction",
    "testfield",
    "testfilterfield",
    "testpage",
    "testpermissions",
    "testrequestpage",
    "text",
    "textbuilder",
    "textconst",
    "textencoding",
    "time",
    "transactionmodel",
    "transactiontype",
    "variant",
    "verbosity",
    "version",
    "view",
    "views",
    "webserviceactioncontext",
    "webserviceactionresultcode",
    "xmlattribute",
    "xmlattributecollection",
    "xmlcdata",
    "xmlcomment",
    "xmldeclaration",
    "xmldocument",
    "xmldocumenttype",
    "xmlelement",
    "xmlnamespacemanager",
    "xmlnametable",
    "xmlnode",
    "xmlnodelist",
    "xmlprocessinginstruction",
    "xmlreadoptions",
    "xmltext",
    "xmlwriteoptions",
  ],
  true,
);

const wordOperator = wordsMatcher(["and", "div", "mod", "not", "or", "xor"], true);

/** The characters from `*` to `>` that start an operator: `* + - . / : < = >`. */
const OPERATOR_START = new Uint8Array(0x3e - 0x2a + 1);
for (const c of "*+-./:<=>") OPERATOR_START[c.charCodeAt(0) - 0x2a] = 1;

/** `\.\.|:[=:]|[-+*\/]=?|<>|[<>]=?|=|\b(?:and|div|mod|not|or|xor)\b` (i flag) at `s`: the length. */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  switch (c) {
    case 0x2e: // .
      return n === 0x2e ? 2 : 0;
    case 0x3a: // :
      return n === 0x3d || n === 0x3a ? 2 : 0;
    case 0x2d: // -
    case 0x2b: // +
    case 0x2a: // *
    case 0x2f: // /
      return n === 0x3d ? 2 : 1;
    case 0x3c: // <
      return n === 0x3e || n === 0x3d ? 2 : 1;
    case 0x3e: // >
      return n === 0x3d ? 2 : 1;
    case 0x3d: // =
      return 1;
  }
  return 0;
}

const operator: Matcher = (text, from) => {
  // a symbol before the first word operator
  const w = wordOperator(text, from);
  const limit = w ? w.index : text.length;
  for (let s = from; s < limit; s++) {
    const c = text.charCodeAt(s);
    if (c >= 0x2a && c <= 0x3e && OPERATOR_START[c - 0x2a]) {
      const length = operatorLength(text, s);
      if (length) return { index: s, length };
    }
  }
  return w;
};

export const al: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  function: { match: fn },
  keyword: keyword.map((match) => ({ match })),
  number: { match: number },
  boolean: { match: boolean },
  variable: { match: variable },
  "class-name": { match: className },
  operator: { match: operator },
  punctuation: { match: oneOf("()[]{}:.;,") },
};

export const definition: LanguageDefinition = { prism: "al", grammar: al };
