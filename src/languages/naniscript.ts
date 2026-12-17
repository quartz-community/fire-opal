// Naniscript as Obsidian has it: prism-naniscript.js (alias `nani`; no other component changes
// it), with its after-tokenize hook (a top-level `generic-text` token whose brackets don't
// balance becomes a `bad-line` token holding its text). Token types in Obsidian's order.
import { at, isLineStart, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import { Token, type TokenStream } from "../core/token";
import type { LanguageDefinition } from "./definition";

const TAB = 0x09;
const SPACE = 0x20;
const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const OPEN_BRACKET = 0x5b;
const CLOSE_BRACKET = 0x5d;

/** `[\t ]` */
const isBlank = (c: number) => c === TAB || c === SPACE;

/** The end of the `[\t ]*` that starts at `i`. */
function skipBlanks(text: string, i: number): number {
  while (i < text.length && isBlank(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the `\w*` that starts at `i`. */
function wordsEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/**
 * An end inside the fragment `text` (at `offset` in the text it is part of, see `located`) is its
 * end; one past it, or a failure, is a failure there.
 */
function inFragment(e: number, offset: number, length: number): number {
  return e >= 0 && e <= offset + length ? e - offset : -1;
}

/** What a line can start: the classes the top-level patterns need after a line start. */
const enum Head {
  /** `[\t ]*;` */
  Comment,
  /** `>` (no blanks before it) */
  Define,
  /** `[\t ]*#` */
  Label,
  /** `[\t ]*@` */
  Command,
  /** `[\t ]*[^#@>;\s]` */
  Generic,
}

/** The class of the line starting at `i` after its blanks (Define is checked on its own). */
function headOf(text: string, i: number): Head | -1 {
  const q = skipBlanks(text, i);
  if (q >= text.length) return -1;
  const c = text.charCodeAt(q);
  if (c === 0x3b) return Head.Comment;
  if (c === 0x23) return Head.Label;
  if (c === 0x40) return Head.Command;
  return c === 0x3e || isSpace(c) ? -1 : Head.Generic;
}

/** Whether the line starting at `i` can start a pattern of class `head` (its first characters). */
function headAt(text: string, i: number, head: Head): boolean {
  return head === Head.Define ? at(text, i) === 0x3e : headOf(text, i) === head;
}

/** A long text's lines of each class: their starts, and where each line ends (`.*`). */
interface Lines {
  starts: Int32Array;
  ends: Int32Array;
}

const lineTables = new WeakMap<Map<number, number>, Lines[]>();

function linesOf(root: string, key: Map<number, number>): Lines[] {
  let t = lineTables.get(key);
  if (!t) {
    const starts: number[][] = [[], [], [], [], []];
    const ends: number[][] = [[], [], [], [], []];
    const n = root.length;
    for (let s = 0; s <= n;) {
      let e = s;
      while (e < n && !isLineTerminator(root.charCodeAt(e))) e++;
      const h = headOf(root, s);
      if (h >= 0) {
        starts[h]!.push(s);
        ends[h]!.push(e);
      }
      if (at(root, s) === 0x3e) {
        starts[Head.Define]!.push(s);
        ends[Head.Define]!.push(e);
      }
      s = e + 1;
    }
    t = starts.map((l, h) => ({ starts: Int32Array.from(l), ends: Int32Array.from(ends[h]!) }));
    lineTables.set(key, t);
  }
  return t;
}

/** The first index in `sorted` whose value is `from` or more. */
function firstIndex(sorted: Int32Array, from: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < from) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Tries `core(text, i, lineEnd)` at each line start `i` (`^` with the `m` flag) from `from` on:
 * the first that matches. A lookbehind group starts at the line start, so it is at `from` or
 * later. Only lines with the right `head` can match: in a long text they come from a table made
 * once for the text the fragment is part of (every line start after the fragment's first is one
 * there), with where their `.*` ends (cut at the fragment's end).
 */
function atLineStarts(
  head: Head,
  core: (text: string, i: number, lineEnd: number) => Match | null,
): Matcher {
  return (text, from) => {
    const [root, offset] = located(text);
    const key = memo(root, "naniscript-lines")();
    if (key) {
      // `from` is a line start there unless the fragment starts in the middle of a line
      if (from === 0 && offset > 0 && !isLineTerminator(root.charCodeAt(offset - 1))) {
        if (headAt(text, 0, head)) {
          const m = core(text, 0, nextLineEnd(text, 0));
          if (m) return m;
        }
        from = 1;
      }
      const { starts, ends } = linesOf(root, key)[head]!;
      const end = offset + text.length;
      for (let k = firstIndex(starts, offset + from); k < starts.length; k++) {
        const s = starts[k]!;
        if (s >= end) break;
        const m = core(text, s - offset, Math.min(ends[k]!, end) - offset);
        if (m) return m;
      }
      return null;
    }
    if (isLineStart(text, from) && headAt(text, from, head)) {
      const m = core(text, from, nextLineEnd(text, from));
      if (m) return m;
    }
    let i = nextLineEnd(text, from) + 1;
    while (i < text.length) {
      const e = nextLineEnd(text, i);
      if (headAt(text, i, head)) {
        const m = core(text, i, e);
        if (m) return m;
      }
      i = e + 1;
    }
    return null;
  };
}

// --------------------------------------------------------------------------------- top level

/** `^([\t ]*);.*` (m flag, lookbehind) */
const comment = atLineStarts(Head.Comment, (text, i, lineEnd) => {
  const q = skipBlanks(text, i);
  return at(text, q) === 0x3b ? { index: q, length: lineEnd - q } : null;
});

/** `^>.+` (m flag) */
const define = atLineStarts(Head.Define, (text, i, lineEnd) =>
  at(text, i) === 0x3e && lineEnd > i + 1 ? { index: i, length: lineEnd - i } : null,
);

/** `^([\t ]*)#[\t ]*\w+[\t ]*$` (m flag, lookbehind): the classes don't overlap, no way back. */
const label = atLineStarts(Head.Label, (text, i, lineEnd) => {
  const q = skipBlanks(text, i);
  if (at(text, q) !== 0x23) return null;
  const w = skipBlanks(text, q + 1);
  const e = wordsEnd(text, w);
  if (e === w) return null;
  const end = skipBlanks(text, e);
  return end === lineEnd ? { index: q, length: end - q } : null;
});

/**
 * `^([\t ]*)@\w+(?=[\t ]|$).*` (m flag, lookbehind): giving back word characters leaves a word
 * character next, which the lookahead refuses.
 */
const command = atLineStarts(Head.Command, (text, i, lineEnd) => {
  const q = skipBlanks(text, i);
  if (at(text, q) !== 0x40) return null;
  const e = wordsEnd(text, q + 1);
  if (e === q + 1) return null;
  if (e !== lineEnd && !isBlank(text.charCodeAt(e))) return null;
  return { index: q, length: lineEnd - q };
});

/** `(^[ \t]*)[^#@>;\s].*` (m flag, lookbehind): giving back a blank puts `\s` next. */
const genericText = atLineStarts(Head.Generic, (text, i, lineEnd) => {
  const q = skipBlanks(text, i);
  if (q >= text.length) return null;
  const c = text.charCodeAt(q);
  if (c === 0x23 || c === 0x40 || c === 0x3e || c === 0x3b || isSpace(c)) return null;
  return { index: q, length: lineEnd - q };
});

// ------------------------------------------------------------------------------------- inside

/** `^@\w+` */
const commandName: Matcher = (text, from) => {
  if (from !== 0 || at(text, 0) !== 0x40) return null;
  const e = wordsEnd(text, 1);
  return e > 1 ? { index: 0, length: e } : null;
};

/**
 * `[^\r\n\[\]{}]*` from `k`: where it stops. Memoized on the text the fragment is part of; a
 * stop past the fragment is its end.
 */
function braceRunEnd(text: string, k: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "naniscript-brace-run"), k + offset, (p) => {
    if (p >= root.length) return { done: p };
    const c = root.charCodeAt(p);
    return c === 0x0a ||
      c === 0x0d ||
      c === OPEN_BRACKET ||
      c === CLOSE_BRACKET ||
      c === OPEN_BRACE ||
      c === CLOSE_BRACE
      ? { done: p }
      : p + 1;
  });
  return Math.min(e - offset, text.length);
}

/**
 * `\{[^\r\n\[\]{}]*\}`: the run stops at the first of those characters, which has to be `}`. A
 * `{` that fails leaves no `{` before where its run stopped.
 */
const expression: Matcher = (text, from) => {
  let s = nextOccurrence(text, "{", from);
  while (s >= 0) {
    const p = braceRunEnd(text, s + 1);
    if (p >= text.length) return null;
    const c = text.charCodeAt(p);
    if (c === CLOSE_BRACE) return { index: s, length: p + 1 - s };
    s = c === OPEN_BRACE ? p : nextOccurrence(text, "{", p + 1);
  }
  return null;
};

/**
 * `"(?:[^"\\]|\\.)*"` at `q` (a `"`): the end, or -1. No unit has a choice and none can be given
 * back for a `"`: the first unescaped `"` closes it (line breaks included); a backslash before a
 * line terminator (`.`) or the end fails it. Memoized on the text the fragment is part of.
 */
function quotedEnd(text: string, q: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "naniscript-quoted"), q + 1 + offset, (k) => {
    if (k >= root.length) return { done: -1 };
    const c = root.charCodeAt(k);
    if (c === QUOTE) return { done: k + 1 };
    if (c === BACKSLASH) {
      if (k + 1 >= root.length || isLineTerminator(root.charCodeAt(k + 1))) return { done: -1 };
      return k + 2;
    }
    return k + 1;
  });
  return inFragment(e, offset, text.length);
}

/** `"(?:[^"\\]|\\.)*"` */
const quotedString: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    const e = quotedEnd(text, q);
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

/** `(\s)\w+:` (lookbehind): giving back word characters puts a word character before the `:`. */
const commandParamId: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    if (!isSpace(text.charCodeAt(i))) continue;
    const e = wordsEnd(text, i + 1);
    if (e > i + 1 && at(text, e) === 0x3a) return { index: i + 1, length: e - i };
    if (e > i + 1) i = e - 1;
  }
  return null;
};

