// Pass 1 for the patterns that search far: facts about a text, computed once and shared by every
// search in it, so that searching again (Prism's rematches, a regex tried at each `/`) costs a
// lookup instead of a scan. Kept for one top-level tokenize, by the text's value.
import { isLineTerminator } from "./chars";

/** Texts shorter than this are scanned directly: building a table costs more there. */
export const INDEX_MIN_LENGTH = 256;

export interface TextIndex {
  /**
   * By substring: its positions, ascending, or (until searches for it go backwards a few times)
   * the last search's start and answer.
   */
  occurrences: Map<string, Int32Array | LastSearch>;
  /** Positions of line terminators, ascending. */
  lineEnds?: Int32Array;
  /** Per-position results of a pattern's scan, by name (see `memo`). */
  memos: Map<string, Map<number, number>>;
}

const cache = new Map<string, TextIndex>();
let depth = 0;

/**
 * The fragment a matcher is being called on (Prism's not-greedy patterns get the text between
 * tokens, a new string): where it is in the text being tokenized, so that lookups use that
 * text's tables. Set by the engine before each call.
 */
let fragment: string | undefined;
let fragmentRoot = "";
let fragmentBase = 0;

export function setFragment(text: string, root: string, base: number): void {
  fragment = text;
  fragmentRoot = root;
  fragmentBase = base;
}

/**
 * Where to look `text` up: the text it is a fragment of and its offset there, or itself. For a
 * scan whose result should outlive the fragment (memoized on the text it is part of).
 */
export function located(text: string): [root: string, offset: number] {
  return text === fragment && fragmentRoot.length >= INDEX_MIN_LENGTH
    ? [fragmentRoot, fragmentBase]
    : [text, 0];
}

/** Brackets one top-level tokenize: the cache lives as long as it does. */
export function enterTokenize(): void {
  depth++;
}
export function leaveTokenize(): void {
  if (--depth === 0) {
    cache.clear();
    fragment = undefined;
    fragmentMemosFor = undefined;
    fragmentMemos = new Map();
  }
}

/** The index of `text`, or undefined for a short text (or outside a tokenize). */
export function indexOf(text: string): TextIndex | undefined {
  if (text.length < INDEX_MIN_LENGTH || depth === 0) return undefined;
  let index = cache.get(text);
  if (!index) {
    index = { memos: new Map(), occurrences: new Map() };
    cache.set(text, index);
  }
  return index;
}

/** The first value in `sorted` at or after `from`, or -1. */
function firstFrom(sorted: Int32Array, from: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < from) lo = mid + 1;
    else hi = mid;
  }
  return lo < sorted.length ? sorted[lo]! : -1;
}

/** Positions of `needle` in `text`, ascending (cached for a long text). */
/** A substring's last search: from `from`, the first occurrence was at `at` (-1: none). */
interface LastSearch {
  from: number;
  at: number;
  /** Searches that started before `from`: after a few, the positions are listed. */
  back: number;
}

/** Backward searches for one substring before all its positions are listed. */
const BACK_BEFORE_TABLE = 4;

/**
 * The first occurrence of `needle` in `text` at or after `from`. Searches that move forward reuse
 * or continue the last answer, so a substring searched for a few times (a heredoc's tag, a closing
 * tag's name) costs a scan to its next occurrence, not a table over the whole text; one searched
 * backwards again and again gets its positions listed once.
 */
