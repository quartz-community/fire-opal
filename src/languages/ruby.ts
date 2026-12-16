// Ruby as Obsidian has it: prism-ruby.js, which extends clike (no other component changes it).
// Token types in Obsidian's order (`scripts/dump-grammar.ts ruby 3`): `comment`, the greedy
// literals (`string-literal`: percent strings, quoted strings, two heredocs; `command-literal`:
// `%x` and backticks), `class-name`, `regex-literal` (`%r` and `/…/`), `variable`, `symbol`,
// `method-definition`, `keyword`, clike's `boolean`, `builtin`, `constant`, clike's `number`,
// `double-colon`, `operator` and `punctuation`. clike's `string` and `function` are deleted.
// Interpolations (`#{…}`) hold Ruby again.
import { at, isLineStart, isLineTerminator, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { literal, oneOf, words } from "../core/match";
import { INDEX_MIN_LENGTH, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import { clikeMatchers } from "./clike";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const QUOTE = 0x22;
const APOSTROPHE = 0x27;
const HASH = 0x23;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const COLON = 0x3a;
const CR = 0x0d;
const LF = 0x0a;

/** `[a-zA-Z_]` (also `[a-z_]` with the `i` flag: ASCII only without `u`). */
function isNameStart(c: number): boolean {
  return (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;
}

/** `[A-Z]` */
function isUpper(c: number): boolean {
  return c >= 0x41 && c <= 0x5a;
}

/** `[?!]` */
function isQuestionOrBang(c: number): boolean {
  return c === 0x3f || c === 0x21;
}

/** The end of the `\w*` that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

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
 * A greedy pattern's search: the first of `needles` at `start` or later where `end` (the match's
 * end there, or -1) gives a match. Prism searches again after every match and in every rematch,
 * and each search passes the same failed starts: where the first match from a position is doesn't
 * depend on where the search started, so it is memoized (`name`).
 */
function firstMatch(
  text: string,
  name: string,
  start: number,
  needles: readonly string[],
  end: (q: number) => number,
): Match | null {
  let found = -1;
  const q = memoized(memo(text, name), start, (k) => {
    const q =
      needles.length === 1 ? nextOccurrence(text, needles[0]!, k) : nextOf(text, needles, k);
    if (q < 0) return { done: -1 };
    found = end(q);
    return found >= 0 ? { done: q } : q + 1;
  });
  if (q < 0) return null;
  // a memoized start: its end again (by memoized scans)
  if (found < 0) found = end(q);
  return { index: q, length: found - q };
}

/** `[\s\S]+` */
const rest: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

// ------------------------------------------------------------------------------------- comments

/**
 * The first `^=end` (`m` flag: at a line start) at `k` or later: its position, or -1. Where it is
 * doesn't depend on where the search started: memoized.
 */
function endLine(text: string, k: number): number {
  return memoized(memo(text, "ruby-end"), k, (p) => {
    const q = nextOccurrence(text, "=end", p);
    if (q < 0) return { done: -1 };
    return isLineStart(text, q) ? { done: q } : q + 1;
  });
}

/**
 * `comment`: `#.*|^=begin\s[\s\S]*?^=end` (`m` flag, greedy). A `#` to the end of its line, or
 * `=begin` at a line start, one whitespace character, and everything up to the first `=end` at a
 * line start after it (the whitespace may be the line break that puts that `=end` at one). An
 * unclosed `=begin` is no comment.
 */
const comment: Matcher = (text, from) => {
  const hash = nextOccurrence(text, "#", from);
  // a `=begin` before the `#` that is a comment comes first
  for (
    let b = nextOccurrence(text, "=begin", from);
    b >= 0;
    b = nextOccurrence(text, "=begin", b + 1)
  ) {
    if (hash >= 0 && b > hash) break;
    if (!isLineStart(text, b) || !isSpace(at(text, b + 6))) continue;
    const e = endLine(text, b + 7);
    if (e >= 0) return { index: b, length: e + 4 - b };
  }
  if (hash < 0) return null;
  return { index: hash, length: nextLineEnd(text, hash + 1) - hash };
};

// ----------------------------------------------------------------------------- percent literals

/**
 * `\((?:[^()\\]|\\[\s\S]|\((?:[^()\\]|\\[\s\S])*\))*\)` (and the same with `{}`, `[]`, `<>`) at
 * `k` (the opening bracket): the end, or -1. One level of nesting; a bracket that would nest
 * deeper, a backslash at the end and the end of the text fail it (giving back units never puts
 * a closing bracket next). The scan's state is its position and depth (`2 * position + depth`),
 * and where it ends from a state doesn't depend on where it started: memoized.
 */
function bracketedEnd(text: string, k: number, open: number, close: number): number {
  return memoized(memo(text, `ruby-percent-${String.fromCharCode(open)}`), (k + 1) * 2, (key) => {
    const j = key >> 1;
    const depth = key & 1;
    if (j >= text.length) return { done: -1 };
    const c = text.charCodeAt(j);
    if (c === BACKSLASH) return j + 1 < text.length ? key + 4 : { done: -1 };
    if (c === open) return depth ? { done: -1 } : (j + 1) * 2 + 1;
    if (c === close) return depth ? (j + 1) * 2 : { done: j + 1 };
    return key + 2;
  });
}

/**
 * `([^a-zA-Z0-9\s{(\[<=])(?:(?!\1)[^\\]|\\[\s\S])*\1` at `k` (the delimiter, not a backslash):
 * the end, or -1. A backslash takes the next character; the first other delimiter closes it.
 * Memoized per delimiter.
 */
function delimitedEnd(text: string, k: number, d: number): number {
  return memoized(memo(text, `ruby-percent-${String.fromCharCode(d)}`), k + 1, (j) => {
    if (j >= text.length) return { done: -1 };
    const c = text.charCodeAt(j);
    if (c === BACKSLASH) return j + 1 < text.length ? j + 2 : { done: -1 };
    return c === d ? { done: j + 1 } : j + 1;
  });
}

/**
 * The same with a backslash as the delimiter: `(?!\\)[^\\]` takes anything but a backslash, and
 * `\\[\s\S]` a backslash and the character after it. The loop runs to the end of the text (or
 * to a backslash that ends it, which closes the literal there), then gives back units until a
 * backslash is next: the last unit that is a backslash pair. Pairs follow each other through a
 * run of backslashes from its start, so the last run decides.
 */
function backslashDelimitedEnd(text: string, k: number): number {
  const last = text.lastIndexOf("\\");
  if (last <= k) return -1;
  let run = last;
  while (run > k + 1 && text.charCodeAt(run - 1) === BACKSLASH) run--;
  const length = last - run + 1;
  if (length % 2 === 0) return last; // the pair `\\` at last - 1
  // an odd run: its last backslash pairs with the character after it, or ends the text
  return last === text.length - 1 ? text.length : last + 1;
}

/** Whether `c` can be the delimiter of `([^a-zA-Z0-9\s{(\[<=])…\1`. */
function isFreeDelimiter(c: number): boolean {
  if (c < 0 || isSpace(c) || c === 0x3d) return false;
  if ((c >= 0x30 && c <= 0x39) || isNameStart(c)) return c === 0x5f;
  return c !== 0x7b && c !== 0x28 && c !== 0x5b && c !== 0x3c;
}

/** The percent expression (`percentExpression` in prism-ruby.js) at `k`: the end, or -1. */
function percentEnd(text: string, k: number): number {
  const c = at(text, k);
  switch (c) {
    case 0x28:
      return bracketedEnd(text, k, 0x28, 0x29);
    case OPEN_BRACE:
      return bracketedEnd(text, k, OPEN_BRACE, CLOSE_BRACE);
    case 0x5b:
      return bracketedEnd(text, k, 0x5b, 0x5d);
    case 0x3c:
      return bracketedEnd(text, k, 0x3c, 0x3e);
    case BACKSLASH:
      return backslashDelimitedEnd(text, k);
    default:
      return isFreeDelimiter(c) ? delimitedEnd(text, k, c) : -1;
  }
}

/** `[qQiIwWs]` */
function isStringKind(c: number): boolean {
  return (
    c === 0x71 || c === 0x51 || c === 0x69 || c === 0x49 || c === 0x77 || c === 0x57 || c === 0x73
  );
}

/**
 * `string-literal[0]`: `%[qQiIwWs]?` and a percent expression (greedy). A letter after the `%`
 * can't be a delimiter, so the kind letter is taken whenever it is there.
 */
const percentString: Matcher = (text, from) =>
  firstMatch(text, "ruby-next-percent-string", from, ["%"], (i) =>
    percentEnd(text, isStringKind(at(text, i + 1)) ? i + 2 : i + 1),
  );

/** `command-literal[0]`: `%x` and a percent expression (greedy). */
const percentCommand: Matcher = (text, from) =>
  firstMatch(text, "ruby-next-percent-command", from, ["%x"], (i) => percentEnd(text, i + 2));

/** `[egimnosux]` */
function isRegexFlag(c: number): boolean {
  return (
    c === 0x65 ||
    c === 0x67 ||
    c === 0x69 ||
    c === 0x6d ||
    c === 0x6e ||
    c === 0x6f ||
    c === 0x73 ||
    c === 0x75 ||
    c === 0x78
  );
}

/** The end of `[egimnosux]{0,6}` from `k`. */
function flagsEnd(text: string, k: number): number {
  const max = k + 6;
  while (k < max && k < text.length && isRegexFlag(text.charCodeAt(k))) k++;
  return k;
}

/** `regex-literal[0]`: `%r`, a percent expression and `[egimnosux]{0,6}` (greedy). */
const percentRegex: Matcher = (text, from) =>
  firstMatch(text, "ruby-next-percent-regex", from, ["%r"], (i) => {
    const end = percentEnd(text, i + 2);
    return end < 0 ? -1 : flagsEnd(text, end);
  });

// ------------------------------------------------------------------------------ quoted literals

/**
 * `Q(?:#\{[^}]+\}|#(?!\{)|\\(?:\r\n|[\s\S])|(?!Q)[^\\#\r\n])*Q` at `q` (the quote `Q`): the end,
 * or -1. `#{` takes everything up to the next `}` (at least one character: line breaks and quotes
 * too); a backslash takes the next character (`\r\n` as one). A CR or LF, a `#{` without its
 * `}` (or with nothing in it) and a backslash at the end fail it; giving back units never puts a
 * quote next. Memoized per quote.
 */
function quotedEnd(text: string, q: number): number {
  const quote = text.charCodeAt(q);
  return memoized(memo(text, `ruby-quoted-${String.fromCharCode(quote)}`), q + 1, (j) => {
    if (j >= text.length) return { done: -1 };
    const c = text.charCodeAt(j);
    if (c === quote) return { done: j + 1 };
    if (c === HASH) {
      if (at(text, j + 1) !== OPEN_BRACE) return j + 1;
      const close = nextOccurrence(text, "}", j + 2);
      return close > j + 2 ? close + 1 : { done: -1 };
    }
    if (c === BACKSLASH) {
      if (j + 1 >= text.length) return { done: -1 };
      return text.startsWith("\r\n", j + 1) ? j + 3 : j + 2;
    }
    return c === CR || c === LF ? { done: -1 } : j + 1;
  });
}

/** `string-literal[1]`: the first `"` or `'` that starts a closed string (greedy). */
const quotedString: Matcher = (text, from) =>
  firstMatch(text, "ruby-next-quoted", from, ['"', "'"], (q) => quotedEnd(text, q));

/** `command-literal[1]`: the first backtick that starts a closed command (greedy). */
const backtickCommand: Matcher = (text, from) =>
  firstMatch(text, "ruby-next-backtick", from, ["`"], (q) => quotedEnd(text, q));

// ------------------------------------------------------------------------------------- heredocs

/** The end of the `[\t ]*` that starts at `s`. */
function skipBlanks(text: string, s: number): number {
  while (s < text.length && (text.charCodeAt(s) === 0x20 || text.charCodeAt(s) === 0x09)) s++;
  return s;
}

/**
 * The closing lines of a long text, for names of one length: by the name (lower case), the line
 * starts (after a CR or LF), ascending, whose first word after spaces and tabs begins with it.
 * Built once per text and length, so that heredocs with names that differ (each would scan to
 * the end) cost a lookup each.
 */
let closingText: string | undefined;
let closingByLength = new Map<number, Map<string, number[]>>();

function closingLines(text: string, length: number): Map<string, number[]> {
  if (closingText !== text) {
    closingText = text;
    closingByLength = new Map();
  }
  let byName = closingByLength.get(length);
  if (!byName) {
    byName = new Map();
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c !== CR && c !== LF) continue;
      const s = skipBlanks(text, i + 1);
      if (s + length > text.length) continue;
      let key = "";
      for (let k = s; k < s + length; k++) {
        const d = text.charCodeAt(k);
        if (!isWord(d)) break;
        key += String.fromCharCode(lower(d));
      }
      if (key.length !== length) continue;
      const list = byName.get(key);
      if (list) list.push(i + 1);
      else byName.set(key, [i + 1]);
    }
    closingByLength.set(length, byName);
  }
  return byName;
}

/**
 * `(?:.*[\r\n])*?[\t ]*\1` (`i` flag) from the line start `p`: the end, or -1. The lazy loop
 * tries the name (after spaces and tabs, ignoring ASCII case, and as a prefix: nothing has to
 * follow it) at each line start before taking the line; a line has to end with a CR or LF (one
 * that ends with U+2028, U+2029 or the end of the text is the last tried). So the lines tried
 * are those that start after a CR or LF from `p` on, up to the first U+2028 or U+2029: in a long
 * text, the first of them that closes the name is looked up (see `closingLines`).
 */
function heredocEnd(text: string, p: number, name: string): number {
  if (text.length < INDEX_MIN_LENGTH) {
    for (let k = p; ;) {
      const s = skipBlanks(text, k);
      if (startsWithI(text, name, s)) return s + name.length;
      const e = nextLineEnd(text, k);
      const c = at(text, e);
      if (c !== CR && c !== LF) return -1;
      k = e + 1;
    }
  }
  const lines = closingLines(text, name.length).get(name);
  if (!lines) return -1;
  // the first line start at `p` or later
  let lo = 0;
  let hi = lines.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid]! < p) lo = mid + 1;
    else hi = mid;
  }
  if (lo === lines.length) return -1;
  const k = lines[lo]!;
  // no U+2028 or U+2029 before it: every line up to it ends with a CR or LF
  const stop = nextOf(text, ["\u2028", "\u2029"], p);
  if (stop >= 0 && stop < k) return -1;
  return skipBlanks(text, k) + name.length;
}

