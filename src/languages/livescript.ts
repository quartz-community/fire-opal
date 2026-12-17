// LiveScript as Obsidian has it: prism-livescript.js (no other component changes it, no hook).
// Token types in Obsidian's order. Greedy: `interpolated-string`, `string[0]`, `string[1]` and
// both `regex` patterns. An interpolated string's `interpolation` (`#{…}`) holds LiveScript again
// (`rest`), and a `//…//` regex has `#` comments inside.
import { at, isDigit, isLineStart, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { oneOf } from "../core/match";
import {
  INDEX_MIN_LENGTH,
  indexOf,
  located,
  memo,
  memoized,
  nextBlockClose,
  nextLineEnd,
  nextOccurrence,
  type TextIndex,
} from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const DQUOTE = 0x22; // "
const QUOTE = 0x27; // '
const BACKSLASH = 0x5c;
const SLASH = 0x2f;
const OPEN_BRACKET = 0x5b; // [
const CLOSE_BRACE = 0x7d; // }
const AMP = 0x26;
const DOT = 0x2e;
const MINUS = 0x2d;
const LF = 0x0a;
const CR = 0x0d;

const isLower = (c: number) => c >= 0x61 && c <= 0x7a;
/** `[a-z]` with the `i` flag (no `u`: ASCII letters only). */
const isLetter = (c: number) => isLower(c) || (c >= 0x41 && c <= 0x5a);

// ------------------------------------------------------------------------------- candidates

/**
 * The first occurrence of `needle` at or after `p` where `ok` holds, or -1. Which one that is
 * doesn't depend on where the search started, so the search is memoized: one that passes many
 * candidates (every `/*` after a `\`, every unclosed quote) is repeated after each match and by
 * Prism's rematches, and costs a lookup then. One name per `needle` and `ok`.
 */
function firstAccepted(
  text: string,
  p: number,
  needle: string,
  name: string,
  ok: (text: string, q: number) => boolean,
): number {
  // the next NEAR characters directly: in a rematch cascade (a call per fragment, hundreds of
  // thousands of them) the candidate is usually close, and a lookup costs more than looking
  const first = needle.charCodeAt(0);
  const end = Math.min(text.length, p + NEAR);
  for (let q = p; q < end; q++)
    if (text.charCodeAt(q) === first && text.startsWith(needle, q) && ok(text, q)) return q;
  if (end >= text.length) return -1;
  return memoized(memo(text, name), end, (k) => {
    const q = nextOccurrence(text, needle, k);
    if (q < 0) return { done: -1 };
    return ok(text, q) ? { done: q } : q + 1;
  });
}

/** Characters searched directly before a search looks up (see {@link firstAccepted}). */
const NEAR = 32;

const SHORT: [root: string, offset: number] = ["", 0];

/** Accepted candidates of a text, by name: built once per text (see {@link firstAcceptedIn}). */
const acceptedTables = new WeakMap<TextIndex, Map<string, Int32Array>>();

/**
 * {@link firstAccepted} for a pattern that isn't greedy, whose fragments keep changing: a lookup
 * in the accepted candidates of the text the fragment is part of (`located`, built once), mapped
 * back. A candidate whose `length` characters don't fit in the fragment is none (and no later
 * one fits). `ok` must only read the candidate's characters and the one before it, and `p` must
 * be 1 or more where `ok` reads the one before, so that it reads characters of the fragment. A
 * search that isn't bounded by the fragment (a memoized one) costs its steps past the fragment's
 * end on every short fragment.
 */
function firstAcceptedIn(
  text: string,
  p: number,
  needle: string,
  name: string,
  ok: (text: string, q: number) => boolean,
  length: number,
): number {
  // a short fragment directly (looking up costs more there: rematch cascades make hundreds of
  // thousands of them); its end bounds the scan
  const [root, offset] = text.length < INDEX_MIN_LENGTH ? SHORT : located(text);
  const index = root.length >= INDEX_MIN_LENGTH ? indexOf(root) : undefined;
  if (!index) {
    for (let q = text.indexOf(needle, p); q >= 0; q = text.indexOf(needle, q + 1))
      if (q + length <= text.length && ok(text, q)) return q;
    return -1;
  }
  let tables = acceptedTables.get(index);
  if (!tables) acceptedTables.set(index, (tables = new Map()));
  let table = tables.get(name);
  if (!table) {
    const found: number[] = [];
    for (let q = nextOccurrence(root, needle, 0); q >= 0; q = nextOccurrence(root, needle, q + 1))
      if (ok(root, q)) found.push(q);
    table = Int32Array.from(found);
    tables.set(name, table);
  }
  // the first at or after p + offset
  let lo = 0;
  let hi = table.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (table[mid]! < p + offset) lo = mid + 1;
    else hi = mid;
  }
  if (lo === table.length) return -1;
  const q = table[lo]! - offset;
  return q + length > text.length ? -1 : q;
}

