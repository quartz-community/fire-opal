// Dockerfile as Obsidian has it: prism-docker.js (`docker`, alias `dockerfile`; no other component
// changes it, no hook). Token types in Obsidian's order.
//
// The file builds its patterns from pieces:
//   SBS = `\\[\r\n](?:\s|\\[\r\n]|#.*(?!.))*(?![\s#]|\\[\r\n])`  (a line continuation)
//   SP  = `(?:[ \t]+(?![ \t])(?:SBS)?|SBS)`                       (spaces and continuations)
//   STR = `"(?:[^"\\\r\n]|\\(?:\r\n|[\s\S]))*"|'…'`
//   OPT = `--[\w-]+=(?:STR|(?!["'])(?:[^\s\\]|\\.)+)`
// None of their backtracking choices changes a match: the negative lookaheads make `[ \t]+` and
// SBS's loop atomic (every shorter end is followed by what they take), and SP's only other choice
// (without the SBS) leaves a `\` where every pattern needs `--`, a word character, `CMD`/`NONE`,
// `AS` or `[^ \t\\]`. An OPT's value is followed by SP or nothing (end of the options), and a
// shorter value would leave SP at a character it can't start with. In `(?:OPT SP)*` fewer
// iterations leave a `--` where `CMD|NONE`, `(?!--)` must hold. So each piece is computed once,
// longest, and what follows is tested at its end.
import { at, isLineStart, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { afterStartOrAt, literal } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const code = (text: string, i: number) => (i >= 0 && i < text.length ? text.charCodeAt(i) : -1);

const QUOTE = 0x22; // "
const APOS = 0x27; // '
const BACKSLASH = 0x5c;
const HASH = 0x23;
const CR = 0x0d;
const LF = 0x0a;

const isCrLf = (c: number) => c === LF || c === CR;
const isBlank = (c: number) => c === 0x20 || c === 0x09;

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
const lower = (c: number) => (c >= 0x41 && c <= 0x5a ? c + 0x20 : c);

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i < 0 || i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

/** The end of the `\w+` at `i`, or -1. */
function wordEnd(text: string, i: number): number {
  let j = i;
  while (j < text.length && isWord(text.charCodeAt(j))) j++;
  return j > i ? j : -1;
}

/** SBS at `i`: the end, or -1. */
function continuation(text: string, i: number): number {
  if (code(text, i) !== BACKSLASH || !isCrLf(code(text, i + 1))) return -1;
  let j = i + 2;
  while (j < text.length) {
    const c = text.charCodeAt(j);
    if (isSpace(c)) j++;
    else if (c === BACKSLASH && isCrLf(code(text, j + 1))) j += 2;
    else if (c === HASH) j = nextLineEnd(text, j + 1);
    else break;
  }
  return j;
}

/** SP at `i`: the end, or -1. */
function space(text: string, i: number): number {
  if (!isBlank(code(text, i))) return continuation(text, i);
  let j = i + 1;
  while (isBlank(code(text, j))) j++;
  const k = continuation(text, j);
  return k >= 0 ? k : j;
}

/** STR at `i` (a quote): the end, or -1. Memoized per quote (the body's scan from a position). */
function stringEnd(text: string, i: number): number {
  const q = text.charCodeAt(i);
  return memoized(memo(text, q === QUOTE ? "docker-double" : "docker-single"), i + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === q) return { done: k + 1 };
    if (c === BACKSLASH) {
      if (k + 1 >= text.length) return { done: -1 };
      // `\\(?:\r\n|[\s\S])`
      return text.charCodeAt(k + 1) === CR && code(text, k + 2) === LF ? k + 3 : k + 2;
    }
    return isCrLf(c) ? { done: -1 } : k + 1;
  });
}

/** `(?:[^\s\\]|\\.)+` at `i`: the end, or -1. */
function bareValueEnd(text: string, i: number): number {
  let k = i;
  while (k < text.length) {
    const c = text.charCodeAt(k);
    if (c === BACKSLASH) {
      if (k + 1 < text.length && !isLineTerminator(text.charCodeAt(k + 1))) k += 2;
      else break;
    } else if (isSpace(c)) break;
    else k++;
  }
  return k > i ? k : -1;
}

/** OPT at `i`: the end, or -1. */
function option(text: string, i: number): number {
  if (!text.startsWith("--", i)) return -1;
  let j = i + 2;
  for (;;) {
    const c = code(text, j);
    if (c >= 0 && (isWord(c) || c === 0x2d)) j++;
    else break;
  }
  if (j === i + 2 || code(text, j) !== 0x3d) return -1;
  j++;
  const c = code(text, j);
  if (c === QUOTE || c === APOS) return stringEnd(text, j);
  return bareValueEnd(text, j);
}

