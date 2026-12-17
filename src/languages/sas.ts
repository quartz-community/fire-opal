// SAS as Obsidian has it: prism-sas.js (no other component changes it, no hook). Token types in
// Obsidian's order. `string` is the only greedy pattern (at the top and inside). PROC SQL, PROC
// GROOVY and PROC LUA embed SQL, Groovy and Lua (Prism's own grammars of those languages).
import { at, isDigit, isLineStart, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import {
  located,
  memo,
  memoized,
  nextBlockClose,
  nextLineEnd,
  nextOccurrence,
} from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { groovy } from "./groovy";
import { lua } from "./lua";
import { ACTION_SETS, GLOBAL_STATEMENTS, KEYWORDS, MACRO_KEYWORDS } from "./sas-words";
import { sql } from "./sql";

const DQ = 0x22; // "
const SQ = 0x27; // '
const SEMI = 0x3b; // ;
const EQUALS = 0x3d; // =
const PERCENT = 0x25; // %
const DOT = 0x2e; // .
const DOLLAR = 0x24; // $
const OPEN_PAREN = 0x28; // (
const CLOSE_PAREN = 0x29; // )

// ------------------------------------------------------------------------------------ helpers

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

/** The end of the `\w` run that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the `\s` run that starts at `i`. */
function spaceEnd(text: string, i: number): number {
  while (i < text.length && isSpace(text.charCodeAt(i))) i++;
  return i;
}

/** The word at `i` (a `\w` run), in lower case. */
function wordAt(text: string, i: number, end: number): string {
  return text.slice(i, end).toLowerCase();
}

/** The first line start (`^` with `m`) at `i` or later, or -1. */
function nextLineStart(text: string, i: number): number {
  if (isLineStart(text, i)) return i;
  const t = nextLineEnd(text, i);
  return t < text.length ? t + 1 : -1;
}

// The next line terminator, by native searches for each of the four, each remembered for the
// text it was made in (a pattern's pass over a fragment asks for line after line).
const TERMINATORS = ["\n", "\r", "\u2028", "\u2029"];
let terminatorsOf: string | undefined;
const terminatorFrom = [0, 0, 0, 0];
const terminatorAt = [-1, -1, -1, -1];

/** The first line terminator at `i` or later, or the text's length. */
function nextTerminator(text: string, i: number): number {
  if (text !== terminatorsOf) {
    terminatorsOf = text;
    terminatorAt.fill(-1);
  }
  let best = text.length;
  for (let k = 0; k < 4; k++) {
    // the first one at `terminatorFrom[k]` or later is `terminatorAt[k]`: also from `i` if in between
    if (!(i >= terminatorFrom[k]! && i <= terminatorAt[k]!)) {
      const p = text.indexOf(TERMINATORS[k]!, i);
      terminatorFrom[k] = i;
      terminatorAt[k] = p < 0 ? text.length : p;
    }
    if (terminatorAt[k]! < best) best = terminatorAt[k]!;
  }
  return best;
}

/** The first line start at `i` or later (for a pattern's own pass over a fragment), or -1. */
function firstLineStart(text: string, i: number): number {
  return isLineStart(text, i) ? i : lineAfter(text, i);
}

/** The first line start after `l`, or -1. */
function lineAfter(text: string, l: number): number {
  const t = nextTerminator(text, l);
  return t < text.length ? t + 1 : -1;
}

/** The first `"` or `'` at `from` or later, or -1. */
function nextQuote(text: string, from: number): number {
  const d = nextChar(text, DQ, from);
  const s = nextChar(text, SQ, from);
  return d < 0 ? s : s < 0 ? d : Math.min(d, s);
}

/** Characters read directly before a search looks the rest up. */
const NEAR = 32;

/**
 * `text.indexOf(c, from)`: the next few characters read directly (a quote is usually near), the
 * rest by lookup (`nextOccurrence`: a character that doesn't occur costs no scan).
 */
function nextChar(text: string, c: number, from: number): number {
  const near = Math.min(text.length, from + NEAR);
  for (let i = from; i < near; i++) if (text.charCodeAt(i) === c) return i;
  return near >= text.length ? -1 : nextOccurrence(text, String.fromCharCode(c), near);
}

/** The first characters of `words`. */
function firstLetters(words: Iterable<string>): string {
  let out = "";
  for (const w of words) if (!out.includes(w[0]!)) out += w[0]!;
  return out;
}

const lowerSet = (list: readonly string[]) => new Set(list.map((w) => w.toLowerCase()));
const KEYWORD_SET = lowerSet(KEYWORDS);
const GLOBAL_SET = lowerSet(GLOBAL_STATEMENTS.filter((w) => !w.startsWith("%")));
const GLOBAL_MACROS = lowerSet(
  GLOBAL_STATEMENTS.filter((w) => w.startsWith("%")).map((w) => w.slice(1)),
);
const MACRO_SET = lowerSet(MACRO_KEYWORDS);
const ACTION_SET = lowerSet(ACTION_SETS);
const ACTION_MAX = Math.max(...ACTION_SETS.map((w) => w.length));

// ------------------------------------------------------------------------------------ strings

/**
 * The end of the run of `q` that starts at `k`. Memoized: a long run of quotes is read once,
 * however many strings start inside it.
 */
function runEnd(root: string, k: number, q: number): number {
  return memoized(memo(root, `sas-run-${q}`), k, (j) =>
    j < root.length && root.charCodeAt(j) === q ? j + 1 : { done: j },
  );
}

/**
 * `"(?:""|[^"])*"(?!")` (or with `'`) at `q` in the whole text: the end, or -1. The loop takes
 * doubled quotes, so in each run of quotes it takes pairs; a run of odd length leaves its last
 * quote, which closes the string (nothing after it is a quote). A run of even length is taken
 * whole. Giving pairs back can't close it (the quote after a given-back pair's first half is a
 * quote). So the string ends after the first run of odd length (counted from the body's start).
 * Where that is doesn't depend on where the string started: memoized.
 */
function stringEndRoot(root: string, q: number): number {
  const c = root.charCodeAt(q);
  // a short string: read directly
  const near = Math.min(root.length, q + 1 + NEAR);
  for (let k = q + 1; k < near;) {
    if (root.charCodeAt(k) !== c) {
      k++;
      continue;
    }
    let e = k + 1;
    while (e < near && root.charCodeAt(e) === c) e++;
    if (e === near && near < root.length) break;
    if ((e - k) & 1) return e;
    k = e;
  }
  // read to the text's end without a closing run
  if (near === root.length) return -1;
  const ch = c === DQ ? '"' : "'";
  return memoized(memo(root, `sas-string-${c}`), q + 1, (k) => {
    const p = nextOccurrence(root, ch, k);
    if (p < 0) return { done: -1 };
    const e = runEnd(root, p, c);
    return (e - p) & 1 ? { done: e } : e;
  });
}

/**
 * {@link stringEndRoot} in `text`, a fragment of the text being tokenized (Prism's patterns that
 * aren't greedy see only the fragment): its scan in the whole text, mapped back. The fragment's
 * runs of quotes are the whole text's, but the last one stops at the fragment's end, so an end
 * inside the fragment stands, and otherwise the string fails or closes at the fragment's very
 * end (its last run cut there to an odd length). That last case is left out (-1): every caller
 * needs something after the string (`numeric-constant`'s and `datetime`'s letter, another unit
 * and an `endsubmit;`), and there is nothing.
 */
function stringEnd(text: string, q: number): number {
  const [root, offset] = located(text);
  const e = stringEndRoot(root, q + offset);
  return e >= 0 && e <= offset + text.length ? e - offset : -1;
}

/** A quoted string at the first quote from `from` on that starts one, then `suffix`. */
function quoted(suffix: (text: string, end: number) => number): Matcher {
  return (text, from) => {
    let d = nextChar(text, DQ, from);
    let s = nextChar(text, SQ, from);
    while (d >= 0 || s >= 0) {
      let q: number;
      if (s < 0 || (d >= 0 && d < s)) {
        q = d;
        d = nextChar(text, DQ, d + 1);
      } else {
        q = s;
        s = nextChar(text, SQ, s + 1);
      }
      const e = stringEnd(text, q);
      if (e < 0) continue;
      const x = suffix(text, e);
      if (x >= 0) return { index: q, length: e + x - q };
    }
    return null;
  };
}

/** `string`: `"(?:""|[^"])*"(?!")|'(?:''|[^'])*'(?!')` */
const string = quoted(() => 0);

/** `numeric-constant`: a string, then `[bx]` (case matters). */
const numericConstant = quoted((text, e) => {
  const c = at(text, e);
  return c === 0x62 || c === 0x78 ? 1 : -1;
});

/** `datetime`: a string, then `dt?` or `t` (case matters). */
const datetime = quoted((text, e) => {
  const c = at(text, e);
  if (c === 0x64) return at(text, e + 1) === 0x74 ? 2 : 1;
  return c === 0x74 ? 1 : -1;
});

/**
 * `(?:"…"|'…'|[^;"'])+;` from `k` (any number of units here; the caller checks there is one):
 * where the units stop in the whole text — a `;`, a quote that starts no string, or the end.
 * Units have no choices, so that doesn't depend on where they started: memoized.
 */
function statementStopRoot(root: string, k: number): number {
  return memoized(memo(root, "sas-statement"), k, (j) => {
    if (j >= root.length) return { done: j };
    const c = root.charCodeAt(j);
    if (c === SEMI) return { done: j };
    if (c === DQ || c === SQ) {
      const e = stringEndRoot(root, j);
      return e < 0 ? { done: j } : e;
    }
    const s = nextOccurrence(root, ";", j);
    const q = nextQuote(root, j);
    const next = s < 0 ? q : q < 0 ? s : Math.min(s, q);
    return next < 0 ? root.length : next;
  });
}

/**
 * The end (after its `;`) of `(?:"…"|'…'|[^;"'])+;` at `k`, or -1. Scanned in the whole text: a
 * unit that ends inside the fragment is the same there, and one that crosses its end can't lead
 * to a `;` inside it, so a `;` inside the fragment stands and anything else fails.
 */
function statementEnd(text: string, k: number): number {
  const [root, offset] = located(text);
  const s = statementStopRoot(root, k + offset);
  if (s <= k + offset || s >= offset + text.length || root.charCodeAt(s) !== SEMI) return -1;
  return s + 1 - offset;
}

// --------------------------------------------------------------------------- lookbehind forms

/**
 * `(^|\s)core` (`eq`: `((?:^|\s)=?)core`), `^` at the text's start only, or at every line start
 * with `multiline`. `core(text, w)` returns the end of a match at `w`, or -1; the token starts
 * at `w` (the lookbehind removed).
 */
function afterSpace(
  eq: boolean,
  multiline: boolean,
  starts: string,
  core: (text: string, w: number) => number,
): Matcher {
  // the characters a match can start with (either case): `core` is tried only there
  const first = new Uint8Array(128);
  for (const ch of starts) {
    first[ch.toLowerCase().charCodeAt(0)] = 1;
    first[ch.toUpperCase().charCodeAt(0)] = 1;
  }
  const can = (text: string, w: number) => {
    const c = at(text, w);
    return c >= 0 && c < 128 && first[c] === 1;
  };
  return (text, from) => {
    const tryAt = (w: number): Match | null => {
      if (eq && at(text, w) === EQUALS && can(text, w + 1)) {
        const e = core(text, w + 1);
        if (e >= 0) return { index: w + 1, length: e - w - 1 };
      }
      if (!can(text, w)) return null;
      const e = core(text, w);
      return e >= 0 ? { index: w, length: e - w } : null;
    };
    const n = text.length;
    for (let i = from; i <= n; i++) {
      if (i === 0 || (multiline && isLineStart(text, i))) {
        const m = tryAt(i);
        if (m) return m;
      }
      if (i === n) break;
      const c = text.charCodeAt(i);
      if ((c <= 0x20 || c >= 0xa0) && isSpace(c)) {
        const m = tryAt(i + 1);
        if (m) return m;
      }
    }
    return null;
  };
}

// ---------------------------------------------------------------------------------- datalines

/** Whether `[ \t]*` back from `w` reaches a line start at `from` or later. */
function indentedLineStart(text: string, w: number, from: number): boolean {
  if (w < from) return false;
  let k = w;
  while (k > from && (text.charCodeAt(k - 1) === 0x20 || text.charCodeAt(k - 1) === 0x09)) k--;
  return isLineStart(text, k);
}

/**
 * `[\s\S]+?^[ \t]*;` from `p` (just after a `;`) in the whole text: the end of the first line
 * that is `[ \t]*;`, or -1. A `;` with only spaces and tabs back to a line start; the lazy loop's
 * first character is the `;` before `p`, never a line's end, so any such line counts. Memoized.
 */
function datalinesEndRoot(root: string, p: number): number {
  return memoized(memo(root, "sas-datalines"), p, (k) => {
    const s = nextOccurrence(root, ";", k);
    if (s < 0) return { done: -1 };
    let j = s;
    while (j > 0 && (root.charCodeAt(j - 1) === 0x20 || root.charCodeAt(j - 1) === 0x09)) j--;
    return isLineStart(root, j) ? { done: s + 1 } : s + 1;
  });
}

function datalinesEnd(text: string, p: number): number {
  const [root, offset] = located(text);
  const e = datalinesEndRoot(root, p + offset);
  return e >= 0 && e <= offset + text.length ? e - offset : -1;
}

/** `^([ \t]*)(?:cards|(?:data)?lines);[\s\S]+?^[ \t]*;` (im) */
const datalines: Matcher = (text, from) => {
  for (let j = nextOccurrence(text, ";", from); j >= 0; j = nextOccurrence(text, ";", j + 1)) {
    let w = -1;
    if (startsWithI(text, "datalines", j - 9) && indentedLineStart(text, j - 9, from)) w = j - 9;
    else if (
      (startsWithI(text, "cards", j - 5) || startsWithI(text, "lines", j - 5)) &&
      indentedLineStart(text, j - 5, from)
    )
      w = j - 5;
    if (w < 0) continue;
    const e = datalinesEnd(text, j + 1);
    // no `[ \t]*;` line after this one: none after a later one either
    if (e < 0) return null;
    return { index: w, length: e - w };
  }
  return null;
};

/** `datalines`' `keyword`: `^(?:cards|(?:data)?lines)` (i) */
const datalinesKeyword: Matcher = (text, from) => {
  if (from !== 0) return null;
  for (const w of ["cards", "datalines", "lines"]) {
    if (startsWithI(text, w, 0)) return { index: 0, length: w.length };
  }
  return null;
};

// -------------------------------------------------------------------------------------- procs

/**
 * The end of `^(?:proc\s+\w+|data|quit|run);` at `l` (`run` only `withRun`), or -1.
 */
function terminatorEnd(text: string, l: number, withRun: boolean): number {
  if (startsWithI(text, "proc", l)) {
    const k = spaceEnd(text, l + 4);
    if (k === l + 4) return -1;
    const e = wordEnd(text, k);
    return e > k && at(text, e) === SEMI ? e + 1 : -1;
  }
  for (const w of withRun ? ["data;", "quit;", "run;"] : ["quit;", "data;"]) {
    if (startsWithI(text, w, l)) return l + w.length;
  }
  return -1;
}

/** The first line start at `k` or later where a terminator is, in the whole text, or -1. */
function procEndRoot(root: string, k: number, withRun: boolean): number {
  return memoized(memo(root, withRun ? "sas-proc-end" : "sas-proc-cas-end"), k, (j) => {
    const l = nextLineStart(root, j);
    if (l < 0) return { done: -1 };
    if (terminatorEnd(root, l, withRun) >= 0) return { done: l };
    const t = nextLineEnd(root, l);
    return t < root.length ? t + 1 : { done: -1 };
  });
}

/**
 * `[\s\S]+?(?=^(?:proc\s+\w+|data|quit|run);|(?![\s\S]))` from `p` (just after a `;`): the end
 * of the body, or -1 (it needs a character). A terminator the fragment cuts is none there, and
 * no other line start before the cut is one (the terminator's `\s+` and `\w+` hold no `;`): the
 * body then runs to the fragment's end.
 */
function procBodyEnd(text: string, p: number, withRun: boolean): number {
  if (p >= text.length) return -1;
  const [root, offset] = located(text);
  const l = procEndRoot(root, p + offset, withRun);
  const end = offset + text.length;
  if (l >= 0 && terminatorEnd(root, l, withRun) <= end) return l - offset;
  return text.length;
}

/**
 * `^proc\s+<name>(?:\s+[\w|=]+)?;` at `l`: the end, or -1. `names` in the regex's order.
 */
function procHeaderEnd(text: string, l: number, names: readonly string[]): number {
  if (!startsWithI(text, "proc", l)) return -1;
  const k = spaceEnd(text, l + 4);
  if (k === l + 4) return -1;
  for (const name of names) {
    if (!startsWithI(text, name, k)) continue;
    const e = k + name.length;
    if (at(text, e) === SEMI) return e + 1;
    const s = spaceEnd(text, e);
    if (s === e) continue;
    let r = s;
    while (r < text.length) {
      const c = text.charCodeAt(r);
      if (isWord(c) || c === 0x7c || c === EQUALS) r++;
      else break;
    }
    if (r > s && at(text, r) === SEMI) return r + 1;
  }
  return -1;
}

/** `proc-sql`, `proc-groovy`, `proc-lua`, `proc-cas`: a header's line, then its body. */
function procBlock(names: readonly string[], withRun: boolean): Matcher {
  return (text, from) => {
    for (let l = firstLineStart(text, from); l >= 0; l = lineAfter(text, l)) {
      const p = procHeaderEnd(text, l, names);
      if (p >= 0) {
        const e = procBodyEnd(text, p, withRun);
        if (e >= 0) return { index: p, length: e - p };
      }
    }
    return null;
  };
}

/** `(^proc\s+\w+\s+)(?!\s)(?:[^;"']|"…"|'…')+;` (im) */
const procArgs: Matcher = (text, from) => {
  for (let l = firstLineStart(text, from); l >= 0; l = lineAfter(text, l)) {
    if (startsWithI(text, "proc", l)) {
      const k = spaceEnd(text, l + 4);
      const w = wordEnd(text, k);
      const p = spaceEnd(text, w);
      if (k > l + 4 && w > k && p > w) {
        const e = statementEnd(text, p);
        if (e >= 0) return { index: p, length: e - p };
      }
    }
  }
  return null;
};

/** `sql`'s statement words: the ends of every way `(?:select|…|update)` matches at `w`. */
function sqlStatementEnds(text: string, w: number): number[] {
  const ends: number[] = [];
  const spaced = (k: number, word: string): number => {
    const s = spaceEnd(text, k);
    return s > k && startsWithI(text, word, s) ? s + word.length : -1;
  };
  if (startsWithI(text, "select", w)) ends.push(w + 6);
  if (startsWithI(text, "alter", w)) {
    const e = spaced(w + 5, "table");
    if (e >= 0) ends.push(e);
  }
  for (const verb of ["create", "describe", "drop"]) {
    if (!startsWithI(text, verb, w)) continue;
    const s = spaceEnd(text, w + verb.length);
    if (s === w + verb.length) continue;
    if (startsWithI(text, "index", s)) ends.push(s + 5);
    if (startsWithI(text, "table", s)) {
      const e = spaced(s + 5, "constraints");
      if (e >= 0) ends.push(e);
      ends.push(s + 5);
    }
    if (startsWithI(text, "view", s)) ends.push(s + 4);
  }
  if (startsWithI(text, "create", w)) {
    const u = spaced(w + 6, "unique");
    const e = u >= 0 ? spaced(u, "index") : -1;
    if (e >= 0) ends.push(e);
  }
  if (startsWithI(text, "insert", w)) {
    const e = spaced(w + 6, "into");
    if (e >= 0) ends.push(e);
  }
  if (startsWithI(text, "update", w)) ends.push(w + 6);
  return ends;
}

/**
 * `proc-sql`'s `sql`: `^[ \t]*(?:select|…|update)(?:"…"|'…'|[^;"'])+;` (im). Every way the words
 * match is followed by the same units to the same `;` (the words are units too): it matches if
 * one of them leaves at least one unit.
 */
const sqlStatement: Matcher = (text, from) => {
  for (let l = firstLineStart(text, from); l >= 0; l = lineAfter(text, l)) {
    let w = l;
    while (w < text.length && (text.charCodeAt(w) === 0x20 || text.charCodeAt(w) === 0x09)) w++;
    for (const e of sqlStatementEnds(text, w)) {
      const end = statementEnd(text, e);
      if (end >= 0) return { index: l, length: end - l };
    }
  }
  return null;
};

/**
 * The first unit boundary at `k` or later (on the units' path in the whole text) where
 * `endsubmit;` follows, or -1: `(?:"…"|'…'|[^"'])+?(?=endsubmit;)` after its first unit.
 * Memoized (the path from a position doesn't depend on where it started).
 */
function endsubmitRoot(root: string, k: number): number {
  return memoized(memo(root, "sas-submit"), k, (j) => {
    if (startsWithI(root, "endsubmit;", j)) return { done: j };
    if (j >= root.length) return { done: -1 };
    const c = root.charCodeAt(j);
    if (c === DQ || c === SQ) {
      const e = stringEndRoot(root, j);
      return e < 0 ? { done: -1 } : e;
    }
    // the next quote, or the next place an `endsubmit;` could start (9 before a `;`)
    const q = nextQuote(root, j + 1);
    const s = nextOccurrence(root, ";", j + 10);
    const b = s < 0 ? -1 : s - 9;
    const next = q < 0 ? b : b < 0 ? q : Math.min(q, b);
    return next < 0 ? { done: -1 } : next;
  });
}

/** The lazy body from `p`: the position of its `endsubmit;`, or -1. */
function submitBodyEnd(text: string, p: number): number {
  if (p >= text.length) return -1;
  const c = text.charCodeAt(p);
  let u = p + 1;
  if (c === DQ || c === SQ) {
    u = stringEnd(text, p);
    if (u < 0) return -1;
  }
  const [root, offset] = located(text);
  const b = endsubmitRoot(root, u + offset);
  return b >= 0 && b + 10 <= offset + text.length ? b - offset : -1;
}

const SUBMIT_OPTIONS = ["load", "norun", "parseonly"];

/**
 * `proc-groovy`'s `groovy` and `proc-lua`'s `lua`:
 * `(^[ \t]*submit(?:\s+(?:load|norun|parseonly))?)(?:"…"|'…'|[^"'])+?(?=endsubmit;)` (im). With
 * the option first; without it, the body starts before the option.
 */
const submitBlock: Matcher = (text, from) => {
  for (let l = firstLineStart(text, from); l >= 0; l = lineAfter(text, l)) {
    let w = l;
    while (w < text.length && (text.charCodeAt(w) === 0x20 || text.charCodeAt(w) === 0x09)) w++;
    if (startsWithI(text, "submit", w)) {
      const p0 = w + 6;
      const s = spaceEnd(text, p0);
      if (s > p0) {
        for (const o of SUBMIT_OPTIONS) {
          if (!startsWithI(text, o, s)) continue;
          const b = submitBodyEnd(text, s + o.length);
          if (b >= 0) return { index: s + o.length, length: b - s - o.length };
        }
      }
      const b = submitBodyEnd(text, p0);
      if (b >= 0) return { index: p0, length: b - p0 };
    }
  }
  return null;
};

// ------------------------------------------------------------------------------------- macros

/** `((?:^|\s|=|\())%(?:ABORT|…|WINDOW)\b` (i) */
const macroKeyword: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "%", from); q >= 0; q = nextOccurrence(text, "%", q + 1)) {
    if (q !== 0) {
      if (q - 1 < from) continue;
      const b = text.charCodeAt(q - 1);
      if (!isSpace(b) && b !== EQUALS && b !== OPEN_PAREN) continue;
    }
    const e = wordEnd(text, q + 1);
    if (e > q + 1 && MACRO_SET.has(wordAt(text, q + 1, e))) return { index: q, length: e - q };
  }
  return null;
};

