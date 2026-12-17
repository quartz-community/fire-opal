// systemd unit files as Obsidian has them: prism-systemd.js (no other component changes it, no
// hook). Token types in Obsidian's order: `comment`, `section`, `key`, `value` (with its own
// grammar inside) and `punctuation`. All but `punctuation` are greedy.
//
// Every regex here is deterministic once read closely: the only places where backtracking
// changes the result are a line continuation's run of line breaks (`\\[\r\n]+` giving one back
// before a `#` or `;` line it can't take, see `continuation`) and none other (see each matcher).
// The scans whose result doesn't depend on where they started are memoized on the text: the
// next comment, section, key or value from a position, a quoted string's body, a value's body.
import { isLineStart, isLineTerminator, isSpace } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { literal } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const QUOTE = 0x22; // "
const BACKSLASH = 0x5c;
const OPEN = 0x5b; // [
const CLOSE = 0x5d; // ]
const EQUALS = 0x3d;
const CR = 0x0d;
const LF = 0x0a;

/** `[ \t]` */
const isBlank = (c: number) => c === 0x20 || c === 0x09;

/** `[\r\n]` */
const isCrLf = (c: number) => c === CR || c === LF;

/** `[#;]` */
const isCommentStart = (c: number) => c === 0x23 || c === 0x3b;

/** The end of the `[ \t]*` that starts at `i`. */
function skipBlank(text: string, i: number): number {
  while (i < text.length && isBlank(text.charCodeAt(i))) i++;
  return i;
}

/** The first line start (`^` with `m`) after the line that `p` is on, or -1. */
function nextLineStart(text: string, p: number): number {
  const end = nextLineEnd(text, p);
  return end < text.length ? end + 1 : -1;
}

/** The first of `needles` (single characters) at or after `from`, or -1. */
function nextOf(text: string, needles: string[], from: number): number {
  let best = -1;
  for (const s of needles) {
    const i = nextOccurrence(text, s, from);
    if (i >= 0 && (best < 0 || i < best)) best = i;
  }
  return best;
}

/**
 * A scan's step: from position `k`, the next position (>= 0), or `done(result)` when the scan ends
 * there (`result` >= -1).
 */
type Step = (text: string, k: number) => number;
const done = (result: number) => -2 - result;

/** Scans that took more steps than this go on memoized (most end long before). */
const DIRECT_STEPS = 64;

/**
 * Runs `step` from `start` until it is done: a scan whose result from a position doesn't depend on
 * where it started. The first steps run directly (no closure, no memo: the common short scan);
 * a long one goes on through `memoized` under `name`, so a later scan reaching its positions
 * stops there.
 */
function scan(text: string, name: string, start: number, step: Step): number {
  let k = start;
  for (let i = 0; i < DIRECT_STEPS; i++) {
    const next = step(text, k);
    if (next < 0) return -2 - next;
    k = next;
  }
  return memoized(memo(text, name), k, (j) => {
    const next = step(text, j);
    return next < 0 ? { done: -2 - next } : next;
  });
}

/**
 * A step of the search for the leftmost `^` (m flag) at `k` or later where the text has one of
 * `firsts` and `fits(q)` holds: from each candidate character that fails (or isn't at a line
 * start), on to the next line, as nothing else on that line is at a line start.
 */
function lineStartStep(firsts: string[], fits: (text: string, q: number) => boolean): Step {
  return (text, k) => {
    const q = nextOf(text, firsts, k);
    if (q < 0) return done(-1);
    if (isLineStart(text, q) && fits(text, q)) return done(q);
    const p = nextLineStart(text, q);
    return p < 0 ? done(-1) : p;
  };
}

// --- comment -------------------------------------------------------------------------------

const commentStep = lineStartStep(["#", ";"], () => true);

/** `^[;#].*` (m flag) */
const comment: Matcher = (text, from) => {
  const q = scan(text, "systemd-comment", from, commentStep);
  return q < 0 ? null : { index: q, length: nextLineEnd(text, q + 1) - q };
};

// --- section -------------------------------------------------------------------------------