/**
 * `string-literal[2]` and `[3]`: `<<[-~]?([a-z_]\w*)[\r\n](?:.*[\r\n])*?[\t ]*\1` (`i` flag,
 * greedy), the name in apostrophes when `quoted`. The name is a whole word (a shorter one leaves
 * a word character where `[\r\n]` or `'` has to be).
 */
function heredoc(quoted: boolean): Matcher {
  const name = quoted ? "ruby-next-heredoc-quoted" : "ruby-next-heredoc";
  return (text, from) => firstMatch(text, name, from, ["<<"], (i) => heredocAt(text, i, quoted));
}

/** The end of a heredoc at `i` (a `<<`), or -1. */
function heredocAt(text: string, i: number, quoted: boolean): number {
  let k = i + 2;
  const c = at(text, k);
  if (c === 0x2d || c === 0x7e) k++;
  if (quoted) {
    if (at(text, k) !== APOSTROPHE) return -1;
    k++;
  }
  if (!isNameStart(at(text, k))) return -1;
  const nameEnd = wordEnd(text, k + 1);
  let e = nameEnd;
  if (quoted) {
    if (at(text, e) !== APOSTROPHE) return -1;
    e++;
  }
  const lb = at(text, e);
  if (lb !== CR && lb !== LF) return -1;
  return heredocEnd(text, e + 1, text.slice(k, nameEnd).toLowerCase());
}

