// VB.NET as Obsidian has it: prism-vbnet.js (BASIC extended: `comment`, `string`, `keyword` and
// `punctuation` replaced), then prism-xml-doc.js, which inserts `doc-comment` (`'''` lines with
// markup's tags inside) before `comment`. Token types in Obsidian's order
// (`npx tsx scripts/dump-grammar.ts vbnet 3`). `comment[0]` (with its inner `keyword`),
// `number`, `function` and `operator` are BASIC's.
import { at, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { oneOf } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import { basic, FUNCTIONS, lower, number, startsWithI } from "./basic";
import type { LanguageDefinition } from "./definition";
import { markup } from "./markup";

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const COLON = 0x3a;
const DOLLAR = 0x24;
const HASH = 0x23;
const BANG = 0x21;

/** Whether a comment `(?:!|REM\b).+` (i flag) starts at `k` in `text`. */
function commentStartAt(text: string, k: number): boolean {
  const c = text.charCodeAt(k);
  let body: number;
  if (c === BANG) body = k + 1;
  else if (lower(c) === 0x72 && startsWithI(text, "rem", k) && !isWord(at(text, k + 3)))
    body = k + 3;
  else return false;
  return body < text.length && !isLineTerminator(text.charCodeAt(body));
}

/**
 * The first start of a comment `(?:!|REM\b).+` at `from` or later in `root`, or -1. Where it is
 * doesn't depend on where the search started, so the last search's start and result are kept
 * (in a memo of the text, keys -1 and -2): a search from between them has the same result.
 */
function nextCommentStart(root: string, from: number): number {
  const m = memo(root, "vbnet-comment")();
  if (m) {
    const f = m.get(-1);
    const a = m.get(-2)!;
    if (f !== undefined && from >= f && (a < 0 || from <= a)) return a;
  }
  let s = -1;
  for (let k = from; k < root.length; k++) {
    if (commentStartAt(root, k)) {
      s = k;
      break;
    }
  }
  if (m) {
    m.set(-1, from);
    m.set(-2, s);
  }
  return s;
}

/**
 * `(?:!|REM\b).+` (i flag): BASIC's `comment`, searched on the text the fragment is part of. The
 * search runs again on every fragment a rematch leaves (a string swallowing a `'` comment, `"'`
 * repeated: each rest is a new fragment), scanning to the end each time where no comment
 * follows; on the whole text the last search's result answers the next. A start valid there is
 * valid in the fragment unless its body (the character after `!` or `REM`) lies at or past the
 * fragment's end, and then so do the bodies of all later ones.
 */
const bangRemComment: Matcher = (text, from) => {
  const [root, offset] = located(text);
  const s = nextCommentStart(root, from + offset);
  if (s < 0) return null;
  const body = (root.charCodeAt(s) === BANG ? s + 1 : s + 3) - offset;
  if (body >= text.length) return null;
  return { index: s - offset, length: nextLineEnd(text, body) - (s - offset) };
};

/** `'''.*` (greedy) */
const docComment: Matcher = (text, from) => {
  const q = nextOccurrence(text, "'''", from);
  return q < 0 ? null : { index: q, length: nextLineEnd(text, q + 3) - q };
};

/**
 * `(^|[^\\:])'.*` (greedy, lookbehind): a `'` at the start of the text, or after a character
 * other than `\` and `:` (a line break too) that lies at `from` or later.
 */
const tickComment: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "'", from); q >= 0; q = nextOccurrence(text, "'", q + 1)) {
    if (q > from || q === 0) {
      const c = q === 0 ? -1 : text.charCodeAt(q - 1);
      if (c !== BACKSLASH && c !== COLON) return { index: q, length: nextLineEnd(text, q + 1) - q };
    }
  }
  return null;
};

/**
 * The end of `(?:""|[^"])*"(?!")` from `k` (after the opening quote), or -1. The loop takes
 * doubled quotes and every other character (line breaks too) and stops at a single `"`, which
 * closes (the lookahead holds: no `"` follows). At the end of the text no iteration given back
 * helps: a non-quote isn't `"`, and a doubled quote's first half is followed by its second, which
 * the lookahead refuses. Its result from a position doesn't depend on where the scan started
 * (scans from later openers join it at the next quote): memoized on the whole text.
 */
function stringClose(text: string, k: number): number {
  return memoized(memo(text, "vbnet-string"), k, (i) => {
    if (at(text, i) !== QUOTE) {
      const q = nextOccurrence(text, '"', i);
      return q < 0 ? { done: -1 } : q;
    }
    return at(text, i + 1) === QUOTE ? i + 2 : { done: i + 1 };
  });
}

