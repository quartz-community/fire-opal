// Apache configuration as Obsidian has it: prism-apacheconf.js (nothing changes it). Token types
// in Obsidian's order. No pattern is greedy: each runs on the text between the tokens before it.
import { isLineStart, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { APACHECONF_BLOCKS, APACHECONF_DIRECTIVES } from "./apacheconf-words";

const DIRECTIVES = new Set(APACHECONF_DIRECTIVES);
const BLOCKS = new Set(APACHECONF_BLOCKS);
/** The longest word of both lists: a longer run is none of them. */
const LONGEST = Math.max(...[...APACHECONF_DIRECTIVES, ...APACHECONF_BLOCKS].map((w) => w.length));

/** The end of the run of word characters (`\w`) at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/**
 * Whether the word characters `text[i, end)` are one of `list`'s words, ignoring ASCII case (`i`
 * without `u`: a run of `\w` is ASCII, so `toLowerCase` folds exactly what the regex folds).
 * Every word of both lists is all word characters and is followed by `\b`, so the regex matches
 * there exactly when the whole run is one of them, whatever order it tries them in.
 */
function isOneOf(list: Set<string>, text: string, i: number, end: number): boolean {
  return end > i && end - i <= LONGEST && list.has(text.slice(i, end).toLowerCase());
}

/** `#.*` */
const comment: Matcher = (text, from) => {
  const s = nextOccurrence(text, "#", from);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 1) - s };
};

/**
 * `(^[\t ]*)\b(?:DIRECTIVES)\b` (`im`): at a line start (from `from` on), past spaces and tabs,
 * a whole word that is a directive. `[\t ]*` can't give anything back: `\b` doesn't hold between
 * two of them, nor after a line start.
 */
const directiveInline: Matcher = (text, from) => {
  let p = from;
  if (!isLineStart(text, p)) p = nextLineEnd(text, p) + 1;
  while (p <= text.length) {
    let k = p;
    while (k < text.length) {
      const c = text.charCodeAt(k);
      if (c !== 0x20 && c !== 0x09) break;
      k++;
    }
    const e = wordEnd(text, k);
    if (isOneOf(DIRECTIVES, text, k, e)) return { index: k, length: e - k };
    p = nextLineEnd(text, e) + 1;
  }
  return null;
};

/**
 * `<\/?\b(?:BLOCKS)\b.*>` (`i`): `<` or `</`, a whole word that is a block's name, then up to the
 * line's last `>`. Without a `>` after the name, no other `<` on that line matches either.
 */
const directiveBlock: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "<", from); s >= 0; s = nextOccurrence(text, "<", s + 1)) {
    let k = s + 1;
    if (text.charCodeAt(k) === 0x2f) k++;
    const e = wordEnd(text, k);
    if (!isOneOf(BLOCKS, text, k, e)) continue;
    const end = nextLineEnd(text, e);
    const first = nextOccurrence(text, ">", e);
    if (first >= 0 && first < end) {
      const last = text.lastIndexOf(">", end - 1);
      return { index: s, length: last + 1 - s };
    }
    s = end;
  }
  return null;
};

/** `^<\/?\w+` */
const blockTag: Matcher = (text, from) => {
  if (from !== 0 || text.charCodeAt(0) !== 0x3c) return null;
  const k = text.charCodeAt(1) === 0x2f ? 2 : 1;
  const e = wordEnd(text, k);
  return e > k ? { index: 0, length: e } : null;
};

/** `^<\/?` */
const blockTagPunctuation: Matcher = (text, from) => {
  if (from !== 0 || text.charCodeAt(0) !== 0x3c) return null;
  return { index: 0, length: text.charCodeAt(1) === 0x2f ? 2 : 1 };
};

/**
 * `.*[^>]`: from `from`, the line and the line terminator after it (`[^>]` takes it); on the
 * last line, up to its last character that isn't `>` (none: no match anywhere after).
 */
