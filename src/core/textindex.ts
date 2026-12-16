// Pass 1 for the patterns that search far: facts about a text, computed once and shared by every
// search in it, so that searching again (Prism's rematches, a regex tried at each `/`) costs a
// lookup instead of a scan. Kept for one top-level tokenize, by the text's value.
import { isLineTerminator } from "./chars";

/** Texts shorter than this are scanned directly: building a table costs more there. */
export const INDEX_MIN_LENGTH = 256;

export interface TextIndex {
  /** Positions of substrings, ascending, by substring. */
  occurrences: Map<string, Int32Array>;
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

/** Where to look `text` up: the text it is a fragment of and its offset there, or itself. */
function located(text: string): [root: string, offset: number] {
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
function occurrences(index: TextIndex, text: string, needle: string): Int32Array {
  let at = index.occurrences.get(needle);
  if (!at) {
    const found: number[] = [];
    for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + 1)) found.push(i);
    at = Int32Array.from(found);
    index.occurrences.set(needle, at);
  }
  return at;
}

/** `text.indexOf(needle, from)`, by lookup for a long text (or the long text it is part of). */
export function nextOccurrence(text: string, needle: string, from: number): number {
  // a short text: searching it is cheaper than looking up
  if (text.length < INDEX_MIN_LENGTH) return text.indexOf(needle, from);
  const [root, offset] = located(text);
  const index = indexOf(root);
  if (!index) return text.indexOf(needle, from);
  const i = firstFrom(occurrences(index, root, needle), from + offset);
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

/**
 * A per-position memo for a scan whose result from a position doesn't depend on where it
 * started (each position is computed once). A map: typical code fills a few entries, so a table
 * the size of the text would cost more than it saves. Undefined for a short text.
 */
export function memo(text: string, name: string): Map<number, number> | undefined {
  const index = indexOf(text);
  if (!index) return undefined;
  let m = index.memos.get(name);
  if (!m) {
    m = new Map();
    index.memos.set(name, m);
  }
  return m;
}
