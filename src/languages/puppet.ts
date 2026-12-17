// Puppet as Obsidian has it: prism-puppet.js (no other component changes it, no hook). Token
// types in Obsidian's order (`scripts/dump-grammar.ts puppet 3`): three `heredoc` patterns (a
// quoted heredoc's body with interpolation, an unquoted one's body (greedy), and the start tag),
// `multiline-comment`, `regex`, `comment`, `string` (greedy, double-quoted ones with
// interpolation), `variable`, `attr-name`, two `function` patterns, `number`, `boolean`,
// `keyword`, `datatype`, `operator`, `punctuation`. An interpolation `${…}` holds Puppet again
// (`rest`), after `short-variable` and `delimiter`.
import { at, isBoundary, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { literal, words } from "../core/match";
import {
  INDEX_MIN_LENGTH,
  located,
  type MemoHandle,
  memo,
  memoized,
  nextBlockClose,
  nextLineEnd,
  nextOccurrence,
} from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const QUOTE = 0x22;
const APOSTROPHE = 0x27;
const DOLLAR = 0x24;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const COLON = 0x3a;
const LF = 0x0a;
const CR = 0x0d;
const SPACE = 0x20;
const TAB = 0x09;

/** An end found on the text a fragment is part of, mapped back: past the fragment, no match. */
function inFragment(e: number, offset: number, length: number): number {
  return e >= 0 && e <= offset + length ? e - offset : -1;
}

/**
 * `memoized`, recording every position from the first step on (`memoized` records only a long
 * scan's positions after its first steps): for scans started again from every line or every
 * opener of a run (unclosed heredocs one after another, openers in a rematch cascade), where each
 * would otherwise repeat those first steps.
 */
function memoizedAll(
  handle: MemoHandle,
  start: number,
  step: (k: number) => number | { done: number },
): number {
  const m = handle();
  if (!m) return memoized(handle, start, step);
  const walked: number[] = [];
  let k = start;
  let result: number;
  for (;;) {
    const known = m.get(k);
    if (known !== undefined) {
      result = known;
      break;
    }
    walked.push(k);
    const next = step(k);
    if (typeof next !== "number") {
      result = next.done;
      break;
    }
    k = next;
  }
  for (const p of walked) m.set(p, result);
  return result;
}

/** `\w*` at `i`: the end. */
function wordsEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `\d*` at `i`: the end. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `(?:::)?\w+(?:::\w+)*` at `k`: the end, or -1. A `::` with no word after it is given back
 * (the leading one fails the match: `\w+` can't start at a `:`).
 */
function pathEnd(text: string, k: number): number {
  if (at(text, k) === COLON && at(text, k + 1) === COLON) k += 2;
  let e = wordsEnd(text, k);
  if (e === k) return -1;
  while (at(text, e) === COLON && at(text, e + 1) === COLON) {
    const n = wordsEnd(text, e + 2);
    if (n === e + 2) break;
    e = n;
  }
  return e;
}

// ------------------------------------------------------------------------------------ heredoc

/** `[^"\r\n\/):]`: a character of a heredoc's tag. */
function isTagChar(c: number): boolean {
  return c !== QUOTE && c !== CR && c !== LF && c !== 0x2f && c !== 0x29 && c !== COLON;
}

/**
 * `[^"\r\n\/):]+` at `k`: the end (`k` when there is none). `@(` is part of a tag, so `@(@(@(…`
 * gives every start the same long run: memoized, on the text this one is a fragment of (cut at
 * the fragment's end).
 */
function tagEnd(text: string, k: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "puppet-tag"), k + offset, (j) =>
    j < root.length && isTagChar(root.charCodeAt(j)) ? j + 1 : { done: j },
  );
  return Math.min(e - offset, text.length);
}

/** `(?:\/[nrts$uL]*)?\)` at `k`: the end, or -1. */
function flagsEnd(text: string, k: number): number {
  if (at(text, k) === 0x2f) {
    k++;
    while (k < text.length && "nrts$uL".includes(text[k]!)) k++;
  }
  return at(text, k) === 0x29 ? k + 1 : -1;
}