/** Whether the character before `q` isn't `\`. */
const notAfterBackslash = (text: string, q: number) => text.charCodeAt(q - 1) !== BACKSLASH;

// -------------------------------------------------------------------------------------- comment

/**
 * `(^|[^\\])\/\*[\s\S]*?\*\/` (lookbehind, no `m`): a `/*` at the start, or after a character
 * that isn't `\` (at `from` or later), closed by the first `*\/` after it. An unclosed one is no
 * match, nor is any later one.
 */
const blockComment: Matcher = (text, from) => {
  const q =
    from === 0 && text.startsWith("/*")
      ? 0
      : firstAcceptedIn(text, from + 1, "/*", "livescript-block-comment", notAfterBackslash, 2);
  if (q < 0) return null;
  const close = nextBlockClose(text, q + 2);
  return close < 0 ? null : { index: q, length: close + 2 - q };
};

/** `(^|[^\\])#.*` (lookbehind, no `m`): a `#` at the start, or after a character that isn't `\`. */
const hashComment: Matcher = (text, from) => {
  const q =
    from === 0 && text.startsWith("#")
      ? 0
      : firstAcceptedIn(text, from + 1, "#", "livescript-hash-comment", notAfterBackslash, 1);
  return q < 0 ? null : { index: q, length: nextLineEnd(text, q + 1) - q };
};

// --------------------------------------------------------------------------- quoted strings

/**
 * The first `"` from `p` that the body `(?:\\[\s\S]|(?!")[^\\])*` can't take (a `\` takes the
 * character after it), or -1 (the end, or a `\` at the very end). The scan from a position
 * doesn't depend on where it started: memoized, one name per kind of scan.
 */
function quoteClose(text: string, p: number, q: number, name: string): number {
  const n = text.length;
  // a short body directly (most of them): no memo to make
  const end = Math.min(n, p + NEAR);
  let j = p;
  while (j < end) {
    const c = text.charCodeAt(j);
    if (c === q) return j;
    if (c === BACKSLASH) {
      if (j + 1 >= n) return -1;
      j += 2;
    } else j++;
  }
  if (j >= n) return -1;
  return memoized(memo(text, name), j, (k) => {
    if (k >= n) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === q) return { done: k };
    if (c === BACKSLASH) return k + 1 >= n ? { done: -1 } : k + 2;
    for (k++; k < n; k++) {
      const d = text.charCodeAt(k);
      if (d === q || d === BACKSLASH) break;
    }
    return k;
  });
}

/** Whether `text` has the quote `q` three times at `k`. */
function tripleAt(text: string, k: number, q: number): boolean {
  return at(text, k) === q && at(text, k + 1) === q && at(text, k + 2) === q;
}

/**
 * The first triple quote from `p` that `(?:\\[\s\S]|(?!QQQ)[^\\])*` can't take, or -1. A single or
 * double quote is taken like any other character. Memoized.
 */
function tripleClose(text: string, p: number, q: number, name: string): number {
  const n = text.length;
  return memoized(memo(text, name), p, (k) => {
    if (k >= n) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === q) return tripleAt(text, k, q) ? { done: k } : k + 1;
    if (c === BACKSLASH) return k + 1 >= n ? { done: -1 } : k + 2;
    for (k++; k < n; k++) {
      const d = text.charCodeAt(k);
      if (d === q || d === BACKSLASH) break;
    }
    return k;
  });
}

/**
 * `interpolated-string` (greedy): `(^|[^"])("""|")(?:\\[\s\S]|(?!\2)[^\\])*\2(?!")`. The body
 * can't take its own delimiter (unescaped), so it ends at the first one, and no shorter body ends
 * at one: the match is that close, if no `"` follows it. `"""` is tried first, then `"` (which
 * fails at a `"""`: the body would end at its second quote, followed by the third). The opening
 * quote can't follow a `"`.
 */
