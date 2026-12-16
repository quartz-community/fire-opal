// Makefile as Obsidian has it: prism-makefile.js (no other component changes it, no hook). Token
// types in Obsidian's order. `string` is the only greedy pattern, so a rematch retries only
// `comment`.
import { at, isBoundary, isLineStart, isSpace, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import {
  located,
  memo,
  memoized,
  nextLineEnd,
  nextOccurrence,
  type MemoHandle,
} from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const CR = 0x0d;
const LF = 0x0a;
const DOLLAR = 0x24;
const COLON = 0x3a;
const EQUALS = 0x3d;
const OPEN_PAREN = 0x28;
const OPEN_BRACE = 0x7b;

/** `[ \t]` */
const isBlank = (c: number) => c === 0x20 || c === 0x09;

/** The next CR or LF at `k` or after, or -1. */
function nextBreak(text: string, k: number): number {
  const lf = nextOccurrence(text, "\n", k);
  const cr = nextOccurrence(text, "\r", k);
  return lf < 0 ? cr : cr < 0 || lf < cr ? lf : cr;
}

/** Whether an odd run of backslashes ends right before `i`. */
function escaped(text: string, i: number): boolean {
  let r = i;
  while (r > 0 && text.charCodeAt(r - 1) === BACKSLASH) r--;
  return (i - r) % 2 === 1;
}

/**
 * The body `(?:\\(?:\r\n|[\s\S])|[^\\\r\n])*` (a comment's) or `(?:\\(?:\r\n|[\s\S])|(?!Q)[^\\\r\n])*`
 * (a string's, quote Q) is a chain of units with one choice each (`\` before CR LF takes both),
 * so the units reach the first of a run of backslashes (the character before it is no
 * backslash, or the body's start, after a `#` or a quote) and then every other one: a CR, LF or
 * quote is escaped (the second character of a unit) exactly when an odd run of backslashes ends
 * before it. One step of the scan from `k`: from the next CR, LF (or `stop`, a quote) to the one
 * after it if that is escaped, or `{ done }` with the first that isn't (-1: none). Where the scan
 * from a position ends doesn't depend on where it started, so long scans are memoized.
 */
function bodyStep(text: string, k: number, stop: string): number | { done: number } {
  let e = nextBreak(text, k);
  if (stop) {
    const s = nextOccurrence(text, stop, k);
    if (s >= 0 && (e < 0 || s < e)) e = s;
  }
  if (e < 0) return { done: -1 };
  if (!escaped(text, e)) return { done: e };
  return text.charCodeAt(e) === CR && at(text, e + 1) === LF ? e + 2 : e + 1;
}

/**
 * `memoized` for a scan whose steps are lookups (each costs about what a memo lookup does), so it
 * records from its second step on rather than after many: a scan from every quote of
 * `"a\"a\"a\…` would otherwise take 64 steps each before meeting the memo.
 */
function memoizedJumps(
  handle: MemoHandle,
  start: number,
  step: (k: number) => number | { done: number },
): number {
  let m: Map<number, number> | undefined;
  let path: number[] | undefined;
  let k = start;
  let result: number;
  for (let steps = 1; ; steps++) {
    if (steps === 2) m = handle();
    if (m) {
      const known = m.get(k);
      if (known !== undefined) {
        result = known;
        break;
      }
      (path ??= []).push(k);
    }
    const next = step(k);
    if (typeof next !== "number") {
      result = next.done;
      break;
    }
    k = next;
  }
  if (m && path) for (const p of path) m.set(p, result);
  return result;
}

/**
 * The end of a comment's body that starts at `k` in `text`: its first CR or LF that isn't
 * escaped, or the end of the text, less a last backslash that the units reach (it has nothing to
 * escape). Scanned (and memoized) on the text `text` is a fragment of (a rematch gives `comment`
 * new fragments, each up to a string): where that scan passes the fragment's end, the
 * fragment's body ends there, again less a last backslash the units reach.
 */
function commentBodyEnd(text: string, k: number): number {
  const [root, offset] = located(text);
  const e = memoizedJumps(memo(root, "makefile-comment"), k + offset, (p) => bodyStep(root, p, ""));
  if (e >= 0 && e <= offset + text.length) return e - offset;
  return escaped(text, text.length) ? text.length - 1 : text.length;
}

/** `(^|[^\\])#(?:\\(?:\r\n|[\s\S])|[^\\\r\n])*` (lookbehind, `^` without `m`) */
const comment: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "#", from); q >= 0; q = nextOccurrence(text, "#", q + 1)) {
    if (q === 0 ? from !== 0 : q - 1 < from || text.charCodeAt(q - 1) === BACKSLASH) continue;
    return { index: q, length: commentBodyEnd(text, q + 1) - q };
  }
  return null;
};