/**
 * `\r?\n|\r` (and `\r?\n|\r(?!\n)`) after a line at `e` (its end): the next line's start, or -1
 * (the end of the text, or U+2028/U+2029, which `.` stops at and neither alternative takes).
 * A CR before a LF takes both (the other choice leads to the same lines).
 */
function nextLineStart(text: string, e: number): number {
  const c = at(text, e);
  if (c === LF) return e + 1;
  if (c === CR) return at(text, e + 1) === LF ? e + 2 : e + 1;
  return -1;
}

/** `[ \t]*` at `k`, up to `limit`: the end. */
function blanksEnd(text: string, k: number, limit: number): number {
  while (k < limit && (text.charCodeAt(k) === SPACE || text.charCodeAt(k) === TAB)) k++;
  return k;
}

/**
 * `[ \t]*(?:\|[ \t]*)?(?:-[ \t]*)?\2` at a line start `l`, in the text up to `limit`: the end
 * of the tag, or -1. The tag may itself start with blanks, `|` or `-`, so the regex's order
 * decides which occurrence closes: each `[ \t]*` from longest to shortest, each optional group
 * taken before skipped.
 */
function closingTagEnd(text: string, l: number, tag: string, limit: number): number {
  const tagAt = (p: number) =>
    p + tag.length <= limit && text.startsWith(tag, p) ? p + tag.length : -1;
  const dashThenTag = (p: number) => {
    if (p < limit && text.charCodeAt(p) === 0x2d) {
      for (let k = blanksEnd(text, p + 1, limit); k > p; k--) {
        const r = tagAt(k);
        if (r >= 0) return r;
      }
    }
    return tagAt(p);
  };
  const pipeThenRest = (p: number) => {
    if (p < limit && text.charCodeAt(p) === 0x7c) {
      for (let k = blanksEnd(text, p + 1, limit); k > p; k--) {
        const r = dashThenTag(k);
        if (r >= 0) return r;
      }
    }
    return dashThenTag(p);
  };
  for (let k = blanksEnd(text, l, limit); k >= l; k--) {
    const r = pipeThenRest(k);
    if (r >= 0) return r;
  }
  return -1;
}

/**
 * A heredoc's body from the line start `b`: `(?:.*(?:\r?\n|\r(?!\n)))*?` and the closing tag.
 * The lazy loop tries the tag at each line start, then takes the whole line (it must end in CR or
 * LF). The end of the tag, or -1. Where the line that closes it is doesn't depend on where the
 * body started: memoized per tag, on the text this one is a fragment of (the end itself is
 * found again in the fragment, whose end may cut the tag).
 */
function heredocEnd(text: string, b: number, tag: string): number {
  const [root, offset] = located(text);
  const line = memoizedAll(memo(root, `puppet-heredoc:${tag}`), b + offset, (l) => {
    if (closingTagEnd(root, l, tag, root.length) >= 0) return { done: l };
    const next = nextLineStart(root, nextLineEnd(root, l));
    return next < 0 ? { done: -1 } : next;
  });
  if (line < 0) return -1;
  return inFragment(closingTagEnd(root, line, tag, offset + text.length), offset, text.length);
}

/**
 * The first opener of a `header` (`@(`, or `@("`) at `s` or later, in the whole text `root`, for
 * which `ok` holds: memoized, so that rematches, which call a heredoc pattern again on what is
 * left after each token, don't walk the same failing openers again (`@("#` repeated: each `@("`
 * fails, and the strings and comments between them cascade).
 */
function nextOpener(root: string, header: Header, s: number, ok: (s: number) => boolean): number {
  const opener = header === "quoted" ? '@("' : "@(";
  const first = nextOccurrence(root, opener, s);
  if (first < 0) return -1;
  return memoizedAll(memo(root, OPENER_MEMO[header]), first, (j) => {
    if (ok(j)) return { done: j };
    const n = nextOccurrence(root, opener, j + 1);
    return n < 0 ? { done: -1 } : n;
  });
}

