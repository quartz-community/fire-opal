// Keyman as Obsidian has it: prism-keyman.js (no other component changes it, no hook). Token
// types in Obsidian's order.
import { at, isBoundary, isDigit, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
const lower = (c: number) => (c >= 0x41 && c <= 0x5a ? c + 0x20 : c);

/** Whether `text` has `word` (lower case, may hold spaces) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

/** The first of `a` and `b` (-1: none). */
const first = (a: number, b: number) => (a < 0 ? b : b < 0 ? a : Math.min(a, b));

/** The next `\r` or `\n` at or after `i` (by lookup), or -1. */
const nextCrLf = (text: string, i: number) =>
  first(nextOccurrence(text, "\n", i), nextOccurrence(text, "\r", i));

/** `\bc .*` (i flag, greedy): a `c` or `C` with no word character before it, then a space. */
const comment: Matcher = (text, from) => {
  let lc = nextOccurrence(text, "c ", from);
  let uc = nextOccurrence(text, "C ", from);
  for (;;) {
    const q = first(lc, uc);
    if (q < 0) return null;
    if (!isWord(at(text, q - 1))) return { index: q, length: nextLineEnd(text, q + 2) - q };
    if (q === lc) lc = nextOccurrence(text, "c ", q + 1);
    else uc = nextOccurrence(text, "C ", q + 1);
  }
};

/** `Q[^Q\r\n]*Q` at `i` (a quote there): the end, or -1. */
function quotedEnd(text: string, i: number): number {
  const close = nextOccurrence(text, text[i]!, i + 1);
  if (close < 0) return -1;
  const end = nextCrLf(text, i + 1);
  return end >= 0 && end < close ? -1 : close + 1;
}

/** `"[^"\r\n]*"|'[^'\r\n]*'` (greedy) */
const string: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "'", from);
  for (;;) {
    const q = first(dq, sq);
    if (q < 0) return null;
    const end = quotedEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
    if (q === dq) dq = nextOccurrence(text, '"', q + 1);
    else sq = nextOccurrence(text, "'", q + 1);
  }
};

const MODIFIERS = ["alt", "caps", "ctrl", "lalt", "lctrl", "ncaps", "ralt", "rctrl", "shift"];