/** The next `[\t ]` at or after `from`, or -1. */
function nextBlank(text: string, from: number): number {
  const s = nextOccurrence(text, " ", from);
  const t = nextOccurrence(text, "\t", from);
  return s < 0 ? t : t < 0 ? s : Math.min(s, t);
}

/** `([\t ])\S+` (lookbehind, greedy) */
const blankThenValue: Matcher = (text, from) => {
  for (let i = nextBlank(text, from); i >= 0; i = nextBlank(text, i + 1)) {
    let e = i + 1;
    while (e < text.length && !isSpace(text.charCodeAt(e))) e++;
    if (e > i + 1) return { index: i + 1, length: e - i - 1 };
  }
  return null;
};

/** `\S(?:.*\S)?`: from the first `\S` to the last `\S` before the line ends. */
const bareValue: Matcher = (text, from) => {
  let s = from;
  while (s < text.length && isSpace(text.charCodeAt(s))) s++;
  if (s >= text.length) return null;
  let e = nextLineEnd(text, s + 1);
  while (e > s + 1 && isSpace(text.charCodeAt(e - 1))) e--;
  return { index: s, length: e - s };
};

/** `\s*\S[\s\S]*`: from `from` to the end, if anything but `\s` follows. */
const commandParams: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    if (!isSpace(text.charCodeAt(i))) return { index: from, length: text.length - from };
  }
  return null;
};