/** Which header: a quoted heredoc's (`@("tag")`), an unquoted one's (`@(tag)`), or the start tag. */
type Header = "quoted" | "unquoted" | "start";
const OPENER_MEMO = {
  quoted: "puppet-opener-quoted",
  unquoted: "puppet-opener-unquoted",
  start: "puppet-opener-start",
};

/**
 * A heredoc header at `s` (an `@(`) in `text`: the end of its `)`, or -1. `quoted`:
 * `@\("(TAG)"…`, `unquoted`: `@\((TAG)…`, `start`: `@\("?(?:TAG)"?…`, each then
 * `(?:\/[nrts$uL]*)?\)`. The tag's characters exclude the quote, `/` and `)`, so there is one
 * way through. The end only grows with `s` (a later start inside the tag reaches the same `)`).
 */
function headerEnd(text: string, s: number, header: Header): number {
  let k = s + 2;
  if (at(text, k) === QUOTE) {
    if (header === "unquoted") return -1;
    k++;
  } else if (header === "quoted") return -1;
  const e = tagEnd(text, k);
  if (e === k) return -1;
  k = e;
  if (at(text, k) === QUOTE && header !== "unquoted") k++;
  else if (header === "quoted") return -1;
  return flagsEnd(text, k);
}

/**
 * The body's start after the header ending at `h` in `root`, for the fragment that ends at
 * `limit`: the next line's start, or -1 (the line break is past the fragment, or there is none).
 * A CRLF cut after its CR by the fragment's end would start the body at the fragment's end, where
 * no tag fits (a tag has a character at least): -1 too.
 */
function bodyStart(root: string, h: number, limit: number): number {
  if (h < 0) return -1;
  const b = nextLineStart(root, nextLineEnd(root, h));
  return b > limit ? -1 : b;
}

/**
 * Where the heredoc patterns look for openers: the text a long fragment is part of, and its
 * offset there. A short fragment (Prism's cascades call these patterns on many) is searched
 * itself: cheaper than a lookup in the whole text's tables.
 */
function openerText(text: string): [root: string, offset: number] {
  return text.length < INDEX_MIN_LENGTH ? [text, 0] : located(text);
}

/**
 * `heredoc[0]` and `[1]`: `(@\("?(TAG)"?(?:\/[nrts$uL]*)?\).*(?:\r?\n|\r))` (lookbehind) and
 * the body up to the closing tag. `quoted`: the tag in double quotes. The openers whose header
 * has a body are found on the whole text (memoized); their body starts only grow, so the first
 * one past the fragment's end ends the search.
 */
function heredocBody(quoted: boolean): Matcher {
  const opener = quoted ? '@("' : "@(";
  const header = quoted ? "quoted" : "unquoted";
  return (text, from) => {
    if (nextOccurrence(text, opener, from) < 0) return null;
    const [root, offset] = openerText(text);
    const limit = offset + text.length;
    const ok = (s: number) => bodyStart(root, headerEnd(root, s, header), root.length) >= 0;
    for (let s = nextOpener(root, header, from + offset, ok); s >= 0;) {
      const b = bodyStart(root, headerEnd(root, s, header), limit);
      if (b < 0) return null;
      const t = s + opener.length;
      const end = heredocEnd(text, b - offset, root.slice(t, tagEnd(root, t)));
      if (end >= 0) return { index: b - offset, length: end - b + offset };
      s = nextOpener(root, header, s + 1, ok);
    }
    return null;
  };
}

/**
 * `heredoc[2]`: `@\("?(?:[^"\r\n\/):]+)"?(?:\/[nrts$uL]*)?\)`. The first `@(` on the whole text
 * whose header closes (memoized); its end only grows with the start, so if it is past the
 * fragment's end, no `@(` in the fragment closes there.
 */
const heredocStart: Matcher = (text, from) => {
  if (nextOccurrence(text, "@(", from) < 0) return null;
  const [root, offset] = openerText(text);
  const s = nextOpener(root, "start", from + offset, (j) => headerEnd(root, j, "start") >= 0);
  if (s < 0) return null;
  const h = headerEnd(root, s, "start");
  return h > offset + text.length ? null : { index: s - offset, length: h - s };
};

