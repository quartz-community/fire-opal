// D as Obsidian has it: prism-d.js, which extends clike (no other component changes it, and it
// has no hook). Token types in Obsidian's order (`scripts/dump-grammar.ts d 3`): D's two
// `comment` patterns (a shebang, then nested, line and block comments), `char` (inserted before
// `string`), D's two `string` patterns (greedy, the second aliased `token-string`), clike's
// `class-name`, `property` (inserted before `keyword`), D's `keyword`, clike's `boolean`,
// `register` (inserted before `function`, aliased `variable`), clike's `function`, D's two
// `number` patterns and `operator`, and clike's `punctuation`.
import { at, isDigit, isLineTerminator, isWord, lineEnd, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import { clike, clikeMatchers } from "./clike";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const QUOTE = 0x22;
const BACKTICK = 0x60;
const APOSTROPHE = 0x27;
const SLASH = 0x2f;
const PLUS = 0x2b;
const STAR = 0x2a;
const DOT = 0x2e;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;

/** Whether `text[i - 1]` is no word character (or `i` is the start): `\b` before a word char. */
function wordStartAt(text: string, i: number): boolean {
  return i === 0 || !isWord(text.charCodeAt(i - 1));
}

// ------------------------------------------------------------------------------------- comments

/**
 * `^\s*#!.+` (greedy, no `m` flag): a shebang, only at the start of the text. `#` is no space, so
 * `\s*` gives back nothing it could start with; `.+` needs one character before a line end.
 */
const shebang: Matcher = (text, from) => {
  if (from !== 0) return null;
  const k = skipSpace(text, 0);
  if (!text.startsWith("#!", k)) return null;
  const c = at(text, k + 2);
  if (c < 0 || isLineTerminator(c)) return null;
  return { index: 0, length: lineEnd(text, k + 2) };
};

/**
 * The body of `\/\+(?:\/\+(?:[^+]|\+(?!\/))*\+\/|(?!\/\+)[\s\S])*?\+\/` from `p` (after the
 * `/+`): the end, or -1. The lazy loop tries `+/` before each unit; a unit is an inner `/+ … +/`
 * (one level: its greedy loop stops at the first `+/`, and giving back can't reach an earlier
 * one) or one character that doesn't start `/+`. A `/+` without a `+/` after it fails the whole
 * comment (neither unit takes it). So from `p`: the first `+/` closes it unless a `/+` comes
 * first, which skips to the `+/` after it. Where that ends doesn't depend on where the comment
 * started: memoized.
 */
function nestedBodyEnd(text: string, p: number): number {
  return memoized(memo(text, "d-nested-comment"), p, (k) => {
    const close = nextOccurrence(text, "+/", k);
    if (close < 0) return { done: -1 };
    const open = nextOccurrence(text, "/+", k);
    if (open < 0 || close < open) return { done: close + 2 };
    const inner = nextOccurrence(text, "+/", open + 2);
    return inner < 0 ? { done: -1 } : inner + 2;
  });
}

/** The comment core at `q` (a `/`): the end, or -1. The second character picks the kind. */
function commentEnd(text: string, q: number): number {
  switch (at(text, q + 1)) {
    case PLUS:
      return nestedBodyEnd(text, q + 2);
    case SLASH:
      return nextLineEnd(text, q + 2);
    case STAR: {
      const close = nextOccurrence(text, "*/", q + 2);
      return close < 0 ? -1 : close + 2;
    }
    default:
      return -1;
  }
}

/**
 * `(^|[^\\])(?:\/\+…\+\/|\/\/.*|\/\*[\s\S]*?\*\/)` (greedy, lookbehind): the first `/` (at the
 * start, or after a character other than a backslash that is at `from` or later) that starts a
 * nested, line or block comment. A block comment needs its `*\/`.
 */
const comment: Matcher = (text, from) => {
  for (
    let q = nextOccurrence(text, "/", from === 0 ? 0 : from + 1);
    q >= 0;
    q = nextOccurrence(text, "/", q + 1)
  ) {
    if (q > 0 && text.charCodeAt(q - 1) === BACKSLASH) continue;
    const end = commentEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

// ---------------------------------------------------------------------------------------- chars

/**
 * `'(?:\\(?:\W|\w+)|[^\\])'` at `q` (a `'`): the end, or -1. After a backslash, one non-word
 * character (a line break too) or a run of word characters (giving some back leaves a word
 * character where the `'` must be); otherwise any one character but a backslash (`'''` too).
 */
function charEnd(text: string, q: number): number {
  const c = at(text, q + 1);
  if (c < 0) return -1;
  let k: number;
  if (c === BACKSLASH) {
    const d = at(text, q + 2);
    if (d < 0) return -1;
    if (isWord(d)) {
      k = q + 3;
      while (k < text.length && isWord(text.charCodeAt(k))) k++;
    } else k = q + 3;
  } else k = q + 2;
  return at(text, k) === APOSTROPHE ? k + 1 : -1;
}

const char: Matcher = (text, from) => {
  for (let q = text.indexOf("'", from); q >= 0; q = text.indexOf("'", q + 1)) {
    const end = charEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

// -------------------------------------------------------------------------------------- strings

/**
 * `(?:\\[\s\S]|[^\\Q])*Q` from `k` (after the opening quote `Q`): the end, or -1. A unit never
 * starts with `Q` (an escaped one is the second half of a unit), so giving units back can't put
 * one next: the first unescaped `Q` closes it; a backslash at the end fails it. Memoized per
 * quote (`r"…"` and `x"…"` have the `"` body).
 */
function quotedBodyEnd(text: string, k: number, q: number): number {
  return memoized(memo(text, q === QUOTE ? "d-string-dq" : "d-string-bt"), k, (i) => {
    if (i >= text.length) return { done: -1 };
    const c = text.charCodeAt(i);
    if (c === q) return { done: i + 1 };
    if (c === BACKSLASH) return i + 1 >= text.length ? { done: -1 } : i + 2;
    return i + 1;
  });
}

/** `[cwd]?` at `k`: its end. */
function suffixEnd(text: string, k: number): number {
  const c = at(text, k);
  return c === 0x63 || c === 0x77 || c === 0x64 ? k + 1 : k;
}

const CLOSERS: Record<string, string> = { "[": "]", "(": ")", "<": ">", "{": "}" };

/**
 * The line starts of `text` that begin with a word and a `"`, by word, ascending: where a
 * `q"IDENT` string can close. One pass over the line terminators (between `\r` and `\n` is a
 * line start too), made once per text on the first `q"IDENT`, so that each identifier costs a
 * lookup: a scan per identifier over the lines after it is quadratic in distinct identifiers
 * (`q"I0` LF `q"I1` LF …). Kept beside the text's memo, so it lives as long as the text's index.
 */
const closingLines = new WeakMap<Map<number, number>, Map<string, number[]>>();

function closingLinesOf(text: string, m: Map<number, number>): Map<string, number[]> {
  let lines = closingLines.get(m);
  if (lines) return lines;
  lines = new Map();
  for (let t = nextLineEnd(text, 0); t < text.length; t = nextLineEnd(text, t + 1)) {
    const l = t + 1;
    let e = l;
    while (e < text.length && isWord(text.charCodeAt(e))) e++;
    if (e === l || at(text, e) !== QUOTE) continue;
    const word = text.slice(l, e);
    const list = lines.get(word);
    if (list) list.push(l);
    else lines.set(word, [l]);
  }
  closingLines.set(m, lines);
  return lines;
}

/** The first value in `sorted` at or after `from`, or -1. */
function firstFrom(sorted: number[], from: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < from) lo = mid + 1;
    else hi = mid;
  }
  return lo < sorted.length ? sorted[lo]! : -1;
}

/**
 * `q"((?!\d)\w+)$[\s\S]*?^\1"` (`m` flag) at `d` (the `"` after `q`): the end, or -1. Giving back
 * part of the identifier leaves a word character where `$` must hold, so it is the whole run,
 * and a line terminator must follow (at the end of the text no `^` can come after it). Then the
 * first line start after it (after any line terminator) that has the identifier and a `"`: a line
 * start whose whole word is the identifier, followed by a `"` (`closingLinesOf`), or line by line
 * in a short text.
 */
function delimitedEnd(text: string, d: number): number {
  const s = d + 1;
  const c = at(text, s);
  if (c < 0 || !isWord(c) || isDigit(c)) return -1;
  let e = s + 1;
  while (e < text.length && isWord(text.charCodeAt(e))) e++;
  if (e >= text.length || !isLineTerminator(text.charCodeAt(e))) return -1;
  const ident = text.slice(s, e);
  const m = memo(text, "d-delimited-lines")();
  if (m) {
    const lines = closingLinesOf(text, m).get(ident);
    const l = lines ? firstFrom(lines, e + 1) : -1;
    return l < 0 ? -1 : l + ident.length + 1;
  }
  const close = ident + '"';
  for (let t = e; t < text.length; t = nextLineEnd(text, t + 1))
    if (text.startsWith(close, t + 1)) return t + 1 + close.length;
  return -1;
}

/**
 * The `q"` alternatives at `d` (the `"`), in order: `q"[…]"` (and `()`, `<>`, `{}`: the first
 * closer followed by `"`, no nesting), `q"IDENT … IDENT"`, then `q"(.)[\s\S]*?\2"`: any character
 * but a line terminator as the delimiter (a `[` whose `]"` never comes, or an identifier's first
 * letter, too), up to the first time it is followed by `"`.
 */
function qStringEnd(text: string, d: number): number {
  const open = at(text, d + 1);
  if (open < 0) return -1;
  const closer = CLOSERS[text[d + 1]!];
  if (closer) {
    const close = nextOccurrence(text, closer + '"', d + 2);
    if (close >= 0) return close + 2;
  }
  const end = delimitedEnd(text, d);
  if (end >= 0) return end;
  if (isLineTerminator(open)) return -1;
  const close = nextOccurrence(text, text[d + 1] + '"', d + 2);
  return close < 0 ? -1 : close + 2;
}

/**
 * `string[0]` (greedy, `m` flag): five alternatives tried at each start. `\b[rx]"…"[cwd]?` and the
 * three `\bq"…` start at a letter (a word start) before a `"`; `(["`])…\3[cwd]?` at the quote.
 * So a `"` at `d` gives the start `d - 1` (a letter) before `d`. Quotes by lookup: the pattern is
 * greedy, searched again after every match.
 */
const string: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"', from);
  let bt = nextOccurrence(text, "`", from);
  while (dq >= 0 || bt >= 0) {
    if (bt >= 0 && (dq < 0 || bt < dq)) {
      const end = quotedBodyEnd(text, bt + 1, BACKTICK);
      if (end >= 0) return { index: bt, length: suffixEnd(text, end) - bt };
      bt = nextOccurrence(text, "`", bt + 1);
      continue;
    }
    const d = dq;
    const s = d - 1;
    if (s >= from && wordStartAt(text, s)) {
      const letter = text.charCodeAt(s);
      if (letter === 0x72 || letter === 0x78) {
        // r"…", x"…"
        const end = quotedBodyEnd(text, d + 1, QUOTE);
        if (end >= 0) return { index: s, length: suffixEnd(text, end) - s };
      } else if (letter === 0x71) {
        const end = qStringEnd(text, d);
        if (end >= 0) return { index: s, length: end - s };
      }
    }
    const end = quotedBodyEnd(text, d + 1, QUOTE);
    if (end >= 0) return { index: d, length: suffixEnd(text, end) - d };
    dq = nextOccurrence(text, '"', d + 1);
  }
  return null;
};

/**
 * The body of `\bq\{(?:\{[^{}]*\}|[^{}])*\}` from `p` (after `q{`): the end, or -1. The greedy
 * loop takes non-brace characters and `{…}` without braces inside; it stops at a `}` (which
 * closes it) or at a `{` whose next brace is no `}` (or that has none), and giving units back
 * can't put a `}` next (no unit starts with one): no match then. Brace to brace, memoized.
 */
function tokenStringBodyEnd(text: string, p: number): number {
  const nextBrace = (k: number) => {
    const open = nextOccurrence(text, "{", k);
    const close = nextOccurrence(text, "}", k);
    return open < 0 ? close : close < 0 ? open : Math.min(open, close);
  };
  return memoized(memo(text, "d-token-string"), p, (k) => {
    const b = nextBrace(k);
    if (b < 0) return { done: -1 };
    if (text.charCodeAt(b) === CLOSE_BRACE) return { done: b + 1 };
    const inner = nextBrace(b + 1);
    if (inner < 0 || text.charCodeAt(inner) === OPEN_BRACE) return { done: -1 };
    return inner + 1;
  });
}

/** `string[1]` (greedy): the first `q{` at a word start that starts a token string. */
const tokenString: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "q{", from); s >= 0; s = nextOccurrence(text, "q{", s + 1)) {
    if (!wordStartAt(text, s)) continue;
    const end = tokenStringBodyEnd(text, s + 2);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

// ------------------------------------------------------------------------------------- property

/** `\B@\w*`: an `@` (a non-word character) with no word character before it. */
const property: Matcher = (text, from) => {
  for (let i = text.indexOf("@", from); i >= 0; i = text.indexOf("@", i + 1)) {
    if (i > 0 && isWord(text.charCodeAt(i - 1))) continue;
    let e = i + 1;
    while (e < text.length && isWord(text.charCodeAt(e))) e++;
    return { index: i, length: e - i };
  }
  return null;
};

// -------------------------------------------------------------------------------------- keyword

const KEYWORDS = [
  "__DATE__",
  "__EOF__",
  "__FILE__",
  "__FUNCTION__",
  "__LINE__",
  "__MODULE__",
  "__PRETTY_FUNCTION__",
  "__TIMESTAMP__",
  "__TIME__",
  "__VENDOR__",
  "__VERSION__",
  "__gshared",
  "__parameters",
  "__traits",
  "__vector",
  "abstract",
  "alias",
  "align",
  "asm",
  "assert",
  "auto",
  "body",
  "bool",
  "break",
  "byte",
  "case",
  "cast",
  "catch",
  "cdouble",
  "cent",
  "cfloat",
  "char",
  "class",
  "const",
  "continue",
  "creal",
  "dchar",
  "debug",
  "default",
  "delegate",
  "delete",
  "deprecated",
  "do",
  "double",
  "dstring",
  "else",
  "enum",
  "export",
  "extern",
  "false",
  "final",
  "finally",
  "float",
  "for",
  "foreach",
  "foreach_reverse",
  "function",
  "goto",
  "idouble",
  "if",
  "ifloat",
  "immutable",
  "import",
  "inout",
  "int",
  "interface",
  "invariant",
  "ireal",
  "lazy",
  "long",
  "macro",
  "mixin",
  "module",
  "new",
  "nothrow",
  "null",
  "out",
  "override",
  "package",
  "pragma",
  "private",
  "protected",
  "ptrdiff_t",
  "public",
  "pure",
  "real",
  "ref",
  "return",
  "scope",
  "shared",
  "short",
  "size_t",
  "static",
  "string",
  "struct",
  "super",
  "switch",
  "synchronized",
  "template",
  "this",
  "throw",
  "true",
  "try",
  "typedef",
  "typeid",
  "typeof",
  "ubyte",
  "ucent",
  "uint",
  "ulong",
  "union",
  "unittest",
  "ushort",
  "version",
  "void",
  "volatile",
  "wchar",
  "while",
  "with",
  "wstring",
];

// the keywords by first character, in the regex's order
const KEYWORDS_BY_FIRST: Array<string[] | undefined> = [];
for (const w of KEYWORDS) (KEYWORDS_BY_FIRST[w.charCodeAt(0)] ??= []).push(w);

/**
 * `\$|\b(?:…)\b`: a `$`, or a keyword, whichever starts first. One pass that stops at either: a
 * search for one past the other would scan to the end of the text where it doesn't occur (`a$`
 * repeated, or keywords and no `$`), once per match.
 */
const keyword: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x24) return { index: i, length: 1 };
    if (!isWord(c)) continue;
    // a word: only its start can be a `\b`, and a keyword ends at the word's end
    let e = i + 1;
    while (e < n && isWord(text.charCodeAt(e))) e++;
    const candidates = c < 128 ? KEYWORDS_BY_FIRST[c] : undefined;
    if (candidates && wordStartAt(text, i)) {
      for (const w of candidates)
        if (w.length === e - i && text.startsWith(w, i)) return { index: i, length: w.length };
    }
    i = e - 1;
  }
  return null;
};