/** `&[a-z_]\w*` (i) */
const macroVariable: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "&", from); q >= 0; q = nextOccurrence(text, "&", q + 1)) {
    const c = at(text, q + 1);
    if (c === 0x5f || isLetter(c)) return { index: q, length: wordEnd(text, q + 1) - q };
  }
  return null;
};

const QUOTING = ["bquote", "nrbquote", "nrquote", "nrstr", "quote", "str"];

/**
 * `.*?(?:[^%]\))` from `k` in the whole text: the end, or -1. The lazy `.*?` stops at the first
 * character other than `%` that a `)` follows; it can't pass a line terminator (but the `[^%]`
 * can be one). Memoized.
 */
function quotingEndRoot(root: string, k: number): number {
  return memoized(memo(root, "sas-quoting"), k, (j) => {
    if (j >= root.length) return { done: -1 };
    const c = root.charCodeAt(j);
    if (c !== PERCENT && at(root, j + 1) === CLOSE_PAREN) return { done: j + 2 };
    return isLineTerminator(c) ? { done: -1 } : j + 1;
  });
}

/** `((?:^|\s|=))%(?:BQUOTE|NRBQUOTE|NRQUOTE|NRSTR|QUOTE|STR)\(.*?(?:[^%]\))` (i) */
const macroStringFunctions: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "%", from); q >= 0; q = nextOccurrence(text, "%", q + 1)) {
    if (q !== 0) {
      if (q - 1 < from) continue;
      const b = text.charCodeAt(q - 1);
      if (!isSpace(b) && b !== EQUALS) continue;
    }
    for (const f of QUOTING) {
      if (!startsWithI(text, f, q + 1) || at(text, q + 1 + f.length) !== OPEN_PAREN) continue;
      const [root, offset] = located(text);
      const e = quotingEndRoot(root, q + f.length + 2 + offset);
      if (e >= 0 && e <= offset + text.length) return { index: q, length: e - offset - q };
      break;
    }
  }
  return null;
};

