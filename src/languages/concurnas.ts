// Concurnas as Obsidian has it: prism-concurnas.js (no other component changes it, no hook).
// Token types in Obsidian's order (`scripts/dump-grammar.ts concurnas 3`): `comment`, then
// `regex-literal` and `string-literal` (inserted before `langext`; greedy, single-line, with
// `{…}` interpolations whose expression is Concurnas again), `langext`, `function`, `keyword`,
// `boolean`, `number`, `punctuation`, `operator` and `annotation` (alias `builtin`).
import { at, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const LF = 0x0a;
const CR = 0x0d;
const DQUOTE = 0x22;
const STAR = 0x2a;
const SLASH = 0x2f;
const COLON = 0x3a;
const LBRACKET = 0x5b;
const BACKSLASH = 0x5c;
const LBRACE = 0x7b;
const RBRACE = 0x7d;
const LPAREN = 0x28;

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

// -------------------------------------------------------------------------------------- comment

/**
 * `(^|[^\\])(?:\/\*[\s\S]*?(?:\*\/|$)|\/\/.*)` (greedy, lookbehind): a `/*` comment to its first
 * `*\/` (or the end of the text: `$` without `m`), or a `//` comment to the end of the line, at
 * the start of the text or after a character that isn't a backslash (at `from` or later). Both
 * always match once started, so the first eligible `/` decides.
 */
const comment: Matcher = (text, from) => {
  for (
    let q = nextOccurrence(text, "/", from === 0 ? 0 : from + 1);
    q >= 0;
    q = nextOccurrence(text, "/", q + 1)
  ) {
    const d = at(text, q + 1);
    if (d !== STAR && d !== SLASH) continue;
    if (q > 0 && text.charCodeAt(q - 1) === BACKSLASH) continue;
    if (d === STAR) {
      const close = nextBlockClose(text, q + 2);
      return { index: q, length: (close < 0 ? text.length : close + 2) - q };
    }
    return { index: q, length: nextLineEnd(text, q + 2) - q };
  }
  return null;
};

// -------------------------------------------------------------------------------------- strings

/**
 * `(?:\\.|(?!Q)[^\\\r\n])*Q` from `i` (just after the opening quote Q): the end of the closing
 * quote, or -1. A backslash takes the next character unless it is a line terminator (`.`), any
 * other character but `\r` and `\n` is taken alone (U+2028 and U+2029 too), and the loop can't
 * stop before a Q it didn't take: giving iterations back never finds a Q, so a failed step fails
 * the string. Remembered per quote kind.
 */
function quotedEnd(text: string, i: number, quote: number): number {
  return memoized(memo(text, quote === DQUOTE ? "concurnas-dq" : "concurnas-sq"), i, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === quote) return { done: k + 1 };
    if (c === BACKSLASH)
      return k + 1 < text.length && !isLineTerminator(text.charCodeAt(k + 1))
        ? k + 2
        : { done: -1 };
    if (c === LF || c === CR) return { done: -1 };
    return k + 1;
  });
}

/** The earlier of two positions found by lookup (-1: none). */
function earlier(a: number, b: number): number {
  return a < 0 ? b : b < 0 ? a : Math.min(a, b);
}

/**
 * `\br("|')(?:\\.|(?!\1)[^\\\r\n])*\1` (greedy): an `r` at a word start, a quote and a body that
 * closes. `r"` and `r'` by lookup.
 */
const regexLiteral: Matcher = (text, from) => {
  let d = nextOccurrence(text, 'r"', from);
  let s = nextOccurrence(text, "r'", from);
  for (;;) {
    const r = earlier(d, s);
    if (r < 0) return null;
    if (r === d) d = nextOccurrence(text, 'r"', r + 1);
    else s = nextOccurrence(text, "r'", r + 1);
    if (r > 0 && isWord(text.charCodeAt(r - 1))) continue;
    const end = quotedEnd(text, r + 2, text.charCodeAt(r + 1));
    if (end >= 0) return { index: r, length: end - r };
  }
};

/**
 * `(?:\B|\bs)("|')(?:\\.|(?!\1)[^\\\r\n])*\1` (greedy): a quote with no word character before it
 * (`\B`: a quote is no word character), or after an `s` at a word start (`\bs`). Each quote has
 * at most one start (the two cases exclude each other), and later quotes have later starts.
 */