// ------------------------------------------------------------------------------------- register

/** The words of the first alternative of `register` (all word characters, so a whole word). */
const REGISTERS = new Set<string>();
for (const a of "ABCD") for (const b of "LHX") REGISTERS.add(a + b);
for (const r of ["BP", "DI", "SI", "SP"]) {
  REGISTERS.add(r);
  REGISTERS.add("E" + r);
}
for (const a of "BS") REGISTERS.add(a + "PL");
for (const a of "ECSDGF") REGISTERS.add(a + "S");
for (const d of "0234") REGISTERS.add("CR" + d);
for (const a of "DS") REGISTERS.add(a + "IL");
for (const d of "012367") REGISTERS.add("DR" + d);
for (const a of "ABCD") REGISTERS.add("E" + a + "X");
for (let d = 0; d <= 7; d++) {
  REGISTERS.add("MM" + d);
  REGISTERS.add("XMM" + d);
}
for (const n of ["10", "11", "12", "13", "14", "15", "8", "9"]) {
  REGISTERS.add("R" + n);
  for (const s of "BWD") REGISTERS.add("R" + n + s);
  REGISTERS.add("XMM" + n);
}
for (const a of "ABCD") REGISTERS.add("R" + a + "X");
for (const a of "BS") REGISTERS.add("R" + a + "P");
for (const a of "DS") REGISTERS.add("R" + a + "I");
for (let d = 3; d <= 7; d++) REGISTERS.add("TR" + d);
for (let d = 0; d <= 15; d++) REGISTERS.add("YMM" + d);

