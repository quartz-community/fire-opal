// Perl as Obsidian has it: prism-perl.js. No other component modifies it, it requires none and
// has no hook. The effective grammar (`scripts/dump-grammar.ts perl 3`) is prismjs 1.30.0's file:
// `comment` (POD, `#`), `string` (quote-like `q qq qw qx`, `"`/`` ` ``, `'`), `regex` (`m qr`,
// `s tr y`, `/…/`), six `variable` patterns, `filehandle`, `v-string`, `function`, `keyword`,
// `number`, `operator`, `punctuation`. No inside grammars.
import {
  at,
  isBoundary,
  isDigit,
  isLineStart,
  isLineTerminator,
  isSpace,
  isWord,
  skipSpace,
} from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const CR = 0x0d;
const LF = 0x0a;

// ------------------------------------------------------------------------------- the grammar's data

/**
 * The quote-like operators as prism-perl.js builds them: each a list of operator names (the
 * regex's `\b(?:…)(?![a-zA-Z0-9])`, tried in this order), the number of delimited parts (`s`, `tr`,
 * `y` take two) and the modifier letters after them. `test/parity/perl.test.ts` rebuilds each
 * regex from this data and compares it with Obsidian's.
 */
export const QUOTE_LIKE = {
  /** `string[0]`: `q/…/`, `qq{…}`, `qw(…)`, `qx<…>` */
  string: { names: ["q", "qq", "qw", "qx"], parts: 1, flags: "" },
  /** `regex[0]`: `m/…/`, `qr{…}` */
  match: { names: ["m", "qr"], parts: 1, flags: "msixpodualngc" },
  /** `regex[1]` (after `(^|[^-])`): `s/…/…/`, `tr{…}{…}`, `y(…)[…]` */
  substitution: { names: ["s", "tr", "y"], parts: 2, flags: "msixpodualngcer" },
} as const;

/** The bracket pairs of prism-perl.js's `brackets` (no nesting: an opener inside fails it). */
export const BRACKETS = ["()", "{}", "[]", "<>"] as const;

/** `keyword`: `\b(?:…)\b`. */
export const KEYWORDS = [
  "any",
  "break",
  "continue",
  "default",
  "delete",
  "die",
  "do",
  "else",
  "elsif",
  "eval",
  "for",
  "foreach",
  "given",
  "goto",
  "if",
  "last",
  "local",
  "my",
  "next",
  "our",
  "package",
  "print",
  "redo",
  "require",
  "return",
  "say",
  "state",
  "sub",
  "switch",
  "undef",
  "unless",
  "until",
  "use",
  "when",
  "while",
];

/** The word operators: `operator`'s `\b(?:…)\b`. */
export const WORD_OPERATORS = [
  "and",
  "cmp",
  "eq",
  "ge",
  "gt",
  "le",
  "lt",
  "ne",
  "not",
  "or",
  "xor",
];

/** What may follow a `/…/` regex (its lookahead's words, `x` included). */
export const SLASH_REGEX_FOLLOWERS = [
  "and",
  "cmp",
  "eq",
  "ge",
  "gt",
  "le",
  "lt",
  "ne",
  "not",
  "or",
  "x",
  "xor",
];

/** The file test operators: `-[…]\b`. */
export const FILE_TESTS = "rwxoRWXOezsfdlpSbctugkTBMAC";

// ----------------------------------------------------------------------------------- helpers