/** The start tag's `punctuation`: `(\().+?(?=\))` (lookbehind) */
const startTagName: Matcher = (text, from) => {
  for (let p = text.indexOf("(", from); p >= 0; p = text.indexOf("(", p + 1)) {
    for (let k = p + 1; k < text.length; k++) {
      const c = text.charCodeAt(k);
      if (k > p + 1 && c === 0x29) return { index: p + 1, length: k - p - 1 };
      if (isLineTerminator(c)) break;
    }
  }
  return null;
};

/**
 * The body's `punctuation` (its end tag): `(?=\S).*\S(?= *$)`, no `m` flag. Only spaces (U+0020)
 * may follow the last `\S`, so the match is on the text's last line: from its first `\S` (at
 * `from` or later) to its last character that isn't a space, which must be `\S` itself.
 */
const endTag: Matcher = (text, from) => {
  let t = text.length - 1;
  while (t >= 0 && text.charCodeAt(t) === SPACE) t--;
  if (t < from || isSpace(text.charCodeAt(t))) return null;
  let s = t;
  while (s > from && !isLineTerminator(text.charCodeAt(s - 1))) s--;
  while (isSpace(text.charCodeAt(s))) s++;
  return { index: s, length: t + 1 - s };
};

// -------------------------------------------------------------------------- strings and braces

/**
 * `(["'])(?:(?!\2)[^\\]|\\[\s\S])*\2` at `q` (a quote), in `text`: the end, or -1. The first
 * unescaped quote of the same kind closes it (giving units back can't put one next). Memoized.
 */
function nestedEnd(text: string, q: number): number {
  const quote = text.charCodeAt(q);
  return memoized(
    memo(text, quote === QUOTE ? "puppet-nested-dq" : "puppet-nested-sq"),
    q + 1,
    (k) => {
      if (k >= text.length) return { done: -1 };
      const c = text.charCodeAt(k);
      if (c === quote) return { done: k + 1 };
      if (c === BACKSLASH) return k + 1 < text.length ? k + 2 : { done: -1 };
      return k + 1;
    },
  );
}

/**
 * The string's `\$\{(?:[^'"}]|(["'])…\2)+\}` at `k` (a `${`): the end, or -1. The loop stops at
 * the first `}` outside a quoted part (no unit starts with `}`, so giving units back can't help);
 * an unclosed quote or the end fails it, as does `${}` (one unit at least).
 */
function stringBraceEnd(text: string, k: number): number {
  const close = memoized(memo(text, "puppet-string-brace"), k + 2, (j) => {
    if (j >= text.length) return { done: -1 };
    const c = text.charCodeAt(j);
    if (c === CLOSE_BRACE) return { done: j };
    if (c === QUOTE || c === APOSTROPHE) {
      const e = nestedEnd(text, j);
      return e < 0 ? { done: -1 } : e;
    }
    return j + 1;
  });
  return close > k + 2 ? close + 1 : -1;
}

/**
 * `string`: `(["'])(?:\$\{…\}|\$(?!\{)|(?!\1)[^\\$]|\\[\s\S])*\1`. Each unit starts with a
 * different character (`${`, `$`, a backslash, anything else but the quote), so the loop has one
 * way through: the first quote of the kind it reaches closes it; a `${` that doesn't close, a
 * backslash at the end or the end of the text fails it. Then the next quote (of either kind) is
 * tried. Memoized per quote kind.
 */
function stringEnd(text: string, q: number): number {
  const quote = text.charCodeAt(q);
  return memoized(
    memo(text, quote === QUOTE ? "puppet-string-dq" : "puppet-string-sq"),
    q + 1,
    (k) => {
      if (k >= text.length) return { done: -1 };
      const c = text.charCodeAt(k);
      if (c === quote) return { done: k + 1 };
      if (c === BACKSLASH) return k + 1 < text.length ? k + 2 : { done: -1 };
      if (c === DOLLAR && at(text, k + 1) === OPEN_BRACE) {
        const e = stringBraceEnd(text, k);
        return e < 0 ? { done: -1 } : e;
      }
      return k + 1;
    },
  );
}