/**
 * `\b(?:[ABCD][LHX]|…|YMM(?:1[0-5]|\d))\b|\bST(?:\([0-7]\)|\b)`: at a word start, a whole word
 * that is a register (every alternative is word characters only, so giving back leaves a word
 * character before the `\b`), else `ST(0)`…`ST(7)` or the word `ST`.
 */
const register: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    if (!isWord(text.charCodeAt(i))) continue;
    let e = i + 1;
    while (e < n && isWord(text.charCodeAt(e))) e++;
    // every register starts with an upper-case letter and is 2 to 5 characters long
    const first = text.charCodeAt(i);
    if (first >= 0x41 && first <= 0x5a && e - i >= 2 && e - i <= 5 && wordStartAt(text, i)) {
      const word = text.slice(i, e);
      if (REGISTERS.has(word)) return { index: i, length: e - i };
      if (word === "ST") {
        const d = at(text, i + 3);
        if (at(text, i + 2) === 0x28 && d >= 0x30 && d <= 0x37 && at(text, i + 4) === 0x29)
          return { index: i, length: 5 };
        return { index: i, length: 2 };
      }
    }
    i = e - 1;
  }
  return null;
};

// -------------------------------------------------------------------------------------- numbers

/** `[a-f\d_]` with the `i` flag (ASCII only without `u`). */
function isHexU(c: number): boolean {
  return isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66) || c === 0x5f;
}