const stringLiteral: Matcher = (text, from) => {
  let d = nextOccurrence(text, '"', from);
  let s = nextOccurrence(text, "'", from);
  for (;;) {
    const q = earlier(d, s);
    if (q < 0) return null;
    if (q === d) d = nextOccurrence(text, '"', q + 1);
    else s = nextOccurrence(text, "'", q + 1);
    let start = q;
    if (q > 0 && isWord(text.charCodeAt(q - 1))) {
      if (text.charCodeAt(q - 1) !== 0x73 || (q > 1 && isWord(text.charCodeAt(q - 2)))) continue;
      start = q - 1;
    }
    if (start < from) continue;
    const end = quotedEnd(text, q + 1, text.charCodeAt(q));
    if (end >= 0) return { index: start, length: end - start };
  }
};

// -------------------------------------------------------------------------------- interpolation

/**
 * `(?:[^{}]|\{(?:[^{}]|\{[^}]*\})*\})+\}` from `i` (just after `{`): the end of the closing `}`,
 * or -1. Every choice is forced: a `{` opens the second level, a `{` there opens the third, which
 * takes everything (`{` too) up to the next `}`; a `}` closes a level. `+` needs one iteration, so
 * `{}` fails. The scan from a position at a level doesn't depend on where it started: remembered
 * by position and level (state = 2 × position + level − 1).
 */
function braceEnd(text: string, i: number): number {
  if (i >= text.length || text.charCodeAt(i) === RBRACE) return -1;
  return memoized(memo(text, "concurnas-brace"), 2 * i, (state) => {
    const k = state >> 1;
    const inner = (state & 1) === 1;
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === RBRACE) return inner ? 2 * (k + 1) : { done: k + 1 };
    if (c === LBRACE) {
      if (!inner) return 2 * (k + 1) + 1;
      const close = nextOccurrence(text, "}", k + 1);
      return close < 0 ? { done: -1 } : 2 * (close + 1) + 1;
    }
    return state + 2;
  });
}

/**
 * `((?:^|[^\\])(?:\\{2})*)\{…\}` (lookbehind; not greedy, so `^` is the fragment's start): a `{`
 * after an even run of backslashes, which starts after a character that isn't one (the
 * lookbehind's start, at `from` or later) or at the start, then a brace group.
 */
const interpolation: Matcher = (text, from) => {
  for (let b = nextOccurrence(text, "{", from); b >= 0; b = nextOccurrence(text, "{", b + 1)) {
    let k = b;
    while (k > 0 && text.charCodeAt(k - 1) === BACKSLASH) k--;
    if ((b - k) % 2 !== 0) continue;
    if ((k === 0 ? 0 : k - 1) < from) continue;
    const end = braceEnd(text, b + 1);
    if (end >= 0) return { index: b, length: end - b };
  }
  return null;
};

/** `[\s\S]+` */
const rest: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

// -------------------------------------------------------------------------------------- langext

/**
 * `\b\w+\s*\|\|[\s\S]+?\|\|` (greedy): a whole word (giving part of it or of the spaces back leaves
 * no `||` next), spaces, `||`, at least one character and the next `||`. Each `||` has at most one
 * word before it, and later `||`s have later words; if one has no close, no later one has.
 */
const langext: Matcher = (text, from) => {
  for (let o = nextOccurrence(text, "||", from); o >= 0; o = nextOccurrence(text, "||", o + 1)) {
    let w = o;
    while (w > from && isSpace(text.charCodeAt(w - 1))) w--;
    let p = w;
    while (p > from && isWord(text.charCodeAt(p - 1))) p--;
    // a word cut by `from` has no `\b` there (the regex starts at `from`)
    if (p === w || (p > 0 && isWord(text.charCodeAt(p - 1)))) continue;
    const close = nextOccurrence(text, "||", o + 3);
    if (close < 0) return null;
    return { index: p, length: close + 2 - p };
  }
  return null;
};

/** `^\w+` */
const langextName: Matcher = (text, from) => {
  if (from !== 0) return null;
  let e = 0;
  while (e < text.length && isWord(text.charCodeAt(e))) e++;
  return e > 0 ? { index: 0, length: e } : null;
};