/**
 * The heredoc's `delimiter`: `^<<[-~]?[a-z_]\w*|\b[a-z_]\w*$` (`i` flag; `'` around the first
 * name when `quoted`). The opening at the start of the text, else the word that ends the text.
 */
function heredocDelimiter(quoted: boolean): Matcher {
  return (text, from) => {
    if (from === 0 && text.startsWith("<<")) {
      let k = 2;
      const c = at(text, k);
      if (c === 0x2d || c === 0x7e) k++;
      // without the `[-~]`, a `'` or a name can't be where it was
      const open = !quoted || at(text, k) === APOSTROPHE;
      if (quoted) k++;
      if (open && isNameStart(at(text, k))) {
        const e = wordEnd(text, k + 1);
        if (!quoted) return { index: 0, length: e };
        if (at(text, e) === APOSTROPHE) return { index: 0, length: e + 1 };
      }
    }
    return lastWord(text, from, isNameStart);
  };
}

/**
 * `\b[a-z_]\w*$` (`first` tests the first character): the word that ends the text, if it starts
 * at `from` or later (inside a word there is no `\b`).
 */
function lastWord(text: string, from: number, first: (c: number) => boolean): Match | null {
  let r = text.length;
  while (r > 0 && isWord(text.charCodeAt(r - 1))) r--;
  if (r >= text.length || r < from || !first(text.charCodeAt(r))) return null;
  return { index: r, length: text.length - r };
}