/** `macro-string-functions`' `function`: `%(?:BQUOTE|…|STR)` (i) */
const quotingFunction: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "%", from); q >= 0; q = nextOccurrence(text, "%", q + 1)) {
    for (const f of QUOTING) {
      if (startsWithI(text, f, q + 1)) return { index: q, length: f.length + 1 };
    }
  }
  return null;
};

/** `%['"()<>=¬^~;,#]` */
const escapedChar: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "%", from); q >= 0; q = nextOccurrence(text, "%", q + 1)) {
    const c = text[q + 1];
    if (c !== undefined && "'\"()<>=¬^~;,#".includes(c)) return { index: q, length: 2 };
  }
  return null;
};

/** `^%<word>[^;]+(?=;)` (im): `macro-declaration`, `macro-end`. */
function macroLine(word: string): Matcher {
  return (text, from) => {
    for (let q = nextOccurrence(text, "%", from); q >= 0; q = nextOccurrence(text, "%", q + 1)) {
      if (!isLineStart(text, q) || !startsWithI(text, word, q + 1)) continue;
      const p = q + 1 + word.length;
      const s = nextOccurrence(text, ";", p);
      if (s < 0) return null;
      if (s > p) return { index: q, length: s - q };
    }
    return null;
  };
}

/** `%<word>` (i), anywhere. */
function percentWord(word: string): Matcher {
  return (text, from) => {
    for (let q = nextOccurrence(text, "%", from); q >= 0; q = nextOccurrence(text, "%", q + 1)) {
      if (startsWithI(text, word, q + 1)) return { index: q, length: word.length + 1 };
    }
    return null;
  };
}