/** `(^\s*\|\|)[\s\S]+(?=\|\|$)` (lookbehind): from the first `||` to the last, not empty. */
const langextBody: Matcher = (text, from) => {
  if (from !== 0) return null;
  let k = 0;
  while (k < text.length && isSpace(text.charCodeAt(k))) k++;
  if (!text.startsWith("||", k)) return null;
  const end = text.length - 2;
  return end > k + 2 && text.startsWith("||", end) ? { index: k + 2, length: end - k - 2 } : null;
};

/** `\|\|` */
const pipes: Matcher = (text, from) => {
  const i = text.indexOf("||", from);
  return i < 0 ? null : { index: i, length: 2 };
};

// ------------------------------------------------------------------------------------- function

const isNameStart = (c: number) =>
  c === 0x5f || (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);

/**
 * `((?:^|\s)def[ \t]+)[a-zA-Z_]\w*(?=\s*\()` (lookbehind): `def` at the start or after a space
 * (at `from` or later), spaces or tabs, a name and (after spaces) `(`. Giving back spaces leaves
 * no name, giving back part of the name leaves a word character before the `(`.
 */
const fn: Matcher = (text, from) => {
  for (let q = text.indexOf("def", from); q >= 0; q = text.indexOf("def", q + 1)) {
    if (q === 0 ? from !== 0 : q - 1 < from || !isSpace(text.charCodeAt(q - 1))) continue;
    let k = q + 3;
    while (k < text.length && (text.charCodeAt(k) === 0x20 || text.charCodeAt(k) === 0x09)) k++;
    if (k === q + 3 || !isNameStart(at(text, k))) continue;
    let e = k + 1;
    while (e < text.length && isWord(text.charCodeAt(e))) e++;
    let j = e;
    while (j < text.length && isSpace(text.charCodeAt(j))) j++;
    if (at(text, j) === LPAREN) return { index: k, length: e - k };
  }
  return null;
};

// --------------------------------------------------------------------------------------- number

const isBin = (c: number) => c === 0x30 || c === 0x31;
const isDec = (c: number) => c >= 0x30 && c <= 0x39;
const isHexU = (c: number) => isDec(c) || c === 0x5f || (lower(c) >= 0x61 && lower(c) <= 0x66);
/** `[\da-f_p+-]` (i flag) */
const isHexRun = (c: number) => isHexU(c) || lower(c) === 0x70 || c === 0x2b || c === 0x2d;

/** `0b[01][01_]*L?\b` at `p` (after `\b`): the end, or -1. */
function binaryEnd(text: string, p: number): number {
  if (lower(at(text, p + 1)) !== 0x62 || !isBin(at(text, p + 2))) return -1;
  let e = p + 3;
  while (e < text.length && (isBin(text.charCodeAt(e)) || text.charCodeAt(e) === 0x5f)) e++;
  if (lower(at(text, e)) === 0x6c) e++;
  // giving back the `L` or a digit leaves two word characters around the `\b`
  return isWord(at(text, e)) ? -1 : e;
}

/**
 * `0x(?:[\da-f_]*\.)?[\da-f_p+-]+\b` at `p`: the end, or -1. The group is taken when a `.` follows
 * the hex run; then the run of `[\da-f_p+-]` gives characters back until a `\b` holds (its `+`
 * and `-` are no word characters). Without the group the run stops at that `.`.
 */
function hexEnd(text: string, p: number): number {
  if (lower(at(text, p + 1)) !== 0x78) return -1;
  const runEnd = (s: number): number => {
    let e = s;
    while (e < text.length && isHexRun(text.charCodeAt(e))) e++;
    for (; e > s; e--) {
      if (isWord(text.charCodeAt(e - 1)) !== isWord(at(text, e))) return e;
    }
    return -1;
  };
  let h = p + 2;
  while (h < text.length && isHexU(text.charCodeAt(h))) h++;
  if (at(text, h) === 0x2e) {
    const e = runEnd(h + 1);
    if (e >= 0) return e;
  }
  return runEnd(p + 2);
}