function interpolatedEnd(text: string, q: number): number {
  if (tripleAt(text, q, DQUOTE)) {
    const k = tripleClose(text, q + 3, DQUOTE, "livescript-triple-double");
    if (k >= 0 && at(text, k + 3) !== DQUOTE) return k + 3;
  }
  const k = quoteClose(text, q + 1, DQUOTE, "livescript-double");
  return k >= 0 && at(text, k + 1) !== DQUOTE ? k + 1 : -1;
}

/** An opening `"` at `q` (not the first character) that starts a match. */
const opensInterpolated = (t: string, q: number) =>
  t.charCodeAt(q - 1) !== DQUOTE && interpolatedEnd(t, q) >= 0;

const interpolatedString: Matcher = (text, from) => {
  if (from === 0 && text.charCodeAt(0) === DQUOTE) {
    const e = interpolatedEnd(text, 0);
    if (e >= 0) return { index: 0, length: e };
  }
  const q = firstAccepted(text, from + 1, '"', "livescript-interpolated-start", opensInterpolated);
  return q < 0 ? null : { index: q, length: interpolatedEnd(text, q) - q };
};

/**
 * The lookbehind `(^|[^\\])` with `m` before a core at `q`: a character that isn't `\` (at `from`
 * or later), or a line start at `from`.
 */
function notEscaped(text: string, q: number, from: number): boolean {
  if (q - 1 >= from) return text.charCodeAt(q - 1) !== BACKSLASH;
  return q === from && isLineStart(text, q);
}

/** `variable` (inside): `(^|[^\\])#[a-z_](?:-?[a-z]|[\d_])*` (`m`, no `i`). */
const variable: Matcher = (text, from) => {
  const n = text.length;
  for (let q = nextOccurrence(text, "#", from); q >= 0; q = nextOccurrence(text, "#", q + 1)) {
    const c = at(text, q + 1);
    if (!(isLower(c) || c === 0x5f) || !notEscaped(text, q, from)) continue;
    let e = q + 2;
    while (e < n) {
      const d = text.charCodeAt(e);
      if (d === MINUS && isLower(at(text, e + 1))) e += 2;
      else if (isLower(d) || isDigit(d) || d === 0x5f) e++;
      else break;
    }
    return { index: q, length: e - q };
  }
  return null;
};

/**
 * `interpolation` (inside): `(^|[^\\])#\{[^}]+\}` (`m`): to the first `}`, with something
 * between. Without a `}` after a `#{`, none after a later one either.
 */
const interpolation: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "#{", from); q >= 0; q = nextOccurrence(text, "#{", q + 1)) {
    if (!notEscaped(text, q, from) || at(text, q + 2) === CLOSE_BRACE) continue;
    const close = nextOccurrence(text, "}", q + 2);
    if (close < 0) return null;
    return { index: q, length: close + 1 - q };
  }
  return null;
};

/** `^#\{|\}$` (no `m`) */
const interpolationPunctuation: Matcher = (text, from) => {
  if (from === 0 && text.startsWith("#{")) return { index: 0, length: 2 };
  const last = text.length - 1;
  return last >= from && text.charCodeAt(last) === CLOSE_BRACE ? { index: last, length: 1 } : null;
};

/** `[\s\S]+` */
const rest: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

/**
 * `string[0]` (greedy): `('''|')(?:\\[\s\S]|(?!\1)[^\\])*\1`: `'''` to the first unescaped `'''`,
 * else `'` to the first unescaped `'`.
 */
function singleQuotedEnd(text: string, q: number): number {
  if (tripleAt(text, q, QUOTE)) {
    const k = tripleClose(text, q + 3, QUOTE, "livescript-triple-single");
    if (k >= 0) return k + 3;
  }
  const k = quoteClose(text, q + 1, QUOTE, "livescript-single");
  return k >= 0 ? k + 1 : -1;
}

const opensSingle = (t: string, q: number) => singleQuotedEnd(t, q) >= 0;

const singleQuoted: Matcher = (text, from) => {
  const q = firstAccepted(text, from, "'", "livescript-single-start", opensSingle);
  return q < 0 ? null : { index: q, length: singleQuotedEnd(text, q) - q };
};