/** `[a-zA-Z0-9]` */
function isAlnum(c: number): boolean {
  return (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || (c >= 0x30 && c <= 0x39);
}

/** `[\w$]` */
function isWordOrDollar(c: number): boolean {
  return c === 0x24 || isWord(c);
}

/** A set of ASCII characters as a test. */
function charSet(chars: string): (c: number) => boolean {
  const table = new Uint8Array(128);
  for (const ch of chars) table[ch.charCodeAt(0)] = 1;
  return (c) => c >= 0 && c < 128 && table[c] === 1;
}

/** The first of `needles` in `text` at `from` or later (by lookup), or -1. */
function nextOf(text: string, needles: readonly string[], from: number): number {
  let best = -1;
  for (const n of needles) {
    const i = nextOccurrence(text, n, from);
    if (i >= 0 && (best < 0 || i < best)) best = i;
  }
  return best;
}

/**
 * A greedy pattern's search: the first of `needles` at `start` or later where `test` gives a
 * match. Prism searches again after every match and in every rematch, passing the same failed
 * candidates; whether a candidate matches doesn't depend on where the search started (callers
 * make it so), so the first match from a position is memoized (`name`).
 */
function firstMatch(
  text: string,
  name: string,
  start: number,
  needles: readonly string[],
  test: (q: number) => Match | null,
): Match | null {
  let found: Match | null = null;
  const q = memoized(memo(text, name), start, (k) => {
    const q =
      needles.length === 1 ? nextOccurrence(text, needles[0]!, k) : nextOf(text, needles, k);
    if (q < 0) return { done: -1 };
    found = test(q);
    return found ? { done: q } : q + 1;
  });
  if (q < 0) return null;
  // a memoized candidate: its match again
  return found ?? test(q);
}

// ---------------------------------------------------------------------------------- comments

/**
 * Whether a line start (`^` with `m`) is in `[lo, e]`, where everything from `lo` up to `e` is
 * whitespace (`^\s*` can then start there). Looked for from `e` back: usually `e` is one.
 */
function lineStartIn(text: string, lo: number, e: number): boolean {
  for (let x = e; x >= lo; x--) if (isLineStart(text, x)) return true;
  return false;
}

/** Whether `=\w` is at `e`. */
function podHead(text: string, e: number): boolean {
  return text.charCodeAt(e) === 0x3d && isWord(at(text, e + 1));
}

/** The POD comment whose `=\w` is at `e`, or null without a `=cut` after it. */
function podFrom(text: string, e: number): Match | null {
  const cut = nextOccurrence(text, "=cut", e + 2);
  if (cut < 0) return null;
  return { index: e, length: nextLineEnd(text, cut + 4) - e };
}

/**
 * `comment[0]`: `(^\s*)=\w[\s\S]*?=cut.*` (`m`, greedy, lookbehind). The group (not part of the
 * token): a line start, at `from` or later, and any whitespace, line breaks included (`\s*` gives
 * nothing back usefully: the next character has to be `=`). The body runs to the first `=cut`
 * after the `=\w`, then to the end of that line. Without a `=cut` after the first `=\w` that
 * has a line start before it, nothing later matches either.
 */
const pod: Matcher = (text, from) => {
  // the `=` after the whitespace at `from`: its line start has to be at `from` or later
  let start = skipSpace(text, from);
  if (start < text.length && podHead(text, start)) {
    if (lineStartIn(text, from, start)) return podFrom(text, start);
    start++;
  }
  // every later `=` has a non-space between it and `from`: its whitespace run starts after
  // `from`, so whether it qualifies doesn't depend on `from` (memoized)
  const e = memoized(memo(text, "perl-pod"), start, (k) => {
    const q = nextOccurrence(text, "=", k);
    if (q < 0) return { done: -1 };
    if (!podHead(text, q)) return q + 1;
    let lo = q;
    while (lo > 0 && isSpace(text.charCodeAt(lo - 1))) lo--;
    return lineStartIn(text, lo, q) ? { done: q } : q + 1;
  });
  return e < 0 ? null : podFrom(text, e);
};

/** `comment[1]`: `(^|[^\\$])#.*` (greedy, lookbehind; `^` is the text's start). */
const lineComment: Matcher = (text, from) => {
  const line = (q: number): Match => ({ index: q, length: nextLineEnd(text, q + 1) - q });
  if (from === 0 && text.charCodeAt(0) === 0x23) return line(0);
  // the lookbehind character has to be at `from` or later
  return firstMatch(text, "perl-hash", from + 1, ["#"], (q) => {
    const c = text.charCodeAt(q - 1);
    return c === BACKSLASH || c === 0x24 ? null : line(q);
  });
};

// ---------------------------------------------------------------------------- delimited bodies

/**
 * `(?:(?!d)[^\\]|\\[\s\S])*d` from `k` (after the opening `d`, not a backslash): the end after
 * the closing `d`, or -1. A backslash takes the next character; a backslash at the end of the
 * text, or the end, fails it (giving back units never puts `d` next). Memoized per delimiter.
 */
function delimitedEnd(text: string, k: number, d: number): number {
  return memoized(memo(text, `perl-delim-${d}`), k, (j) => {
    if (j >= text.length) return { done: -1 };
    const c = text.charCodeAt(j);
    if (c === BACKSLASH) return j + 1 < text.length ? j + 2 : { done: -1 };
    return c === d ? { done: j + 1 } : j + 1;
  });
}

/**
 * `\((?:[^()\\]|\\[\s\S])*\)` (and `{}`, `[]`, `<>`) from `k` (after the opener): the end, or -1.
 * No nesting: an opener inside fails it. Memoized per bracket pair.
 */
function bracketEnd(text: string, k: number, open: number, close: number): number {
  return memoized(memo(text, `perl-bracket-${open}`), k, (j) => {
    if (j >= text.length) return { done: -1 };
    const c = text.charCodeAt(j);
    if (c === BACKSLASH) return j + 1 < text.length ? j + 2 : { done: -1 };
    if (c === close) return { done: j + 1 };
    return c === open ? { done: -1 } : j + 1;
  });
}

/**
 * With a backslash as the delimiter, `(?!\1)[^\\]` takes anything but a backslash and `\\[\s\S]`
 * a backslash and the character after it. From `a`, units follow each other to the end of the
 * text (or a backslash that ends it); the regex gives units back until a backslash is next. This
 * is the last unit boundary at or before `limit` with a backslash there: in the last run of
 * backslashes before `limit`, the parse from `a` reaches the run's start (no unit crosses a run's
 * start), then every second one. Its position, or -1.
 */
function lastBackslashBoundary(text: string, a: number, limit: number): number {
  const last = text.lastIndexOf("\\", limit);
  if (last < a) return -1;
  let run = last;
  while (run > a && text.charCodeAt(run - 1) === BACKSLASH) run--;
  return (last - run) % 2 === 0 ? last : last - 1;
}

/** The bracket pair opened by `c`, as [open, close], or undefined. */
const BRACKET_OF = new Map<number, [number, number]>(
  BRACKETS.map((b) => [b.charCodeAt(0), [b.charCodeAt(0), b.charCodeAt(1)]]),
);

/** `[^a-zA-Z0-9\s{(\[<]`: the free delimiter (alternative 1); `[a-zA-Z0-9]` is alternative 2. */
function isFreeDelimiter(c: number): boolean {
  return !isAlnum(c) && !isSpace(c) && !BRACKET_OF.has(c);
}

/** A bracketed part at `p`: the end, or -1. */
function bracketedAt(text: string, p: number): number {
  const pair = BRACKET_OF.get(at(text, p));
  return pair ? bracketEnd(text, p + 1, pair[0], pair[1]) : -1;
}

/**
 * The delimited parts of a quote-like operator at `p` (after `\s*`): one (`q`, `m`) or two (`s`,
 * `tr`, `y`), in the regex's order: a free delimiter, an alphanumeric one (the same scan), or
 * brackets (two bracketed parts may differ and have whitespace between them). The end, or -1.
 * Each alternative's first character decides it, and none of them can backtrack into another
 * (the `\s*` before can't give back usefully: whitespace is no delimiter).
 */
function partsEnd(text: string, p: number, parts: number): number {
  if (p >= text.length) return -1;
  const d = text.charCodeAt(p);
  if (BRACKET_OF.has(d)) {
    const e = bracketedAt(text, p);
    if (e < 0 || parts === 1) return e;
    return bracketedAt(text, skipSpace(text, e));
  }
  if (!isAlnum(d) && !isFreeDelimiter(d)) return -1;
  if (d === BACKSLASH) {
    // a backslash: the loops run to the end and give back (see lastBackslashBoundary)
    const b = lastBackslashBoundary(text, p + 1, text.length - 1);
    if (b < 0 || parts === 1) return b < 0 ? -1 : b + 1;
    // the first part's end: the last boundary with a backslash after it for the second part's
    const last = text.lastIndexOf("\\");
    const first = b < last ? b : lastBackslashBoundary(text, p + 1, last - 1);
    if (first < 0) return -1;
    return lastBackslashBoundary(text, first + 1, text.length - 1) + 1;
  }
  let e = delimitedEnd(text, p + 1, d);
  for (let i = 1; i < parts && e >= 0; i++) e = delimitedEnd(text, e, d);
  return e;
}

/**
 * A quote-like operator: `\b(?:names)(?![a-zA-Z0-9])\s*` then its parts and modifiers
 * (`[flags]*`). `lookbehind`: `regex[1]`'s `(^|[^-])`.
 */
function quoteLike(
  op: { names: readonly string[]; parts: number; flags: string },
  name: string,
  lookbehind: boolean,
): Matcher {
  const isFlag = charSet(op.flags);
  // the names that can start a match: none of them has another as a prefix
  const needles = op.names.filter((n) => !op.names.some((m) => m !== n && n.startsWith(m)));
  /** The match with a name at `q` (`\b` before it), names tried in order, or null. */
  const atName = (text: string, q: number): Match | null => {
    if (q > 0 && isWord(text.charCodeAt(q - 1))) return null;
    for (const n of op.names) {
      if (!text.startsWith(n, q) || isAlnum(at(text, q + n.length))) continue;
      let e = partsEnd(text, skipSpace(text, q + n.length), op.parts);
      if (e < 0) continue;
      while (e < text.length && isFlag(text.charCodeAt(e))) e++;
      return { index: q, length: e - q };
    }
    return null;
  };
  return (text, from) => {
    if (!lookbehind) return firstMatch(text, name, from, needles, (q) => atName(text, q));
    // `(^|[^-])`: at the text's start, or after a character other than `-` at `from` or later
    if (from === 0) {
      const m = atName(text, 0);
      if (m) return m;
    }
    return firstMatch(text, name, from + 1, needles, (q) =>
      text.charCodeAt(q - 1) === 0x2d ? null : atName(text, q),
    );
  };
}

// ----------------------------------------------------------------------------------- strings

/** `string[1]`: `("|`)(?:(?!\1)[^\\]|\\[\s\S])*\1` (greedy). */
const quotedString: Matcher = (text, from) =>
  firstMatch(text, "perl-quoted", from, ['"', "`"], (q) => {
    const e = delimitedEnd(text, q + 1, text.charCodeAt(q));
    return e < 0 ? null : { index: q, length: e - q };
  });

/**
 * `'(?:[^'\\\r\n]|\\.)*'` from `k` (after the quote): the end, or -1. CR and LF end it as a
 * failure, a backslash takes any character but a line terminator (`.`); U+2028 and U+2029 are
 * fine on their own.
 */
function singleQuotedEnd(text: string, k: number): number {
  return memoized(memo(text, "perl-single"), k, (j) => {
    if (j >= text.length) return { done: -1 };
    const c = text.charCodeAt(j);
    if (c === 0x27) return { done: j + 1 };
    if (c === BACKSLASH)
      return j + 1 < text.length && !isLineTerminator(text.charCodeAt(j + 1))
        ? j + 2
        : { done: -1 };
    return c === CR || c === LF ? { done: -1 } : j + 1;
  });
}

/** `string[2]`: `'(?:[^'\\\r\n]|\\.)*'` (greedy). */
const singleQuoted: Matcher = (text, from) =>
  firstMatch(text, "perl-single-first", from, ["'"], (q) => {
    const e = singleQuotedEnd(text, q + 1);
    return e < 0 ? null : { index: q, length: e - q };
  });

// ---------------------------------------------------------------------------------- `/…/` regex

/**
 * `(?:[^\/\\\r\n]|\\.)*\/` from `k`: the position of the closing slash, or -1. Memoized.
 */
function slashBodyEnd(text: string, k: number): number {
  return memoized(memo(text, "perl-slash"), k, (j) => {
    if (j >= text.length) return { done: -1 };
    const c = text.charCodeAt(j);
    if (c === 0x2f) return { done: j };
    if (c === BACKSLASH)
      return j + 1 < text.length && !isLineTerminator(text.charCodeAt(j + 1))
        ? j + 2
        : { done: -1 };
    return c === CR || c === LF ? { done: -1 } : j + 1;
  });
}

const isSlashFlag = charSet(QUOTE_LIKE.match.flags);
const isSlashFollower = charSet(",.;})&|-+*~<>!?^");

/**
 * `(?=\s*(?:$|[\r\n,.;})&|\-+*~<>!?^]|(?:and|…|xor)\b))` at `i`. `\s*` takes the whitespace and
 * gives it back: a CR or LF in it is enough; `$` is the text's end (no `m`).
 */
function slashFollows(text: string, i: number): boolean {
  let j = i;
  for (; j < text.length; j++) {
    const c = text.charCodeAt(j);
    if (!isSpace(c)) break;
    if (c === CR || c === LF) return true;
  }
  if (j >= text.length) return true;
  if (isSlashFollower(text.charCodeAt(j))) return true;
  for (const w of SLASH_REGEX_FOLLOWERS)
    if (text.startsWith(w, j) && isBoundary(text, j + w.length)) return true;
  return false;
}

/**
 * `regex[2]`: `\/(?:[^\/\\\r\n]|\\.)*\/[msixpodualngc]*(?=…)` (greedy). The modifiers give back
 * letters one at a time until the lookahead holds (`/a/or` is `/a/`, followed by `or`).
 */
const slashRegex: Matcher = (text, from) =>
  firstMatch(text, "perl-slash-first", from, ["/"], (q) => {
    const close = slashBodyEnd(text, q + 1);
    if (close < 0) return null;
    let e = close + 1;
    while (e < text.length && isSlashFlag(text.charCodeAt(e))) e++;
    for (; e > close; e--) if (slashFollows(text, e)) return { index: q, length: e - q };
    return null;
  });

// --------------------------------------------------------------------------------- variables

const isSigil = charSet("&*$@%");
const isUpper = (c: number) => c >= 0x41 && c <= 0x5a;

/** A pattern that starts with a sigil `[&*$@%]`: `end(s)` gives the end at the sigil `s`, or -1. */
function sigiled(end: (text: string, s: number) => number, sigil = isSigil): Matcher {
  return (text, from) => {
    for (let s = from; s < text.length; s++) {
      if (!sigil(text.charCodeAt(s))) continue;
      const e = end(text, s);
      if (e >= 0) return { index: s, length: e - s };
    }
    return null;
  };
}

/**
 * A variable pattern found by a character after its sigil (`after`, looked up: these are rare,
 * and a scan of every fragment for sigils costs a pass each): `end(s)` at the sigil `s` before
 * it (the one `sigilBefore(q)` gives for the occurrence `q`, or -1), at `from` or later. The
 * sigils come in the occurrences' order.
 */
function sigiledAt(
  after: string,
  sigilBefore: (text: string, q: number) => number,
  end: (text: string, s: number) => number,
): Matcher {
  return (text, from) => {
    for (
      let q = nextOccurrence(text, after, from);
      q >= 0;
      q = nextOccurrence(text, after, q + 1)
    ) {
      const s = sigilBefore(text, q);
      if (s < from) continue;
      const e = end(text, s);
      if (e >= 0) return { index: s, length: e - s };
    }
    return null;
  };
}

/** The sigil right before `q`, or -1. */
const sigilJustBefore = (text: string, q: number) => (isSigil(at(text, q - 1)) ? q - 1 : -1);

/** `variable[0]`: `[&*$@%]\{\^[A-Z]+\}` (by its `{^`) */
const caretBraced = sigiledAt("{^", sigilJustBefore, (text, s) => {
  let j = s + 3;
  while (isUpper(at(text, j))) j++;
  return j > s + 3 && at(text, j) === 0x7d ? j + 1 : -1;
});

/** `variable[1]`: `[&*$@%]\^[A-Z_]` (by its `^`) */
const caret = sigiledAt("^", sigilJustBefore, (text, s) => {
  const c = at(text, s + 2);
  return isUpper(c) || c === 0x5f ? s + 3 : -1;
});

/** `variable[2]`: `[&*$@%]#?(?=\{)` (by its `{`: the sigil before it, or before a `#` before it) */
const beforeBrace = sigiledAt(
  "{",
  (text, q) => {
    if (isSigil(at(text, q - 1))) return q - 1;
    return at(text, q - 1) === 0x23 && isSigil(at(text, q - 2)) ? q - 2 : -1;
  },
  (text, s) => (at(text, s + 1) === 0x23 ? s + 2 : s + 1),
);

/**
 * `(?:(?:::)*'?(?!\d)[\w$]+(?![\w$]))+(?:::)*` at `k`: the end, or -1. Each part takes all its
 * `::`, an optional `'`, then a whole `[\w$]` run not starting with a digit; giving back never
 * helps (a `:` or `'` left next starts no run, a shorter run is followed by `[\w$]`).
 */
function nameEnd(text: string, k: number): number {
  let parts = 0;
  for (;;) {
    let m = k;
    while (at(text, m) === 0x3a && at(text, m + 1) === 0x3a) m += 2;
    if (at(text, m) === 0x27) m++;
    const c = at(text, m);
    if (c < 0 || isDigit(c) || !isWordOrDollar(c)) break;
    while (isWordOrDollar(at(text, m))) m++;
    k = m;
    parts++;
  }
  if (!parts) return -1;
  while (at(text, k) === 0x3a && at(text, k + 1) === 0x3a) k += 2;
  return k;
}

/** `variable[3]`: `[&*$@%]#?` and a name (`#` taken first, then without it). */
const named = sigiled((text, s) => {
  if (at(text, s + 1) === 0x23) {
    const e = nameEnd(text, s + 2);
    if (e >= 0) return e;
  }
  return nameEnd(text, s + 1);
});

/** `variable[4]`: `[&*$@%]\d+` */
const numbered = sigiled((text, s) => {
  let j = s + 1;
  while (isDigit(at(text, j))) j++;
  return j > s + 1 ? j : -1;
});

const isPunctuationChar = charSet("!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~");

/** `variable[5]`: `(?!%=)[$@%][!"#$%&'()*+,\-.\/:;<=>?@[\\\]^_`{|}~]` */
const special = sigiled((text, s) => {
  const c = at(text, s + 1);
  if (text.charCodeAt(s) === 0x25 && c === 0x3d) return -1;
  return isPunctuationChar(c) ? s + 2 : -1;
}, charSet("$@%"));

// ------------------------------------------------------------------------------ filehandle

/**
 * The first `>` or whitespace at `k` or later in `text`: its position, or the end. Where it is
 * doesn't depend on where the scan started; `filehandle` isn't greedy, so each match leaves a new
 * fragment: memoized on the text the fragment is part of (`located`), the result mapped back (a
 * stop past the fragment's end is its end).
 */
function filehandleStop(text: string, k: number): number {
  const [root, offset] = located(text);
  const stop = memoized(memo(root, "perl-filehandle"), k + offset, (j) => {
    if (j >= root.length) return { done: j };
    const c = root.charCodeAt(j);
    return c === 0x3e || isSpace(c) ? { done: j } : j + 1;
  });
  return Math.min(stop - offset, text.length);
}

/**
 * `<(?![<=])\S*?>|\b_\b`. A `<` takes non-space characters up to the first `>`; a space or the
 * end first fails it, and every `<` before that space with it (the matcher jumps there).
 */
const filehandle: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x3c) {
      const n = at(text, s + 1);
      if (n === 0x3c || n === 0x3d) continue;
      const j = filehandleStop(text, s + 1);
      if (j < text.length && text.charCodeAt(j) === 0x3e) return { index: s, length: j + 1 - s };
      // no `>` before the space: every `<` up to it fails the same way (`<<` and `<=` fail
      // anyway), but a `_` in between can match
      for (let k = s + 1; k < j; k++) {
        if (text.charCodeAt(k) === 0x5f && !isWord(at(text, k - 1)) && !isWord(at(text, k + 1)))
          return { index: k, length: 1 };
      }
      s = j - 1;
      continue;
    }
    if (c === 0x5f && !isWord(at(text, s - 1)) && !isWord(at(text, s + 1)))
      return { index: s, length: 1 };
  }
  return null;
};

