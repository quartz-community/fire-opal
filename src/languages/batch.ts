// Batch (Windows .bat/.cmd) as Obsidian has it: prism-batch.js. No other component modifies it,
// and it has no hook. Token types in Obsidian's order. No pattern is greedy.
import {
  at,
  isBoundary,
  isDigit,
  isLineStart,
  isLineTerminator,
  isSpace,
  isWord,
} from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { oneOf } from "../core/match";
import type { LanguageDefinition } from "./definition";
import { memo, nextLineEnd, nextOccurrence } from "../core/textindex";

const QUOTE = 0x22;
const CARET = 0x5e;

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** `[a-z]` with the `i` flag. */
function isLetter(c: number): boolean {
  const l = lower(c);
  return l >= 0x61 && l <= 0x7a;
}

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i < 0 || i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

/** The end of `\S*` from `i`. */
function nonSpaceEnd(text: string, i: number): number {
  while (i < text.length && !isSpace(text.charCodeAt(i))) i++;
  return i;
}

/** The end of `\w*` from `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** The end of `\d*` from `i`. */
function digitEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** The end of `[ \t]*` from `i`. */
function blanksEnd(text: string, i: number): number {
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (c !== 0x20 && c !== 0x09) break;
    i++;
  }
  return i;
}

/** `"[^"]*"` at `i`: the end, or -1 (the first quote after the opening one closes it). */
function plainQuotedEnd(text: string, i: number): number {
  if (at(text, i) !== QUOTE) return -1;
  const close = nextOccurrence(text, '"', i + 1);
  return close < 0 ? -1 : close + 1;
}

// ---------------------------------------------------------------------------------------------
// Strings: `"(?:[\\"]"|[^"])*"(?!")`

/**
 * The body and closing quote of a string, from `j` (just after the opening quote): the end, or -1.
 *
 * The loop is greedy: `\"` and `""` are taken as pairs, any other character but `"` alone. A
 * quote that is no pair's first (a lone one: no `"` after it) closes the string. Without one up to
 * the text's end, the regex backtracks: the last `\"` on the way is taken apart (`\` alone), so
 * that its quote starts a run. The run's quotes after the `\` were taken as pairs, so the run is
 * odd and its last quote now closes the string. No `\"` on the way: no string.
 *
 * The result from a position doesn't depend on where the scan started, so long scans are
 * remembered (from the 65th step on): a close's end, or, without one, the last `\"` found
 * (stored as -(position + 2), or -1 for none; one before the position it is read at isn't on
 * that reader's way, and it keeps its own).
 */
function stringClose(text: string, j: number): number {
  const handle = memo(text, "batch-string");
  let m: Map<number, number> | undefined;
  let path: number[] | undefined;
  let k = j;
  let steps = 0;
  let close = -1;
  let lastPoint = -1;
  const n = text.length;
  for (;;) {
    if (++steps > 64) {
      if (steps === 65) m = handle();
      if (m) {
        const v = m.get(k);
        if (v !== undefined) {
          if (v >= 0) close = v;
          else if (v !== -1 && -v - 2 >= k) lastPoint = -v - 2;
          break;
        }
        (path ??= []).push(k);
      }
    }
    if (k >= n) break;
    const c = text.charCodeAt(k);
    if (c === QUOTE) {
      if (at(text, k + 1) === QUOTE) k += 2;
      else {
        close = k + 1;
        break;
      }
    } else if (c === 0x5c && at(text, k + 1) === QUOTE) {
      lastPoint = k;
      k += 2;
    } else k++;
  }
  if (m && path) {
    const v = close >= 0 ? close : lastPoint >= 0 ? -(lastPoint + 2) : -1;
    for (const p of path) m.set(p, v);
  }
  if (close >= 0) return close;
  if (lastPoint < 0) return -1;
  let r = lastPoint + 1;
  while (at(text, r) === QUOTE) r++;
  return r;
}