/** `%_\w+(?=\()` */
const macro: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "%_", from); q >= 0; q = nextOccurrence(text, "%_", q + 1)) {
    const e = wordEnd(text, q + 2);
    if (e > q + 2 && at(text, e) === OPEN_PAREN) return { index: q, length: e - q };
  }
  return null;
};

// ---------------------------------------------------------------------------- runs of a class

/** The end of a run of `inClass` from `k` in the whole text, memoized under `name`. */
function classRunRoot(root: string, k: number, name: string, inClass: (c: number) => boolean) {
  return memoized(memo(root, name), k, (j) =>
    j < root.length && inClass(root.charCodeAt(j)) ? j + 1 : { done: j },
  );
}

/** The run of `inClass` from `k`, then a `;`: the `;`'s position, or -1. */
function classRunThenSemicolon(
  text: string,
  k: number,
  name: string,
  inClass: (c: number) => boolean,
): number {
  const [root, offset] = located(text);
  const e = classRunRoot(root, k + offset, name, inClass);
  return e < offset + text.length && root.charCodeAt(e) === SEMI ? e - offset : -1;
}

/** `[-\w\s/*.$&]` */
function isInputChar(c: number): boolean {
  return (
    isWord(c) ||
    isSpace(c) ||
    c === 0x2d ||
    c === 0x2f ||
    c === 0x2a ||
    c === DOT ||
    c === DOLLAR ||
    c === 0x26
  );
}