// -------------------------------------------------------------------------------- v-string

/** `(?:\.\d+)*` from `k`: the end, and how many there were. */
function dottedEnd(text: string, k: number): [end: number, count: number] {
  let count = 0;
  while (at(text, k) === 0x2e && isDigit(at(text, k + 1))) {
    k += 2;
    while (isDigit(at(text, k))) k++;
    count++;
  }
  return [k, count];
}

/**
 * `v\d+(?:\.\d+)*|\d+(?:\.\d+){2,}` (no `\b`). Each `\d+` is taken whole (a shorter one leaves a
 * digit next, where a `.` is needed): a digit run that fails fails from each of its digits.
 */
const vString: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x76 && isDigit(at(text, s + 1))) {
      let j = s + 2;
      while (isDigit(at(text, j))) j++;
      return { index: s, length: dottedEnd(text, j)[0] - s };
    }
    if (isDigit(c)) {
      let j = s + 1;
      while (isDigit(at(text, j))) j++;
      const [e, count] = dottedEnd(text, j);
      if (count >= 2) return { index: s, length: e - s };
      s = j - 1;
    }
  }
  return null;
};

// -------------------------------------------------------------------------------- function

/** `function`: `(\bsub[ \t]+)\w+` (lookbehind). */
const fn: Matcher = (text, from) => {
  for (let s = text.indexOf("sub", from); s >= 0; s = text.indexOf("sub", s + 1)) {
    if (s > 0 && isWord(text.charCodeAt(s - 1))) continue;
    let j = s + 3;
    while (at(text, j) === 0x20 || at(text, j) === 0x09) j++;
    if (j === s + 3) continue;
    let e = j;
    while (isWord(at(text, e))) e++;
    if (e > j) return { index: j, length: e - j };
  }
  return null;
};