/**
 * The end of `\[[^\n\r\[\]]*\](?=[ \t]*$)` (m flag) at `q` (a `[`), or -1. The class stops at
 * the first `[`, `]`, `\n` or `\r`, which has to be the `]` (no shorter run ends in one); then
 * blanks and the end of a line (U+2028 and U+2029 end one too).
 */
function sectionEnd(text: string, q: number): number {
  let i = q + 1;
  for (; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === OPEN || c === CLOSE || isCrLf(c)) break;
  }
  if (i >= text.length || text.charCodeAt(i) !== CLOSE) return -1;
  const b = skipBlank(text, i + 1);
  return b >= text.length || isLineTerminator(text.charCodeAt(b)) ? i + 1 : -1;
}

const sectionStep = lineStartStep(["["], (text, q) => sectionEnd(text, q) >= 0);

/** `^\[[^\n\r\[\]]*\](?=[ \t]*$)` (m flag) */
const section: Matcher = (text, from) => {
  const q = scan(text, "systemd-section", from, sectionStep);
  return q < 0 ? null : { index: q, length: sectionEnd(text, q) - q };
};

/** `^\[|\]$` (no `m`): a `[` at the start of the text, or a `]` at its end. */
const sectionPunctuation: Matcher = (text, from) => {
  const n = text.length;
  if (from === 0 && n > 0 && text.charCodeAt(0) === OPEN) return { index: 0, length: 1 };
  if (n > 0 && n - 1 >= from && text.charCodeAt(n - 1) === CLOSE)
    return { index: n - 1, length: 1 };
  return null;
};

/** `[\s\S]+` */
const sectionName: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

// --- key -----------------------------------------------------------------------------------

/** The end of the `[^\s=]+` that starts at `i` (`i` itself when there is none). */
function keyEnd(text: string, i: number): number {
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (c === EQUALS || isSpace(c)) break;
    i++;
  }
  return i;
}

/**
 * Whether `^[^\s=]+(?=[ \t]*=)` matches at the line start `p`. Giving characters of the name back
 * never helps: the lookahead needs a blank or `=` next, and the name has neither.
 */
function keyFits(text: string, p: number): boolean {
  const e = keyEnd(text, p);
  if (e === p) return false;
  const b = skipBlank(text, e);
  return b < text.length && text.charCodeAt(b) === EQUALS;
}

/** A step of the search for a key: from line start to line start. */
const keyStep: Step = (text, k) => {
  const p = isLineStart(text, k) ? k : nextLineStart(text, k);
  if (p < 0) return done(-1);
  if (keyFits(text, p)) return done(p);
  const next = nextLineStart(text, p);
  return next < 0 ? done(-1) : next;
};

/** `^[^\s=]+(?=[ \t]*=)` (m flag) */
const key: Matcher = (text, from) => {
  const q = scan(text, "systemd-key", from, keyStep);
  return q < 0 ? null : { index: q, length: keyEnd(text, q) - q };
};

// --- value ---------------------------------------------------------------------------------

/**
 * The end of `"(?:[^\r\n"\\]|\\(?:[^\r]|\r\n?))*"(?!\S)` at `q` (a `"`), or -1. The body is
 * deterministic: `\` always starts an escape (the first alternative excludes it), so the loop
 * stops at the first unescaped `"`, `\r` or `\n`, at a `\` that ends the text, or at the end; the
 * closing quote can only be there (giving iterations back lands on a character or a `\`, never
 * on a `"`). Where the body ends doesn't depend on where it started: memoized.
 */
function quotedEnd(text: string, q: number): number {
  const n = text.length;
  const stop = scan(text, "systemd-quoted", q + 1, quotedStep);
  if (stop >= n || text.charCodeAt(stop) !== QUOTE) return -1;
  return stop + 1 >= n || isSpace(text.charCodeAt(stop + 1)) ? stop + 1 : -1;
}

/**
 * A step of a quoted string's body: past a run of `[^\r\n"\\]` or one escape, or done where the
 * loop stops.
 */