/**
 * `(^|[^"])"(?:""|[^"])*"(?!")` (greedy, lookbehind): an opening quote at the start of the text
 * or after a character other than `"` that lies at `from` or later; an opener whose string doesn't
 * close leaves the next quote to try.
 */
const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    if (q === 0 || (q > from && text.charCodeAt(q - 1) !== QUOTE)) {
      const end = stringClose(text, q + 1);
      if (end >= 0) return { index: q, length: end - q };
    }
  }
  return null;
};

/**
 * The keyword regex's word alternatives (lower case), in its order, an optional group spelled out
 * as its choices followed by the bare word (`FOR(?: EACH)?`: `for each`, `for`).
 */
const KEYWORDS: readonly string[] = [
  "addhandler",
  "addressof",
  "alias",
  "and",
  "andalso",
  "as",
  "beep",
  "bload",
  "boolean",
  "bsave",
  "byref",
  "byte",
  "byval",
  "call absolute",
  "call",
  "case",
  "catch",
  "cbool",
  "cbyte",
  "cchar",
  "cdate",
  "cdbl",
  "cdec",
  "chain",
  "char",
  "chdir",
  "cint",
  "class",
  "clear",
  "clng",
  "close",
  "cls",
  "cobj",
  "com",
  "common",
  "const",
  "continue",
  "csbyte",
  "cshort",
  "csng",
  "cstr",
  "ctype",
  "cuint",
  "culng",
  "cushort",
  "data",
  "date",
  "decimal",
  "declare",
  "def fn",
  "def seg",
  "defdbl",
  "defint",
  "deflng",
  "defsng",
  "defstr",
  "default",
  "delegate",
  "dim",
  "directcast",
  "do",
  "double",
  "else",
  "elseif",
  "end",
  "enum",
  "environ",
  "erase",
  "error",
  "event",
  "exit",
  "false",
  "field",
  "files",
  "finally",
  "for each",
  "for",
  "friend",
  "function",
  "get",
  "gettype",
  "getxmlnamespace",
  "global",
  "gosub",
  "goto",
  "handles",
  "if",
  "implements",
  "imports",
  "in",
  "inherits",
  "input",
  "integer",
  "interface",
  "ioctl",
  "is",
  "isnot",
  "key",
  "kill",
  "let",
  "lib",
  "like",
  "line input",
  "locate",
  "lock",
  "long",
  "loop",
  "lset",
  "me",
  "mkdir",
  "mod",
  "module",
  "mustinherit",
  "mustoverride",
  "mybase",
  "myclass",
  "name",
  "namespace",
  "narrowing",
  "new",
  "next",
  "not",
  "nothing",
  "notinheritable",
  "notoverridable",
  "object",
  "of",
  "off",
  "on com",
  "on error",
  "on key",
  "on timer",
  "on",
  "open",
  "operator",
  "option base",
  "option",
  "optional",
  "or",
  "orelse",
  "out",
  "overloads",
  "overridable",
  "overrides",
  "paramarray",
  "partial",
  "poke",
  "private",
  "property",
  "protected",
  "public",
  "put",
  "raiseevent",
  "read",
  "readonly",
  "redim",
  "rem",
  "removehandler",
  "restore",
  "resume",
  "return",
  "rmdir",
  "rset",
  "run",
  "sbyte",
  "select case",
  "select",
  "set",
  "shadows",
  "shared",
  "shell",
  "short",
  "single",
  "sleep",
  "static",
  "step",
  "stop",
  "string",
  "structure",
  "sub",
  "swap",
  "synclock",
  "system",
  "then",
  "throw",
  "timer",
  "to",
  "troff",
  "tron",
  "true",
  "try",
  "trycast",
  "type",
  "typeof",
  "uinteger",
  "ulong",
  "unlock",
  "until",
  "ushort",
  "using",
  "view print",
  "wait",
  "wend",
  "when",
  "while",
  "widening",
  "with",
  "withevents",
  "write",
  "writeonly",
  "xor",
];

/** The `\B(?:#CONST|#ELSE|#ELSEIF|#END|#IF)` alternatives, in order. */
const DIRECTIVES: readonly string[] = ["#const", "#else", "#elseif", "#end", "#if"];

/** The first of `candidates` at `i` (ignoring ASCII case) followed by a `$` (taken) or a `\b`. */
function firstWithTail(text: string, i: number, candidates: readonly string[]): number {
  for (const w of candidates) {
    if (!startsWithI(text, w, i)) continue;
    const e = i + w.length;
    if (at(text, e) === DOLLAR) return w.length + 1;
    if (!isWord(at(text, e))) return w.length;
  }
  return 0;
}

/**
 * Alternatives (lower case) grouped by their first letter and the length of their first word
 * (up to a space), each group in the regex's order. A word alternative with a `\b` or `$` after
 * it can only match a run of word characters of its first word's length: only that group is
 * tried (the regex's choices between the others fail on the length).
 */