/** `\\[{}\[\]"]` */
const escapedChar: Matcher = (text, from) => {
  for (let s = text.indexOf("\\", from); s >= 0; s = text.indexOf("\\", s + 1)) {
    const c = at(text, s + 1);
    if (
      c === OPEN_BRACE ||
      c === CLOSE_BRACE ||
      c === OPEN_BRACKET ||
      c === CLOSE_BRACKET ||
      c === QUOTE
    )
      return { index: s, length: 2 };
  }
  return null;
};

/** `[^\r\n\[\]]*` from `k`: where it stops (memoized, as `braceRunEnd`). */
function bracketRunEnd(text: string, k: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "naniscript-bracket-run"), k + offset, (p) => {
    if (p >= root.length) return { done: p };
    const c = root.charCodeAt(p);
    return c === 0x0a || c === 0x0d || c === OPEN_BRACKET || c === CLOSE_BRACKET
      ? { done: p }
      : p + 1;
  });
  return Math.min(e - offset, text.length);
}

/**
 * `\[[\t ]*\w[^\r\n\[\]]*\]` (greedy): giving back blanks puts a blank where `\w` has to be, and
 * the run stops at the first character it can't take, which has to be `]`.
 */
const inlineCommand: Matcher = (text, from) => {
  let s = nextOccurrence(text, "[", from);
  while (s >= 0) {
    const q = skipBlanks(text, s + 1);
    if (q >= text.length) return null;
    if (!isWord(text.charCodeAt(q))) {
      s = nextOccurrence(text, "[", q);
      continue;
    }
    const p = bracketRunEnd(text, q + 1);
    if (p >= text.length) return null;
    if (text.charCodeAt(p) === CLOSE_BRACKET) return { index: s, length: p + 1 - s };
    s = text.charCodeAt(p) === OPEN_BRACKET ? p : nextOccurrence(text, "[", p + 1);
  }
  return null;
};

/**
 * `(^\[[\t ]*\w+\b)[\s\S]+(?=\]$)` (lookbehind): the name takes all its word characters (giving
 * one back breaks `\b`), and the rest runs to the last character, which has to be `]`.
 */
const inlineParams: Matcher = (text, from) => {
  if (from !== 0 || at(text, 0) !== OPEN_BRACKET) return null;
  const q = skipBlanks(text, 1);
  const e = wordsEnd(text, q);
  if (e === q) return null;
  const last = text.length - 1;
  return last > e && text.charCodeAt(last) === CLOSE_BRACKET
    ? { index: e, length: last - e }
    : null;
};