const string: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, '"', from); s >= 0; s = nextOccurrence(text, '"', s + 1)) {
    const e = stringClose(text, s + 1);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

// ---------------------------------------------------------------------------------------------
// Bodies

/**
 * `(?:[^^&)\r\n]|\^(?:\r\n|[\s\S]))*` from `i`: the end (`rem`'s and `set`'s bodies). Nothing
 * follows the loop, so its first way out is the match. Not memoized: a body is scanned once per
 * match (a match always follows it).
 */
function bodyEnd(text: string, i: number): number {
  const n = text.length;
  let k = i;
  while (k < n) {
    const c = text.charCodeAt(k);
    if (c === CARET) {
      if (k + 1 >= n) break;
      k += text.charCodeAt(k + 1) === 0x0d && at(text, k + 2) === 0x0a ? 3 : 2;
    } else if (c === 0x26 || c === 0x29 || c === 0x0d || c === 0x0a) break;
    else k++;
  }
  return k;
}

/**
 * `(?:"(?:[\\"]"|[^"])*"(?!")|[^"^&)\r\n]|\^(?:\r\n|[\s\S]))*` from `i`: the end (other
 * commands' bodies). Nothing follows the loop, so its first way out is the match: a quote that
 * starts no string ends it.
 */
function commandBodyEnd(text: string, i: number): number {
  const n = text.length;
  let k = i;
  while (k < n) {
    const c = text.charCodeAt(k);
    if (c === QUOTE) {
      const e = stringClose(text, k + 1);
      if (e < 0) break;
      k = e;
    } else if (c === CARET) {
      if (k + 1 >= n) break;
      k += text.charCodeAt(k + 1) === 0x0d && at(text, k + 2) === 0x0a ? 3 : 2;
    } else if (c === 0x26 || c === 0x29 || c === 0x0d || c === 0x0a) break;
    else k++;
  }
  return k;
}

// ---------------------------------------------------------------------------------------------
// Commands: `((?:^|[&(])[ \t]*)` + a command (`m` flag: `^` at every line's start)

/**
 * A command after the lookbehind `((?:^|[<set>])[ \t]*)`: `core(text, k)` gives the match whose
 * lookbehind ends at `k`, or null. The lookbehind's starts in order (line starts and the set's
 * characters, found by lookup); at a start that is both, `^` first.
 */
function command(set: string, core: (text: string, k: number) => Match | null): Matcher {
  const needles = [...set];
  return (text, from) => {
    const n = text.length;
    if (isLineStart(text, from)) {
      const m = core(text, blanksEnd(text, from));
      if (m) return m;
    }
    const next = needles.map((c) => nextOccurrence(text, c, from));
    // a line terminator at `lt` starts a line at `lt + 1`
    let lt = nextLineEnd(text, from);
    for (;;) {
      let s = n + 1;
      let which = -1;
      for (let i = 0; i < next.length; i++) {
        const q = next[i]!;
        if (q >= 0 && q < s) {
          s = q;
          which = i;
        }
      }
      const lineStart = lt < n ? lt + 1 : n + 1;
      if (lineStart <= n && lineStart <= s) {
        const m = core(text, blanksEnd(text, lineStart));
        if (m) return m;
        lt = nextLineEnd(text, lineStart);
        continue;
      }
      if (which < 0) return null;
      const m = core(text, blanksEnd(text, s + 1));
      if (m) return m;
      next[which] = nextOccurrence(text, needles[which]!, s + 1);
    }
  };
}

/**
 * The value of an option after its `[ :]` at `o`: `[ :](?:"[^"]*"|[^\s"/]\S*)`, the end or -1.
 * Both ways on (another option, or the rest) start with a space, so `\S*` never gives back.
 */
function optionValueEnd(text: string, o: number): number {
  const c = at(text, o);
  if (c !== 0x20 && c !== 0x3a) return -1;
  const v = o + 1;
  const d = at(text, v);
  if (d === QUOTE) return plainQuotedEnd(text, v);
  if (d < 0 || isSpace(d) || d === 0x2f) return -1;
  return nonSpaceEnd(text, v + 1);
}

/**
 * `(?: \/[<cls>](?:[ :](?:"[^"]*"|[^\s"/]\S*))?)*` from `p`, then `rest(text, p)` (an end or
 * -1): the end of the regex's first success, or -1.
 *
 * At an option, the value is tried first. Where a value follows, no option can follow the bare
 * option (that needs ` /`, the value can't start with `/`), so the options form a chain: each
 * one has a single next option, and the fallbacks, latest first, are the rest after the bare
 * option (where a value was possible) and the rest before the option. The result from a position
 * doesn't depend on how it was reached, so it is remembered per position.
 */
function options(
  text: string,
  p: number,
  cls: (c: number) => boolean,
  rest: (text: string, p: number) => number,
  memoName: string,
): number {
  const isOption = (c: number) =>
    at(text, c) === 0x20 && at(text, c + 1) === 0x2f && cls(at(text, c + 2));
  if (!isOption(p)) return rest(text, p);
  const m = memo(text, memoName)();
  const chain: number[] = []; // [position, bare end, value end] per option
  let c = p;
  let tail: number | undefined;
  while (isOption(c)) {
    const known = m?.get(c);
    if (known !== undefined) {
      tail = known;
      break;
    }
    const o = c + 3;
    const v = optionValueEnd(text, o);
    chain.push(c, o, v);
    c = v >= 0 ? v : o;
  }
  let r = tail ?? rest(text, c);
  if (m && tail === undefined) m.set(c, r);
  for (let i = chain.length - 3; i >= 0; i -= 3) {
    const [pos, o, v] = [chain[i]!, chain[i + 1]!, chain[i + 2]!];
    if (r < 0 && v >= 0) r = rest(text, o);
    if (r < 0) r = rest(text, pos);
    m?.set(pos, r);
  }
  return r;
}

/** `[a-z?]` (i flag) */
const isOptionLetterOrQuestion = (c: number) => c === 0x3f || isLetter(c);

/** FOR's rest: ` \S+ in \([^)]+\) do` at `p`, the end or -1. */
function forRest(text: string, p: number): number {
  if (at(text, p) !== 0x20) return -1;
  const e = nonSpaceEnd(text, p + 1);
  if (e === p + 1 || at(text, e) !== 0x20 || !startsWithI(text, "in", e + 1)) return -1;
  if (at(text, e + 3) !== 0x20 || at(text, e + 4) !== 0x28) return -1;
  const close = nextOccurrence(text, ")", e + 5);
  if (close <= e + 5) return -1;
  if (at(text, close + 1) !== 0x20 || !startsWithI(text, "do", close + 2)) return -1;
  return close + 4;
}

/** FOR: `for(?: \/[a-z?](…)?)* \S+ in \([^)]+\) do` (i flag) at `k`. */
const forCore = (text: string, k: number): Match | null => {
  if (!startsWithI(text, "for", k)) return null;
  const end = options(text, k + 3, isOptionLetterOrQuestion, forRest, "batch-for-options");
  return end < 0 ? null : { index: k, length: end - k };
};

/** The right operand: `"[^"]*"|[^\s"]\S*` at `r`, the end or -1. */
function rightOperandEnd(text: string, r: number): number {
  const c = at(text, r);
  if (c === QUOTE) return plainQuotedEnd(text, r);
  if (c < 0 || isSpace(c)) return -1;
  return nonSpaceEnd(text, r + 1);
}

const COMPARISONS = ["equ", "geq", "gtr", "leq", "lss", "neq"];

/** `(?:==| (?:equ|geq|gtr|leq|lss|neq) )` at `k`, then the right operand: the end or -1. */
function comparisonEnd(text: string, k: number): number {
  const c = at(text, k);
  if (c === 0x3d && at(text, k + 1) === 0x3d) return rightOperandEnd(text, k + 2);
  if (
    c === 0x20 &&
    at(text, k + 4) === 0x20 &&
    COMPARISONS.some((w) => startsWithI(text, w, k + 1))
  )
    return rightOperandEnd(text, k + 5);
  return -1;
}

/**
 * IF's condition at `q`: `cmdextversion \d+|defined \w+|errorlevel \d+|exist \S+|(?:"[^"]*"|
 * (?!")(?:(?!==)\S)+)?(?:==| (?:equ|…) )(?:"[^"]*"|[^\s"]\S*)`, the end or -1.
 */
function ifCondition(text: string, q: number): number {
  for (const [w, run] of [
    ["cmdextversion ", digitEnd],
    ["defined ", wordEnd],
    ["errorlevel ", digitEnd],
    ["exist ", nonSpaceEnd],
  ] as const) {
    if (!startsWithI(text, w, q)) continue;
    const e = run(text, q + w.length);
    if (e > q + w.length) return e;
  }
  const c = at(text, q);
  if (c === QUOTE) {
    const e = plainQuotedEnd(text, q);
    if (e >= 0) {
      const r = comparisonEnd(text, e);
      if (r >= 0) return r;
    }
  } else {
    // `(?:(?!==)\S)+`: up to a space or `==`. A shorter run would leave a non-space character
    // that starts no `==` where the comparison has to start.
    let k = q;
    while (k < text.length) {
      const d = text.charCodeAt(k);
      if (isSpace(d) || (d === 0x3d && at(text, k + 1) === 0x3d)) break;
      k++;
    }
    if (k > q) {
      const r = comparisonEnd(text, k);
      if (r >= 0) return r;
    }
  }
  return comparisonEnd(text, q);
}

/** IF's rest: ` (?:not )?` and the condition at `p`, the end or -1. */
function ifRest(text: string, p: number): number {
  if (at(text, p) !== 0x20) return -1;
  if (startsWithI(text, "not ", p + 1)) {
    const e = ifCondition(text, p + 5);
    if (e >= 0) return e;
  }
  return ifCondition(text, p + 1);
}

const ifCore = (text: string, k: number): Match | null => {
  if (!startsWithI(text, "if", k)) return null;
  const end = options(text, k + 2, isOptionLetterOrQuestion, ifRest, "batch-if-options");
  return end < 0 ? null : { index: k, length: end - k };
};

const elseCore = (text: string, k: number): Match | null =>
  startsWithI(text, "else", k) && isBoundary(text, k + 4) ? { index: k, length: 4 } : null;

/** SET's rest: a space and the body. */
const setRest = (text: string, p: number) => (at(text, p) === 0x20 ? bodyEnd(text, p + 1) : -1);

const setCore = (text: string, k: number): Match | null => {
  if (!startsWithI(text, "set", k)) return null;
  const end = options(text, k + 3, isLetter, setRest, "batch-set-options");
  return end < 0 ? null : { index: k, length: end - k };
};

/** `rem\b` and the body. */
const remCore = (text: string, k: number): Match | null =>
  startsWithI(text, "rem", k) && isBoundary(text, k + 3)
    ? { index: k, length: bodyEnd(text, k + 3) - k }
    : null;

/** Other commands: `@?` (in the lookbehind), `\w+\b` and the body. */
const otherCore = (text: string, k: number): Match | null => {
  if (at(text, k) === 0x40 && isWord(at(text, k + 1))) k++;
  if (!isWord(at(text, k))) return null;
  return { index: k, length: commandBodyEnd(text, wordEnd(text, k)) - k };
};

/** `^<prefix>.*` (m flag): the prefix's occurrences, by lookup, the first at a line's start. */
function lineStartThen(prefix: string): Matcher {
  return (text, from) => {
    for (
      let s = nextOccurrence(text, prefix, from);
      s >= 0;
      s = nextOccurrence(text, prefix, s + 1)
    ) {
      if (isLineStart(text, s))
        return { index: s, length: nextLineEnd(text, s + prefix.length) - s };
    }
    return null;
  };
}

// ---------------------------------------------------------------------------------------------
// Inside commands

/** `\b(?:<words>)\b|^<first>\b` (i flag): `words` at a boundary, or `first` at the text's start. */
function keywords(list: readonly string[], first: string): Matcher {
  return (text, from) => {
    for (let s = from; s < text.length; s++) {
      if (!isBoundary(text, s)) continue;
      for (const w of list) {
        if (startsWithI(text, w, s) && isBoundary(text, s + w.length))
          return { index: s, length: w.length };
      }
      if (s === 0 && startsWithI(text, first, 0) && isBoundary(text, first.length))
        return { index: 0, length: first.length };
    }
    return null;
  };
}

/** `^<word>\b` (i flag) */
function startKeyword(word: string): Matcher {
  return (text, from) =>
    from === 0 && startsWithI(text, word, 0) && isBoundary(text, word.length)
      ? { index: 0, length: word.length }
      : null;
}

/** `[a-z-]` (i flag) */
const isLetterOrDash = (c: number) => c === 0x2d || isLetter(c);

/** `\/[a-z?]+(?=[ :]|$):?|-[a-z]\b|--[a-z-]+\b` (i, m flags) at `s`: the end, or -1. */
function parameterEnd(text: string, s: number): number {
  const c = text.charCodeAt(s);
  if (c === 0x2f) {
    let e = s + 1;
    while (e < text.length && isOptionLetterOrQuestion(text.charCodeAt(e))) e++;
    if (e === s + 1) return -1;
    const d = at(text, e);
    if (d === 0x3a) return e + 1;
    return d < 0 || d === 0x20 || isLineTerminator(d) ? e : -1;
  }
  if (c !== 0x2d) return -1;
  const d = at(text, s + 1);
  if (isLetter(d)) return isWord(at(text, s + 2)) ? -1 : s + 2;
  if (d !== 0x2d) return -1;
  let e = s + 2;
  while (e < text.length && isLetterOrDash(text.charCodeAt(e))) e++;
  // the longest run that ends at a `\b`
  for (; e > s + 2; e--) if (isBoundary(text, e)) return e;
  return -1;
}

const parameter: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c !== 0x2f && c !== 0x2d) continue;
    const e = parameterEnd(text, s);
    if (e >= 0) return { index: s, length: e - s };
    if (c === 0x2d && at(text, s + 1) === 0x2d) {
      // `--` and no `\b` up to the run's end: the `-`s after it in the run would need one of
      // those (`-[a-z]\b` too, after its letter), so the search goes on after the run
      let r = s + 2;
      while (r < text.length && isLetterOrDash(text.charCodeAt(r))) r++;
      s = r - 1;
    }
  }
  return null;
};

