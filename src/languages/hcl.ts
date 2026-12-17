// HCL (HashiCorp Configuration Language, Terraform) as Obsidian has it: prism-hcl.js (no other
// component changes it, no hook). Token types in Obsidian's order: `comment`, `heredoc`
// (greedy), `keyword` (three patterns), `property` (two), `string` (greedy, with
// `interpolation` inside), `number`, `boolean`, `punctuation`.
//
// The scans that can run far (a string's body, a `${…}` body) are memoized on the whole text:
// where each one stops doesn't depend on where it started. A heredoc's closing line is looked up
// in a table of the text's lines (docs/languages/hcl.md).
import { at, isBoundary, isDigit, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { afterStartOrAt, oneOf } from "../core/match";
import {
  located,
  memo,
  memoized,
  nextBlockClose,
  nextLineEnd,
  nextOccurrence,
} from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const QUOTE = 0x22; // "
const BACKSLASH = 0x5c;
const DOLLAR = 0x24;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const HYPHEN = 0x2d;
const DOT = 0x2e;
const EQUALS = 0x3d;
const COLON = 0x3a;
const OPEN_PAREN = 0x28;
const TAB = 0x09;
const SPACE = 0x20;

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

/** The first of `list` (lower case, in order) at `i`, ignoring ASCII case: its length, or 0. */
function wordAtI(text: string, list: readonly string[], i: number): number {
  for (const w of list) if (startsWithI(text, w, i)) return w.length;
  return 0;
}

/** `[\w-]` */
const isKeyChar = (c: number) => c === HYPHEN || isWord(c);
/** `[-\w\.]` */
const isPropChar = (c: number) => c === HYPHEN || c === DOT || isWord(c);

/** The end of the run of `is` characters that starts at `i`. */
function runEnd(text: string, i: number, is: (c: number) => boolean): number {
  while (i < text.length && is(text.charCodeAt(i))) i++;
  return i;
}

// ---------------------------------------------------------------------------------------------
// Scans, on the whole text (`root`): positions in, positions out.

/**
 * `(?:\\[\s\S]|[^\\"])*"` from `k` (after an opening quote): the end after the closing quote,
 * or -1. The loop stops only at a `"` (it closes) or at a `\` at the end; no unit it gives back
 * is followed by a `"` it didn't take, so the first unescaped quote closes. `[^\\"]|\\[\s\S]`
 * (the order inside `${…}`) is the same loop.
 */
function dqScan(root: string, k: number): number {
  return memoized(memo(root, "hcl-dq"), k, (p) => {
    if (p >= root.length) return { done: -1 };
    const c = root.charCodeAt(p);
    if (c === QUOTE) return { done: p + 1 };
    if (c === BACKSLASH) return p + 1 < root.length ? p + 2 : { done: -1 };
    return p + 1;
  });
}

/**
 * `(?:[^{}"]|"(?:[^\\"]|\\[\s\S])*")*\}` from `k` (after `${`): the end after the `}`, or -1.
 * A `{` or an unclosed inner string stops it; neither unit starts with `}`, so nothing given
 * back ends it elsewhere.
 */
function interpScan(root: string, k: number): number {
  return memoized(memo(root, "hcl-interp"), k, (p) => {
    if (p >= root.length) return { done: -1 };
    const c = root.charCodeAt(p);
    if (c === CLOSE_BRACE) return { done: p + 1 };
    if (c === OPEN_BRACE) return { done: -1 };
    if (c === QUOTE) {
      const e = dqScan(root, p + 1);
      return e < 0 ? { done: -1 } : e;
    }
    return p + 1;
  });
}

/**
 * The body of `string` from `k` (after the opening quote), up to and including the closing
 * quote: `(?:[^\\$"]|\\[\s\S]|\$(?:(?=")|\$+(?!\$)|[^"${])|\$\{…\})*"`. At a `$` the next
 * character picks the one unit that applies (`"`: the `$` alone; `$`: the whole run of `$`;
 * `{`: an interpolation, which has to close; anything else: the two characters), no unit starts
 * with `"`, and none has another choice, so the loop is deterministic: the end, or -1.
 */
function stringScan(root: string, k: number): number {
  return memoized(memo(root, "hcl-string"), k, (p) => {
    if (p >= root.length) return { done: -1 };
    const c = root.charCodeAt(p);
    if (c === QUOTE) return { done: p + 1 };
    if (c === BACKSLASH) return p + 1 < root.length ? p + 2 : { done: -1 };
    if (c !== DOLLAR) return p + 1;
    const n = at(root, p + 1);
    if (n === QUOTE) return p + 1;
    if (n === DOLLAR) return runEnd(root, p + 1, (d) => d === DOLLAR);
    if (n === OPEN_BRACE) {
      const e = interpScan(root, p + 2);
      return e < 0 ? { done: -1 } : e;
    }
    return n < 0 ? { done: -1 } : p + 2;
  });
}

/** A scan on the text `text` is a fragment of, from `k` in `text`: the end in `text`, or -1. */
function inFragment(text: string, k: number, scan: (root: string, k: number) => number): number {
  const [root, offset] = located(text);
  const end = scan(root, k + offset);
  // an end past the fragment's: in the fragment the scan reaches its end first
  return end >= 0 && end <= offset + text.length ? end - offset : -1;
}

/** `"(?:\\[\s\S]|[^\\"])*"` at `q` (a `"`): the end, or -1. */
const dqEnd = (text: string, q: number) => inFragment(text, q + 1, dqScan);

// ---------------------------------------------------------------------------------------------
// Matchers

/**
 * `(?:\/\/|#).*|\/\*[\s\S]*?(?:\*\/|$)`: a line comment, or a block comment up to its `*\/`
 * (not overlapping the opener) or the end of the text (`$` without `m`). Every opener matches,
 * so the first one wins.
 */
const comment: Matcher = (text, from) => {
  const hash = nextOccurrence(text, "#", from);
  const line = nextOccurrence(text, "//", from);
  const block = nextOccurrence(text, "/*", from);
  let q = -1;
  for (const i of [hash, line, block]) if (i >= 0 && (q < 0 || i < q)) q = i;
  if (q < 0) return null;
  if (q === block) {
    const close = nextBlockClose(text, q + 2);
    return { index: q, length: (close < 0 ? text.length : close + 2) - q };
  }
  return { index: q, length: nextLineEnd(text, q + (q === hash ? 1 : 2)) - q };
};

/**
 * The lines of the text a heredoc is searched in, for `^[ \t]*NAME` (`m` flag: a line starts at
 * the text's start and after any line terminator): where each line's text starts after its
 * spaces and tabs, and how long the word run there is. A name closes at the first line after it
 * whose word starts with the name (no `\b` after it: `EOFX` closes `EOF`; a name is all word
 * characters, so only lines whose word is at least as long can close it).
 *
 * The words are put in a trie one level (character) at a time, as long names ask for it: level
 * `l` lists, in text order, the lines whose word is `l` characters or longer and, for each, the
 * trie node of its first `l` characters (`next` maps a node of level `l - 1` and a character to
 * a node of level `l`). A line is on level `l` only when its word has `l` characters, so all the
 * levels together are no larger than the words: building them is linear, whatever the names'
 * lengths (a table built from every line per name length is O(lines × lengths): `<<A`, `<<AA`,
 * … is n^1.5). Looking a name up walks its characters down the levels, then a binary search in
 * its node's lines finds the first one after the heredoc. Built once per text (heredoc is
 * greedy: it always gets the whole text), so each heredoc's search is a lookup (a scan per
 * heredoc is quadratic: Prism's is, on unclosed heredocs).
 */
interface Level {
  /** The lines (indices) whose word is this level's length or longer, ascending. */
  lines: Int32Array;
  /** Per entry of `lines`, the trie node of its word's first characters. */
  nodes: Int32Array;
  /** `parent node × 0x10000 + character` → node. */
  next: Map<number, number>;
  /** By node, the text starts of its lines (ascending); built when a name of this length asks. */
  byNode?: Map<number, number[]>;
}

interface Lines {
  text: string;
  /** Per line, where its text starts after `[ \t]*`, ascending. */
  starts: Int32Array;
  /** Per line, the length of the word run at its text start. */
  words: Int32Array;
  /** The trie's levels built so far; level 0 is every line, at the root (node 0). */
  levels: Level[];
}

/** The last text's lines (one text at a time: heredoc is only in the top-level grammar). */
let lastLines: Lines | undefined;

function linesOf(text: string): Lines {
  if (lastLines?.text === text) return lastLines;
  const starts: number[] = [];
  const words: number[] = [];
  for (let p = 0; ;) {
    let i = p;
    for (;;) {
      const c = at(text, i);
      if (c !== SPACE && c !== TAB) break;
      i++;
    }
    starts.push(i);
    words.push(runEnd(text, i, isWord) - i);
    const t = nextLineEnd(text, i);
    if (t >= text.length) break;
    p = t + 1;
  }
  const all = Int32Array.from(starts.keys());
  lastLines = {
    text,
    starts: Int32Array.from(starts),
    words: Int32Array.from(words),
    levels: [{ lines: all, nodes: new Int32Array(all.length), next: new Map() }],
  };
  return lastLines;
}

/** Level `l` of the trie from level `l - 1`: the lines whose word is longer, one character on. */
function nextLevel(lines: Lines, prev: Level, l: number): Level {
  const keep: number[] = [];
  const nodes: number[] = [];
  const next = new Map<number, number>();
  for (let i = 0; i < prev.lines.length; i++) {
    const line = prev.lines[i]!;
    if (lines.words[line]! < l) continue;
    const key = prev.nodes[i]! * 0x10000 + lines.text.charCodeAt(lines.starts[line]! + l - 1);
    let node = next.get(key);
    if (node === undefined) next.set(key, (node = next.size));
    keep.push(line);
    nodes.push(node);
  }
  return { lines: Int32Array.from(keep), nodes: Int32Array.from(nodes), next };
}

/**
 * Where a heredoc named `id` closes, from the line start `p` on: the end of the first
 * `^[ \t]*id`, or -1.
 */
function heredocClose(text: string, p: number, id: string): number {
  const lines = linesOf(text);
  const { levels } = lines;
  let node = 0;
  for (let l = 1; l <= id.length; l++) {
    if (l === levels.length) {
      const prev = levels[l - 1]!;
      // no word this long: none longer either
      if (prev.lines.length === 0) return -1;
      levels.push(nextLevel(lines, prev, l));
    }
    const n = levels[l]!.next.get(node * 0x10000 + id.charCodeAt(l - 1));
    if (n === undefined) return -1;
    node = n;
  }
  const level = levels[id.length]!;
  if (!level.byNode) {
    level.byNode = new Map();
    for (let i = 0; i < level.lines.length; i++) {
      const n = level.nodes[i]!;
      let list = level.byNode.get(n);
      if (!list) level.byNode.set(n, (list = []));
      list.push(lines.starts[level.lines[i]!]!);
    }
  }
  const list = level.byNode.get(node)!;
  // the first line at or after `p` (a line's text start is at or after `p` exactly when the line
  // starts there or later: `p` is a line start, so it can't be inside another line's indent)
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid]! < p) lo = mid + 1;
    else hi = mid;
  }
  return lo < list.length ? list[lo]! + id.length : -1;
}