/** `^(\[[\t ]*)\w+` (lookbehind) */
const inlineName: Matcher = (text, from) => {
  if (from !== 0 || at(text, 0) !== OPEN_BRACKET) return null;
  const q = skipBlanks(text, 1);
  const e = wordsEnd(text, q);
  return e > q ? { index: q, length: e - q } : null;
};

/** `[\[\]]` */
const startStopChar: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === OPEN_BRACKET || c === CLOSE_BRACKET) return { index: i, length: 1 };
  }
  return null;
};

/** `(^>\w+[\t ]+)(?!\s)[^{}\r\n]+` (lookbehind): no way back (see the classes). */
const defineValue: Matcher = (text, from) => {
  if (from !== 0 || at(text, 0) !== 0x3e) return null;
  const w = wordsEnd(text, 1);
  if (w === 1) return null;
  const q = skipBlanks(text, w);
  if (q === w || q >= text.length || isSpace(text.charCodeAt(q))) return null;
  let e = q;
  for (; e < text.length; e++) {
    const c = text.charCodeAt(e);
    if (c === OPEN_BRACE || c === CLOSE_BRACE || c === 0x0d || c === 0x0a) break;
  }
  return e > q ? { index: q, length: e - q } : null;
};

/** `(^>)\w+` (lookbehind) */
const defineKey: Matcher = (text, from) => {
  if (from !== 0 || at(text, 0) !== 0x3e) return null;
  const e = wordsEnd(text, 1);
  return e > 1 ? { index: 1, length: e - 1 } : null;
};

/** `\{[^\r\n\[\]{}]*\}`, greedy: the same object in commands and generic text, as in Prism. */
const expressionPattern = { match: expression, greedy: true, alias: "selector" };

const params: Grammar = {
  "quoted-string": { match: quotedString, alias: "operator" },
  "command-param-id": { match: commandParamId, alias: "property" },
  "command-param-value": [
    { match: expression, alias: "selector" },
    { match: blankThenValue, greedy: true, alias: "operator" },
    { match: bareValue, alias: "operator" },
  ],
};

export const naniscript: Grammar = {
  comment: { match: comment },
  define: {
    match: define,
    alias: "tag",
    inside: {
      value: { match: defineValue, alias: "operator" },
      key: { match: defineKey },
    },
  },
  label: { match: label, alias: "regex" },
  command: {
    match: command,
    alias: "function",
    inside: {
      "command-name": { match: commandName },
      expression: expressionPattern,
      "command-params": { match: commandParams, inside: params },
    },
  },
  "generic-text": {
    match: genericText,
    alias: "punctuation",
    inside: {
      "escaped-char": { match: escapedChar },
      expression: expressionPattern,
      "inline-command": {
        match: inlineCommand,
        greedy: true,
        alias: "function",
        inside: {
          "command-params": { match: inlineParams, inside: params },
          "command-param-name": { match: inlineName, alias: "name" },
          "start-stop-char": { match: startStopChar },
        },
      },
    },
  },
};

/** A token's text (`getTextContent`). */
function textOf(token: string | Token | TokenStream): string {
  if (typeof token === "string") return token;
  if (Array.isArray(token)) return token.map(textOf).join("");
  return textOf(token.content);
}

/**
 * `isBracketsBalanced` on a token's text, walked in its pieces (no joining): `[]` and `{}` nest
 * properly. `stack` holds the closers expected.
 */
function balanced(token: string | Token | TokenStream, stack: number[]): boolean {
  if (typeof token === "string") {
    for (let i = 0; i < token.length; i++) {
      const c = token.charCodeAt(i);
      if (c === OPEN_BRACKET) stack.push(CLOSE_BRACKET);
      else if (c === OPEN_BRACE) stack.push(CLOSE_BRACE);
      else if ((c === CLOSE_BRACKET || c === CLOSE_BRACE) && stack.pop() !== c) return false;
    }
    return true;
  }
  if (Array.isArray(token)) {
    for (const t of token) if (!balanced(t, stack)) return false;
    return true;
  }
  return balanced(token.content, stack);
}

/** prism-naniscript.js's after-tokenize hook (in place, top-level tokens only). */
export function naniscriptHook(tokens: TokenStream): void {
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (typeof token !== "string" && token.type === "generic-text") {
      const stack: number[] = [];
      if (!balanced(token, stack) || stack.length > 0) {
        const content = textOf(token);
        tokens[i] = new Token("bad-line", content, token.alias, content);
      }
    }
  }
}

export const definition: LanguageDefinition = {
  prism: "naniscript",
  grammar: naniscript,
  // no `env.language` check in Prism's hook: only naniscript makes `generic-text` tokens
  hook: (tokens) => naniscriptHook(tokens),
};