/** `\b\w+`: the first whole word (a word that reaches `from` from before isn't one). */
const word: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    if (!isWord(text.charCodeAt(i))) continue;
    if (i === from && i > 0 && isWord(text.charCodeAt(i - 1))) {
      i = wordEnd(text, i);
      continue;
    }
    return { index: i, length: wordEnd(text, i) - i };
  }
  return null;
};

/** `^<<[-~]?` (`quoted`: `^<<[-~]?'|'$`) */
function heredocPunctuation(quoted: boolean): Matcher {
  return (text, from) => {
    if (from === 0 && text.startsWith("<<")) {
      let k = 2;
      const c = at(text, k);
      if (c === 0x2d || c === 0x7e) k++;
      if (!quoted) return { index: 0, length: k };
      if (at(text, k) === APOSTROPHE) return { index: 0, length: k + 1 };
    }
    if (!quoted) return null;
    const last = text.length - 1;
    return last >= from && text.charCodeAt(last) === APOSTROPHE ? { index: last, length: 1 } : null;
  };
}

// -------------------------------------------------------------------------------- interpolation

/**
 * `(?:[^{}]|\{[^{}]*\})*\}` from `j`: the end, or -1. A `{` has to be closed before the next
 * brace; the first `}` outside one ends it.
 */
function interpolationBodyEnd(text: string, j: number): number {
  while (j < text.length) {
    const c = text.charCodeAt(j);
    if (c === CLOSE_BRACE) return j + 1;
    if (c === OPEN_BRACE) {
      let k = j + 1;
      while (k < text.length) {
        const d = text.charCodeAt(k);
        if (d === OPEN_BRACE || d === CLOSE_BRACE) break;
        k++;
      }
      if (at(text, k) !== CLOSE_BRACE) return -1;
      j = k + 1;
    } else j++;
  }
  return -1;
}

/**
 * `interpolation`: `((?:^|[^\\])(?:\\{2})*)#\{(?:[^{}]|\{[^{}]*\})*\}` (lookbehind). The group
 * is one character that isn't a backslash (or the start of the text) and an even number of
 * backslashes: for a `#{` at `p` after a run of backslashes (all of it: a shorter run leaves a
 * backslash before it), the run has to be even, and the match starts at the character before
 * it (or at 0 when the run reaches the start), which has to be `from` or later. Those starts are
 * in the order of the `#{`s.
 */