/** `\binput\s[-\w\s/*.$&]+;` (i) */
const input: Matcher = (text, from) => {
  for (let s = from; s + 6 < text.length; s++) {
    if (lower(text.charCodeAt(s)) !== 0x69 || isWord(at(text, s - 1))) continue;
    if (!startsWithI(text, "input", s) || !isSpace(text.charCodeAt(s + 5))) continue;
    const e = classRunThenSemicolon(text, s + 6, "sas-input", isInputChar);
    if (e > s + 6) return { index: s, length: e + 1 - s };
  }
  return null;
};

/** `input`'s `input`: `^input` (i) */
const inputKeyword: Matcher = (text, from) =>
  from === 0 && startsWithI(text, "input", 0) ? { index: 0, length: 5 } : null;

/** `[-'"|/\\<>*+=:()\w\s]` */
function isOptionsChar(c: number): boolean {
  return (
    isWord(c) || isSpace(c) || (c < 0x80 && "-'\"|/\\<>*+=:()".includes(String.fromCharCode(c)))
  );
}

/** `(^options)[-'"|/\\<>*+=:()\w\s]*(?=;)` (im) */
const optionsArgs: Matcher = (text, from) => {
  for (let l = firstLineStart(text, from); l >= 0; l = lineAfter(text, l)) {
    if (startsWithI(text, "options", l)) {
      const e = classRunThenSemicolon(text, l + 7, "sas-options", isOptionsChar);
      if (e >= 0) return { index: l + 7, length: e - l - 7 };
    }
  }
  return null;
};

// ---------------------------------------------------------------------------------- CAS actions

/** `(?:<action sets>)\.[a-z]+\b` at `w` (the set's name a whole `\w` run): the end, or -1. */
function actionEnd(text: string, w: number, d: number): number {
  if (at(text, d) !== DOT || !ACTION_SET.has(wordAt(text, w, d))) return -1;
  let e = d + 1;
  while (e < text.length && isLetter(text.charCodeAt(e))) e++;
  return e > d + 1 && !isWord(at(text, e)) ? e : -1;
}

/** `(^|\s)(?:action\s+)?(?:<action sets>)\.[a-z]+\b[^;]+` (i) */
const casActions = afterSpace(false, false, firstLetters(["action", ...ACTION_SETS]), (text, w) => {
  let k = w;
  if (startsWithI(text, "action", w)) {
    const s = spaceEnd(text, w + 6);
    if (s > w + 6) k = s;
  }
  const e = actionEnd(text, k, wordEnd(text, k));
  if (e < 0 || e >= text.length || text.charCodeAt(e) === SEMI) return -1;
  const s = nextOccurrence(text, ";", e);
  return s < 0 ? text.length : s;
});

/** `cas-actions`' `keyword`: `(?:<action sets>)\.[a-z]+\b` (i), anywhere (inside a word too). */
const actionKeyword: Matcher = (text, from) => {
  for (let d = nextOccurrence(text, ".", from); d >= 0; d = nextOccurrence(text, ".", d + 1)) {
    let b = d;
    while (b > from && d - b < ACTION_MAX && isWord(text.charCodeAt(b - 1))) b--;
    for (let s = b; s < d; s++) {
      const e = actionEnd(text, s, d);
      if (e >= 0) return { index: s, length: e - s };
      // the same letters follow every name before this `.`
      if (ACTION_SET.has(wordAt(text, s, d))) break;
    }
  }
  return null;
};

/** `cas-actions`' `action`: `(?:action)` (i), anywhere. */
const actionWord: Matcher = (text, from) => {
  for (let s = from; s + 6 <= text.length; s++) {
    if (lower(text.charCodeAt(s)) === 0x61 && startsWithI(text, "action", s))
      return { index: s, length: 6 };
  }
  return null;
};

// ------------------------------------------------------------------------------------ comments

/** `\/\*[\s\S]*?\*\/` */
const blockComment: Matcher = (text, from) => {
  const q = nextOccurrence(text, "/*", from);
  if (q < 0) return null;
  const close = nextBlockClose(text, q + 2);
  return close < 0 ? null : { index: q, length: close + 2 - q };
};

/**
 * `(^[ \t]*|;\s*)\*[^;]*;` (m): a `*` after spaces and tabs at a line's start, or after a `;`
 * and spaces, both starting at `from` or later; up to the next `;`.
 */
const statementComment: Matcher = (text, from) => {
  for (let a = nextOccurrence(text, "*", from); a >= 0; a = nextOccurrence(text, "*", a + 1)) {
    let k = a;
    while (k > from && (text.charCodeAt(k - 1) === 0x20 || text.charCodeAt(k - 1) === 0x09)) k--;
    let ok = isLineStart(text, k);
    if (!ok) {
      k = a;
      while (k > from && isSpace(text.charCodeAt(k - 1))) k--;
      ok = k - 1 >= from && text.charCodeAt(k - 1) === SEMI;
    }
    if (!ok) continue;
    const s = nextOccurrence(text, ";", a + 1);
    if (s < 0) return null;
    return { index: a, length: s + 1 - a };
  }
  return null;
};

const comment: Pattern[] = [{ match: blockComment }, { match: statementComment }];

// ------------------------------------------------------------------------- functions, formats