/** `[\d_]` */
function isDigitU(c: number): boolean {
  return isDigit(c) || c === 0x5f;
}

/** The end of the run of characters `accept` takes from `i`. */
function runEnd(text: string, i: number, accept: (c: number) => boolean): number {
  while (i < text.length && accept(text.charCodeAt(i))) i++;
  return i;
}

/** Whether `c` is the ASCII letter `lower` in either case (`lower` is lower case). */
function isLetter(c: number, lower: number): boolean {
  return c === lower || c === lower - 0x20;
}

/** `[ulfi]{0,4}` (`i` flag) at `k`: its end. */
function suffix(text: string, k: number): number {
  for (let n = 0; n < 4; n++) {
    const c = at(text, k);
    if (isLetter(c, 0x75) || isLetter(c, 0x6c) || isLetter(c, 0x66) || isLetter(c, 0x69)) k++;
    else break;
  }
  return k;
}

/**
 * `0x\.?[a-f\d_]+(?:(?!\.\.)\.[a-f\d_]*)?(?:p[+-]?[a-f\d_]+)?[ulfi]{0,4}` (`i` flag) at `s`: the
 * end, or -1. Everything after the digits is optional and nothing follows it, so the greedy path
 * is the match: each part is taken where it can be. `\.?` before no digit gives back to nothing.
 */