/** `[~:\w]` */
const isVariableChar = (c: number) => c === 0x7e || c === 0x3a || isWord(c);

/** `%%?[~:\w]+%?|!\S+!` */
const variable: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x25) {
      let k = s + 1;
      if (at(text, k) === 0x25 && isVariableChar(at(text, k + 1))) k++;
      if (!isVariableChar(at(text, k))) continue;
      while (k < n && isVariableChar(text.charCodeAt(k))) k++;
      if (at(text, k) === 0x25) k++;
      return { index: s, length: k - s };
    }
    if (c === 0x21) {
      // `\S+` gives back to the last `!` in the run, after at least one character
      const e = nonSpaceEnd(text, s + 1);
      for (let t = e - 1; t >= s + 2; t--) {
        if (text.charCodeAt(t) === 0x21) return { index: s, length: t + 1 - s };
      }
    }
  }
  return null;
};

/** `(?:\b|-)\d+\b` */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (isDigit(c)) {
      const e = digitEnd(text, s + 1);
      if (!isWord(at(text, s - 1)) && !isWord(at(text, e))) return { index: s, length: e - s };
      // no `\b` inside the digits, and none after them
      s = e - 1;
      continue;
    }
    if (c === 0x2d && isDigit(at(text, s + 1))) {
      const e = digitEnd(text, s + 2);
      if (!isWord(at(text, e))) return { index: s, length: e - s };
    }
  }
  return null;
};