function occurrence(index: TextIndex, text: string, needle: string, from: number): number {
  const known = index.occurrences.get(needle);
  if (known instanceof Int32Array) return firstFrom(known, from);
  if (known && from >= known.from) {
    if (known.at < 0 || from <= known.at) return known.at;
  } else if (known && ++known.back > BACK_BEFORE_TABLE) {
    const found: number[] = [];
    for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + 1)) found.push(i);
    const table = Int32Array.from(found);
    index.occurrences.set(needle, table);
    return firstFrom(table, from);
  }
  const at = text.indexOf(needle, from);
  if (known) {
    known.from = from;
    known.at = at;
  } else index.occurrences.set(needle, { from, at, back: 0 });
  return at;
}
export function nextOccurrence(text: string, needle: string, from: number): number {
  // a short text: searching it is cheaper than looking up
  if (text.length < INDEX_MIN_LENGTH) return text.indexOf(needle, from);
  const [root, offset] = located(text);
  const index = indexOf(root);
  if (!index) return text.indexOf(needle, from);
  const i = occurrence(index, root, needle, from + offset);
  return i < 0 || i + needle.length > offset + text.length ? -1 : i - offset;
}

/** `text.indexOf("*\/", from)`, by lookup for a long text. */
export function nextBlockClose(text: string, from: number): number {
  return nextOccurrence(text, "*/", from);
}

/** The end of the `.*` that starts at `from`: the next line terminator, or the end. */
export function nextLineEnd(text: string, from: number): number {
  const [root, offset] = located(text);
  const index = text.length < INDEX_MIN_LENGTH ? undefined : indexOf(root);
  if (!index) {
    let i = from;
    while (i < text.length && !isLineTerminator(text.charCodeAt(i))) i++;
    return i;
  }
  if (!index.lineEnds) {
    const at: number[] = [];
    for (let i = 0; i < root.length; i++) if (isLineTerminator(root.charCodeAt(i))) at.push(i);
    index.lineEnds = Int32Array.from(at);
  }
  const end = firstFrom(index.lineEnds, from + offset);
  return end < 0 || end >= offset + text.length ? text.length : end - offset;
}

/** A memo: created when first asked for (see `memoized`). */
export type MemoHandle = () => Map<number, number> | undefined;

/** The memos of the fragment being matched, kept by identity (no hashing of a new string). */
let fragmentMemos = new Map<string, Map<number, number>>();
let fragmentMemosFor: string | undefined;

/**
 * A per-position memo for a scan whose result from a position doesn't depend on where it
 * started (each position is computed once). A map: typical code fills a few entries, so a table
 * the size of the text would cost more. Undefined for a short text. Returned as a handle, made
 * on first use: most scans are short and never need it, and making one for a new fragment
 * would cost a pass over it.
 */
export function memo(text: string, name: string): MemoHandle {
  return () => {
    if (text.length < INDEX_MIN_LENGTH || depth === 0) return undefined;
    let memos: Map<string, Map<number, number>>;
    if (text === fragment) {
      // the fragment being matched: a new string each time, kept for as long as it is current
      if (fragmentMemosFor !== fragment) {
        fragmentMemos = new Map();
        fragmentMemosFor = fragment;
      }
      memos = fragmentMemos;
    } else {
      memos = indexOf(text)!.memos;
    }
    let m = memos.get(name);
    if (!m) {
      m = new Map();
      memos.set(name, m);
    }
    return m;
  };
}

/**
 * Runs `step` from `start` until it gives a result, remembering the result for every position it
 * passed: a scan whose outcome from a position doesn't depend on where it started. With `m`
 * undefined (a short text) it just runs. `step(k)` returns the next position, or `{ done }`.
 */
export function memoized(
  handle: MemoHandle,
  start: number,
  step: (k: number) => number | { done: number },
): number {
  // short scans (all of them in ordinary code) neither look up nor record: a long one records
  // its positions after the first MEMO_AFTER steps, so another scan reaching them stops there,
  // at a cost of at most MEMO_AFTER steps each
  let m: Map<number, number> | undefined;
  let path: number[] | undefined;
  let k = start;
  let steps = 0;
  let result: number;
  for (;;) {
    if (++steps > MEMO_AFTER) {
      if (steps === MEMO_AFTER + 1) m = handle();
      if (m) {
        const known = m.get(k);
        if (known !== undefined) {
          result = known;
          break;
        }
        (path ??= []).push(k);
      }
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

/** Steps a scan takes before it records its positions (see `memoized`). */
const MEMO_AFTER = 64;