/** `string[1]` (greedy): `<\[[\s\S]*?\]>`: a word list, to the first `]>`. */
const wordList: Matcher = (text, from) => {
  const q = nextOccurrence(text, "<[", from);
  if (q < 0) return null;
  const close = nextOccurrence(text, "]>", q + 2);
  return close < 0 ? null : { index: q, length: close + 2 - q };
};

const WORD_STOP = new Uint8Array(128);
for (const ch of ",;])}") WORD_STOP[ch.charCodeAt(0)] = 1;

const isWordStop = (c: number) => isSpace(c) || (c < 128 && WORD_STOP[c] === 1);

/** The end of `[^\s,;\])}]*` from `k`: memoized (one step per character). */
function wordRunEnd(text: string, k: number): number {
  const n = text.length;
  return memoized(memo(text, "livescript-backslash-run"), k, (j) =>
    j >= n || isWordStop(text.charCodeAt(j)) ? { done: j } : j + 1,
  );
}

const startsWord = (t: string, q: number) => q + 1 < t.length && !isWordStop(t.charCodeAt(q + 1));

/**
 * `string[2]`: `\\[^\s,;\])}]+`: a backslash word. A `\` followed by a stop character is none:
 * found by lookup on the text the fragment is part of, as is the word's end (a cascade of
 * rematches searches the same words again).
 */
const backslashWord: Matcher = (text, from) => {
  const q = firstAcceptedIn(text, from, "\\", "livescript-backslash-start", startsWord, 2);
  if (q < 0) return null;
  // a short word in the fragment directly; a long one by its end on the whole text (memoized)
  const n = text.length;
  let e = q + 1;
  while (e < n && e < q + 64 && !isWordStop(text.charCodeAt(e))) e++;
  if (e === q + 64 && e < n) {
    const [root, offset] = located(text);
    e = Math.min(wordRunEnd(root, e + offset) - offset, n);
  }
  return { index: q, length: e - q };
};

// ---------------------------------------------------------------------------------------- regex

/**
 * `\[[^\r\n\]]*\]` at `k` (a `[`): the end, or -1 (a `\r` or `\n` first, or no `]`). U+2028 and
 * U+2029 are fine inside. By lookup: an unclosed `[` would scan to the line's end each time.
 */
function classEnd(text: string, k: number): number {
  const close = nextOccurrence(text, "]", k + 1);
  if (close < 0) return -1;
  const lf = nextOccurrence(text, "\n", k + 1);
  if (lf >= 0 && lf < close) return -1;
  const cr = nextOccurrence(text, "\r", k + 1);
  if (cr >= 0 && cr < close) return -1;
  return close + 1;
}

/** `\\.` at `k` (a `\`): the end, or -1. */
function escapeEnd(text: string, k: number): number {
  return k + 1 < text.length && !isLineTerminator(text.charCodeAt(k + 1)) ? k + 2 : -1;
}

/**
 * Where `(?:\[[^\r\n\]]*\]|\\.|(?!\/\/)[^\\\[])*` from `p` stops (`regex[0]`'s body): each
 * position has one way on at most (a `[` only the class, a `\` only the escape), so it stops at a
 * `//`, an unclosed `[`, a `\` before a line terminator or the end, or the end. No boundary it
 * passed has a `//`, so the body can't end earlier at one. Memoized.
 */
function doubleSlashBodyStop(text: string, p: number): number {
  const n = text.length;
  return memoized(memo(text, "livescript-regex-double"), p, (k) => {
    if (k >= n) return { done: n };
    const c = text.charCodeAt(k);
    if (c === OPEN_BRACKET) {
      const e = classEnd(text, k);
      return e < 0 ? { done: k } : e;
    }
    if (c === BACKSLASH) {
      const e = escapeEnd(text, k);
      return e < 0 ? { done: k } : e;
    }
    if (c === SLASH) return at(text, k + 1) === SLASH ? { done: k } : k + 1;
    for (k++; k < n; k++) {
      const d = text.charCodeAt(k);
      if (d === OPEN_BRACKET || d === BACKSLASH || d === SLASH) break;
    }
    return k;
  });
}

/**
 * Where `(?:\[[^\r\n\]]*\]|\\.|[^/\\\r\n\[])*` from `p` stops (`regex[1]`'s body): at a `/`, `\r`,
 * `\n`, an unclosed `[`, a `\` before a line terminator or the end, or the end. Memoized.
 */