const quotedStep: Step = (text, k) => {
  const n = text.length;
  let i = k;
  for (; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === QUOTE || c === BACKSLASH || isCrLf(c)) break;
  }
  if (i > k) return i;
  if (k >= n || text.charCodeAt(k) !== BACKSLASH || k + 1 >= n) return done(k);
  if (text.charCodeAt(k + 1) !== CR) return k + 2;
  return k + 2 < n && text.charCodeAt(k + 2) === LF ? k + 3 : k + 2;
};

/** The end of the `[\r\n]*` that starts at `i`. */
function crLfRunEnd(text: string, i: number): number {
  while (i < text.length && isCrLf(text.charCodeAt(i))) i++;
  return i;
}

/** Outcome of a chain of comment lines: the success end (>= 0), or how it failed (< 0). */
const FAIL_NO_LONG_RUN = -1;
const failAt = (runEnd: number) => -2 - runEnd;

/**
 * `(?:[#;].*[\r\n]+)*(?![#;])` from `c` (right after a run of line breaks), each `[\r\n]+` taken
 * whole: where it ends if it succeeds there, or, when it stops at a `#` or `;` line it can't take
 * (one that ends at U+2028, U+2029 or the end of the text), the end of the last run of two or
 * more line breaks in it, encoded by `failAt` (or `FAIL_NO_LONG_RUN`). Each position's outcome
 * follows from the next one's, so the outcomes of every position a walk passes are remembered:
 * comment lines after continuations are walked once, however many values reach them.
 */
function commentLines(text: string, c: number): number {
  const n = text.length;
  const m = memo(text, "systemd-comment-lines")();
  const path: number[] = [];
  const runEnds: number[] = [];
  let outcome: number;
  for (let i = c; ;) {
    const known = m?.get(i);
    if (known !== undefined) {
      outcome = known;
      break;
    }
    if (i >= n || !isCommentStart(text.charCodeAt(i))) {
      outcome = i;
      break;
    }
    const e = nextLineEnd(text, i + 1);
    if (e >= n || !isCrLf(text.charCodeAt(e))) {
      outcome = FAIL_NO_LONG_RUN;
      break;
    }
    const r = crLfRunEnd(text, e);
    path.push(i);
    runEnds.push(r - e >= 2 ? r : -1);
    i = r;
  }
  // back along the path: a failure takes the last long run at or after each position
  for (let k = path.length - 1; k >= 0; k--) {
    if (outcome === FAIL_NO_LONG_RUN && runEnds[k]! >= 0) outcome = failAt(runEnds[k]!);
    m?.set(path[k]!, outcome);
  }
  return outcome;
}

/**
 * The end of `\\[\r\n]+(?:[#;].*[\r\n]+)*(?![#;])` at `b` (a `\`), or -1. Each run of line breaks
 * is taken whole, then comment lines (`.*` up to a line terminator, which has to be `\r` or `\n`
 * followed by more of them). If what follows is a `#` or `;` (a comment line that ends at U+2028,
 * U+2029 or the end of the text), the regex backtracks to the last run of two or more line
 * breaks and gives one back: the match then ends before that run's last one. With no such run it
 * fails.
 */
function continuation(text: string, b: number): number {
  const c = crLfRunEnd(text, b + 1);
  if (c === b + 1) return -1;
  const outcome = commentLines(text, c);
  if (outcome >= 0) return outcome;
  if (outcome !== FAIL_NO_LONG_RUN) return -2 - outcome - 1;
  return c - (b + 1) >= 2 ? c - 1 : -1;
}

/**
 * One iteration of `(?:[^\s\\]|[ \t]+(?:(?![ \t"])|Q)|\\[\r\n]+(?:[#;].*[\r\n]+)*(?![#;]))` at
 * `k`: where it ends, or -1. A run of blanks is taken whole (giving one back leaves a blank
 * next, which both of its continuations refuse).
 */
function valueIteration(text: string, k: number): number {
  if (k >= text.length) return -1;
  const c = text.charCodeAt(k);
  if (c === BACKSLASH) return continuation(text, k);
  if (!isSpace(c)) return k + 1;
  if (!isBlank(c)) return -1;
  const r = skipBlank(text, k);
  if (r >= text.length || text.charCodeAt(r) !== QUOTE) return r;
  return quotedEnd(text, r);
}