const string: Matcher = (text, from) => {
  let d = nextOccurrence(text, '"', from);
  let s = nextOccurrence(text, "'", from);
  while (d >= 0 || s >= 0) {
    const q = d < 0 ? s : s < 0 ? d : Math.min(d, s);
    const e = stringEnd(text, q);
    if (e >= 0) return { index: q, length: e - q };
    if (q === d) d = nextOccurrence(text, '"', q + 1);
    else s = nextOccurrence(text, "'", q + 1);
  }
  return null;
};

/** `double-quoted`: `^"[\s\S]*"$` */
const doubleQuoted: Matcher = (text, from) =>
  from === 0 && text.length >= 2 && text.charCodeAt(0) === QUOTE && text.endsWith('"')
    ? { index: 0, length: text.length }
    : null;

/**
 * `interpolation[0]`'s `\$\{(?:[^'"{}]|\{[^}]*\}|(["'])…\2)+\}` at `q` (a `${`): the end, or
 * -1. No unit starts with `}`: the first `}` the units reach closes it, and a `{` without a `}`
 * after it, an unclosed quote or the end fails it. Memoized on the text this one is a fragment
 * of.
 */
function interpolationEnd(text: string, q: number): number {
  const [root, offset] = located(text);
  const start = q + 2 + offset;
  const close = memoized(memo(root, "puppet-interpolation"), start, (j) => {
    if (j >= root.length) return { done: -1 };
    const c = root.charCodeAt(j);
    if (c === CLOSE_BRACE) return { done: j };
    if (c === OPEN_BRACE) {
      const e = nextOccurrence(root, "}", j + 1);
      return e < 0 ? { done: -1 } : e + 1;
    }
    if (c === QUOTE || c === APOSTROPHE) {
      const e = nestedEnd(root, j);
      return e < 0 ? { done: -1 } : e;
    }
    return j + 1;
  });
  return close > start ? inFragment(close + 1, offset, text.length) : -1;
}

/** Prism's `(^|[^\\])X` for X found at `q`: `^` (no `m`) or a character other than a backslash. */
function notEscaped(text: string, from: number, q: number): boolean {
  return q === 0 ? from === 0 : q - 1 >= from && text.charCodeAt(q - 1) !== BACKSLASH;
}

/** `interpolation[0]`: `(^|[^\\])\$\{…\}` */
const interpolationBraced: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "${", from); q >= 0; q = nextOccurrence(text, "${", q + 1)) {
    if (!notEscaped(text, from, q)) continue;
    const e = interpolationEnd(text, q);
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

/** `interpolation[1]`: `(^|[^\\])\$(?:::)?\w+(?:::\w+)*` */
const interpolationVariable: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "$", from); q >= 0; q = nextOccurrence(text, "$", q + 1)) {
    if (!notEscaped(text, from, q)) continue;
    const e = pathEnd(text, q + 1);
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

/** `short-variable`: `(^\$\{)(?!\w+\()(?:::)?\w+(?:::\w+)*` */
const shortVariable: Matcher = (text, from) => {
  if (from !== 0 || !text.startsWith("${")) return null;
  const w = wordsEnd(text, 2);
  if (w > 2 && at(text, w) === 0x28) return null;
  const e = pathEnd(text, 2);
  return e < 0 ? null : { index: 2, length: e - 2 };
};

/** `delimiter`: `^\$` */
const delimiter: Matcher = (text, from) =>
  from === 0 && text.charCodeAt(0) === DOLLAR ? { index: 0, length: 1 } : null;

const doubleColon: Pattern = { match: literal("::") };

const interpolationInside: Grammar = {
  "short-variable": {
    match: shortVariable,
    alias: "variable",
    inside: { punctuation: doubleColon },
  },
  delimiter: { match: delimiter, alias: "variable" },
};

const interpolation: Pattern[] = [
  { match: interpolationBraced, inside: interpolationInside },
  { match: interpolationVariable, alias: "variable", inside: { punctuation: doubleColon } },
];

// ----------------------------------------------------------------------- comments and regexes

/** `multiline-comment`: `(^|[^\\])\/\*[\s\S]*?\*\/` (greedy) */
const multilineComment: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "/*", from); q >= 0; q = nextOccurrence(text, "/*", q + 1)) {
    if (!notEscaped(text, from, q)) continue;
    const close = nextBlockClose(text, q + 2);
    return close < 0 ? null : { index: q, length: close + 2 - q };
  }
  return null;
};