// --------------------------------------------------------------------------------- number

const isHex = (c: number) => isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
const isBinary = (c: number) => c === 0x30 || c === 0x31;

/** `D(?:_?D)*` at `k` for the digit class `isD`: the end, or -1. */
function digitsEnd(text: string, k: number, isD: (c: number) => boolean): number {
  if (!isD(at(text, k))) return -1;
  k++;
  for (;;) {
    if (isD(at(text, k))) k++;
    else if (at(text, k) === 0x5f && isD(at(text, k + 1))) k += 2;
    else return k;
  }
}

/**
 * `(?:[Ee][+-]?\d+)?\b` at `k` (after the mantissa): the end, or -1. Taken, the exponent's digits
 * are whole (a shorter run has no `\b`); not taken, an `E` follows a digit (no `\b`).
 */
function exponentEnd(text: string, k: number): number {
  const c = at(text, k);
  if (c === 0x45 || c === 0x65) {
    let j = k + 1;
    if (at(text, j) === 0x2b || at(text, j) === 0x2d) j++;
    if (!isDigit(at(text, j))) return -1;
    while (isDigit(at(text, j))) j++;
    return isBoundary(text, j) ? j : -1;
  }
  return isBoundary(text, k) ? k : -1;
}

/**
 * `\b(?:0x…|0b…|(?:(?:\d(?:_?\d)*)?\.)?\d(?:_?\d)*(?:[Ee][+-]?\d+)?)\b` at `s` (a `\b`): the end,
 * or -1. Hex and binary need a `\b` after their whole digits. A decimal tries `digits.digits`
 * first, then plain digits (`1.e5` is `1`); a `.` start needs a word character before it.
 */