/** `\^|==|\b(?:equ|geq|gtr|leq|lss|neq)\b` (i flag) */
const ifOperator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === CARET) return { index: s, length: 1 };
    if (c === 0x3d && at(text, s + 1) === 0x3d) return { index: s, length: 2 };
    if (
      isBoundary(text, s) &&
      isBoundary(text, s + 3) &&
      COMPARISONS.some((w) => startsWithI(text, w, s))
    )
      return { index: s, length: 3 };
  }
  return null;
};

/** `[*\/%+\-&^|]` */
const isAssignOperator = (c: number) =>
  c === 0x2a ||
  c === 0x2f ||
  c === 0x25 ||
  c === 0x2b ||
  c === 0x2d ||
  c === 0x26 ||
  c === CARET ||
  c === 0x7c;

/** `\w+(?=(?:[*\/%+\-&^|]|<<|>>)?=)` */
const assignedVariable: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    // a shorter run leaves a word character where the lookahead needs an operator or `=`
    const e = wordEnd(text, s + 1);
    const c = at(text, e);
    if (
      (isAssignOperator(c) && at(text, e + 1) === 0x3d) ||
      ((c === 0x3c || c === 0x3e) && at(text, e + 1) === c && at(text, e + 2) === 0x3d) ||
      c === 0x3d
    )
      return { index: s, length: e - s };
    s = e;
  }
  return null;
};