/** `(?:OPT SP)*` at `i`: the end of the most iterations. */
function optionsThenSpace(text: string, i: number): number {
  for (;;) {
    const e = option(text, i);
    if (e < 0) return i;
    const s = space(text, e);
    if (s < 0) return i;
    i = s;
  }
}

/**
 * A pattern `^(?:ONBUILD SP)?REST` (no `m`: only at the text's start, so only with `from` 0):
 * `rest(i)` at the end of `ONBUILD SP`, else at 0.
 */
function afterOnbuild(rest: (text: string, i: number) => Match | null): Matcher {
  return (text, from) => {
    if (from !== 0) return null;
    if (startsWithI(text, "onbuild", 0)) {
      const s = space(text, 7);
      if (s >= 0) {
        const m = rest(text, s);
        if (m) return m;
      }
    }
    return rest(text, 0);
  };
}

/** options: `(^(?:ONBUILD SP)?\w+ SP)OPT(?:SP OPT)*` (i) */
const options = afterOnbuild((text, i) => {
  const w = wordEnd(text, i);
  if (w < 0) return null;
  const s = space(text, w);
  if (s < 0) return null;
  let e = option(text, s);
  if (e < 0) return null;
  for (;;) {
    const t = space(text, e);
    if (t < 0) break;
    const f = option(text, t);
    if (f < 0) break;
    e = f;
  }
  return { index: s, length: e - s };
});

/** keyword[0]: `(^(?:ONBUILD SP)?HEALTHCHECK SP(?:OPT SP)*)(?:CMD|NONE)\b` (i) */
const healthcheckKeyword = afterOnbuild((text, i) => {
  if (!startsWithI(text, "healthcheck", i)) return null;
  let s = space(text, i + 11);
  if (s < 0) return null;
  s = optionsThenSpace(text, s);
  for (const w of ["cmd", "none"]) {
    if (startsWithI(text, w, s) && !isWord(at(text, s + w.length)))
      return { index: s, length: w.length };
  }
  return null;
});

/** keyword[1]: `(^(?:ONBUILD SP)?FROM SP(?:OPT SP)*(?!--)[^ \t\\]+ SP)AS` (i) */
const fromAsKeyword = afterOnbuild((text, i) => {
  if (!startsWithI(text, "from", i)) return null;
  let s = space(text, i + 4);
  if (s < 0) return null;
  s = optionsThenSpace(text, s);
  if (text.startsWith("--", s)) return null;
  let j = s;
  while (j < text.length) {
    const c = text.charCodeAt(j);
    if (isBlank(c) || c === BACKSLASH) break;
    j++;
  }
  if (j === s) return null;
  const t = space(text, j);
  return t >= 0 && startsWithI(text, "as", t) ? { index: t, length: 2 } : null;
});

/** keyword[2]: `(^ONBUILD SP)\w+` (i) */
const onbuildKeyword: Matcher = (text, from) => {
  if (from !== 0 || !startsWithI(text, "onbuild", 0)) return null;
  const s = space(text, 7);
  if (s < 0) return null;
  const e = wordEnd(text, s);
  return e < 0 ? null : { index: s, length: e - s };
};

/** keyword[3]: `^\w+` */
const firstWord: Matcher = (text, from) => {
  if (from !== 0) return null;
  const e = wordEnd(text, 0);
  return e < 0 ? null : { index: 0, length: e };
};

/** `(^[ \t]*)#.*` (m): a `#` that only blanks separate from a line start at `from` or later. */
const comment: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "#", from); q >= 0; q = nextOccurrence(text, "#", q + 1)) {
    let b = q;
    while (b > from && isBlank(text.charCodeAt(b - 1))) b--;
    if (!isLineStart(text, b)) continue;
    return { index: q, length: nextLineEnd(text, q + 1) - q };
  }
  return null;
};

/** STR: the first quote, from `from` on, whose string closes. */
const string: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c !== QUOTE && c !== APOS) continue;
    const e = stringEnd(text, i);
    if (e >= 0) return { index: i, length: e - i };
  }
  return null;
};

/** `\$(?:\w+|\{[^{}"'\\]*\})` */
const variable: Matcher = (text, from) => {
  for (let s = text.indexOf("$", from); s >= 0; s = text.indexOf("$", s + 1)) {
    const w = wordEnd(text, s + 1);
    if (w >= 0) return { index: s, length: w - s };
    if (code(text, s + 1) !== 0x7b) continue;
    let j = s + 2;
    while (j < text.length) {
      const c = text.charCodeAt(j);
      if (c === 0x7b || c === 0x7d || c === QUOTE || c === APOS || c === BACKSLASH) break;
      j++;
    }
    if (code(text, j) === 0x7d) return { index: s, length: j + 1 - s };
  }
  return null;
};