/** `%?\b\w+(?=\()` */
const func: Matcher = (text, from) => {
  for (let p = nextOccurrence(text, "(", from); p >= 0; p = nextOccurrence(text, "(", p + 1)) {
    let w = p;
    while (w > 0 && isWord(text.charCodeAt(w - 1))) w--;
    if (w === p || w < from) continue;
    if (w - 1 >= from && text.charCodeAt(w - 1) === PERCENT)
      return { index: w - 1, length: p - w + 1 };
    return { index: w, length: p - w };
  }
  return null;
};

/** `\b(?:format|put)` at `s` (a word start): the keyword's length, or 0. */
function formatWord(text: string, s: number): number {
  if (startsWithI(text, "format", s)) return 6;
  if (startsWithI(text, "put", s)) return 3;
  return 0;
}

/** `[\w'$.]` */
function isFormatChar(c: number): boolean {
  return isWord(c) || c === SQ || c === DOLLAR || c === DOT;
}

/** Word starts from `from` on whose letter is f or p (where `format` and `put` can start). */
function formatStarts(text: string, from: number, f: (s: number) => Match | null): Match | null {
  for (let s = from; s < text.length; s++) {
    const c = lower(text.charCodeAt(s));
    if ((c !== 0x66 && c !== 0x70) || isWord(at(text, s - 1))) continue;
    const m = f(s);
    if (m) return m;
  }
  return null;
}

/** `\b(?:format|put)\b=?[\w'$.]+` (i) */
const format: Matcher = (text, from) =>
  formatStarts(text, from, (s) => {
    const n = formatWord(text, s);
    if (!n || isWord(at(text, s + n))) return null;
    const run = (k: number) => {
      let e = k;
      while (e < text.length && isFormatChar(text.charCodeAt(e))) e++;
      return e;
    };
    let k = s + n;
    if (at(text, k) === EQUALS) {
      const e = run(k + 1);
      if (e > k + 1) return { index: s, length: e - s };
    }
    const e = run(k);
    return e > k ? { index: s, length: e - s } : null;
  });

/** `format`'s `keyword`: `^(?:format|put)(?==)` (i) */
const formatKeyword: Matcher = (text, from) => {
  if (from !== 0) return null;
  const n = formatWord(text, 0);
  return n && at(text, n) === EQUALS ? { index: 0, length: n } : null;
};

/** `altformat`'s `keyword`: `^(?:format|put)` (i) */
const altformatKeyword: Matcher = (text, from) => {
  if (from !== 0) return null;
  const n = formatWord(text, 0);
  return n ? { index: 0, length: n } : null;
};

/** `format`'s `format`: `(?:\w|\$\d)+\.\d?` */
const formatName: Matcher = (text, from) => {
  const unit = (k: number) => {
    const c = at(text, k);
    if (isWord(c)) return k + 1;
    return c === DOLLAR && isDigit(at(text, k + 1)) ? k + 2 : -1;
  };
  for (let s = from; s < text.length; s++) {
    let e = unit(s);
    if (e < 0) continue;
    for (let n = unit(e); n >= 0; n = unit(e)) e = n;
    if (at(text, e) === DOT)
      return { index: s, length: e + 1 + (isDigit(at(text, e + 1)) ? 1 : 0) - s };
    s = e;
  }
  return null;
};

/** `altformat`'s `format`: `[\w$]+\.\d?` */
const altformatName: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c) && c !== DOLLAR) continue;
    let e = s + 1;
    while (e < text.length && (isWord(text.charCodeAt(e)) || text.charCodeAt(e) === DOLLAR)) e++;
    if (at(text, e) === DOT)
      return { index: s, length: e + 1 + (isDigit(at(text, e + 1)) ? 1 : 0) - s };
    s = e;
  }
  return null;
};

/** `[\s\w$.]` */
function isAltformatChar(c: number): boolean {
  return isWord(c) || isSpace(c) || c === DOLLAR || c === DOT;
}

/**
 * `\b(?:format|put)\s+[\w']+(?:\s+[$.\w]+)+(?=;)` (i). Spaces separate the runs, so the split is
 * forced: the first run of `[\w']`, then at least one run of `[$.\w]`, the last right before a
 * `;`. Past the first run, the characters up to the `;` are `[\s\w$.]` (scanned in the whole
 * text, memoized).
 */
const altformat: Matcher = (text, from) =>
  formatStarts(text, from, (s) => {
    const n = formatWord(text, s);
    if (!n) return null;
    const a0 = spaceEnd(text, s + n);
    if (a0 === s + n) return null;
    let a1 = a0;
    while (a1 < text.length && (isWord(text.charCodeAt(a1)) || text.charCodeAt(a1) === SQ)) a1++;
    if (a1 === a0 || !isSpace(at(text, a1))) return null;
    const e = classRunThenSemicolon(text, a1, "sas-altformat", isAltformatChar);
    if (e < 0 || isSpace(text.charCodeAt(e - 1))) return null;
    return { index: s, length: e - s };
  });

// -------------------------------------------------------------------------- statements, words

/** `(^|\s)(?:proc\s+\w+|data(?!=)|quit|run)\b` (i) */
const step = afterSpace(false, false, "pdqr", (text, w) => {
  if (startsWithI(text, "proc", w)) {
    const k = spaceEnd(text, w + 4);
    const e = wordEnd(text, k);
    if (k > w + 4 && e > k) return e;
  }
  const e = wordEnd(text, w);
  const word = wordAt(text, w, e);
  if (word === "data") return at(text, e) === EQUALS ? -1 : e;
  return word === "quit" || word === "run" ? e : -1;
});

/** `((?:^|\s)=?)(?:after|…|yaxisopts)\b` (i) */
const keyword = afterSpace(true, false, firstLetters(["data", "then", ...KEYWORDS]), (text, w) => {
  const e = wordEnd(text, w);
  if (e === w) return -1;
  const word = wordAt(text, w, e);
  const then = (next: string) => {
    const s = spaceEnd(text, e);
    if (s === e) return -1;
    const f = wordEnd(text, s);
    return wordAt(text, s, f) === next ? f : -1;
  };
  if (word === "do") {
    const f = then("over");
    return f >= 0 ? f : e;
  }
  if (word === "then") {
    const f = then("do");
    return f >= 0 ? f : e;
  }
  if (word === "data") return at(text, e) === EQUALS ? e : -1;
  return KEYWORD_SET.has(word) ? e : -1;
});

/** `((?:^|\s)=?)(?:catname|…|title\d?)\b` (i) */
const globalStatements = afterSpace(true, false, firstLetters(GLOBAL_STATEMENTS), (text, w) => {
  if (at(text, w) === PERCENT) {
    const e = wordEnd(text, w + 1);
    return GLOBAL_MACROS.has(wordAt(text, w + 1, e)) ? e : -1;
  }
  const e = wordEnd(text, w);
  if (e === w) return -1;
  const word = wordAt(text, w, e);
  if (word === "checkpoint" && at(text, e) === 0x20) {
    const f = wordEnd(text, e + 1);
    return wordAt(text, e + 1, f) === "execute_always" ? f : -1;
  }
  return GLOBAL_SET.has(word) ? e : -1;
});