/** `[*\/%+\-&^|]=?|<<=?|>>=?|[!~_=]` */
const setOperator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (isAssignOperator(c)) return { index: s, length: at(text, s + 1) === 0x3d ? 2 : 1 };
    if ((c === 0x3c || c === 0x3e) && at(text, s + 1) === c)
      return { index: s, length: at(text, s + 2) === 0x3d ? 3 : 2 };
    if (c === 0x21 || c === 0x7e || c === 0x5f || c === 0x3d) return { index: s, length: 1 };
  }
  return null;
};

/** `(^\s*):\S+` (m flag): the lookbehind starts at a line's start, at `from` or later. */
const commandLabel: Matcher = (text, from) => {
  const n = text.length;
  let s = from;
  if (!isLineStart(text, s)) {
    const e = nextLineEnd(text, s);
    if (e >= n) return null;
    s = e + 1;
  }
  for (;;) {
    let k = s;
    while (k < n && isSpace(text.charCodeAt(k))) k++;
    if (at(text, k) === 0x3a && k + 1 < n && !isSpace(text.charCodeAt(k + 1)))
      return { index: k, length: nonSpaceEnd(text, k + 1) - k };
    // every line start among the spaces gives the same `:`: the next is after `k`
    if (k >= n) return null;
    const e = nextLineEnd(text, k);
    if (e >= n) return null;
    s = e + 1;
  }
};