function slashBodyStop(text: string, p: number): number {
  const n = text.length;
  return memoized(memo(text, "livescript-regex-single"), p, (k) => {
    if (k >= n) return { done: n };
    const c = text.charCodeAt(k);
    if (c === OPEN_BRACKET) {
      const e = classEnd(text, k);
      return e < 0 ? { done: k } : e;
    }
    if (c === BACKSLASH) {
      const e = escapeEnd(text, k);
      return e < 0 ? { done: k } : e;
    }
    if (c === SLASH || c === LF || c === CR) return { done: k };
    for (k++; k < n; k++) {
      const d = text.charCodeAt(k);
      if (d === OPEN_BRACKET || d === BACKSLASH || d === SLASH || d === LF || d === CR) break;
    }
    return k;
  });
}

/** The end of `[gimyu]{0,5}` from `k`. */
function flagsEnd(text: string, k: number): number {
  const n = Math.min(text.length, k + 5);
  while (k < n) {
    const c = text.charCodeAt(k);
    if (c === 0x67 || c === 0x69 || c === 0x6d || c === 0x79 || c === 0x75) k++;
    else break;
  }
  return k;
}

/** The end of a `regex[0]` at `q` (a `//`), or -1: a body of one unit or more, then `//`. */
function doubleSlashEnd(text: string, q: number): number {
  const s = doubleSlashBodyStop(text, q + 2);
  return s > q + 2 && at(text, s) === SLASH && at(text, s + 1) === SLASH
    ? flagsEnd(text, s + 2)
    : -1;
}

const opensDoubleSlash = (t: string, q: number) => doubleSlashEnd(t, q) >= 0;

/** `regex[0]` (greedy): `\/\/(?:…|(?!\/\/)[^\\\[])+\/\/[gimyu]{0,5}` */
const doubleSlashRegex: Matcher = (text, from) => {
  const q = firstAccepted(text, from, "//", "livescript-regex-double-start", opensDoubleSlash);
  return q < 0 ? null : { index: q, length: doubleSlashEnd(text, q) - q };
};

/** The end of a `regex[1]` at `q` (a `/`), or -1. */
function slashEnd(text: string, q: number): number {
  const s = slashBodyStop(text, q + 1);
  return s > q + 1 && at(text, s) === SLASH ? flagsEnd(text, s + 1) : -1;
}

const opensSlash = (t: string, q: number) => slashEnd(t, q) >= 0;

/** `regex[1]` (greedy): `\/(?:…|[^/\\\r\n\[])+\/[gimyu]{0,5}` */
const slashRegex: Matcher = (text, from) => {
  const q = firstAccepted(text, from, "/", "livescript-regex-single-start", opensSlash);
  return q < 0 ? null : { index: q, length: slashEnd(text, q) - q };
};

// ------------------------------------------------------------------------------- word patterns

/**
 * The lookbehinds `(^|(?!-).)` and `(^|[^-])` (`m`) before a word at `q`: a character that isn't
 * `-` at `from` or later (a line terminator is one of those for `[^-]`, and `^` holds after it
 * for `.`), or a line start at `from`.
 */
function notAfterHyphen(text: string, q: number, from: number): boolean {
  if (q - 1 >= from) return text.charCodeAt(q - 1) !== MINUS;
  return q === from && isLineStart(text, q);
}

/** `(?!-)\b` after a word that ends with a letter. */
function wordEnds(text: string, e: number): boolean {
  const c = at(text, e);
  return c !== MINUS && !isWord(c);
}

/** An alternative: the text, and whether `(?!-)\b` follows it. */
type Alternative = [word: string, checked: boolean];

/**
 * `(^|[^-])\b(?:alternatives)`: at each word start (a `\b`) after which the lookbehind holds, the
 * first alternative, in the regex's order, that is there and holds its `(?!-)\b`. Optional tails
 * (`for(?: ever)?`) are listed longest first, as the regex tries them.
 */
function wordsAfter(alternatives: Alternative[]): Matcher {
  const byFirst: Array<Alternative[] | undefined> = [];
  for (const a of alternatives) (byFirst[a[0].charCodeAt(0)] ??= []).push(a);
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      const c = text.charCodeAt(i);
      if (!isWord(c)) continue;
      const candidates = byFirst[c];
      if (
        candidates &&
        (i === 0 || !isWord(text.charCodeAt(i - 1))) &&
        notAfterHyphen(text, i, from)
      ) {
        for (const [w, checked] of candidates) {
          if (text.startsWith(w, i) && (!checked || wordEnds(text, i + w.length)))
            return { index: i, length: w.length };
        }
      }
      // no `\b` inside the word
      while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
    }
    return null;
  };
}