/** `(^|\s)(?:submit(?:\s+(?:load|norun|parseonly))?|endsubmit)\b` (i) */
const submitStatement = afterSpace(false, false, "se", (text, w) => {
  const e = wordEnd(text, w);
  const word = wordAt(text, w, e);
  if (word === "endsubmit") return e;
  if (word !== "submit") return -1;
  const s = spaceEnd(text, e);
  if (s > e) {
    const f = wordEnd(text, s);
    if (SUBMIT_OPTIONS.includes(wordAt(text, s, f))) return f;
  }
  return e;
});

const SQL_STATEMENTS = new Set([
  "begin",
  "commit",
  "exec",
  "execute",
  "reset",
  "rollback",
  "validate",
]);

/** `(^|\s)(?:disconnect\s+from|begin|commit|exec(?:ute)?|reset|rollback|validate)\b` (i) */
const sqlStatements = afterSpace(
  false,
  false,
  firstLetters(["disconnect", ...SQL_STATEMENTS]),
  (text, w) => {
    const e = wordEnd(text, w);
    const word = wordAt(text, w, e);
    if (word === "disconnect") {
      const s = spaceEnd(text, e);
      const f = wordEnd(text, s);
      return s > e && wordAt(text, s, f) === "from" ? f : -1;
    }
    return SQL_STATEMENTS.has(word) ? e : -1;
  },
);

/** `[^;]+` from `k`: the end (the next `;`, or the text's end), or -1 for no character. */
function toSemicolon(text: string, k: number): number {
  if (k >= text.length || text.charCodeAt(k) === SEMI) return -1;
  const s = nextOccurrence(text, ";", k);
  return s < 0 ? text.length : s;
}

/** `((?:^|\s)=?)saveresult\s[^;]+` (im) */
const statementVar = afterSpace(true, true, "s", (text, w) =>
  startsWithI(text, "saveresult", w) && isSpace(at(text, w + 10)) ? toSemicolon(text, w + 11) : -1,
);

/** `statement-var`'s `statement`: `^saveresult\s+\S+` (i) */
const saveresultStatement: Matcher = (text, from) => {
  if (from !== 0 || !startsWithI(text, "saveresult", 0)) return null;
  const s = spaceEnd(text, 10);
  let e = s;
  while (e < text.length && !isSpace(text.charCodeAt(e))) e++;
  return s > 10 && e > s ? { index: 0, length: e } : null;
};

/** `^(?:saveresult)` (i) */
const saveresultKeyword: Matcher = (text, from) =>
  from === 0 && startsWithI(text, "saveresult", 0) ? { index: 0, length: 10 } : null;

const STATEMENTS = ["default", "unset", "set", "on", "output", "upload"];

/** `((?:^|\s)=?)(?:default|(?:un)?set|on|output|upload)[^;]+` (im) */
const statement = afterSpace(true, true, firstLetters(STATEMENTS), (text, w) => {
  for (const s of STATEMENTS) if (startsWithI(text, s, w)) return toSemicolon(text, w + s.length);
  return -1;
});

const OPERATOR_WORDS = new Set(["eq", "ge", "gt", "in", "le", "lt", "ne", "not"]);

/** `\b(?:eq|ge|gt|in|le|lt|ne|not)\b` (i): a whole word. */
const operatorKeyword: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    const e = wordEnd(text, s);
    if (
      (s === 0 || !isWord(text.charCodeAt(s - 1))) &&
      e - s <= 3 &&
      OPERATOR_WORDS.has(wordAt(text, s, e))
    )
      return { index: s, length: e - s };
    s = e;
  }
  return null;
};

// ------------------------------------------------------------------------- numbers, operators

function isHex(c: number): boolean {
  const l = lower(c);
  return isDigit(c) || (l >= 0x61 && l <= 0x66);
}

/** `e[+-]?\d+` (i) at `p`: the end, or -1. */
function exponentEnd(text: string, p: number): number {
  if (lower(at(text, p)) !== 0x65) return -1;
  let k = p + 1;
  if (at(text, k) === 0x2b || at(text, k) === 0x2d) k++;
  if (!isDigit(at(text, k))) return -1;
  while (isDigit(at(text, k))) k++;
  return k;
}

/**
 * `\d[\da-f]*x\b|\d+(?:\.\d+)?(?:e[+-]?\d+)?\b` (i) at `s` (a digit after a `\b`): the end, or
 * -1. The second alternative's runs end in digits, so only their longest forms can be followed
 * by `\b`: in order, with the fraction (and the exponent, then without), then without.
 */
function numberEnd(text: string, s: number): number {
  let k = s + 1;
  while (isHex(at(text, k))) k++;
  if (lower(at(text, k)) === 0x78 && !isWord(at(text, k + 1))) return k + 1;
  let d = s + 1;
  while (isDigit(at(text, d))) d++;
  const candidates: number[] = [];
  if (at(text, d) === DOT && isDigit(at(text, d + 1))) {
    let f = d + 2;
    while (isDigit(at(text, f))) f++;
    const x = exponentEnd(text, f);
    if (x >= 0) candidates.push(x);
    candidates.push(f);
  } else {
    const x = exponentEnd(text, d);
    if (x >= 0) candidates.push(x);
  }
  candidates.push(d);
  for (const e of candidates) if (!isWord(at(text, e))) return e;
  return -1;
}

/** `\b(?:\d[\da-f]*x|\d+(?:\.\d+)?(?:e[+-]?\d+)?)\b` (i) */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (isDigit(c) && !isWord(at(text, s - 1))) {
      const e = numberEnd(text, s);
      if (e >= 0) return { index: s, length: e - s };
    }
    s = wordEnd(text, s);
  }
  return null;
};

/** `\*\*?|\|\|?|!!?|¦¦?|<[>=]?|>[<=]?|[-+\/=&]|[~¬^]=?` at `i`: the length, or 0. */
function operatorLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const n = at(text, i + 1);
  switch (c) {
    case 0x2a: // *
    case 0x7c: // |
    case 0x21: // !
    case 0xa6: // ¦
      return n === c ? 2 : 1;
    case 0x3c: // <
      return n === 0x3e || n === EQUALS ? 2 : 1;
    case 0x3e: // >
      return n === 0x3c || n === EQUALS ? 2 : 1;
    case 0x2d: // -
    case 0x2b: // +
    case 0x2f: // /
    case EQUALS:
    case 0x26: // &
      return 1;
    case 0x7e: // ~
    case 0xac: // ¬
    case 0x5e: // ^
      return n === EQUALS ? 2 : 1;
  }
  return 0;
}

const OPERATOR_START = new Uint8Array(256);
for (const ch of "*|!¦<>-+/=&~¬^") OPERATOR_START[ch.charCodeAt(0)] = 1;

const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 256 && OPERATOR_START[c]) return { index: i, length: operatorLength(text, i) };
  }
  return null;
};