/** `^\w+\b` */
const commandKeyword: Matcher = (text, from) =>
  from === 0 && isWord(at(text, 0)) ? { index: 0, length: wordEnd(text, 1) } : null;

// ---------------------------------------------------------------------------------------------

const stringPattern: Pattern = { match: string };
const parameterPattern: Pattern = {
  match: parameter,
  alias: "attr-name",
  inside: { punctuation: { match: oneOf(":") } },
};
const variablePattern: Pattern = { match: variable };
const numberPattern: Pattern = { match: number };

export const batch: Grammar = {
  comment: [{ match: lineStartThen("::") }, { match: command("&(", remCore) }],
  label: { match: lineStartThen(":"), alias: "property" },
  command: [
    {
      match: command("&(", forCore),
      inside: {
        keyword: { match: keywords(["do", "in"], "for") },
        string: stringPattern,
        parameter: parameterPattern,
        variable: variablePattern,
        number: numberPattern,
        punctuation: { match: oneOf("()',") },
      },
    },
    {
      match: command("&(", ifCore),
      inside: {
        keyword: {
          match: keywords(["cmdextversion", "defined", "errorlevel", "exist", "not"], "if"),
        },
        string: stringPattern,
        parameter: parameterPattern,
        variable: variablePattern,
        number: numberPattern,
        operator: { match: ifOperator },
      },
    },
    {
      match: command("&()", elseCore),
      inside: { keyword: { match: startKeyword("else") } },
    },
    {
      match: command("&(", setCore),
      inside: {
        keyword: { match: startKeyword("set") },
        string: stringPattern,
        parameter: parameterPattern,
        variable: [variablePattern, { match: assignedVariable }],
        number: numberPattern,
        operator: { match: setOperator },
        punctuation: { match: oneOf("()',") },
      },
    },
    {
      match: command("&(", otherCore),
      inside: {
        keyword: { match: commandKeyword },
        string: stringPattern,
        parameter: parameterPattern,
        label: { match: commandLabel, alias: "property" },
        variable: variablePattern,
        number: numberPattern,
        operator: { match: oneOf("^") },
      },
    },
  ],
  operator: { match: oneOf("&@") },
  punctuation: { match: oneOf("()'") },
};

export const definition: LanguageDefinition = { prism: "batch", grammar: batch };
