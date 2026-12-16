// Diff as Obsidian has it: prism-diff.js (no other component changes it, no hook; Obsidian loads
// no plugins, so there is no diff-highlight). Token types in Obsidian's order. No pattern is
// greedy, so there are no rematches: every pattern runs once over each fragment.
//
// Every outer pattern is anchored with `^` and the `m` flag, so its candidates are line starts
// (after `\n`, `\r`, U+2028 or U+2029, or the fragment's start). `.*` runs to the next of those
// four line terminators, and `$` (with `m`) holds exactly there, so `.*$` never gives back.
//
// The block patterns (`deleted-sign`, …) repeat `[c].*(?:\r\n?|\n|(?![\s\S]))`: a line must end
// with `\r`, `\n` or the end of the fragment. A line that ends with U+2028 or U+2029 fails (`.*`
// giving back never reaches `\r`, `\n` or the end), so a block can't start there and ends before
// it. `\r\n?` takes `\r\n` whole: giving back the `\n` leaves an iteration starting at `\n`,
// which can't match `[c]`, and nothing follows the repetition, so the longer match stands.
//
// Lines are visited by their first character: in a long text one step per line terminator (the
// text index's table), in a short one a scan. Each pattern visits each fragment once (no
// rematches), and each line's end is scanned only where its first character fits, so tokenizing
// is linear.
import { isLineStart, isLineTerminator, lineEnd } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { INDEX_MIN_LENGTH, indexOf, located, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const CR = 0x0d;
const LF = 0x0a;
const AT = 0x40;

/** The table of line terminators of a long text (built on first use), or undefined. */
function lineTable(text: string): Int32Array | undefined {
  const index = indexOf(text);
  if (!index) return undefined;
  if (!index.lineEnds) nextLineEnd(text, 0);
  return index.lineEnds;
}

/**
 * The leftmost line start at `from` or later whose first characters are one of `firsts` and
 * where `at(text, p)` gives a match end (or -1 for no match there). Lines are visited in order:
 * in a long text one step per line terminator (the index's table), in a short one a scan. With
 * `rare` (a first character that seldom occurs in a diff), the walk starts just before the
 * character's next occurrence, found by lookup, and there is none without one.
 */
function atLineStarts(
  firsts: string[],
  at: (text: string, p: number) => number,
  rare = false,
): Matcher {
  const wanted = new Uint8Array(128);
  for (const f of firsts) wanted[f.charCodeAt(0)] = 1;
  const candidate = (text: string, p: number): number =>
    firsts.some((f) => text.startsWith(f, p)) ? at(text, p) : -1;
  return (text, from) => {
    const n = text.length;
    if (from < n && isLineStart(text, from) && wanted[text.charCodeAt(from)] === 1) {
      const end = candidate(text, from);
      if (end >= 0) return { index: from, length: end - from };
    }
    if (rare) {
      // only for a pattern's own first character: the rest of a fragment is searched again
      // after every match, and that match holds the character, so no search runs past the next
      // match (a search for another character could run to the end each time)
      const first = nextOccurrence(text, firsts[0]![0]!, from);
      if (first < 0) return null;
      if (first > from) from = first - 1;
    }
    const [root, offset] = n < INDEX_MIN_LENGTH ? [text, 0] : located(text);
    const table = n < INDEX_MIN_LENGTH ? undefined : lineTable(root);
    if (!table) {
      for (let i = from; i < n - 1; i++) {
        if (!isLineTerminator(text.charCodeAt(i)) || wanted[text.charCodeAt(i + 1)] !== 1) continue;
        const end = candidate(text, i + 1);
        if (end >= 0) return { index: i + 1, length: end - i - 1 };
      }
      return null;
    }
    let lo = 0;
    let hi = table.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (table[mid]! < from + offset) lo = mid + 1;
      else hi = mid;
    }
    const limit = offset + n - 1;
    for (let k = lo; k < table.length; k++) {
      const t = table[k]!;
      if (t >= limit) break;
      if (wanted[root.charCodeAt(t + 1)] !== 1) continue;
      const p = t + 1 - offset;
      const end = candidate(text, p);
      if (end >= 0) return { index: p, length: end - p };
    }
    return null;
  };
}