/** `(?:e[+-]?\d[\d_]*)?[dfls]?` (i flag) from `e`: its end. */
function suffixEnd(text: string, e: number): number {
  if (lower(at(text, e)) === 0x65) {
    let k = e + 1;
    const s = at(text, k);
    if (s === 0x2b || s === 0x2d) k++;
    if (isDec(at(text, k))) {
      e = k + 1;
      while (e < text.length && (isDec(text.charCodeAt(e)) || text.charCodeAt(e) === 0x5f)) e++;
    }
  }
  const f = lower(at(text, e));
  return f === 0x64 || f === 0x66 || f === 0x6c || f === 0x73 ? e + 1 : e;
}

/**
 * `\b0b[01][01_]*L?\b|\b0x(?:[\da-f_]*\.)?[\da-f_p+-]+\b|(?:\b\d[\d_]*(?:\.[\d_]*)?|\B\.\d[\d_]*)
 * (?:e[+-]?\d[\d_]*)?[dfls]?` (i flag): a digit at a word start always matches (the third
 * alternative, everything after its first digit optional); a `.` matches with no word character
 * before it and a digit after.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    const c = text.charCodeAt(p);
    if (isDec(c)) {
      if (p > 0 && isWord(text.charCodeAt(p - 1))) {
        while (p + 1 < n && isWord(text.charCodeAt(p + 1))) p++;
        continue;
      }
      if (c === 0x30) {
        const b = binaryEnd(text, p);
        if (b >= 0) return { index: p, length: b - p };
        const h = hexEnd(text, p);
        if (h >= 0) return { index: p, length: h - p };
      }
      let e = p + 1;
      while (e < n && (isDec(text.charCodeAt(e)) || text.charCodeAt(e) === 0x5f)) e++;
      if (at(text, e) === 0x2e) {
        e++;
        while (e < n && (isDec(text.charCodeAt(e)) || text.charCodeAt(e) === 0x5f)) e++;
      }
      return { index: p, length: suffixEnd(text, e) - p };
    }
    if (c === 0x2e && isDec(at(text, p + 1)) && !isWord(at(text, p - 1))) {
      let e = p + 2;
      while (e < n && (isDec(text.charCodeAt(e)) || text.charCodeAt(e) === 0x5f)) e++;
      return { index: p, length: suffixEnd(text, e) - p };
    }
  }
  return null;
};

// ------------------------------------------------------------------------------------- operator

const WORD_OPERATORS = ["and", "as", "band", "bor", "bxor", "comp", "is", "isnot", "mod", "or"];

/** The operator alternatives at `i`, in the regex's order: the length, or 0. */
function operatorLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const d = at(text, i + 1);
  const e = at(text, i + 2);
  switch (c) {
    case 0x3c: // <
      if (d === 0x3d && e === 0x3d) return 3;
      if (d === 0x2d || d === 0x3e || d === 0x3d) return 2;
      return 1;
    case 0x3e: // >
      if (d === 0x3d) return e === 0x3d ? 3 : 2;
      return 1;
    case 0x3d: // =
      return d === 0x3e || d === 0x3d ? 2 : 1;
    case 0x2d: // -
      return d === 0x3e || d === 0x2d || d === 0x3d ? 2 : 1;
    case 0x26: // &
      if (d === 0x3d && e === 0x3d) return 3;
      if (d === 0x3c && e === 0x3e) return 3;
      return 0;
    case 0x3f: // ?
      return d === COLON ? 2 : 1;
    case 0x2e: // .
      return d === 0x3f ? 2 : 0;
    case 0x2b: // +
      return d === 0x2b || d === 0x3d ? 2 : 1;
    case STAR:
    case SLASH:
      return d === 0x3d ? 2 : 1;
    case 0x21: // !
    case 0x5e: // ^
    case 0x7e: // ~
      return 1;
    default:
      if (c >= 0x61 && c <= 0x7a && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
        for (const w of WORD_OPERATORS) {
          if (text.startsWith(w, i) && !isWord(at(text, i + w.length)))
            return w.length + (at(text, i + w.length) === 0x3d ? 1 : 0);
        }
      }
      return 0;
  }
}

const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const length = operatorLength(text, i);
    if (length > 0) return { index: i, length };
    // past a word: only its start can begin a word operator
    if (isWord(text.charCodeAt(i))) while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

