// Tcl as Obsidian has it: prism-tcl.js (no other component changes it, no hook). Token types in
// Obsidian's order. Only `string` is greedy.
import { isBoundary, isLineStart, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const QUOTE = 0x22;
const COLON = 0x3a;
const CR = 0x0d;
const LF = 0x0a;

/** `[a-zA-Z0-9]` */
const isAlnum = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || (c >= 0x30 && c <= 0x39);

/** `[\t ]` */
const isBlank = (c: number) => c === 0x20 || c === 0x09;

/** `[\t ]*` at `i`: the end. */
function blanksEnd(text: string, i: number): number {
  while (i < text.length && isBlank(text.charCodeAt(i))) i++;
  return i;
}

/** Whether `text` has `::` at `i`. */
const colons = (text: string, i: number) =>
  text.charCodeAt(i) === COLON && text.charCodeAt(i + 1) === COLON;

/**
 * `(?:::)?(?:[a-zA-Z0-9]+::)*\w+` at `i`: the end, or -1. The loop takes every `run::` (a run
 * that isn't followed by `::` is no iteration: the run can't stop short of an alphanumeric). If
 * no word character follows the last `::`, the regex gives the last iteration back and `\w+`
 * takes its run (which ends at that `::`). Without an iteration and a word, giving the leading
 * `::` back leaves a `:`: no match.
 */
function nameEnd(text: string, i: number): number {
  const n = text.length;
  let k = colons(text, i) ? i + 2 : i;
  let lastRun = -1;
  for (;;) {
    let e = k;
    while (e < n && isAlnum(text.charCodeAt(e))) e++;
    if (e > k && colons(text, e)) {
      lastRun = e;
      k = e + 2;
    } else break;
  }
  let e = k;
  while (e < n && isWord(text.charCodeAt(e))) e++;
  if (e > k) return e;
  return lastRun;
}

/** `(^|[^\\])#.*` (no `m`: `^` is the start of the text only) */
const comment: Matcher = (text, from) => {
  for (
    let q = nextOccurrence(text, "#", from === 0 ? 0 : from + 1);
    q >= 0;
    q = nextOccurrence(text, "#", q + 1)
  ) {
    if (q > 0 && text.charCodeAt(q - 1) === BACKSLASH) continue;
    return { index: q, length: nextLineEnd(text, q + 1) - q };
  }
  return null;
};

/**
 * `"(?:[^"\\\r\n]|\\(?:\r\n|[\s\S]))*"` at `q` (a `"`): the end, or -1. Only `\r` and `\n` end
 * the line here (U+2028 and U+2029 are ordinary characters); a backslash takes the next
 * character, or `\r\n` as one. Where the body's scan from a position ends doesn't depend on
 * where it started: memoized.
 */
function stringEnd(text: string, q: number): number {
  const n = text.length;
  return memoized(memo(text, "tcl-string"), q + 1, (k) => {
    if (k >= n) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === QUOTE) return { done: k + 1 };
    if (c === BACKSLASH) {
      if (k + 1 >= n) return { done: -1 };
      return text.charCodeAt(k + 1) === CR && text.charCodeAt(k + 2) === LF ? k + 3 : k + 2;
    }
    if (c === CR || c === LF) return { done: -1 };
    return k + 1;
  });
}

const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    const end = stringEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** `(\$)(?:::)?(?:[a-zA-Z0-9]+::)*\w+` */
const dollarName: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "$", from); s >= 0; s = nextOccurrence(text, "$", s + 1)) {
    const end = nameEnd(text, s + 1);
    if (end >= 0) return { index: s + 1, length: end - s - 1 };
  }
  return null;
};

/** `(\$)\{[^}]+\}`: the first `}` after the `{` closes it, and something has to lie between. */
const dollarBraces: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "${", from); s >= 0; s = nextOccurrence(text, "${", s + 1)) {
    const close = nextOccurrence(text, "}", s + 2);
    if (close < 0) return null; // no `}` after this one: none after any later `${` either
    if (close > s + 2) return { index: s + 1, length: close + 1 - s - 1 };
  }
  return null;
};