const interpolation: Matcher = (text, from) => {
  for (let p = text.indexOf("#{", from); p >= 0; p = text.indexOf("#{", p + 1)) {
    let r = p;
    while (r > 0 && text.charCodeAt(r - 1) === BACKSLASH) r--;
    if ((p - r) % 2 !== 0) continue;
    if ((r === 0 ? 0 : r - 1) < from) continue;
    const end = interpolationBodyEnd(text, p + 2);
    if (end >= 0) return { index: p, length: end - p };
  }
  return null;
};

/** `content`: `^(#\{)[\s\S]+(?=\}$)` (lookbehind): between `#{` and the `}` that ends the text. */
const interpolationContent: Matcher = (text, from) => {
  if (from !== 0 || !text.startsWith("#{") || text.length < 4) return null;
  if (text.charCodeAt(text.length - 1) !== CLOSE_BRACE) return null;
  return { index: 2, length: text.length - 3 };
};

/** `delimiter`: `^#\{|\}$` */
const interpolationDelimiter: Matcher = (text, from) => {
  if (from === 0 && text.startsWith("#{")) return { index: 0, length: 2 };
  const last = text.length - 1;
  return last >= from && text.charCodeAt(last) === CLOSE_BRACE ? { index: last, length: 1 } : null;
};

// ---------------------------------------------------------------------------------- class names

/**
 * `class-name`: `(\b(?:class|module)\s+|\bcatch\s+\()[\w.\\]+|\b[A-Z_]\w*(?=\s*\.\s*new\b)`
 * (lookbehind). Both alternatives start at a word start: the name after `class`/`module` and
 * spaces or `catch`, spaces and `(` (`\s+` gives back nothing a name could start with), else a
 * whole word starting with `[A-Z_]` (a shorter one leaves a word character before the spaces)
 * followed by `.new`.
 */
const className: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    if (i === 0 || !isWord(text.charCodeAt(i - 1))) {
      const m = classNameAt(text, i);
      if (m) return m;
    }
    i = wordEnd(text, i) - 1;
  }
  return null;
};

/** `[\w.\\]+` at `q`: its end (`q` when there is none). */
function qualifiedEnd(text: string, q: number): number {
  while (q < text.length) {
    const c = text.charCodeAt(q);
    if (isWord(c) || c === 0x2e || c === BACKSLASH) q++;
    else break;
  }
  return q;
}

function classNameAt(text: string, i: number): Match | null {
  for (const kw of ["class", "module", "catch"]) {
    if (!text.startsWith(kw, i) || !isSpace(at(text, i + kw.length))) continue;
    let q = skipSpace(text, i + kw.length);
    if (kw === "catch") {
      if (at(text, q) !== 0x28) break;
      q++;
    }
    const e = qualifiedEnd(text, q);
    if (e > q) return { index: q, length: e - q };
    break;
  }
  const c = text.charCodeAt(i);
  if (!isUpper(c) && c !== 0x5f) return null;
  const e = wordEnd(text, i + 1);
  let k = skipSpace(text, e);
  if (at(text, k) !== 0x2e) return null;
  k = skipSpace(text, k + 1);
  if (!text.startsWith("new", k) || isWord(at(text, k + 3))) return null;
  return { index: i, length: e - i };
}

// ----------------------------------------------------------------------------- regex literals

/**
 * `(?:\[[^\r\n\]]+\]|\\.|[^[/\\\r\n])+` from `j`: where it stops (the character that ends it),
 * or -1 where a class or an escape fails. A class runs to the first `]` (it needs one before a
 * CR or LF, and a character in it); giving back units never puts a `/` next. Memoized.
 */
function regexBodyStop(text: string, j: number): number {
  return memoized(memo(text, "ruby-regex-body"), j, (k) => {
    if (k >= text.length) return { done: k };
    const c = text.charCodeAt(k);
    if (c === 0x5b) {
      const d = at(text, k + 1);
      if (d < 0 || d === 0x5d || d === CR || d === LF) return { done: -1 };
      const e = nextOf(text, ["]", "\r", "\n"], k + 1);
      return e >= 0 && text.charCodeAt(e) === 0x5d ? e + 1 : { done: -1 };
    }
    if (c === BACKSLASH) {
      const d = at(text, k + 1);
      return d >= 0 && !isLineTerminator(d) ? k + 2 : { done: -1 };
    }
    if (c === 0x2f || c === CR || c === LF) return { done: k };
    return k + 1;
  });
}

/** `[\r\n,.;})#]` */
function isRegexFollower(c: number): boolean {
  return (
    c === CR ||
    c === LF ||
    c === 0x2c ||
    c === 0x2e ||
    c === 0x3b ||
    c === CLOSE_BRACE ||
    c === 0x29 ||
    c === HASH
  );
}

/**
 * `(?=\s*(?:$|[\r\n,.;})#]))` at `k`: the end of the text or one of the characters after the
 * spaces, or a CR or LF among them (`\s*` gives it back).
 */
function regexFollows(text: string, k: number): boolean {
  while (k < text.length) {
    const c = text.charCodeAt(k);
    if (!isSpace(c)) return isRegexFollower(c);
    if (c === CR || c === LF) return true;
    k++;
  }
  return true;
}