/** The end of `\s*` at `i`. */
function spaceEnd(text: string, i: number): number {
  while (i < text.length && isSpace(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `[TKU]_[\w?]+|[A-E]\d\d?|"[^"\r\n]*"|'[^'\r\n]*'` (i flag) at `i`: the end, or -1. No
 * alternative can give back characters to let `\s*\]` follow (each is followed by neither a space
 * nor a `]` inside it), so the longest is the only one tried.
 */
function keyEnd(text: string, i: number): number {
  const c = lower(at(text, i));
  if ((c === 0x74 || c === 0x6b || c === 0x75) && at(text, i + 1) === 0x5f) {
    let e = i + 2;
    while (e < text.length && (isWord(text.charCodeAt(e)) || text.charCodeAt(e) === 0x3f)) e++;
    if (e > i + 2) return e;
  }
  if (c >= 0x61 && c <= 0x65 && isDigit(at(text, i + 1))) {
    return isDigit(at(text, i + 2)) ? i + 3 : i + 2;
  }
  if (c === 0x22 || c === 0x27) return quotedEnd(text, i);
  return -1;
}

/** How far the last {@link virtualKeyEnd} got (roughly: its last space run's end). */
let keyReach = 0;

/**
 * `\[\s*(?:(?:ALT|…|SHIFT)\s+)*(?:KEY)\s*\]` (i flag) at the `[` at `i`: the end, or -1. Giving
 * back a modifier or spaces never helps: a modifier is no key (`ALT` is no `A` + digit), and
 * neither a modifier nor a key starts with a space.
 */
function virtualKeyEnd(text: string, i: number): number {
  let k = (keyReach = spaceEnd(text, i + 1));
  for (;;) {
    const c = lower(at(text, k));
    // a modifier needs a space after it, so it is no key's start
    const m = MODIFIERS.find(
      (w) => w.charCodeAt(0) === c && startsWithI(text, w, k) && isSpace(at(text, k + w.length)),
    );
    if (!m) break;
    k = keyReach = spaceEnd(text, k + m.length);
  }
  const e = keyEnd(text, k);
  if (e < 0) return -1;
  const close = (keyReach = spaceEnd(text, e));
  return at(text, close) === 0x5d ? close + 1 : -1;
}

/**
 * A virtual key (greedy): the first `[` that starts one. A `[`'s outcome doesn't depend on where
 * the search started: long scans (many modifiers and spaces) are remembered for long texts.
 */
const virtualKey: Matcher = (text, from) => {
  const m = memo(text, "keyman-virtual-key")();
  for (let q = nextOccurrence(text, "[", from); q >= 0; q = nextOccurrence(text, "[", q + 1)) {
    let end = m?.get(q);
    if (end === undefined) {
      end = virtualKeyEnd(text, q);
      if (m && (end - q > 64 || (end < 0 && keyReach - q > 64))) m.set(q, end);
    }
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** `&\w+` */
const headerKeyword: Matcher = (text, from) => {
  for (let q = text.indexOf("&", from); q >= 0; q = text.indexOf("&", q + 1)) {
    let e = q + 1;
    while (e < text.length && isWord(text.charCodeAt(e))) e++;
    if (e > q + 1) return { index: q, length: e - q };
  }
  return null;
};

/**
 * `\b(?:a|b|…)\b` with the `i` flag: at a word start, the first of `list` (in order) with a `\b`
 * after it. Each entry starts and ends with a letter (some hold spaces).
 */
function wordsI(list: readonly string[]): Matcher {
  const byFirst: Array<string[] | undefined> = [];
  for (const w of list) (byFirst[w.charCodeAt(0)] ??= []).push(w);
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      const c = text.charCodeAt(i);
      if (!isWord(c)) continue;
      const candidates = byFirst[lower(c)];
      if (candidates && !isWord(at(text, i - 1))) {
        for (const w of candidates) {
          if (startsWithI(text, w, i) && !isWord(at(text, i + w.length)))
            return { index: i, length: w.length };
        }
      }
      // past the word (no `\b` inside it)
      while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
    }
    return null;
  };
}

const headerStatement = wordsI([
  "bitmap",
  "bitmaps",
  "caps always off",
  "caps on only",
  "copyright",
  "hotkey",
  "language",
  "layout",
  "message",
  "name",
  "shift frees caps",
  "version",
]);

const ruleKeyword = wordsI([
  "any",
  "baselayout",
  "beep",
  "call",
  "context",
  "deadkey",
  "dk",
  "if",
  "index",
  "layer",
  "notany",
  "nul",
  "outs",
  "platform",
  "reset",
  "return",
  "save",
  "set",
  "store",
  "use",
]);

const structuralKeyword = wordsI([
  "ansi",
  "begin",
  "group",
  "match",
  "newcontext",
  "nomatch",
  "postkeystroke",
  "readonly",
  "unicode",
  "using keys",
]);

const TARGETS = ["keyman", "keymanonly", "keymanweb", "kmfl", "weaver"];

/** `\$(?:keyman|keymanonly|keymanweb|kmfl|weaver):` (i flag) */
const compileTarget: Matcher = (text, from) => {
  for (let q = text.indexOf("$", from); q >= 0; q = text.indexOf("$", q + 1)) {
    for (const t of TARGETS) {
      if (startsWithI(text, t, q + 1) && at(text, q + 1 + t.length) === 0x3a)
        return { index: q, length: t.length + 2 };
    }
  }
  return null;
};

const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/** The end of a run of `ok` characters at `i` (at least one), or -1. */
function runEnd(text: string, i: number, ok: (c: number) => boolean): number {
  let e = i;
  while (e < text.length && ok(text.charCodeAt(e))) e++;
  return e > i ? e : -1;
}

/**
 * `\b(?:U\+[\dA-F]+|d\d+|x[\da-f]+|\d+)\b` (i flag). Giving back a run's characters leaves a word
 * character after it, so each alternative takes its whole run or fails.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    if (!isWord(at(text, i - 1))) {
      const l = lower(c);
      const ends = [
        l === 0x75 && at(text, i + 1) === 0x2b ? runEnd(text, i + 2, isHex) : -1,
        l === 0x64 ? runEnd(text, i + 1, isDigit) : -1,
        l === 0x78 ? runEnd(text, i + 1, isHex) : -1,
        runEnd(text, i, isDigit),
      ];
      for (const e of ends) {
        if (e >= 0 && isBoundary(text, e)) return { index: i, length: e - i };
      }
    }
    // past the word (no `\b` inside it)
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

/** `[+>\\$]|\.\.` */
const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x2b || c === 0x3e || c === 0x5c || c === 0x24) return { index: i, length: 1 };
    if (c === 0x2e && at(text, i + 1) === 0x2e) return { index: i, length: 2 };
  }
  return null;
};

export const keyman: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true },
  "virtual-key": { match: virtualKey, greedy: true, alias: "function" },
  "header-keyword": { match: headerKeyword, alias: "bold" },
  "header-statement": { match: headerStatement, alias: "bold" },
  "rule-keyword": { match: ruleKeyword, alias: "keyword" },
  "structural-keyword": { match: structuralKeyword, alias: "keyword" },
  "compile-target": { match: compileTarget, alias: "property" },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("()=,") },
};

export const definition: LanguageDefinition = { prism: "keyman", grammar: keyman };