/**
 * `<<-?(\w+\b)[\s\S]*?^[ \t]*\1` (`m` flag, greedy). `\w+\b` is the whole word run (a shorter
 * one leaves a word character before `\b`), and with `-?` taken there is no other choice (the
 * name can't start at `-`). The closing name needs no `\b` after it (`EOFX` closes `EOF`); the
 * spaces before it are all taken (the name starts with a word character). A line start right
 * after the name is impossible (a word character precedes it), so the search starts at the next
 * line.
 */
const heredoc: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "<<", from); s >= 0; s = nextOccurrence(text, "<<", s + 1)) {
    let k = s + 2;
    if (at(text, k) === HYPHEN) k++;
    const e = runEnd(text, k, isWord);
    if (e === k) continue;
    const t = nextLineEnd(text, e);
    if (t >= text.length) continue;
    const close = heredocClose(text, t + 1, text.slice(k, e));
    if (close >= 0) return { index: s, length: close - s };
  }
  return null;
};

/**
 * `(?:data|resource)\s+(?:"(?:\\[\s\S]|[^\\"])*")(?=\s+"[\w-]+"\s+\{)` (i flag). Every
 * quantifier has one way to succeed: each `\s+` has to be followed by a non-space, the string
 * closes at its first unescaped quote, `[\w-]+` has to be followed by `"`.
 */