/** The first line start (`^` with `m`) at `from` or later, or -1. */
function firstLineStart(text: string, from: number): number {
  if (isLineStart(text, from)) return from;
  const e = nextLineEnd(text, from);
  return e >= text.length ? -1 : e + 1;
}

/** The line start after the one at `p`, or -1. */
function nextLineStart(text: string, p: number): number {
  const e = nextLineEnd(text, p);
  return e >= text.length ? -1 : e + 1;
}

/**
 * `(^[\t ]*)X` with the `m` flag: the first line start from `from` on where `core(text, at)`
 * (the end of `X` at `at`, or -1) matches after the line's blanks. `[\t ]*` gives nothing back
 * that helps: no `X` here starts with a blank.
 */
function afterIndent(core: (text: string, at: number) => number): Matcher {
  return (text, from) => {
    for (let p = firstLineStart(text, from); p >= 0; p = nextLineStart(text, p)) {
      const at = blanksEnd(text, p);
      const end = core(text, at);
      if (end >= 0) return { index: at, length: end - at };
    }
    return null;
  };
}

/** The words of an alternation followed by `\b`, by first character, in the regex's order. */
function byFirst(list: readonly string[]): Map<number, string[]> {
  const m = new Map<number, string[]>();
  for (const w of list) {
    const c = w.charCodeAt(0);
    m.set(c, [...(m.get(c) ?? []), w]);
  }
  return m;
}

/** `(?:a|b|…)\b` at `i` (no `\b` before: the lookbehind decides what precedes): the end, or -1. */
function wordEnd(table: Map<number, string[]>, text: string, i: number): number {
  const candidates = table.get(text.charCodeAt(i));
  if (!candidates) return -1;
  for (const w of candidates) {
    if (text.startsWith(w, i) && isBoundary(text, i + w.length)) return i + w.length;
  }
  return -1;
}

/** `word[ \t]+` at `i`: the end, or -1. */
function commandEnd(text: string, i: number, word: string): number {
  if (!text.startsWith(word, i)) return -1;
  const e = blanksEnd(text, i + word.length);
  return e > i + word.length ? e : -1;
}

/** `(^[\t ]*set[ \t]+)(?:::)?(?:[a-zA-Z0-9]+::)*\w+` (m) */
const setName: Matcher = (text, from) => {
  for (let p = firstLineStart(text, from); p >= 0; p = nextLineStart(text, p)) {
    const at = commandEnd(text, blanksEnd(text, p), "set");
    if (at < 0) continue;
    const end = nameEnd(text, at);
    if (end >= 0) return { index: at, length: end - at };
  }
  return null;
};

/** `(^[\t ]*proc[ \t]+)\S+` (m) */
const fn: Matcher = (text, from) => {
  for (let p = firstLineStart(text, from); p >= 0; p = nextLineStart(text, p)) {
    const at = commandEnd(text, blanksEnd(text, p), "proc");
    if (at < 0) continue;
    let e = at;
    while (e < text.length && !isSpace(text.charCodeAt(e))) e++;
    if (e > at) return { index: at, length: e - at };
  }
  return null;
};

const BUILTINS = byFirst([
  "break",
  "class",
  "continue",
  "error",
  "eval",
  "exit",
  "for",
  "foreach",
  "if",
  "proc",
  "return",
  "switch",
  "while",
]);

const SCOPES = byFirst(["global", "upvar", "variable"]);