/**
 * A step of the value's loop: past a run of `[^\s\\]` (one iteration each) or one other
 * iteration, or done where no iteration matches.
 */
const valueStep: Step = (text, k) => {
  let i = k;
  for (; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === BACKSLASH || isSpace(c)) break;
  }
  if (i > k) return i;
  const next = valueIteration(text, k);
  return next < 0 ? done(k) : next;
};

/** Where the value's loop that starts at `k` ends (it depends on `k` alone). */
function valueEnd(text: string, k: number): number {
  return scan(text, "systemd-value", k, valueStep);
}

/**
 * Where the part of a value before its loop ends, the value starting at `q` (after `=[ \t]*`):
 * `(?!\s)` and then a quoted string or `(?=[^"\r\n])`; -1 if there is no value.
 */
function valueHead(text: string, q: number): number {
  if (q >= text.length) return -1;
  const c = text.charCodeAt(q);
  if (isSpace(c)) return -1;
  return c === QUOTE ? quotedEnd(text, q) : q;
}

/** A step of the search for a value: from `=` to `=`. */
const valueStartStep: Step = (text, k) => {
  const at = nextOccurrence(text, "=", k);
  if (at < 0) return done(-1);
  return valueHead(text, skipBlank(text, at + 1)) >= 0 ? done(at) : at + 1;
};

/**
 * `(=[ \t]*(?!\s))(?:Q|(?=[^"\r\n]))(?:…)*` with `Q` the quoted string: from `=` to `=`, the first
 * one that starts a value (memoized: the answer from a position doesn't depend on the start).
 * The match can be empty (`=\x`: the loop takes nothing).
 */
const value: Matcher = (text, from) => {
  const e = scan(text, "systemd-value-start", from, valueStartStep);
  if (e < 0) return null;
  const start = skipBlank(text, e + 1);
  const loop = valueHead(text, start);
  return { index: start, length: valueEnd(text, loop) - start };
};

/**
 * `(^|\s)"(?:[^\r\n"\\]|\\(?:[^\r]|\r\n?))*"(?!\S)` (no `m`): a quoted string at the start of
 * the text or after whitespace; the lookbehind starts at `from` or later.
 */
const quoted: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    if (q === 0 ? from !== 0 : q - 1 < from || !isSpace(text.charCodeAt(q - 1))) continue;
    const end = quotedEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** `\\$` (m flag): a `\` before a line terminator or at the end. */
const valuePunctuation: Matcher = (text, from) => {
  for (let b = text.indexOf("\\", from); b >= 0; b = text.indexOf("\\", b + 1)) {
    if (b + 1 >= text.length || isLineTerminator(text.charCodeAt(b + 1)))
      return { index: b, length: 1 };
  }
  return null;
};

const BOOLEANS = ["false", "no", "off", "on", "true", "yes"];

/** `^(?:false|no|off|on|true|yes)$` (no `m`): the whole text is one of them. */
const boolean: Matcher = (text, from) =>
  from === 0 && BOOLEANS.includes(text) ? { index: 0, length: text.length } : null;

// Prism's grammar shares one comment pattern between the top level and the value's inside.
const commentPattern: Pattern = { match: comment, greedy: true };

export const systemd: Grammar = {
  comment: commentPattern,
  section: {
    match: section,
    greedy: true,
    inside: {
      punctuation: { match: sectionPunctuation },
      "section-name": { match: sectionName, alias: "selector" },
    },
  },
  key: { match: key, greedy: true, alias: "attr-name" },
  value: {
    match: value,
    greedy: true,
    alias: "attr-value",
    inside: {
      comment: commentPattern,
      quoted: { match: quoted, greedy: true },
      punctuation: { match: valuePunctuation },
      boolean: { match: boolean, greedy: true },
    },
  },
  punctuation: { match: literal("=") },
};

export const definition: LanguageDefinition = { prism: "systemd", grammar: systemd };