const keywordDataResource: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = lower(text.charCodeAt(s));
    let k: number;
    if (c === 0x64 && startsWithI(text, "data", s)) k = s + 4;
    else if (c === 0x72 && startsWithI(text, "resource", s)) k = s + 8;
    else continue;
    const q = skipSpace(text, k);
    if (q === k || at(text, q) !== QUOTE) continue;
    const end = dqEnd(text, q);
    if (end < 0) continue;
    // (?=\s+"[\w-]+"\s+\{)
    const a = skipSpace(text, end);
    if (a === end || at(text, a) !== QUOTE) continue;
    const b = runEnd(text, a + 1, isKeyChar);
    if (b === a + 1 || at(text, b) !== QUOTE) continue;
    const brace = skipSpace(text, b + 1);
    if (brace === b + 1 || at(text, brace) !== OPEN_BRACE) continue;
    return { index: s, length: end - s };
  }
  return null;
};

/**
 * `(resource|data|\s+)(?:"(?:\\[\s\S]|[^\\"])*")` (i flag, lookbehind): the string after one of
 * the words or after spaces (all of a run's spaces: a shorter `\s+` leaves a space before `"`).
 */
const typeDataResource: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    let q: number;
    if (lower(c) === 0x72 && startsWithI(text, "resource", s)) q = s + 8;
    else if (lower(c) === 0x64 && startsWithI(text, "data", s)) q = s + 4;
    else if (isSpace(c)) {
      q = skipSpace(text, s);
      // every start in the run reaches the same `q`
      if (at(text, q) !== QUOTE) {
        s = q - 1;
        continue;
      }
    } else continue;
    if (at(text, q) !== QUOTE) continue;
    const end = dqEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