/** `^(?:\*{3}|-{3}|\+{3}).*$` (m flag) */
const coordMarker = atLineStarts(["***", "---", "+++"], (text, p) => lineEnd(text, p + 3));

/** `^@@.*@@$` (m flag): the line has to end with `@@` after its first two characters. */
const coordHunk = atLineStarts(
  ["@@"],
  (text, p) => {
    const e = lineEnd(text, p + 2);
    return e >= p + 4 && text.charCodeAt(e - 1) === AT && text.charCodeAt(e - 2) === AT ? e : -1;
  },
  true,
);

/** `^\d.*$` (m flag) */
const coordNumber = atLineStarts("0123456789".split(""), (text, p) => lineEnd(text, p + 1));

/**
 * One `[c].*(?:\r\n?|\n|(?![\s\S]))` at `p` (which holds `c`): its end, or -1 (the line ends
 * with U+2028 or U+2029).
 */
function blockLine(text: string, p: number): number {
  const e = lineEnd(text, p + 1);
  if (e >= text.length) return e;
  const t = text.charCodeAt(e);
  if (t === LF) return e + 1;
  if (t === CR) return text.charCodeAt(e + 1) === LF ? e + 2 : e + 1;
  return -1;
}

/** `^(?:[c].*(?:\r\n?|\n|(?![\s\S])))+` (m flag): lines that start with `c`, as many as follow. */
function block(c: string, rare = false): Matcher {
  const code = c.charCodeAt(0);
  return atLineStarts(
    [c],
    (text, p) => {
      let end = blockLine(text, p);
      while (end >= 0 && end < text.length && text.charCodeAt(end) === code) {
        const next = blockLine(text, end);
        if (next < 0) break;
        end = next;
      }
      return end;
    },
    rare,
  );
}

/**
 * `(.)(?=[\s\S]).*(?:\r\n?|\n)?` (lookbehind, no `m`): the rest of a line after its first
 * character, with its line break. The lookbehind character is the first at `from` or later that
 * isn't a line terminator, and something has to follow it.
 */
const line: Matcher = (text, from) => {
  const n = text.length;
  let p = from;
  while (p < n && isLineTerminator(text.charCodeAt(p))) p++;
  if (p + 1 >= n) return null;
  let e = lineEnd(text, p + 1);
  const t = text.charCodeAt(e);
  if (t === LF) e++;
  else if (t === CR) e += text.charCodeAt(e + 1) === LF ? 2 : 1;
  return { index: p + 1, length: e - p - 1 };
};

/** `[\s\S]` */
const anyChar: Matcher = (text, from) => (from < text.length ? { index: from, length: 1 } : null);

/** Each block has its own inside grammar in Prism (the prefix's alias differs). */
const inside = (prefixAlias: string): Grammar => ({
  line: { match: line },
  prefix: { match: anyChar, alias: prefixAlias },
});

export const diff: Grammar = {
  coord: [{ match: coordMarker }, { match: coordHunk }, { match: coordNumber }],
  "deleted-sign": { match: block("-"), alias: ["deleted"], inside: inside("deleted") },
  "deleted-arrow": { match: block("<", true), alias: ["deleted"], inside: inside("deleted") },
  "inserted-sign": { match: block("+"), alias: ["inserted"], inside: inside("inserted") },
  "inserted-arrow": { match: block(">", true), alias: ["inserted"], inside: inside("inserted") },
  unchanged: { match: block(" "), alias: [], inside: inside("unchanged") },
  diff: { match: block("!", true), alias: ["bold"], inside: inside("diff") },
};

export const definition: LanguageDefinition = { prism: "diff", grammar: diff };