/** `comment`: `(^|[^\\])#.*` (greedy) */
const comment: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "#", from); q >= 0; q = nextOccurrence(text, "#", q + 1)) {
    if (!notEscaped(text, from, q)) continue;
    return { index: q, length: nextLineEnd(text, q + 1) - q };
  }
  return null;
};

/**
 * The regex's lookbehind `(?:\bnode\s+|[~=\(\[\{,]\s*|[=+]>\s*|^\s*)` before the `/` at `p`,
 * starting at `from` or later. Each alternative ends in `\s*` (or `\s+`), which takes every space
 * up to the `/`: what precedes that run decides.
 */
function regexLookbehind(text: string, from: number, p: number): boolean {
  let k = p;
  while (k > 0 && isSpace(text.charCodeAt(k - 1))) k--;
  if (k === 0) return from === 0;
  const c = text.charCodeAt(k - 1);
  if (k - 1 >= from && "~=([{,".includes(text[k - 1]!)) return true;
  if (c === 0x3e && k - 2 >= from && (text[k - 2] === "=" || text[k - 2] === "+")) return true;
  return k < p && k - 4 >= from && text.startsWith("node", k - 4) && isBoundary(text, k - 4);
}

/**
 * `(?:[^\/\\]|\\[\s\S])+\/` after the `/` at `p`: the closing `/`, or -1. The first unescaped
 * `/` closes it (line breaks are part of the body); the body can't be empty. Memoized.
 */
function regexClose(text: string, p: number): number {
  const c = memoized(memo(text, "puppet-regex"), p + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const ch = text.charCodeAt(k);
    if (ch === 0x2f) return { done: k };
    if (ch === BACKSLASH) return k + 1 < text.length ? k + 2 : { done: -1 };
    return k + 1;
  });
  return c === p + 1 ? -1 : c;
}

const isFlag = (c: number) => c === 0x69 || c === 0x6d || c === 0x78;

/** `regex` (greedy): the lookbehind, `/`, body, `/`, then `[imx]+\b` or `\B`. */
const regex: Matcher = (text, from) => {
  for (let p = nextOccurrence(text, "/", from); p >= 0; p = nextOccurrence(text, "/", p + 1)) {
    if (!regexLookbehind(text, from, p)) continue;
    const c = regexClose(text, p);
    if (c < 0) continue;
    let r = c + 1;
    while (r < text.length && isFlag(text.charCodeAt(r))) r++;
    // flags need a `\b` after them; without flags, `\B` after the `/` (no word character next)
    if (r > c + 1 ? isWord(at(text, r)) : isWord(at(text, c + 1))) continue;
    return { index: p, length: r - p };
  }
  return null;
};

/** `extended-regex`: `^\/(?:[^\/\\]|\\[\s\S])+\/[im]*x[im]*$` */
const extendedRegex: Matcher = (text, from) => {
  if (from !== 0 || text.charCodeAt(0) !== 0x2f) return null;
  let k = 1;
  while (k < text.length) {
    const c = text.charCodeAt(k);
    if (c === 0x2f) break;
    if (c === BACKSLASH) {
      if (k + 1 >= text.length) return null;
      k += 2;
    } else k++;
  }
  if (k === 1 || k >= text.length) return null;
  let x = 0;
  for (let r = k + 1; r < text.length; r++) {
    const c = text.charCodeAt(r);
    if (c === 0x78) x++;
    else if (c !== 0x69 && c !== 0x6d) return null;
  }
  return x === 1 ? { index: 0, length: text.length } : null;
};

/** The extended regex's `comment`: `#.*` */
const regexComment: Matcher = (text, from) => {
  const q = text.indexOf("#", from);
  return q < 0 ? null : { index: q, length: nextLineEnd(text, q + 1) - q };
};

// ---------------------------------------------------------------------------- the rest of it