function numberEnd(text: string, s: number): number {
  const c = text.charCodeAt(s);
  if (c === 0x30) {
    const n = at(text, s + 1);
    if (n === 0x78 || n === 0x62) {
      const e = digitsEnd(text, s + 2, n === 0x78 ? isHex : isBinary);
      if (e >= 0 && isBoundary(text, e)) return e;
    }
  }
  if (c === 0x2e) {
    const e = digitsEnd(text, s + 1, isDigit);
    return e < 0 ? -1 : exponentEnd(text, e);
  }
  const d1 = digitsEnd(text, s, isDigit);
  if (at(text, d1) === 0x2e) {
    const d2 = digitsEnd(text, d1 + 1, isDigit);
    if (d2 >= 0) {
      const e = exponentEnd(text, d2);
      if (e >= 0) return e;
    }
  }
  return exponentEnd(text, d1);
}

const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    const before = isWord(at(text, s - 1));
    if (isDigit(c) ? before : c !== 0x2e || !before) continue;
    const e = numberEnd(text, s);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

// ------------------------------------------------------------------------------- operator

const isFileTest = charSet(FILE_TESTS);
const WORD_OPERATORS_BY_FIRST = new Map<number, string[]>();
for (const w of WORD_OPERATORS) {
  const c = w.charCodeAt(0);
  WORD_OPERATORS_BY_FIRST.set(c, [...(WORD_OPERATORS_BY_FIRST.get(c) ?? []), w]);
}