function hexEnd(text: string, s: number): number {
  if (text.charCodeAt(s) !== 0x30 || !isLetter(at(text, s + 1), 0x78)) return -1;
  let p = s + 2;
  if (at(text, p) === DOT) p++;
  if (!isHexU(at(text, p))) return -1;
  p = runEnd(text, p + 1, isHexU);
  if (at(text, p) === DOT && at(text, p + 1) !== DOT) p = runEnd(text, p + 1, isHexU);
  if (isLetter(at(text, p), 0x70)) {
    let q = p + 1;
    const sign = at(text, q);
    if (sign === 0x2b || sign === 0x2d) q++;
    if (isHexU(at(text, q))) p = runEnd(text, q + 1, isHexU);
  }
  return suffix(text, p);
}

/** `number[0]`: `\b` and a hex number, at a word start. */
const hexNumber: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    if (c === 0x30 && wordStartAt(text, i)) {
      const e = hexEnd(text, i);
      if (e >= 0) return { index: i, length: e - i };
    }
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

/**
 * `\d[\d_]*(?:(?!\.\.)\.[\d_]*)?(?:e[+-]?\d[\d_]*)?[ulfi]{0,4}` (`i` flag) at `p` (a digit): the
 * end. All optional after the first digit, nothing after: the greedy path.
 */