/** `variable`: `\$(?:::)?\w+(?:::\w+)*` */
const variable: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "$", from); q >= 0; q = nextOccurrence(text, "$", q + 1)) {
    const e = pathEnd(text, q + 1);
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

/** `(?=\s*=>)` at `k` */
function arrowFollows(text: string, k: number): boolean {
  while (k < text.length && isSpace(text.charCodeAt(k))) k++;
  return text.startsWith("=>", k);
}

/** `attr-name`: `(?:\b\w+|\*)(?=\s*=>)` (a whole word: a shorter one leaves `\w` next) */
const attrName: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x2a) {
      if (arrowFollows(text, i + 1)) return { index: i, length: 1 };
    } else if (isWord(c)) {
      const e = wordsEnd(text, i);
      if ((i === 0 || !isWord(text.charCodeAt(i - 1))) && arrowFollows(text, e))
        return { index: i, length: e - i };
      i = e - 1;
    }
  }
  return null;
};

/** `function[0]`: `(\.)(?!\d)\w+` (lookbehind) */
const method: Matcher = (text, from) => {
  for (let p = nextOccurrence(text, ".", from); p >= 0; p = nextOccurrence(text, ".", p + 1)) {
    const c = at(text, p + 1);
    if (c >= 0 && isWord(c) && !isDigit(c))
      return { index: p + 1, length: wordsEnd(text, p + 1) - p - 1 };
  }
  return null;
};

const FUNCTIONS = new Set([
  "contain",
  "debug",
  "err",
  "fail",
  "include",
  "info",
  "notice",
  "realize",
  "require",
  "tag",
  "warning",
]);

/**
 * `function[1]`: `\b(?:contain|…|warning)\b|\b(?!\d)\w+(?=\()`. Both need a whole word: one of
 * the names, or any word not starting with a digit followed by `(`.
 */
const fn: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    const e = wordsEnd(text, i);
    if (i === 0 || !isWord(text.charCodeAt(i - 1))) {
      if (at(text, e) === 0x28 && !isDigit(c)) return { index: i, length: e - i };
      if (e - i <= 8 && e - i >= 3 && FUNCTIONS.has(text.slice(i, e)))
        return { index: i, length: e - i };
    }
    i = e - 1;
  }
  return null;
};

const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

/** `e-?\d+` (`i` flag) at `k`: the end, or -1. */
function exponentEnd(text: string, k: number): number {
  const c = at(text, k);
  if (c !== 0x65 && c !== 0x45) return -1;
  let r = k + 1;
  if (at(text, r) === 0x2d) r++;
  return isDigit(at(text, r)) ? digitsEnd(text, r) : -1;
}

/**
 * `(?:0x[a-f\d]+|\d+(?:\.\d+)?(?:e-?\d+)?)\b` (`i` flag) at `s`: the end, or -1. Digit runs are
 * taken whole (a shorter one leaves a digit before `\b`); the fraction and the exponent are given
 * back when no `\b` follows (`1.5x` is `1`, `1e5x` nothing).
 */
function numberEnd(text: string, s: number): number {
  const c1 = at(text, s + 1);
  if (text.charCodeAt(s) === 0x30 && (c1 === 0x78 || c1 === 0x58)) {
    let e = s + 2;
    while (e < text.length && isHex(text.charCodeAt(e))) e++;
    if (e > s + 2 && !isWord(at(text, e))) return e;
  }
  const p = digitsEnd(text, s);
  if (at(text, p) === 0x2e && isDigit(at(text, p + 1))) {
    const q = digitsEnd(text, p + 1);
    const r = exponentEnd(text, q);
    if (r >= 0 && !isWord(at(text, r))) return r;
    if (!isWord(at(text, q))) return q;
  }
  const r = exponentEnd(text, p);
  if (r >= 0 && !isWord(at(text, r))) return r;
  return isWord(at(text, p)) ? -1 : p;
}

/** `number`: a `\b` and a digit: at the start of a word only. */
const number: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    if (isDigit(c) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      const e = numberEnd(text, i);
      if (e >= 0) return { index: i, length: e - i };
    }
    i = wordsEnd(text, i) - 1;
  }
  return null;
};