/**
 * `(["'])(?:\\(?:\r\n|[\s\S])|(?!\1)[^\\\r\n])*\1` at `q` (a quote): the end, or -1. Giving
 * units back can't put a quote next (an escaped quote is no unit start), so the first quote the
 * units reach closes it; a CR or LF they reach first, or the end, fails it.
 */
function stringEnd(text: string, q: number): number {
  const quote = text[q]!;
  const e = memoizedJumps(memo(text, quote === '"' ? "makefile-dq" : "makefile-sq"), q + 1, (k) =>
    bodyStep(text, k, quote),
  );
  return e >= 0 && text[e] === quote ? e + 1 : -1;
}

/** `string[0]` (greedy): the first quote that starts a closed string. */
const string: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "'", from);
  while (dq >= 0 || sq >= 0) {
    const q = sq < 0 || (dq >= 0 && dq < sq) ? dq : sq;
    const end = stringEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
    if (q === dq) dq = nextOccurrence(text, '"', q + 1);
    else sq = nextOccurrence(text, "'", q + 1);
  }
  return null;
};

/** `[^:#=\s]` */
const isNameChar = (c: number) => c !== COLON && c !== 0x23 && c !== EQUALS && !isSpace(c);

/**
 * The end of the `[^:#=\s]*` that starts at `k`: memoized on the text `text` is a fragment of
 * (`.Aa` repeated starts a run at every `.`, each to the same end), cut at the fragment's end.
 */
function nameRunEnd(text: string, k: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "makefile-name"), k + offset, (p) =>
    p < root.length && isNameChar(root.charCodeAt(p)) ? p + 1 : { done: p },
  );
  return Math.min(e - offset, text.length);
}

/** `(?=\s*:(?!=))` at `i` (`\s*` gives back only spaces, never a `:`) */
function colonFollows(text: string, i: number): boolean {
  const k = skipSpace(text, i);
  return at(text, k) === COLON && at(text, k + 1) !== EQUALS;
}

/** `\.[A-Z][^:#=\s]+(?=\s*:(?!=))`: the run can't stop earlier (it would stop before a run character, not `\s*:`). */
const builtinTarget: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, ".", from); q >= 0; q = nextOccurrence(text, ".", q + 1)) {
    const c = at(text, q + 1);
    if (c < 0x41 || c > 0x5a) continue;
    const e = nameRunEnd(text, q + 2);
    if (e > q + 2 && colonFollows(text, e)) return { index: q, length: e - q };
  }
  return null;
};

/**
 * `^(?:[^:=\s]|[ \t]+(?![\s:]))+(?=\s*:(?!=))` (m flag) from the line start `p`: the end, or -1.
 * A blank run is taken whole or not at all (giving one back leaves a blank next). The loop runs
 * as far as it can; an earlier stop is followed by a loop character, which is neither `\s` nor
 * `:` (a taken blank run is followed by neither), so only the longest can be followed by `\s*:`.
 */
function targetEnd(text: string, p: number): number {
  const n = text.length;
  let i = p;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (isBlank(c)) {
      let r = i + 1;
      while (r < n && isBlank(text.charCodeAt(r))) r++;
      if (r < n) {
        const d = text.charCodeAt(r);
        if (d === COLON || isSpace(d)) break;
      }
      i = r;
    } else if (c === COLON || c === EQUALS || isSpace(c)) break;
    else i++;
  }
  return i > p && colonFollows(text, i) ? i : -1;
}

/** `target[0]`: the first line start (from `from` on) that starts a target. */
const target: Matcher = (text, from) => {
  let p = from;
  if (!isLineStart(text, p)) {
    const e = nextLineEnd(text, p);
    if (e >= text.length) return null;
    p = e + 1;
  }
  for (;;) {
    const end = targetEnd(text, p);
    if (end >= 0) return { index: p, length: end - p };
    // no line terminator before the loop's stop: the line's end is after it
    const e = nextLineEnd(text, p);
    if (e >= text.length) return null;
    p = e + 1;
  }
};