// `file(?:event|name)?`, `math(?:func|op)` and `tcl(?:…)` spelled out in the regex's order
const KEYWORDS = byFirst([
  "Safe_Base",
  "Tcl",
  "after",
  "append",
  "apply",
  "array",
  "auto_execok",
  "auto_import",
  "auto_load",
  "auto_mkindex",
  "auto_qualify",
  "auto_reset",
  "automkindex_old",
  "bgerror",
  "binary",
  "catch",
  "cd",
  "chan",
  "clock",
  "close",
  "concat",
  "dde",
  "dict",
  "encoding",
  "eof",
  "exec",
  "expr",
  "fblocked",
  "fconfigure",
  "fcopy",
  "fileevent",
  "filename",
  "file",
  "flush",
  "gets",
  "glob",
  "history",
  "http",
  "incr",
  "info",
  "interp",
  "join",
  "lappend",
  "lassign",
  "lindex",
  "linsert",
  "list",
  "llength",
  "load",
  "lrange",
  "lrepeat",
  "lreplace",
  "lreverse",
  "lsearch",
  "lset",
  "lsort",
  "mathfunc",
  "mathop",
  "memory",
  "msgcat",
  "namespace",
  "open",
  "package",
  "parray",
  "pid",
  "pkg_mkIndex",
  "platform",
  "puts",
  "pwd",
  "re_syntax",
  "read",
  "refchan",
  "regexp",
  "registry",
  "regsub",
  "rename",
  "scan",
  "seek",
  "set",
  "socket",
  "source",
  "split",
  "string",
  "subst",
  "tcl_endOfWord",
  "tcl_findLibrary",
  "tclstartOfNextWord",
  "tclstartOfPreviousWord",
  "tcltest",
  "tclvars",
  "tclwordBreakAfter",
  "tclwordBreakBefore",
  "tell",
  "time",
  "tm",
  "trace",
  "unknown",
  "unload",
  "unset",
  "update",
  "uplevel",
  "vwait",
]);

/**
 * `(^[\t ]*|\[)KEYWORDS\b` (m): matches start at a line start (the keyword after its blanks) or
 * at a `[` (the keyword right after it), leftmost first. At a line start that is a `[`, the
 * first alternative fails (`[` is no keyword) and the second is tried.
 */
const keyword: Matcher = (text, from) => {
  let line = firstLineStart(text, from);
  let bracket = nextOccurrence(text, "[", from);
  while (line >= 0 || bracket >= 0) {
    if (line >= 0 && (bracket < 0 || line <= bracket)) {
      const at = blanksEnd(text, line);
      const end = wordEnd(KEYWORDS, text, at);
      if (end >= 0) return { index: at, length: end - at };
      line = nextLineStart(text, line);
      continue;
    }
    const end = wordEnd(KEYWORDS, text, bracket + 1);
    if (end >= 0) return { index: bracket + 1, length: end - bracket - 1 };
    bracket = nextOccurrence(text, "[", bracket + 1);
  }
  return null;
};

const WORD_OPERATORS = byFirst(["eq", "in", "ne", "ni"]);

/** `!=?|\*\*?|==|&&?|\|\|?|<[=<]?|>[=>]?|[-+~\/%?^]|\b(?:eq|in|ne|ni)\b` at `s`: the length, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = text.charCodeAt(s + 1);
  switch (c) {
    case 0x21: // !
      return n === 0x3d ? 2 : 1;
    case 0x2a: // *
      return n === 0x2a ? 2 : 1;
    case 0x3d: // =
      return n === 0x3d ? 2 : 0;
    case 0x26: // &
      return n === 0x26 ? 2 : 1;
    case 0x7c: // |
      return n === 0x7c ? 2 : 1;
    case 0x3c: // <
      return n === 0x3d || n === 0x3c ? 2 : 1;
    case 0x3e: // >
      return n === 0x3d || n === 0x3e ? 2 : 1;
    case 0x2d: // -
    case 0x2b: // +
    case 0x7e: // ~
    case 0x2f: // /
    case 0x25: // %
    case 0x3f: // ?
    case 0x5e: // ^
      return 1;
  }
  if ((c === 0x65 || c === 0x69 || c === 0x6e) && isBoundary(text, s)) {
    const end = wordEnd(WORD_OPERATORS, text, s);
    if (end >= 0) return end - s;
  }
  return 0;
}

const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const length = operatorLength(text, s);
    if (length) return { index: s, length };
  }
  return null;
};

export const tcl: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  variable: [{ match: dollarName }, { match: dollarBraces }, { match: setName }],
  function: { match: fn },
  builtin: [
    { match: afterIndent((text, at) => wordEnd(BUILTINS, text, at)) },
    { match: words(["else", "elseif"]) },
  ],
  scope: { match: afterIndent((text, at) => wordEnd(SCOPES, text, at)), alias: "constant" },
  keyword: { match: keyword },
  operator: { match: operator },
  punctuation: { match: oneOf("{}()[]") },
};

export const definition: LanguageDefinition = { prism: "tcl", grammar: tcl };