/** The end of `\/(?!\/)(?:…)+\/[egimnosux]{0,6}(?=…)` at `q` (a `/`), or -1. */
function slashRegexEnd(text: string, q: number): number {
  if (at(text, q + 1) === 0x2f) return -1;
  const stop = regexBodyStop(text, q + 1);
  if (stop <= q + 1 || at(text, stop) !== 0x2f) return -1;
  const e = flagsEnd(text, stop + 1);
  return regexFollows(text, e) ? e : -1;
}

/**
 * `regex-literal[1]`: `(^|[^/])\/(?!\/)(?:\[[^\r\n\]]+\]|\\.|[^[/\\\r\n])+\/[egimnosux]{0,6}
 * (?=\s*(?:$|[\r\n,.;})#]))` (lookbehind, greedy). The `/` at the start of the text or after a
 * character other than `/` that is at `from` or later. Flags given back leave a flag letter next,
 * which the lookahead doesn't take.
 */
const slashRegex: Matcher = (text, from) =>
  firstMatch(text, "ruby-next-regex", from === 0 ? 0 : from + 1, ["/"], (q) =>
    q > 0 && text.charCodeAt(q - 1) === 0x2f ? -1 : slashRegexEnd(text, q),
  );

// ------------------------------------------------------------------------- variables and symbols

/**
 * `variable`: `[@$]+[a-zA-Z_]\w*(?:[?!]|\b)`. A run of `@` and `$` (from `from` if it started
 * before) and a name; a `?` or `!` after it is taken, else the name ends at a `\b`.
 */
const variable: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c !== 0x40 && c !== 0x24) continue;
    let r = i + 1;
    while (r < n && (text.charCodeAt(r) === 0x40 || text.charCodeAt(r) === 0x24)) r++;
    if (isNameStart(at(text, r))) {
      let e = wordEnd(text, r + 1);
      if (isQuestionOrBang(at(text, e))) e++;
      return { index: i, length: e - i };
    }
    i = r - 1;
  }
  return null;
};

/**
 * `symbolName` at `p`: `"(?:\\.|[^"\\\r\n])*"|(?:\b[a-zA-Z_]\w*|[^\s\0-\x7F]+)[?!]?|\$.`. The
 * end, or -1. (Before `p` is a character that isn't a word character, so `\b` holds at a name.)
 * Nothing follows that a shorter match could satisfy where the longest fails: a quote or a CR or
 * LF ends the string, and `[?!]?`, `\w*` and the non-ASCII run give back only characters that
 * can't be a `:` next.
 */
function symbolNameEnd(text: string, p: number): number {
  const c = at(text, p);
  if (c === QUOTE) {
    let j = p + 1;
    while (j < text.length) {
      const d = text.charCodeAt(j);
      if (d === QUOTE) return j + 1;
      if (d === BACKSLASH) {
        const e = at(text, j + 1);
        if (e < 0 || isLineTerminator(e)) return -1;
        j += 2;
      } else if (d === CR || d === LF) return -1;
      else j++;
    }
    return -1;
  }
  let e: number;
  if (isNameStart(c)) e = wordEnd(text, p + 1);
  else if (c >= 0x80 && !isSpace(c)) {
    e = p + 1;
    while (e < text.length && text.charCodeAt(e) >= 0x80 && !isSpace(text.charCodeAt(e))) e++;
  } else if (c === 0x24) {
    const d = at(text, p + 1);
    return d >= 0 && !isLineTerminator(d) ? p + 2 : -1;
  } else return -1;
  return isQuestionOrBang(at(text, e)) ? e + 1 : e;
}

/**
 * `symbol[0]`: `(^|[^:]):` and a symbol name (lookbehind, greedy). The `:` at the start of the
 * text or after a character other than `:` that is at `from` or later.
 */
const colonSymbol: Matcher = (text, from) =>
  firstMatch(text, "ruby-next-symbol", from === 0 ? 0 : from + 1, [":"], (q) =>
    q > 0 && text.charCodeAt(q - 1) === COLON ? -1 : symbolNameEnd(text, q + 1),
  );

/** `[\r\n{(,]` */
function isKeyOpener(c: number): boolean {
  return c === CR || c === LF || c === OPEN_BRACE || c === 0x28 || c === 0x2c;
}

/**
 * `symbol[1]`: `([\r\n{(,][ \t]*)` and a symbol name followed by `:` but not `::` (lookbehind,
 * greedy): a hash key. `[ \t]*` gives back nothing a name could start with.
 */
const keySymbol: Matcher = (text, from) => {
  // the first opener that starts a match (memoized, as in `firstMatch`): every match needs a `:`
  // after its opener, so the openers are tried up to the next `:`, and the search goes on after it
  const s = memoized(memo(text, "ruby-next-key"), from, (k) => {
    const colon = nextOccurrence(text, ":", k);
    if (colon < 0) return { done: -1 };
    for (let s = k; s < colon; s++) if (keySymbolEnd(text, s) >= 0) return { done: s };
    return colon + 1;
  });
  if (s < 0) return null;
  const p = skipBlanks(text, s + 1);
  return { index: p, length: keySymbolEnd(text, s) - p };
};