/** `[^(){}:#=\s]` */
const isVariableChar = (c: number) =>
  c !== OPEN_PAREN &&
  c !== 0x29 &&
  c !== OPEN_BRACE &&
  c !== 0x7d &&
  c !== COLON &&
  c !== 0x23 &&
  c !== EQUALS &&
  !isSpace(c);

/**
 * `\$+(?:(?!\$)[^(){}:#=\s]+|\([@*%<^+?][DF]\)|(?=[({]))` (`automatic`: with the middle
 * alternative). `\$+` takes the whole run (giving one back leaves a `$` next, which no alternative
 * accepts), so a run that fails fails from each of its `$`s: skipped whole.
 */
function variable(automatic: boolean): Matcher {
  return (text, from) => {
    const n = text.length;
    for (let s = nextOccurrence(text, "$", from); s >= 0;) {
      let r = s + 1;
      while (r < n && text.charCodeAt(r) === DOLLAR) r++;
      const c = at(text, r);
      if (c >= 0 && isVariableChar(c)) {
        let e = r + 1;
        while (e < n && isVariableChar(text.charCodeAt(e))) e++;
        return { index: s, length: e - s };
      }
      if (
        automatic &&
        c === OPEN_PAREN &&
        "@*%<^+?".includes(text[r + 1] ?? "") &&
        (text[r + 2] === "D" || text[r + 2] === "F") &&
        text[r + 3] === ")"
      )
        return { index: s, length: r + 4 - s };
      if (c === OPEN_PAREN || c === OPEN_BRACE) return { index: s, length: r - s };
      s = nextOccurrence(text, "$", r);
    }
    return null;
  };
}

const KEYWORDS = words([
  "define",
  "else",
  "endef",
  "endif",
  "export",
  "ifdef",
  "ifndef",
  "ifeq",
  "ifneq",
  "include",
  "override",
  "private",
  "sinclude",
  "undefine",
  "unexport",
  "vpath",
]);

/**
 * `-include\b|\b(?:define|…|vpath)\b`: the leftmost of both (`-include` at `i` comes before
 * `include` at `i + 1`).
 */
const keyword: Matcher = (text, from) => {
  const word = KEYWORDS(text, from);
  const limit = word ? word.index : text.length;
  for (
    let q = nextOccurrence(text, "-include", from);
    q >= 0 && q < limit;
    q = nextOccurrence(text, "-include", q + 1)
  ) {
    if (isBoundary(text, q + 8)) return { index: q, length: 8 };
  }
  return word;
};

// the names in the regex's order, the optional parts expanded (longest first, as tried)
const FUNCTIONS = [
  "abspath",
  "addsuffix",
  "and",
  "basename",
  "call",
  "dir",
  "error",
  "eval",
  "file",
  "filter-out",
  "filter",
  "findstring",
  "firstword",
  "flavor",
  "foreach",
  "guile",
  "if",
  "info",
  "join",
  "lastword",
  "load",
  "notdir",
  "or",
  "origin",
  "patsubst",
  "realpath",
  "shell",
  "sort",
  "strip",
  "subst",
  "suffix",
  "value",
  "warning",
  "wildcard",
  "wordlist",
  "words",
  "word",
];

/** `(\()(?:abspath|…|word(?:list|s)?)(?=[ \t])` (lookbehind) */
const fn: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "(", from); q >= 0; q = nextOccurrence(text, "(", q + 1)) {
    for (const f of FUNCTIONS) {
      if (text.startsWith(f, q + 1) && isBlank(at(text, q + 1 + f.length)))
        return { index: q + 1, length: f.length };
    }
  }
  return null;
};

/** `(?:::|[?:+!])?=|[|@]` */
const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x7c || c === 0x40 || c === EQUALS) return { index: i, length: 1 };
    if (c === COLON && at(text, i + 1) === COLON && at(text, i + 2) === EQUALS)
      return { index: i, length: 3 };
    if ((c === 0x3f || c === COLON || c === 0x2b || c === 0x21) && at(text, i + 1) === EQUALS)
      return { index: i, length: 2 };
  }
  return null;
};

export const makefile: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  "builtin-target": { match: builtinTarget, alias: "builtin" },
  target: {
    match: target,
    alias: "symbol",
    inside: { variable: { match: variable(false) } },
  },
  variable: { match: variable(true) },
  keyword: { match: keyword },
  function: { match: fn },
  operator: { match: operator },
  punctuation: { match: oneOf(":;(){}") },
};

export const definition: LanguageDefinition = { prism: "makefile", grammar: makefile };