/** The length of an operator at `i` (`=[=~>]?|![=~]?|<(?:<\|?|[=~|-])?|>[>=]?|->?|~>|\|>?>?|[*\/%+?]`), or 0. */
function operatorLength(text: string, i: number): number {
  const c = text[i];
  const n = text[i + 1];
  switch (c) {
    case "=":
      return n === "=" || n === "~" || n === ">" ? 2 : 1;
    case "!":
      return n === "=" || n === "~" ? 2 : 1;
    case "<":
      if (n === "<") return text[i + 2] === "|" ? 3 : 2;
      return n === "=" || n === "~" || n === "|" || n === "-" ? 2 : 1;
    case ">":
      return n === ">" || n === "=" ? 2 : 1;
    case "-":
      return n === ">" ? 2 : 1;
    case "~":
      return n === ">" ? 2 : 0;
    case "|":
      return n === ">" ? (text[i + 2] === ">" ? 3 : 2) : 1;
    case "*":
    case "/":
    case "%":
    case "+":
    case "?":
      return 1;
  }
  return 0;
}

/** `operator`, with `\b(?:and|in|or)\b` at word starts. */
const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (isWord(c)) {
      const e = wordsEnd(text, i);
      if (i === 0 || !isWord(text.charCodeAt(i - 1))) {
        const w = e - i;
        if (
          (w === 3 && text.startsWith("and", i)) ||
          (w === 2 && (text.startsWith("in", i) || text.startsWith("or", i)))
        )
          return { index: i, length: w };
      }
      i = e - 1;
      continue;
    }
    const length = operatorLength(text, i);
    if (length) return { index: i, length };
  }
  return null;
};

/** `punctuation`: `[\[\]{}().,;]|:+` */
const punctuation: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text[i]!;
    if (c === ":") {
      let e = i + 1;
      while (at(text, e) === COLON) e++;
      return { index: i, length: e - i };
    }
    if ("[]{}().,;".includes(c)) return { index: i, length: 1 };
  }
  return null;
};

export const puppet: Grammar = {
  heredoc: [
    {
      match: heredocBody(true),
      alias: "string",
      inside: { punctuation: { match: endTag }, interpolation },
    },
    {
      match: heredocBody(false),
      greedy: true,
      alias: "string",
      inside: { punctuation: { match: endTag } },
    },
    {
      match: heredocStart,
      alias: "string",
      inside: { punctuation: { match: startTagName } },
    },
  ],
  "multiline-comment": { match: multilineComment, greedy: true, alias: "comment" },
  regex: {
    match: regex,
    greedy: true,
    inside: {
      "extended-regex": { match: extendedRegex, inside: { comment: { match: regexComment } } },
    },
  },
  comment: { match: comment, greedy: true },
  string: {
    match: string,
    greedy: true,
    inside: { "double-quoted": { match: doubleQuoted, inside: { interpolation } } },
  },
  variable: { match: variable, inside: { punctuation: doubleColon } },
  "attr-name": { match: attrName },
  function: [{ match: method }, { match: fn }],
  number: { match: number },
  boolean: { match: words(["false", "true"]) },
  keyword: {
    match: words([
      "application",
      "attr",
      "case",
      "class",
      "consumes",
      "default",
      "define",
      "else",
      "elsif",
      "function",
      "if",
      "import",
      "inherits",
      "node",
      "private",
      "produces",
      "type",
      "undef",
      "unless",
    ]),
  },
  datatype: {
    match: words([
      "Any",
      "Array",
      "Boolean",
      "Callable",
      "Catalogentry",
      "Class",
      "Collection",
      "Data",
      "Default",
      "Enum",
      "Float",
      "Hash",
      "Integer",
      "NotUndef",
      "Numeric",
      "Optional",
      "Pattern",
      "Regexp",
      "Resource",
      "Runtime",
      "Scalar",
      "String",
      "Struct",
      "Tuple",
      "Type",
      "Undef",
      "Variant",
    ]),
    alias: "symbol",
  },
  operator: { match: operator },
  punctuation: { match: punctuation },
};

interpolationInside.rest = puppet;

export const definition: LanguageDefinition = { prism: "puppet", grammar: puppet };