/** The end of a `symbol[1]` match whose group starts at `s`, or -1. */
function keySymbolEnd(text: string, s: number): number {
  if (!isKeyOpener(text.charCodeAt(s))) return -1;
  const e = symbolNameEnd(text, skipBlanks(text, s + 1));
  return e >= 0 && at(text, e) === COLON && at(text, e + 1) !== COLON ? e : -1;
}

// ---------------------------------------------------------------------------- method definition

/**
 * `method-definition`: `(\bdef\s+)\w+(?:\s*\.\s*\w+)?` (lookbehind). After `def` (at a word
 * start) and spaces, a word, and `.` and another word if they follow.
 */
const methodDefinition: Matcher = (text, from) => {
  for (let i = text.indexOf("def", from); i >= 0; i = text.indexOf("def", i + 1)) {
    if (i > 0 && isWord(text.charCodeAt(i - 1))) continue;
    if (!isSpace(at(text, i + 3))) continue;
    const q = skipSpace(text, i + 3);
    let e = wordEnd(text, q);
    if (e === q) continue;
    let k = skipSpace(text, e);
    if (at(text, k) === 0x2e) {
      k = skipSpace(text, k + 1);
      const e2 = wordEnd(text, k);
      if (e2 > k) e = e2;
    }
    return { index: q, length: e - q };
  }
  return null;
};

/** `function` in a method definition: `\b\w+$`, the word that ends the text. */
const lastWordAny: Matcher = (text, from) => lastWord(text, from, isWord);

/** `^self\b` */
const selfAtStart: Matcher = (text, from) =>
  from === 0 && text.startsWith("self") && !isWord(at(text, 4)) ? { index: 0, length: 4 } : null;

/** `^\w+` */
const wordAtStart: Matcher = (text, from) => {
  if (from !== 0) return null;
  const e = wordEnd(text, 0);
  return e > 0 ? { index: 0, length: e } : null;
};

// ------------------------------------------------------------------------------------ constants

/**
 * `constant`: `\b[A-Z][A-Z0-9_]*(?:[?!]|\b)`. At a word start; the run of `[A-Z0-9_]` has to end
 * the word (giving back leaves word characters on both sides), or be followed by `?` or `!`.
 */
const constant: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    if (isUpper(c) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      let r = i + 1;
      while (r < n) {
        const d = text.charCodeAt(r);
        if (isUpper(d) || (d >= 0x30 && d <= 0x39) || d === 0x5f) r++;
        else break;
      }
      const d = at(text, r);
      if (isQuestionOrBang(d)) return { index: i, length: r + 1 - i };
      if (d < 0 || !isWord(d)) return { index: i, length: r - i };
    }
    i = wordEnd(text, i) - 1;
  }
  return null;
};

// ------------------------------------------------------------------------------------ operators

/** `=?` at `i`: 1 or 0. */
function eq(text: string, i: number): number {
  return at(text, i) === 0x3d ? 1 : 0;
}

/**
 * `\.{2,3}|&\.|===|<?=>|[!=]?~|(?:&&|\|\||<<|>>|\*\*|[+\-*\/%<>!^&|=])=?|[?:]` at `i`: the
 * length, or 0. The alternatives in order at each character.
 */
function operatorLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const d = at(text, i + 1);
  switch (c) {
    case 0x2e: // .
      return d === 0x2e ? (at(text, i + 2) === 0x2e ? 3 : 2) : 0;
    case 0x26: // &
      if (d === 0x2e) return 2;
      return d === 0x26 ? 2 + eq(text, i + 2) : 1 + eq(text, i + 1);
    case 0x3d: // =
      if (d === 0x3d && at(text, i + 2) === 0x3d) return 3;
      if (d === 0x3e || d === 0x7e) return 2;
      return 1 + eq(text, i + 1);
    case 0x3c: // <
      if (d === 0x3d && at(text, i + 2) === 0x3e) return 3;
      return d === 0x3c ? 2 + eq(text, i + 2) : 1 + eq(text, i + 1);
    case 0x21: // !
      return d === 0x7e ? 2 : 1 + eq(text, i + 1);
    case 0x7e: // ~
    case 0x3f: // ?
    case COLON:
      return 1;
    case 0x7c: // |
    case 0x3e: // >
    case 0x2a: // *
      return d === c ? 2 + eq(text, i + 2) : 1 + eq(text, i + 1);
    case 0x2b: // +
    case 0x2d: // -
    case 0x2f: // /
    case 0x25: // %
    case 0x5e: // ^
      return 1 + eq(text, i + 1);
    default:
      return 0;
  }
}

const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const length = operatorLength(text, i);
    if (length > 0) return { index: i, length };
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