const checked = (list: string[]): Alternative[] => list.map((w) => [w, true]);

const keyword = wordsAfter(
  checked([
    "break",
    "case",
    "catch",
    "class",
    "const",
    "continue",
    "default",
    "do",
    "else",
    "extends",
    "fallthrough",
    "finally",
    "for ever",
    "for",
    "function",
    "if",
    "implements",
    "it",
    "let",
    "loop",
    "new",
    "null",
    "otherwise",
    "own",
    "return",
    "super",
    "switch",
    "that",
    "then",
    "this",
    "throw",
    "try",
    "unless",
    "until",
    "var",
    "void",
    "when",
    "while",
    "yield",
  ]),
);

const keywordOperator = wordsAfter([
  ["delete!", false],
  ["require!", false],
  ["typeof!", false],
  ...checked([
    "and",
    "by",
    "delete",
    "export",
    "from",
    "import all",
    "import",
    "in",
    "instanceof",
    "is not",
    "isnt",
    "is",
    "not",
    "of",
    "or",
    "til",
    "to",
    "typeof",
    "with",
    "xor",
  ]),
]);

const boolean = wordsAfter(checked(["false", "no", "off", "on", "true", "yes"]));

/**
 * `argument`: `(^|(?!\.&\.)[^&])&(?!&)\d*` (`m`): an `&` not followed by `&`, after a character
 * that is no `&` and doesn't start `.&.` (or at a line start at `from`), and its digits.
 */
const argument: Matcher = (text, from) => {
  const n = text.length;
  for (let q = nextOccurrence(text, "&", from); q >= 0; q = nextOccurrence(text, "&", q + 1)) {
    if (at(text, q + 1) === AMP) continue;
    if (q - 1 >= from) {
      const c = text.charCodeAt(q - 1);
      if (c === AMP || (c === DOT && at(text, q + 1) === DOT)) continue;
    } else if (!(q === from && isLineStart(text, q))) continue;
    let e = q + 1;
    while (e < n && isDigit(text.charCodeAt(e))) e++;
    return { index: q, length: e - q };
  }
  return null;
};

/** `[\da-z]` (`i`) */
const isAlnum = (c: number) => isDigit(c) || isLetter(c);

/**
 * `number`: `\b(?:\d+~[\da-z]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[a-z]\w*)?)` (`i`): a digit at a word
 * start; a radix number (`16~ff`) or a number with an optional fraction and suffix (always
 * matches).
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  const run = (e: number, ok: (c: number) => boolean) => {
    while (e < n && ok(text.charCodeAt(e))) e++;
    return e;
  };
  const digitOrUnderscore = (c: number) => isDigit(c) || c === 0x5f;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (isDigit(c) && (s === 0 || !isWord(text.charCodeAt(s - 1)))) {
      const d = run(s + 1, isDigit);
      if (at(text, d) === 0x7e && isAlnum(at(text, d + 1)))
        return { index: s, length: run(d + 2, isAlnum) - s };
      let e = run(s + 1, digitOrUnderscore);
      if (at(text, e) === DOT && isDigit(at(text, e + 1))) e = run(e + 2, digitOrUnderscore);
      if (isLetter(at(text, e))) e = run(e + 1, isWord);
      return { index: s, length: e - s };
    }
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

/** `identifier`: `[a-z_](?:-?[a-z]|[\d_])*` (`i`) */
const identifier: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isLetter(c) && c !== 0x5f) continue;
    let e = s + 1;
    while (e < n) {
      const d = text.charCodeAt(e);
      if (d === MINUS && isLetter(at(text, e + 1))) e += 2;
      else if (isLetter(d) || isDigit(d) || d === 0x5f) e++;
      else break;
    }
    return { index: s, length: e - s };
  }
  return null;
};

/** `operator[0]`: `( )\.(?= )`: a `.` between spaces (U+0020 only). */
const spacedDot: Matcher = (text, from) => {
  const q = text.indexOf(" . ", from);
  return q < 0 ? null : { index: q + 1, length: 1 };
};