function decimalTail(text: string, p: number): number {
  p = runEnd(text, p + 1, isDigitU);
  if (at(text, p) === DOT && at(text, p + 1) !== DOT) p = runEnd(text, p + 1, isDigitU);
  if (isLetter(at(text, p), 0x65)) {
    let q = p + 1;
    const sign = at(text, q);
    if (sign === 0x2b || sign === 0x2d) q++;
    if (isDigit(at(text, q))) p = runEnd(text, q + 1, isDigitU);
  }
  return suffix(text, p);
}

/**
 * `(?:\b0b\.?|\b|\.)\d…` at `k`: the end, or -1. `0b` with an optional `.` must have a digit
 * next; failing that, `\b` and the digit `0` alone; or a `.` before a digit.
 */
function decimalAt(text: string, k: number): number {
  const c = at(text, k);
  if (isDigit(c) && wordStartAt(text, k)) {
    if (c === 0x30 && isLetter(at(text, k + 1), 0x62)) {
      if (at(text, k + 2) === DOT) {
        if (isDigit(at(text, k + 3))) return decimalTail(text, k + 3);
      } else if (isDigit(at(text, k + 2))) return decimalTail(text, k + 2);
    }
    return decimalTail(text, k);
  }
  if (c === DOT && isDigit(at(text, k + 1))) return decimalTail(text, k + 1);
  return -1;
}

/**
 * `number[1]`: `((?:\.\.)?)` then the number (lookbehind). At each start, with `..` first (the
 * number after them), then without; the `..` must start at `from` or later. With `..` at `i`
 * the number can't start at `i` (neither a digit nor `.` and a digit), so `..5` is `5` and
 * `...5` is `.5`. Inside a word nothing starts (no `\b`, no `.`).
 */