/** The operator's alternatives at `s`, in order: the length, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  switch (c) {
    case 0x2d: // -
      if (isFileTest(n) && isBoundary(text, s + 2)) return 2;
      return n === 0x2d || n === 0x3d || n === 0x3e ? 2 : 1;
    case 0x2b: // +
      return n === 0x2b || n === 0x3d ? 2 : 1;
    case 0x2a: // *
    case 0x2f: // /
    case 0x7c: // |
    case 0x26: {
      // `\*\*?=?`, `\/\/?=?`, `\|\|?=?`, `&&?=?`
      let j = s + 1;
      if (n === c) j++;
      if (at(text, j) === 0x3d) j++;
      return j - s;
    }
    case 0x3d: // =
      return n === 0x3d || n === 0x7e || n === 0x3e ? 2 : 1;
    case 0x7e: // ~
      return n === 0x7e || n === 0x3d ? 2 : 1;
    case 0x3c: // <
      if (n === 0x3d) return at(text, s + 2) === 0x3e ? 3 : 2;
      if (n === 0x3c) return at(text, s + 2) === 0x3d ? 3 : 2;
      return 1;
    case 0x3e: {
      // >
      let j = s + 1;
      if (n === 0x3e) j++;
      if (at(text, j) === 0x3d) j++;
      return j - s;
    }
    case 0x21: // !
      return n === 0x7e || n === 0x3d ? 2 : 1;
    case 0x25: // %
    case 0x5e: // ^
      return n === 0x3d ? 2 : 1;
    case 0x2e: // .
      if (n === 0x3d) return 2;
      if (n === 0x2e) return at(text, s + 2) === 0x2e ? 3 : 2;
      return 1;
    case 0x5c: // \
    case 0x3f: // ?
      return 1;
  }
  if (isWord(at(text, s - 1))) return 0;
  if (c === 0x78) {
    // `\bx(?:=|\b)`
    if (n === 0x3d) return 2;
    if (!isWord(n)) return 1;
  }
  const candidates = WORD_OPERATORS_BY_FIRST.get(c);
  if (candidates) {
    for (const w of candidates)
      if (text.startsWith(w, s) && isBoundary(text, s + w.length)) return w.length;
  }
  return 0;
}

const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const length = operatorLength(text, s);
    if (length) return { index: s, length };
    // inside a word: no `\b` before the next characters
    if (isWord(text.charCodeAt(s)))
      while (s + 1 < text.length && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

// -------------------------------------------------------------------------------- grammar

export const perl: Grammar = {
  comment: [
    { match: pod, greedy: true },
    { match: lineComment, greedy: true },
  ],
  string: [
    { match: quoteLike(QUOTE_LIKE.string, "perl-q-first", false), greedy: true },
    { match: quotedString, greedy: true },
    { match: singleQuoted, greedy: true },
  ],
  regex: [
    { match: quoteLike(QUOTE_LIKE.match, "perl-m-first", false), greedy: true },
    { match: quoteLike(QUOTE_LIKE.substitution, "perl-s-first", true), greedy: true },
    { match: slashRegex, greedy: true },
  ],
  variable: [
    { match: caretBraced },
    { match: caret },
    { match: beforeBrace },
    { match: named },
    { match: numbered },
    { match: special },
  ],
  filehandle: { match: filehandle, alias: "symbol" },
  "v-string": { match: vString, alias: "string" },
  function: { match: fn },
  keyword: { match: words(KEYWORDS) },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("{}[];(),:") },
};

export const definition: LanguageDefinition = { prism: "perl", grammar: perl };