const KEYWORDS = [
  "BEGIN",
  "END",
  "alias",
  "and",
  "begin",
  "break",
  "case",
  "class",
  "def",
  "define_method",
  "defined",
  "do",
  "each",
  "else",
  "elsif",
  "end",
  "ensure",
  "extend",
  "for",
  "if",
  "in",
  "include",
  "module",
  "new",
  "next",
  "nil",
  "not",
  "or",
  "prepend",
  "private",
  "protected",
  "public",
  "raise",
  "redo",
  "require",
  "rescue",
  "retry",
  "return",
  "self",
  "super",
  "then",
  "throw",
  "undef",
  "unless",
  "until",
  "when",
  "while",
  "yield",
];

const BUILTINS = [
  "Array",
  "Bignum",
  "Binding",
  "Class",
  "Continuation",
  "Dir",
  "Exception",
  "FalseClass",
  "File",
  "Fixnum",
  "Float",
  "Hash",
  "IO",
  "Integer",
  "MatchData",
  "Method",
  "Module",
  "NilClass",
  "Numeric",
  "Object",
  "Proc",
  "Range",
  "Regexp",
  "Stat",
  "String",
  "Struct",
  "Symbol",
  "TMS",
  "Thread",
  "ThreadGroup",
  "Time",
  "TrueClass",
];

/** Ruby's matchers. */
export const rubyMatchers = {
  comment,
  percentString,
  quotedString,
  heredoc: heredoc(false),
  quotedHeredoc: heredoc(true),
  heredocDelimiter: heredocDelimiter(false),
  quotedHeredocDelimiter: heredocDelimiter(true),
  heredocPunctuation: heredocPunctuation(false),
  quotedHeredocPunctuation: heredocPunctuation(true),
  word,
  percentCommand,
  backtickCommand,
  className,
  percentRegex,
  slashRegex,
  interpolation,
  interpolationContent,
  interpolationDelimiter,
  variable,
  colonSymbol,
  keySymbol,
  methodDefinition,
  lastWordAny,
  selfAtStart,
  wordAtStart,
  keyword: words(KEYWORDS),
  builtin: words(BUILTINS),
  constant,
  operator,
  rest,
};

const m = rubyMatchers;

/** The expression in an interpolation: Ruby again (set below, once `ruby` exists). */
const content: Pattern = { match: m.interpolationContent };

const interpolationPattern: Pattern = {
  match: m.interpolation,
  inside: {
    content,
    delimiter: { match: m.interpolationDelimiter, alias: "punctuation" },
  },
};

const stringInside: Grammar = {
  interpolation: interpolationPattern,
  string: { match: m.rest },
};

const commandInside: Grammar = {
  interpolation: interpolationPattern,
  command: { match: m.rest, alias: "string" },
};

const regexInside: Grammar = {
  interpolation: interpolationPattern,
  regex: { match: m.rest },
};

export const ruby: Grammar = {
  comment: { match: m.comment, greedy: true },
  "string-literal": [
    { match: m.percentString, greedy: true, inside: stringInside },
    { match: m.quotedString, greedy: true, inside: stringInside },
    {
      match: m.heredoc,
      alias: "heredoc-string",
      greedy: true,
      inside: {
        delimiter: {
          match: m.heredocDelimiter,
          inside: {
            symbol: { match: m.word },
            punctuation: { match: m.heredocPunctuation },
          },
        },
        interpolation: interpolationPattern,
        string: { match: m.rest },
      },
    },
    {
      match: m.quotedHeredoc,
      alias: "heredoc-string",
      greedy: true,
      inside: {
        delimiter: {
          match: m.quotedHeredocDelimiter,
          inside: {
            symbol: { match: m.word },
            punctuation: { match: m.quotedHeredocPunctuation },
          },
        },
        string: { match: m.rest },
      },
    },
  ],
  "command-literal": [
    { match: m.percentCommand, greedy: true, inside: commandInside },
    { match: m.backtickCommand, greedy: true, inside: commandInside },
  ],
  "class-name": {
    match: m.className,
    inside: { punctuation: { match: clikeMatchers.classNamePunctuation } },
  },
  "regex-literal": [
    { match: m.percentRegex, greedy: true, inside: regexInside },
    { match: m.slashRegex, greedy: true, inside: regexInside },
  ],
  variable: { match: m.variable },
  symbol: [
    { match: m.colonSymbol, greedy: true },
    { match: m.keySymbol, greedy: true },
  ],
  "method-definition": {
    match: m.methodDefinition,
    inside: {
      function: { match: m.lastWordAny },
      keyword: { match: m.selfAtStart },
      "class-name": { match: m.wordAtStart },
      punctuation: { match: literal(".") },
    },
  },
  keyword: { match: m.keyword },
  boolean: { match: clikeMatchers.boolean },
  builtin: { match: m.builtin },
  constant: { match: m.constant },
  number: { match: clikeMatchers.number },
  "double-colon": { match: literal("::"), alias: "punctuation" },
  operator: { match: m.operator },
  punctuation: { match: oneOf("(){}[].,;") },
};

content.inside = ruby;

export const definition: LanguageDefinition = { prism: "ruby", grammar: ruby };