const decimal: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === DOT) {
      if (at(text, i + 1) === DOT) {
        const e = decimalAt(text, i + 2);
        if (e >= 0) return { index: i + 2, length: e - i - 2 };
        continue;
      }
      if (isDigit(at(text, i + 1))) return { index: i, length: decimalTail(text, i + 1) - i };
      continue;
    }
    if (!isWord(c)) continue;
    if (isDigit(c) && wordStartAt(text, i)) {
      const e = decimalAt(text, i);
      return { index: i, length: e - i };
    }
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

// ----------------------------------------------------------------------------------- operators

/**
 * `\|[|=]?|&[&=]?|\+[+=]?|-[-=]?|\.?\.\.|=[>=]?|!(?:i[ns]\b|<>?=?|>=?|=)?|\bi[ns]\b|
 * (?:<[<>]?|>>?>?|\^\^|[*\/%^~])=?` at `i`: the length, or 0.
 */
function operatorLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const next = at(text, i + 1);
  switch (c) {
    case 0x7c: // |
    case 0x26: // &
    case 0x2b: // +
    case 0x2d: // -
      return next === c || next === 0x3d ? 2 : 1;
    case DOT:
      if (next !== DOT) return 0;
      return at(text, i + 2) === DOT ? 3 : 2;
    case 0x3d: // =
      return next === 0x3e || next === 0x3d ? 2 : 1;
    case 0x21: {
      // !
      if (next === 0x69) {
        const s = at(text, i + 2);
        return (s === 0x6e || s === 0x73) && !isWord(at(text, i + 3)) ? 3 : 1;
      }
      if (next === 0x3c) {
        let k = i + 2;
        if (at(text, k) === 0x3e) k++;
        if (at(text, k) === 0x3d) k++;
        return k - i;
      }
      if (next === 0x3e) return at(text, i + 2) === 0x3d ? 3 : 2;
      return next === 0x3d ? 2 : 1;
    }
    case 0x69: {
      // i: `\bi[ns]\b`
      if ((next === 0x6e || next === 0x73) && wordStartAt(text, i) && !isWord(at(text, i + 2)))
        return 2;
      return 0;
    }
    case 0x3c: {
      // <
      const k = next === 0x3c || next === 0x3e ? i + 2 : i + 1;
      return (at(text, k) === 0x3d ? k + 1 : k) - i;
    }
    case 0x3e: {
      // >
      let k = i + 1;
      if (at(text, k) === 0x3e) {
        k++;
        if (at(text, k) === 0x3e) k++;
      }
      return (at(text, k) === 0x3d ? k + 1 : k) - i;
    }
    case 0x5e: {
      // ^
      const k = next === 0x5e ? i + 2 : i + 1;
      return (at(text, k) === 0x3d ? k + 1 : k) - i;
    }
    case STAR:
    case SLASH:
    case 0x25: // %
    case 0x7e: // ~
      return next === 0x3d ? 2 : 1;
    default:
      return 0;
  }
}

const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const length = operatorLength(text, i);
    if (length > 0) return { index: i, length } satisfies Match;
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

/** D's matchers. */
export const dMatchers = {
  shebang,
  comment,
  char,
  string,
  tokenString,
  property,
  keyword,
  register,
  hexNumber,
  decimal,
  operator,
};

const c = clikeMatchers;
const m = dMatchers;

export const d: Grammar = {
  comment: [
    { match: m.shebang, greedy: true },
    { match: m.comment, greedy: true },
  ],
  char: { match: m.char },
  string: [
    { match: m.string, greedy: true },
    { match: m.tokenString, greedy: true, alias: "token-string" },
  ],
  "class-name": clike["class-name"],
  property: { match: m.property },
  keyword: { match: m.keyword },
  boolean: { match: c.boolean },
  register: { match: m.register, alias: "variable" },
  function: { match: c.function },
  number: [{ match: m.hexNumber }, { match: m.decimal }],
  operator: { match: m.operator },
  punctuation: { match: c.punctuation },
};

export const definition: LanguageDefinition = { prism: "d", grammar: d };