const blockParameter: Matcher = (text, from) => {
  if (from >= text.length) return null;
  const end = nextLineEnd(text, from);
  if (end < text.length) return { index: from, length: end + 1 - from };
  let k = text.length - 1;
  while (k >= from && text.charCodeAt(k) === 0x3e) k--;
  return k >= from ? { index: from, length: k + 1 - from } : null;
};

/**
 * `("|').*\1`: a quote and the last of the same quote on its line. A quote without another after
 * it on its line leaves none of its kind on that line that could start a match.
 */
const string: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "'", from);
  while (dq >= 0 || sq >= 0) {
    const double = sq < 0 || (dq >= 0 && dq < sq);
    const s = double ? dq : sq;
    const q = double ? '"' : "'";
    const end = nextLineEnd(text, s + 1);
    const next = nextOccurrence(text, q, s + 1);
    if (next >= 0 && next < end) {
      const last = text.lastIndexOf(q, end - 1);
      return { index: s, length: last + 1 - s };
    }
    // no other quote of this kind on the line: the next one is past it
    const after = end < text.length ? nextOccurrence(text, q, end + 1) : -1;
    if (double) dq = after;
    else sq = after;
  }
  return null;
};

/** `[$%]\{?(?:\w\.?[-+:]?)+\}?`: nothing after the first `\w` can fail. */
const variable: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c !== 0x24 && c !== 0x25) continue;
    let k = s + 1;
    if (text.charCodeAt(k) === 0x7b) k++;
    if (!isWord(text.charCodeAt(k))) continue;
    while (k < text.length && isWord(text.charCodeAt(k))) {
      k++;
      if (text.charCodeAt(k) === 0x2e) k++;
      const d = text.charCodeAt(k);
      if (d === 0x2d || d === 0x2b || d === 0x3a) k++;
    }
    if (text.charCodeAt(k) === 0x7d) k++;
    return { index: s, length: k - s };
  }
  return null;
};

/** `\[(?:[\w=],?)+\]` */
const directiveFlags: Matcher = (text, from) => {
  const isFlag = (c: number) => isWord(c) || c === 0x3d;
  for (let s = nextOccurrence(text, "[", from); s >= 0; s = nextOccurrence(text, "[", s + 1)) {
    let k = s + 1;
    if (!isFlag(text.charCodeAt(k))) continue;
    while (k < text.length && isFlag(text.charCodeAt(k))) {
      k++;
      if (text.charCodeAt(k) === 0x2c) k++;
    }
    if (text.charCodeAt(k) === 0x5d) return { index: s, length: k + 1 - s };
  }
  return null;
};

/**
 * `\^?.*\$|\^.*\$?`: from `from`, up to the last `$` on the line (`.*` starts anywhere); a line
 * without one from there matches from its first `^` to its end.
 */
const regex: Matcher = (text, from) => {
  for (let s = from; s <= text.length;) {
    const end = nextLineEnd(text, s);
    const dollar = nextOccurrence(text, "$", s);
    if (dollar >= 0 && dollar < end) {
      const last = text.lastIndexOf("$", end - 1);
      return { index: s, length: last + 1 - s };
    }
    const caret = nextOccurrence(text, "^", s);
    if (caret >= 0 && caret < end) return { index: caret, length: end - caret };
    s = end + 1;
  }
  return null;
};

const stringInside: Grammar = { variable: { match: variable } };

export const apacheconf: Grammar = {
  comment: { match: comment },
  "directive-inline": { match: directiveInline, alias: "property" },
  "directive-block": {
    match: directiveBlock,
    alias: "tag",
    inside: {
      "directive-block": {
        match: blockTag,
        alias: "tag",
        inside: { punctuation: { match: blockTagPunctuation } },
      },
      "directive-block-parameter": {
        match: blockParameter,
        alias: "attr-value",
        inside: {
          punctuation: { match: oneOf(":") },
          string: { match: string, inside: stringInside },
        },
      },
      punctuation: { match: oneOf(">") },
    },
  },
  "directive-flags": { match: directiveFlags, alias: "keyword" },
  string: { match: string, inside: stringInside },
  variable: { match: variable },
  regex: { match: regex },
};

export const definition: LanguageDefinition = { prism: "apacheconf", grammar: apacheconf };