/** `[$%@.(){}\[\];,\\]` */
const PUNCTUATION = new Uint8Array(128);
for (const ch of "$%@.(){}[];,\\") PUNCTUATION[ch.charCodeAt(0)] = 1;
const punctuation: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 128 && PUNCTUATION[c]) return { index: i, length: 1 };
  }
  return null;
};

/** A literal character. */
function char(ch: string): Matcher {
  return (text, from) => {
    const i = nextOccurrence(text, ch, from);
    return i < 0 ? null : { index: i, length: 1 };
  };
}

/** `(=\s*)[A-Z\.]+` (i) */
const argValue: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "=", from); q >= 0; q = nextOccurrence(text, "=", q + 1)) {
    const k = spaceEnd(text, q + 1);
    let e = k;
    while (e < text.length && (isLetter(text.charCodeAt(e)) || text.charCodeAt(e) === DOT)) e++;
    if (e > k) return { index: k, length: e - k };
  }
  return null;
};

/** `[A-Z]+` (i) */
const letters: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isLetter(text.charCodeAt(s))) continue;
    let e = s + 1;
    while (e < text.length && isLetter(text.charCodeAt(e))) e++;
    return { index: s, length: e - s };
  }
  return null;
};

// ------------------------------------------------------------------------------------ grammar

const numberPattern: Pattern = { match: number };
const numericConstantPattern: Pattern = { match: numericConstant, alias: "number" };
const punctuationPattern: Pattern = { match: punctuation };
const stringPattern: Pattern = { match: string, greedy: true };
const functionPattern: Pattern = { match: func, alias: "keyword" };
const argValuePattern: Pattern = { match: argValue };
const equalsOperator: Pattern = { match: char("=") };
const macroVariablePattern: Pattern = { match: macroVariable };
const macroKeywordPattern: Pattern = { match: macroKeyword, alias: "keyword" };
const globalStatementsPattern: Pattern = { match: globalStatements, alias: "keyword" };
const submitStatementPattern: Pattern = { match: submitStatement, alias: "keyword" };
const keywordPattern: Pattern = { match: keyword };
const stepPattern: Pattern = { match: step, alias: "keyword" };

const args: Grammar = {
  function: functionPattern,
  "arg-value": argValuePattern,
  operator: equalsOperator,
  "macro-variable": macroVariablePattern,
  arg: { match: letters, alias: "keyword" },
  number: numberPattern,
  "numeric-constant": numericConstantPattern,
  punctuation: punctuationPattern,
  string: stringPattern,
};

const formatPattern: Pattern = {
  match: format,
  inside: {
    keyword: { match: formatKeyword },
    equals: { match: char("=") },
    format: { match: formatName, alias: "number" },
  },
};

const altformatPattern: Pattern = {
  match: altformat,
  inside: {
    keyword: { match: altformatKeyword },
    format: { match: altformatName, alias: "number" },
  },
};

const casActionsPattern: Pattern = {
  match: casActions,
  inside: {
    keyword: { match: actionKeyword },
    action: { match: actionWord, alias: "keyword" },
    comment,
    function: functionPattern,
    "arg-value": argValuePattern,
    operator: equalsOperator,
    argument: { match: letters, alias: "keyword" },
    number: numberPattern,
    "numeric-constant": numericConstantPattern,
    punctuation: punctuationPattern,
    string: stringPattern,
  },
};

/** The inside of PROC GROOVY and PROC LUA, with the embedded language's pattern. */
function submitInside(name: string, language: Grammar): Grammar {
  return {
    comment,
    [name]: { match: submitBlock, alias: `language-${name}`, inside: language },
    keyword: keywordPattern,
    "submit-statement": submitStatementPattern,
    "global-statements": globalStatementsPattern,
    number: numberPattern,
    "numeric-constant": numericConstantPattern,
    punctuation: punctuationPattern,
    string: stringPattern,
  };
}

export const sas: Grammar = {
  datalines: {
    match: datalines,
    alias: "string",
    inside: {
      keyword: { match: datalinesKeyword },
      punctuation: { match: char(";") },
    },
  },
  "proc-sql": {
    match: procBlock(["fedsql", "sql"], true),
    inside: {
      sql: { match: sqlStatement, alias: "language-sql", inside: sql },
      "global-statements": globalStatementsPattern,
      "sql-statements": { match: sqlStatements, alias: "keyword" },
      number: numberPattern,
      "numeric-constant": numericConstantPattern,
      punctuation: punctuationPattern,
      string: stringPattern,
    },
  },
  "proc-groovy": { match: procBlock(["groovy"], true), inside: submitInside("groovy", groovy) },
  "proc-lua": { match: procBlock(["lua"], true), inside: submitInside("lua", lua) },
  "proc-cas": {
    match: procBlock(["cas"], false),
    inside: {
      comment,
      "statement-var": {
        match: statementVar,
        inside: {
          statement: {
            match: saveresultStatement,
            inside: { keyword: { match: saveresultKeyword } },
          },
          rest: args,
        },
      },
      "cas-actions": casActionsPattern,
      statement: { match: statement, inside: args },
      step: stepPattern,
      keyword: keywordPattern,
      function: functionPattern,
      format: formatPattern,
      altformat: altformatPattern,
      "global-statements": globalStatementsPattern,
      number: numberPattern,
      "numeric-constant": numericConstantPattern,
      punctuation: punctuationPattern,
      string: stringPattern,
    },
  },
  "proc-args": { match: procArgs, inside: args },
  "macro-keyword": macroKeywordPattern,
  "macro-variable": macroVariablePattern,
  "macro-string-functions": {
    match: macroStringFunctions,
    inside: {
      function: { match: quotingFunction, alias: "keyword" },
      "macro-keyword": macroKeywordPattern,
      "macro-variable": macroVariablePattern,
      "escaped-char": { match: escapedChar },
      punctuation: punctuationPattern,
    },
  },
  "macro-declaration": {
    match: macroLine("macro"),
    inside: { keyword: { match: percentWord("macro") } },
  },
  "macro-end": { match: macroLine("mend"), inside: { keyword: { match: percentWord("mend") } } },
  macro: { match: macro, alias: "keyword" },
  input: {
    match: input,
    inside: {
      input: { match: inputKeyword, alias: "keyword" },
      comment,
      number: numberPattern,
      "numeric-constant": numericConstantPattern,
    },
  },
  "options-args": { match: optionsArgs, inside: args },
  "cas-actions": casActionsPattern,
  comment,
  function: functionPattern,
  format: formatPattern,
  altformat: altformatPattern,
  "numeric-constant": numericConstantPattern,
  datetime: { match: datetime, alias: "number" },
  string: stringPattern,
  step: stepPattern,
  keyword: keywordPattern,
  "operator-keyword": { match: operatorKeyword, alias: "operator" },
  number: numberPattern,
  operator: { match: operator },
  punctuation: punctuationPattern,
};

export const definition: LanguageDefinition = { prism: "sas", grammar: sas };