const BLOCK_WORDS = ["backend", "module", "output", "provider", "provisioner", "variable"];

/**
 * `(?:backend|…|variable)\s+(?:[\w-]+|"(?:\\[\s\S]|[^\\"])*")\s+` at `s` (i flag): the end of
 * the trailing spaces and where the name starts, or null. The name's two kinds start with
 * different characters; `[\w-]+` and each `\s+` have to be taken whole (a shorter one leaves a
 * name character or a space where a space or `{` has to be).
 */
function blockHead(text: string, s: number): { name: number; end: number } | null {
  const c = lower(text.charCodeAt(s));
  if (c !== 0x62 && c !== 0x6d && c !== 0x6f && c !== 0x70 && c !== 0x76) return null;
  const length = wordAtI(text, BLOCK_WORDS, s);
  if (!length) return null;
  const name = s + length;
  const k = skipSpace(text, name);
  if (k === name) return null;
  let e: number;
  if (isKeyChar(at(text, k))) e = runEnd(text, k, isKeyChar);
  else if (at(text, k) === QUOTE) e = dqEnd(text, k);
  else return null;
  if (e < 0) return null;
  const end = skipSpace(text, e);
  return end === e ? null : { name, end };
}

/** `(?:backend|…|variable)\s+(?:[\w-]+|"…")\s+(?=\{)` (i flag) */
const keywordBlock: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const head = blockHead(text, s);
    if (head && at(text, head.end) === OPEN_BRACE) return { index: s, length: head.end - s };
  }
  return null;
};

/** `(backend|…|variable)\s+(?:[\w-]+|"…")\s+` (i flag, lookbehind) */
const typeBlock: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const head = blockHead(text, s);
    if (head) return { index: head.name, length: head.end - head.name };
  }
  return null;
};

/**
 * `[\w-]+(?=\s+\{)`: a run of `[\w-]` (all of it: a shorter one is followed by a run
 * character) followed by spaces and `{`; from `from` inside a run, the rest of it.
 */
const keywordName: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isKeyChar(text.charCodeAt(s))) continue;
    const e = runEnd(text, s + 1, isKeyChar);
    const brace = skipSpace(text, e);
    if (brace > e && at(text, brace) === OPEN_BRACE) return { index: s, length: e - s };
    s = e;
  }
  return null;
};

/** `[-\w\.]+(?=\s*=(?!=))`: a run (all of it), spaces, and a `=` that isn't `==`. */
const propertyName: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isPropChar(text.charCodeAt(s))) continue;
    const e = runEnd(text, s + 1, isPropChar);
    const eq = skipSpace(text, e);
    if (at(text, eq) === EQUALS && at(text, eq + 1) !== EQUALS) return { index: s, length: e - s };
    s = e;
  }
  return null;
};

/** `"(?:\\[\s\S]|[^\\"])+"(?=\s*[:=])`: a string with a body, then `:` or `=`. */
const propertyString: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    const end = dqEnd(text, q);
    if (end <= q + 2) continue;
    const c = at(text, skipSpace(text, end));
    if (c === COLON || c === EQUALS) return { index: q, length: end - q };
  }
  return null;
};

/** `string` (greedy): the first quote whose body closes. */
const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    const end = inFragment(text, q + 1, stringScan);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** `(^|[^$])\$\{(?:[^{}"]|"(?:[^\\"]|\\[\s\S])*")*\}` (lookbehind) */
const interpolation = afterStartOrAt(
  "${",
  (c) => c !== DOLLAR,
  (text, q) => inFragment(text, q + 2, interpScan),
);