// ----------------------------------------------------------------------------------- annotation

/**
 * `@(?:\w+:)?(?:\w+|\[[^\]]+\])?`: every part optional, so the greedy choices stand: a word with
 * a `:` after it, then a word, or a `[` with at least one character before the next `]` (by
 * lookup: an unclosed `[` would otherwise scan to the end at every `@`).
 */
const annotation: Matcher = (text, from): Match | null => {
  const a = nextOccurrence(text, "@", from);
  if (a < 0) return null;
  let k = a + 1;
  let w = k;
  while (w < text.length && isWord(text.charCodeAt(w))) w++;
  if (w > k && at(text, w) === COLON) k = w + 1;
  if (isWord(at(text, k))) {
    while (k < text.length && isWord(text.charCodeAt(k))) k++;
  } else if (at(text, k) === LBRACKET && at(text, k + 1) !== 0x5d && k + 1 < text.length) {
    const close = nextOccurrence(text, "]", k + 1);
    if (close >= 0) k = close + 1;
  }
  return { index: a, length: k - a };
};

// -------------------------------------------------------------------------------------- grammar

const KEYWORDS = [
  "abstract",
  "actor",
  "also",
  "annotation",
  "assert",
  "async",
  "await",
  "bool",
  "boolean",
  "break",
  "byte",
  "case",
  "catch",
  "changed",
  "char",
  "class",
  "closed",
  "constant",
  "continue",
  "def",
  "default",
  "del",
  "double",
  "elif",
  "else",
  "enum",
  "every",
  "extends",
  "false",
  "finally",
  "float",
  "for",
  "from",
  "global",
  "gpudef",
  "gpukernel",
  "if",
  "import",
  "in",
  "init",
  "inject",
  "int",
  "lambda",
  "local",
  "long",
  "loop",
  "match",
  "new",
  "nodefault",
  "null",
  "of",
  "onchange",
  "open",
  "out",
  "override",
  "package",
  "parfor",
  "parforsync",
  "post",
  "pre",
  "private",
  "protected",
  "provide",
  "provider",
  "public",
  "return",
  "shared",
  "short",
  "single",
  "size_t",
  "sizeof",
  "super",
  "sync",
  "this",
  "throw",
  "trait",
  "trans",
  "transient",
  "true",
  "try",
  "typedef",
  "unchecked",
  "using",
  "val",
  "var",
  "void",
  "while",
  "with",
];

/** Concurnas's matchers. */
export const concurnasMatchers = {
  comment,
  regexLiteral,
  stringLiteral,
  interpolation,
  rest,
  langext,
  langextName,
  langextBody,
  pipes,
  function: fn,
  keyword: words(KEYWORDS),
  boolean: words(["false", "true"]),
  number,
  punctuation: oneOf("{}[];(),.:"),
  operator,
  annotation,
};

const m = concurnasMatchers;

// The interpolations' expressions are Concurnas again (set below, once `concurnas` exists).
const regexInterpolation: Pattern = { match: m.interpolation };
const stringInterpolation: Pattern = { match: m.interpolation };

export const concurnas: Grammar = {
  comment: { match: m.comment, greedy: true },
  "regex-literal": {
    match: m.regexLiteral,
    greedy: true,
    inside: { interpolation: regexInterpolation, regex: { match: m.rest } },
  },
  "string-literal": {
    match: m.stringLiteral,
    greedy: true,
    inside: { interpolation: stringInterpolation, string: { match: m.rest } },
  },
  langext: {
    match: m.langext,
    greedy: true,
    inside: {
      "class-name": { match: m.langextName },
      string: { match: m.langextBody },
      punctuation: { match: m.pipes },
    },
  },
  function: { match: m.function },
  keyword: { match: m.keyword },
  boolean: { match: m.boolean },
  number: { match: m.number },
  punctuation: { match: m.punctuation },
  operator: { match: m.operator },
  annotation: { match: m.annotation, alias: "builtin" },
};

regexInterpolation.inside = concurnas;
stringInterpolation.inside = concurnas;

export const definition: LanguageDefinition = { prism: "concurnas", grammar: concurnas };