/** `operator[1]`'s alternatives at `s`: the length, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const d = at(text, s + 1);
  const e = at(text, s + 2);
  switch (c) {
    case DOT: {
      // \.(?:[=~]|\.\.?)
      if (d === 0x3d || d === 0x7e) return 2;
      if (d === DOT) return e === DOT ? 3 : 2;
      // \.(?:[&|^]|<<|>>>?)\.
      if ((d === AMP || d === 0x7c || d === 0x5e) && e === DOT) return 3;
      if (d === 0x3c && e === 0x3c && at(text, s + 3) === DOT) return 4;
      if (d === 0x3e && e === 0x3e) {
        if (at(text, s + 3) === 0x3e && at(text, s + 4) === DOT) return 5;
        if (at(text, s + 3) === DOT) return 4;
      }
      return 0;
    }
    case 0x3a: // :(?:=|:=?)
      if (d === 0x3d) return 2;
      if (d === 0x3a) return e === 0x3d ? 3 : 2;
      return 0;
    case AMP: // &&
      return d === AMP ? 2 : 0;
    case 0x7c: // \|[|>]
      return d === 0x7c || d === 0x3e ? 2 : 0;
    case 0x3c: // <(?:<<?<?|--?!?|~~?!?|[|=?])?
      if (d === 0x3c) {
        if (e !== 0x3c) return 2;
        return at(text, s + 3) === 0x3c ? 4 : 3;
      }
      if (d === MINUS || d === 0x7e) {
        let k = s + 2;
        if (at(text, k) === d) k++;
        if (at(text, k) === 0x21) k++;
        return k - s;
      }
      return d === 0x7c || d === 0x3d || d === 0x3f ? 2 : 1;
    case 0x3e: // >[>=?]?
      return d === 0x3e || d === 0x3d || d === 0x3f ? 2 : 1;
    case MINUS: // -(?:->?|>)?
      if (d === MINUS) return e === 0x3e ? 3 : 2;
      return d === 0x3e ? 2 : 1;
    case 0x2b: // \+\+?
    case 0x40: // @@?
    case 0x25: // %%?
    case 0x2a: // \*\*?
    case 0x5e: // \^\^?
    case 0x3d: // ==?
      return d === c ? 2 : 1;
    case 0x21: // !(?:~?=|--?>|~?~>)?
      if (d === 0x7e && e === 0x3d) return 3;
      if (d === 0x3d) return 2;
      if (d === MINUS) {
        if (e === MINUS && at(text, s + 3) === 0x3e) return 4;
        if (e === 0x3e) return 3;
      }
      if (d === 0x7e) {
        if (e === 0x7e && at(text, s + 3) === 0x3e) return 4;
        if (e === 0x3e) return 3;
      }
      return 1;
    case 0x7e: // ~(?:~?>|=)?
      if (d === 0x7e && e === 0x3e) return 3;
      return d === 0x3e || d === 0x3d ? 2 : 1;
    case SLASH:
    case 0x3f: // [\/?]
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

// -------------------------------------------------------------------------------------- grammar

const interpolationInside: Grammar = {
  "interpolation-punctuation": { match: interpolationPunctuation, alias: "variable" },
};

const interpolationPattern: Pattern = { match: interpolation, inside: interpolationInside };

export const livescript: Grammar = {
  comment: [{ match: blockComment }, { match: hashComment }],
  "interpolated-string": {
    match: interpolatedString,
    greedy: true,
    inside: {
      variable: { match: variable },
      interpolation: interpolationPattern,
      string: { match: rest },
    },
  },
  string: [
    { match: singleQuoted, greedy: true },
    { match: wordList, greedy: true },
    { match: backslashWord },
  ],
  regex: [
    { match: doubleSlashRegex, greedy: true, inside: { comment: { match: hashComment } } },
    { match: slashRegex, greedy: true },
  ],
  keyword: { match: keyword },
  "keyword-operator": { match: keywordOperator, alias: "operator" },
  boolean: { match: boolean },
  argument: { match: argument, alias: "variable" },
  number: { match: number },
  identifier: { match: identifier },
  operator: [{ match: spacedDot }, { match: operator }],
  punctuation: { match: oneOf("(){}[]|.,:;`") },
};

interpolationInside.rest = livescript;

export const definition: LanguageDefinition = { prism: "livescript", grammar: livescript };