const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/**
 * `\b0x[\da-f]+\b|\b\d+(?:\.\d*)?(?:e[+-]?\d+)?` (i flag): at the start of a word run only (a
 * `\b` before a digit). The hex form needs its whole run of hex digits to end the word;
 * otherwise the decimal form, whose optional parts are taken when they match.
 */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (isDigit(c) && !isWord(at(text, s - 1))) {
      if (c === 0x30 && lower(at(text, s + 1)) === 0x78) {
        const e = runEnd(text, s + 2, isHex);
        if (e > s + 2 && !isWord(at(text, e))) return { index: s, length: e - s };
      }
      let e = runEnd(text, s + 1, isDigit);
      if (at(text, e) === DOT) e = runEnd(text, e + 1, isDigit);
      if (lower(at(text, e)) === 0x65) {
        let k = e + 1;
        const sign = at(text, k);
        if (sign === 0x2b || sign === HYPHEN) k++;
        if (isDigit(at(text, k))) e = runEnd(text, k + 1, isDigit);
      }
      return { index: s, length: e - s };
    }
    s = runEnd(text, s + 1, isWord) - 1;
  }
  return null;
};

/** `\b(?:a|b|…)\b` (i flag): the first of `list` (lower case) at a word start. */
function wordsI(list: readonly string[]): Matcher {
  const firsts = new Set(list.map((w) => w.charCodeAt(0)));
  return (text, from) => {
    for (let s = from; s < text.length; s++) {
      const c = text.charCodeAt(s);
      if (!isWord(c)) continue;
      if (firsts.has(lower(c)) && !isWord(at(text, s - 1))) {
        for (const w of list) {
          if (startsWithI(text, w, s) && isBoundary(text, s + w.length))
            return { index: s, length: w.length };
        }
      }
      s = runEnd(text, s + 1, isWord) - 1;
    }
    return null;
  };
}

const INTERPOLATION_WORDS = [
  "count",
  "data",
  "local",
  "module",
  "path",
  "self",
  "terraform",
  "var",
];

/**
 * `(\b(?:count|…|var)\b\.)[\w\*]+` (i flag, lookbehind): one of the words at a word start, a
 * `.`, and a run of `[\w*]`. The words start with different letters.
 */
const interpolationType: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (!isWord(at(text, s - 1))) {
      const length = wordAtI(text, INTERPOLATION_WORDS, s);
      const dot = s + length;
      if (length && at(text, dot) === DOT) {
        const e = runEnd(text, dot + 1, (d) => d === 0x2a || isWord(d));
        if (e > dot + 1) return { index: dot + 1, length: e - dot - 1 };
      }
    }
    s = runEnd(text, s + 1, isWord) - 1;
  }
  return null;
};

/** `\w+(?=\()`: a word run (all of it) followed by `(`. */
const fn: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    const e = runEnd(text, s + 1, isWord);
    if (at(text, e) === OPEN_PAREN) return { index: s, length: e - s };
    s = e;
  }
  return null;
};

/** `"(?:\\[\s\S]|[^\\"])*"` (greedy) */
const plainString: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    const end = dqEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

const interpolationGrammar: Grammar = {
  type: { match: interpolationType, alias: "variable" },
  keyword: { match: wordsI(INTERPOLATION_WORDS) },
  function: { match: fn },
  string: { match: plainString, greedy: true },
  number: { match: number },
  punctuation: { match: oneOf("!$#%&'()*+,./;<=>@[\\]^`{|}~?:") },
};

export const hcl: Grammar = {
  comment: { match: comment },
  heredoc: { match: heredoc, greedy: true, alias: "string" },
  keyword: [
    {
      match: keywordDataResource,
      inside: { type: { match: typeDataResource, alias: "variable" } },
    },
    {
      match: keywordBlock,
      inside: { type: { match: typeBlock, alias: "variable" } },
    },
    { match: keywordName },
  ],
  property: [{ match: propertyName }, { match: propertyString }],
  string: {
    match: string,
    greedy: true,
    inside: { interpolation: { match: interpolation, inside: interpolationGrammar } },
  },
  number: { match: number },
  boolean: { match: wordsI(["false", "true"]) },
  punctuation: { match: oneOf("=[]{}") },
};

export const definition: LanguageDefinition = { prism: "hcl", grammar: hcl };
