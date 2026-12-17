// Robot Framework as Obsidian has it: prism-robotframework.js (no other component changes it, no
// hook, no other language inside it). Token types in Obsidian's order: a section per table
// (`settings`, `variables`, `test-cases`, `keywords`, `tasks`), each with its own inner grammar
// (`section-header`, the section's own types, `tag`, `variable`, `comment`), then `comment`.
// Only `comment` is greedy: every other matcher runs on the text between tokens, once per
// fragment and pattern from the fragment's start.
import { isLineStart, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { oneOf } from "../core/match";
import { nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const CR = 0x0d;
const LF = 0x0a;
const TAB = 0x09;
const SPACE = 0x20;
const HASH = 0x23;
const BRACKET = 0x5b;
const CLOSE_BRACKET = 0x5d;
const BACKSLASH = 0x5c;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;

/** The code unit at `i`, or -1 past the end. */
function code(text: string, i: number): number {
  return i < text.length ? text.charCodeAt(i) : -1;
}

/** `[ \t]` */
function isBlank(c: number): boolean {
  return c === SPACE || c === TAB;
}

/** `[\r\n]` */
function isBreak(c: number): boolean {
  return c === CR || c === LF;
}

/** `\S` (not past the end). */
function isNonSpace(c: number): boolean {
  return c >= 0 && !isSpace(c);
}

/** The end of the `[ \t]*` that starts at `i`. */
function skipBlanks(text: string, i: number): number {
  while (i < text.length && isBlank(text.charCodeAt(i))) i++;
  return i;
}

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/**
 * The end of `(?:\S(?:[ \t]\S)*)+` at `p`, or -1: non-space characters, with single spaces or
 * tabs between them. Every quantifier is greedy and nothing follows, so the longest run.
 */
function nameEnd(text: string, p: number): number {
  if (!isNonSpace(code(text, p))) return -1;
  let k = p + 1;
  for (;;) {
    const c = code(text, k);
    if (isNonSpace(c)) k++;
    else if (isBlank(c) && isNonSpace(code(text, k + 1))) k += 2;
    else return k;
  }
}

/**
 * The end of a documentation's `(?![ \t]|#)(?:.|(?:\r\n?|\n)[ \t]*\.{3})+` at `p`, or -1: a line,
 * continued by line breaks followed by blanks and `...`. `\r\n?` giving back its `\n` leaves
 * `...` to match at that `\n`, which it can't, so `\r\n` is a single break.
 */
function docEnd(text: string, p: number): number {
  if (code(text, p) === HASH) return -1;
  let k = p;
  while (k < text.length) {
    const c = text.charCodeAt(k);
    if (!isLineTerminator(c)) {
      k++;
      continue;
    }
    if (!isBreak(c)) break;
    let j = k + 1;
    if (c === CR && code(text, j) === LF) j++;
    j = skipBlanks(text, j);
    if (!text.startsWith("...", j)) break;
    k = j + 3;
  }
  return k > p ? k : -1;
}

/** `(?: {2}|\t)` at `i`: its end, or -1. */
function indentEnd(text: string, i: number): number {
  const c = code(text, i);
  if (c === TAB) return i + 1;
  if (c === SPACE && code(text, i + 1) === SPACE) return i + 2;
  return -1;
}

/**
 * `(^[ \t]*| {2}|\t)#.*` (`m`, greedy, lookbehind). For one `#` the token is the same whichever
 * alternative holds (the rest of its line), and a `#` that holds has its lookbehind start before
 * any later `#`'s: the first `#` whose lookbehind can start at `from` or later wins.
 */
const comment: Matcher = (text, from) => {
  for (let h = nextOccurrence(text, "#", from); h >= 0; h = nextOccurrence(text, "#", h + 1)) {
    let ok =
      (h - 1 >= from && code(text, h - 1) === TAB) ||
      (h - 2 >= from && code(text, h - 1) === SPACE && code(text, h - 2) === SPACE);
    if (!ok) {
      let a = h;
      while (a > from && isBlank(text.charCodeAt(a - 1))) a--;
      ok = isLineStart(text, a) && a >= from;
    }
    if (ok) return { index: h, length: nextLineEnd(text, h) - h };
  }
  return null;
};

/**
 * `((?:^|[^\\])(?:\\{2})*)[$@&%]\{(?:[^{}\r\n]|\{[^{}\r\n]*\})*\}` (lookbehind): a sigil after an
 * even run of backslashes (the whole run: giving pairs back leaves a backslash before the
 * sigil), the run after a character that isn't one or at the start of the text (`^` without `m`).
 * Then braces with one level of nested braces, on one line.
 */
const variable: Matcher = (text, from) => {
  for (let b = nextOccurrence(text, "{", from + 1); b >= 0; b = nextOccurrence(text, "{", b + 1)) {
    const s = b - 1;
    const sigil = text.charCodeAt(s);
    if (sigil !== 0x24 && sigil !== 0x40 && sigil !== 0x26 && sigil !== 0x25) continue;
    let a = s;
    while (a > 0 && text.charCodeAt(a - 1) === BACKSLASH) a--;
    if ((s - a) % 2 !== 0) continue;
    // the match starts at the character before the run, or at 0 (`^`)
    if (a === 0 ? from !== 0 : a - 1 < from) continue;
    const end = bracesEnd(text, b);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/** The end of `\{(?:[^{}\r\n]|\{[^{}\r\n]*\})*\}` at `b`, or -1. */
function bracesEnd(text: string, b: number): number {
  let k = b + 1;
  while (k < text.length) {
    const c = text.charCodeAt(k);
    if (c === CLOSE_BRACE) return k + 1;
    if (isBreak(c)) return -1;
    if (c === OPEN_BRACE) {
      let j = k + 1;
      while (j < text.length) {
        const d = text.charCodeAt(j);
        if (d === OPEN_BRACE || d === CLOSE_BRACE || isBreak(d)) break;
        j++;
      }
      if (code(text, j) !== CLOSE_BRACE) return -1;
      k = j + 1;
    } else k++;
  }
  return -1;
}

/** `^[$@&%]\{|\}$` (no `m`: the text's start and end). */
const variablePunctuation: Matcher = (text, from) => {
  if (from === 0 && text.length >= 2 && text.charCodeAt(1) === OPEN_BRACE) {
    const c = text.charCodeAt(0);
    if (c === 0x24 || c === 0x40 || c === 0x26 || c === 0x25) return { index: 0, length: 2 };
  }
  const last = text.length - 1;
  return last >= from && text.charCodeAt(last) === CLOSE_BRACE ? { index: last, length: 1 } : null;
};

/** `^ ?\*{3}.+?\*{3}` (no `m`: at the start of the text only) */
const sectionHeader: Matcher = (text, from) => {
  if (from !== 0) return null;
  const s = code(text, 0) === SPACE ? 1 : 0;
  if (!text.startsWith("***", s)) return null;
  // `.+?`: at least one character, then the first `***`, on one line
  for (let p = s + 4; p + 3 <= text.length; p++) {
    if (isLineTerminator(text.charCodeAt(p - 1))) return null;
    if (text.startsWith("***", p)) return { index: 0, length: p + 3 };
  }
  return null;
};

/** `([\r\n](?: {2}|\t)[ \t]*)\[[-\w]+\]` (lookbehind): found from each `[`. */
const tag: Matcher = (text, from) => {
  for (let b = nextOccurrence(text, "[", from); b >= 0; b = nextOccurrence(text, "[", b + 1)) {
    let a = b;
    while (a > 0 && isBlank(text.charCodeAt(a - 1))) a--;
    if (a - 1 < from || !isBreak(text.charCodeAt(a - 1))) continue;
    const indent = indentEnd(text, a);
    if (indent < 0 || indent > b) continue;
    let e = b + 1;
    for (;;) {
      const c = code(text, e);
      if (c === 0x2d || (c >= 0 && isWord(c))) e++;
      else break;
    }
    if (e > b + 1 && code(text, e) === CLOSE_BRACKET) return { index: b, length: e + 1 - b };
  }
  return null;
};

/** Tries `at(i)` at each `\r` or `\n` from `from` on. */
function afterBreak(text: string, from: number, at: (i: number) => Match | null): Match | null {
  for (let i = from; i < text.length; i++) {
    if (!isBreak(text.charCodeAt(i))) continue;
    const m = at(i);
    if (m) return m;
  }
  return null;
}

/**
 * `([\r\n] ?)(?!…)(?:\S(?:[ \t]\S)*)+` (lookbehind): a name at the start of a line, after at most
 * one space. Without the space the name would have to start at the space: ` ?` gives nothing.
 */
function lineName(excluded: (text: string, p: number) => boolean): Matcher {
  return (text, from) =>
    afterBreak(text, from, (i) => {
      let p = i + 1;
      if (code(text, p) === SPACE) p++;
      if (excluded(text, p)) return null;
      const end = nameEnd(text, p);
      return end < 0 ? null : { index: p, length: end - p };
    });
}

const isHashAt = (text: string, p: number) => code(text, p) === HASH;
const isDotsOrHashAt = (text: string, p: number) =>
  code(text, p) === HASH || text.startsWith("...", p);

/** `([\r\n](?: {2}|\t)[ \t]*)(?!\[|\.{3}|#)(?:\S(?:[ \t]\S)*)+` (lookbehind) */
const testProperty: Matcher = (text, from) =>
  afterBreak(text, from, (i) => {
    const a = indentEnd(text, i + 1);
    if (a < 0) return null;
    const p = skipBlanks(text, a);
    const c = code(text, p);
    if (c === BRACKET || c === HASH || text.startsWith("...", p)) return null;
    const end = nameEnd(text, p);
    return end < 0 ? null : { index: p, length: end - p };
  });

/**
 * `([\r\n] ?Documentation(?: {2}|\t)[ \t]*)(?![ \t]|#)(?:.|(?:\r\n?|\n)[ \t]*\.{3})+`
 * (lookbehind): found from each `Documentation`. The blanks are taken whole (given back, the
 * lookahead sees a blank), so a `#` after them is no documentation.
 */
const settingsDocumentation: Matcher = (text, from) => {
  for (
    let d = nextOccurrence(text, "Documentation", from + 1);
    d >= 0;
    d = nextOccurrence(text, "Documentation", d + 1)
  ) {
    const before = text.charCodeAt(d - 1);
    const i = isBreak(before)
      ? d - 1
      : before === SPACE && d >= 2 && isBreak(text.charCodeAt(d - 2))
        ? d - 2
        : -1;
    if (i < from) continue;
    const a = indentEnd(text, d + 13);
    if (a < 0) continue;
    const p = skipBlanks(text, a);
    const end = docEnd(text, p);
    if (end >= 0) return { index: p, length: end - p };
  }
  return null;
};

/** `(\[Documentation\](?: {2}|\t)[ \t]*)(?![ \t]|#)(?:.|(?:\r\n?|\n)[ \t]*\.{3})+` (lookbehind) */
const tagDocumentation: Matcher = (text, from) => {
  for (
    let d = nextOccurrence(text, "[Documentation]", from);
    d >= 0;
    d = nextOccurrence(text, "[Documentation]", d + 1)
  ) {
    const a = indentEnd(text, d + 15);
    if (a < 0) continue;
    const p = skipBlanks(text, a);
    const end = docEnd(text, p);
    if (end >= 0) return { index: p, length: end - p };
  }
  return null;
};

/**
 * `^ ?\*{3}[ \t]*<name>[ \t]*\*{3}(?:.|[\r\n](?!\*{3}))*` (`i`, `m`): a header at the start of a
 * line (after at most one space), then everything up to a line that starts with `***` (or a
 * U+2028 or U+2029, which neither alternative takes). `name` is in lower case.
 */
function section(name: string): Matcher {
  const headerEnd = (text: string, q: number): number => {
    let k = skipBlanks(text, q + 3);
    if (k + name.length > text.length) return -1;
    for (let j = 0; j < name.length; j++, k++) {
      if (lower(text.charCodeAt(k)) !== name.charCodeAt(j)) return -1;
    }
    k = skipBlanks(text, k);
    return text.startsWith("***", k) ? k + 3 : -1;
  };
  // A `***` that fails leaves no other candidate on its line: one starts a line or follows a
  // line start's space, and the next `***` on the line (`****` overlapping) does neither. So the
  // search goes on from the next line (a line of `*` costs one check, not one per `*`).
  return (text, from) => {
    for (
      let q = nextOccurrence(text, "***", from);
      q >= 0;
      q = nextOccurrence(text, "***", nextLineEnd(text, q) + 1)
    ) {
      let start: number;
      if (isLineStart(text, q)) start = q;
      else if (q - 1 >= from && text.charCodeAt(q - 1) === SPACE && isLineStart(text, q - 1))
        start = q - 1;
      else continue;
      if (start < from) continue;
      let k = headerEnd(text, q);
      if (k < 0) continue;
      while (k < text.length) {
        const c = text.charCodeAt(k);
        if (!isLineTerminator(c)) k++;
        else if (isBreak(c) && !text.startsWith("***", k + 1)) k++;
        else break;
      }
      return { index: start, length: k - start };
    }
    return null;
  };
}

const variablePattern: Pattern = {
  match: variable,
  inside: { punctuation: { match: variablePunctuation } },
};
const commentPattern: Pattern = { match: comment, greedy: true };
const tagPattern: Pattern = {
  match: tag,
  inside: { punctuation: { match: oneOf("[]") } },
};

/** prism-robotframework.js's `createSection`. */
function createSection(name: string, inside: Grammar = {}): Pattern {
  return {
    match: section(name),
    alias: "section",
    inside: {
      "section-header": { match: sectionHeader, alias: "keyword" },
      ...inside,
      tag: tagPattern,
      variable: variablePattern,
      comment: commentPattern,
    },
  };
}

const docTag: Pattern = { match: tagDocumentation, alias: "string" };
const testNameLike: Pattern = {
  match: lineName(isHashAt),
  alias: "function",
  inside: { variable: variablePattern },
};
const testPropertyLike: Pattern = { match: testProperty, inside: { variable: variablePattern } };

export const robotframework: Grammar = {
  settings: createSection("settings", {
    documentation: { match: settingsDocumentation, alias: "string" },
    property: { match: lineName(isDotsOrHashAt) },
  }),
  variables: createSection("variables"),
  "test-cases": createSection("test cases", {
    "test-name": testNameLike,
    documentation: docTag,
    property: testPropertyLike,
  }),
  keywords: createSection("keywords", {
    "keyword-name": testNameLike,
    documentation: docTag,
    property: testPropertyLike,
  }),
  tasks: createSection("tasks", {
    "task-name": testNameLike,
    documentation: docTag,
    property: testPropertyLike,
  }),
  comment: commentPattern,
};

export const definition: LanguageDefinition = { prism: "robotframework", grammar: robotframework };