type WordGroups = Array<Array<string[] | undefined> | undefined>;
function groupWords(list: readonly string[]): WordGroups {
  const groups: WordGroups = [];
  for (const w of list) {
    const space = w.indexOf(" ");
    const length = space < 0 ? w.length : space;
    ((groups[w.charCodeAt(0)] ??= [])[length] ??= []).push(w);
  }
  return groups;
}

/**
 * The match of `\b(?:…)(?:\$|\b)` (or `\b(?:…)\b` without `dollar`) at the word `i`..`e` (a run of
 * word characters with no word character before it): its length, or 0.
 */
function wordAt(text: string, i: number, e: number, groups: WordGroups, dollar: boolean): number {
  const candidates = groups[lower(text.charCodeAt(i))]?.[e - i];
  if (!candidates) return 0;
  for (const w of candidates) {
    if (!startsWithI(text, w, i)) continue;
    const end = i + w.length;
    if (dollar && at(text, end) === DOLLAR) return w.length + 1;
    if (!isWord(at(text, end))) return w.length;
  }
  return 0;
}

/** The end of the run of word characters at `i`. */
function wordEnd(text: string, i: number): number {
  const n = text.length;
  while (i < n && isWord(text.charCodeAt(i))) i++;
  return i;
}

const KEYWORD_GROUPS = groupWords(KEYWORDS);

/**
 * `(?:\b(?:ADDHANDLER|…|XOR)|\B(?:#CONST|#ELSE|#ELSEIF|#END|#IF))(?:\$|\b)` (i flag). A word
 * alternative needs a `\b` before it (no word character before its first letter); a `#` one a
 * `\B` (`#` is no word character, so no word character before it either).
 */
const keyword: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === HASH) {
      if (!isWord(at(text, i - 1))) {
        const length = firstWithTail(text, i, DIRECTIVES);
        if (length) return { index: i, length };
      }
      continue;
    }
    if (!isWord(c)) continue;
    const e = wordEnd(text, i + 1);
    if (!isWord(at(text, i - 1))) {
      const length = wordAt(text, i, e, KEYWORD_GROUPS, true);
      if (length) return { index: i, length };
    }
    // past the word (the character after it is no word start either)
    i = e - 1;
  }
  return null;
};

const FUNCTION_GROUPS = groupWords(FUNCTIONS);

/** BASIC's `function`, `\b(?:ABS|…|ZONEWIDTH)(?:\$|\b)` (i flag), with its words grouped by length. */
const fn: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    if (!isWord(text.charCodeAt(i))) continue;
    const e = wordEnd(text, i + 1);
    if (!isWord(at(text, i - 1))) {
      const length = wordAt(text, i, e, FUNCTION_GROUPS, true);
      if (length) return { index: i, length };
    }
    i = e - 1;
  }
  return null;
};

/** `[+\-*\/^=&]` */
const OPERATOR_CHAR = new Uint8Array(128);
for (const ch of "+-*/^=&") OPERATOR_CHAR[ch.charCodeAt(0)] = 1;

const OPERATOR_GROUPS = groupWords(["and", "eqv", "imp", "not", "or", "xor"]);

/** BASIC's `operator`, `<[=>]?|>=?|[+\-*\/^=&]|\b(?:AND|EQV|IMP|NOT|OR|XOR)\b` (i flag). */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x3c) {
      const d = at(text, s + 1);
      return { index: s, length: d === 0x3d || d === 0x3e ? 2 : 1 };
    }
    if (c === 0x3e) return { index: s, length: at(text, s + 1) === 0x3d ? 2 : 1 };
    if (c < 128 && OPERATOR_CHAR[c]) return { index: s, length: 1 };
    if (!isWord(c)) continue;
    const e = wordEnd(text, s + 1);
    if (!isWord(at(text, s - 1))) {
      const length = wordAt(text, s, e, OPERATOR_GROUPS, false);
      if (length) return { index: s, length };
    }
    s = e - 1;
  }
  return null;
};

export const vbnet: Grammar = {
  "doc-comment": {
    match: docComment,
    greedy: true,
    alias: "comment",
    inside: { tag: markup.tag as Pattern },
  },
  comment: [
    { match: bangRemComment, inside: (basic.comment as Pattern).inside },
    { match: tickComment, greedy: true },
  ],
  string: { match: string, greedy: true },
  number: { match: number },
  keyword: { match: keyword },
  function: { match: fn },
  operator: { match: operator },
  punctuation: { match: oneOf(",;:(){}") },
};

export const definition: LanguageDefinition = { prism: "vbnet", grammar: vbnet };