/** `\\$` (m): a backslash before a line terminator or the end. */
const lineEndBackslash: Matcher = (text, from) => {
  for (let s = text.indexOf("\\", from); s >= 0; s = text.indexOf("\\", s + 1)) {
    if (s + 1 === text.length || isLineTerminator(text.charCodeAt(s + 1)))
      return { index: s, length: 1 };
  }
  return null;
};

/** `(^|\s)--[\w-]+` */
const property = afterStartOrAt("--", isSpace, (text, i) => {
  let j = i + 2;
  for (;;) {
    const c = code(text, j);
    if (c >= 0 && (isWord(c) || c === 0x2d)) j++;
    else break;
  }
  return j > i + 2 ? j : -1;
});

/** `(=)(?!["'])(?:[^\s\\]|\\.)+` */
const bareValue: Matcher = (text, from) => {
  for (let s = text.indexOf("=", from); s >= 0; s = text.indexOf("=", s + 1)) {
    const c = code(text, s + 1);
    if (c === QUOTE || c === APOS) continue;
    const e = bareValueEnd(text, s + 1);
    if (e >= 0) return { index: s + 1, length: e - s - 1 };
  }
  return null;
};

const INSTRUCTIONS = [
  "add",
  "arg",
  "cmd",
  "copy",
  "entrypoint",
  "env",
  "expose",
  "from",
  "healthcheck",
  "label",
  "maintainer",
  "onbuild",
  "run",
  "shell",
  "stopsignal",
  "user",
  "volume",
  "workdir",
];
const INSTRUCTIONS_BY_FIRST = new Map<number, string[]>();
for (const w of INSTRUCTIONS) {
  const c = w.charCodeAt(0);
  INSTRUCTIONS_BY_FIRST.set(c, [...(INSTRUCTIONS_BY_FIRST.get(c) ?? []), w]);
}

/**
 * The end of `(?:\\.|[^\r\n\\])*(?:\\$(?:\s|#.*$)*(?![\s#])(?:\\.|[^\r\n\\])*)*` at `k`. The loop
 * `(?:\s|#.*$)*` stops where neither `\s` nor `#` follows, so its lookahead always holds.
 */
function instructionEnd(text: string, k: number): number {
  const n = text.length;
  for (;;) {
    while (k < n) {
      const c = text.charCodeAt(k);
      if (c === BACKSLASH) {
        if (k + 1 < n && !isLineTerminator(text.charCodeAt(k + 1))) k += 2;
        else break;
      } else if (isCrLf(c)) break;
      else k++;
    }
    // `\\$`: a backslash here is before a line terminator or the end
    if (k >= n || text.charCodeAt(k) !== BACKSLASH) return k;
    k++;
    while (k < n) {
      const c = text.charCodeAt(k);
      if (isSpace(c)) k++;
      else if (c === HASH) k = nextLineEnd(text, k + 1);
      else break;
    }
  }
}

/** instruction: `(^[ \t]*)(?:ADD|…|WORKDIR)(?=\s)` and the rest of it (im) */
const instruction: Matcher = (text, from) => {
  let line = isLineStart(text, from) ? from : nextLineEnd(text, from) + 1;
  while (line <= text.length) {
    let i = line;
    while (isBlank(code(text, i))) i++;
    const candidates = INSTRUCTIONS_BY_FIRST.get(lower(code(text, i)));
    if (candidates) {
      for (const w of candidates) {
        if (startsWithI(text, w, i) && isSpace(code(text, i + w.length))) {
          const end = instructionEnd(text, i + w.length);
          return { index: i, length: end - i };
        }
      }
    }
    if (i >= text.length) return null;
    line = nextLineEnd(text, i) + 1;
  }
  return null;
};

const commentRule: Pattern = { match: comment, greedy: true };
const stringRule: Pattern = { match: string, greedy: true };

export const docker: Grammar = {
  instruction: {
    match: instruction,
    greedy: true,
    inside: {
      options: {
        match: options,
        greedy: true,
        inside: {
          property: { match: property },
          string: [stringRule, { match: bareValue }],
          operator: { match: lineEndBackslash },
          punctuation: { match: literal("=") },
        },
      },
      keyword: [
        { match: healthcheckKeyword, greedy: true },
        { match: fromAsKeyword, greedy: true },
        { match: onbuildKeyword, greedy: true },
        { match: firstWord, greedy: true },
      ],
      comment: commentRule,
      string: stringRule,
      variable: { match: variable },
      operator: { match: lineEndBackslash },
    },
  },
  comment: commentRule,
};

export const definition: LanguageDefinition = { prism: "docker", grammar: docker };
