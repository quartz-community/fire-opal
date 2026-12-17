// Shell sessions as Obsidian has them: prism-shell-session.js (also `sh-session` and
// `shellsession`), no hook. Token types in Obsidian's order: `command` (greedy: a prompt, then a
// Bash command that may run on over strings, heredocs and line continuations) and `output`
// (everything else, line by line). A command's text is split into `info` (the prompt's
// `user@host:path` or path), `bash` (Bash's own grammar) and `shell-symbol` (`$`, `#` or `%`).
import {
  at,
  isLineStart,
  isLineTerminator,
  isSpace,
  isWord,
  lineEnd,
  skipSpace,
} from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { literal } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import { bash } from "./bash";
import type { LanguageDefinition } from "./definition";

/** `[$#%]` */
const isSymbol = (c: number) => c === 0x24 || c === 0x23 || c === 0x25;

/** `[@:$#%*!/\\]`: what both parts of `user@host` exclude (besides line breaks). */
const isUserStop = (c: number) =>
  c === 0x40 || c === 0x3a || isSymbol(c) || c === 0x2a || c === 0x21 || c === 0x2f || c === 0x5c;

/** `[^\s@:$#%*!/\\]`: the user before `@`. */
const isUser = (c: number) => !isSpace(c) && !isUserStop(c);

/** `[^\r\n@:$#%*!/\\]`: the host after `@`. */
const isHost = (c: number) => c !== 0x0a && c !== 0x0d && !isUserStop(c);

/** `[$#%*?"<>:;|]` and `\0-\x1F`: what a path excludes. */
const isPathStop = (c: number) =>
  c <= 0x1f ||
  isSymbol(c) ||
  c === 0x2a ||
  c === 0x3f ||
  c === 0x22 ||
  c === 0x3c ||
  c === 0x3e ||
  c === 0x3a ||
  c === 0x3b ||
  c === 0x7c;

/** `[^\0-\x1F$#%*?"<>:;|]`: the path after `user@host:`. */
const isUserPath = (c: number) => !isPathStop(c);

/** `[^\0-\x1F$#%*?"<>@:;|]`: the rest of a prompt that is only a path. */
const isPromptPath = (c: number) => c !== 0x40 && !isPathStop(c);

/** `[^\s@:$#%*!/\\]+@[^\r\n@:$#%*!/\\]+` at `i`: the end, or -1 (no choices: each run stops where the next part can't start). */
function userHostEnd(text: string, i: number): number {
  const n = text.length;
  let k = i;
  while (k < n && isUser(text.charCodeAt(k))) k++;
  if (k === i || at(text, k) !== 0x40) return -1;
  let h = k + 1;
  while (h < n && isHost(text.charCodeAt(h))) h++;
  return h > k + 1 ? h : -1;
}

/** `"(?:\\[\s\S]|\$\([^)]+\)|\$(?!\()|`[^`]+`|[^"\\`$])*"` after its `"`: the end, or -1. */
function doubleQuotedEnd(text: string, start: number): number {
  const n = text.length;
  // no choices to go back to: no item starts with `"`, so the string ends at the first `"` the
  // items reach, or nowhere
  return memoized(memo(text, "shell-session:double"), start, (k) => {
    if (k >= n) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === 0x22) return { done: k + 1 };
    if (c === 0x5c) return k + 1 < n ? k + 2 : { done: -1 };
    if (c === 0x24) {
      if (at(text, k + 1) !== 0x28) return k + 1;
      const close = nextOccurrence(text, ")", k + 2);
      return close > k + 2 ? close + 1 : { done: -1 };
    }
    if (c === 0x60) {
      const close = nextOccurrence(text, "`", k + 1);
      return close > k + 1 ? close + 1 : { done: -1 };
    }
    return k + 1;
  });
}

/** `(?:[^'\\]|\\[\s\S])*'` (a `$'…'` string) from `start`: the end, or -1. */
function ansiEnd(text: string, start: number): number {
  const n = text.length;
  return memoized(memo(text, "shell-session:ansi"), start, (k) => {
    if (k >= n) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === 0x27) return { done: k + 1 };
    if (c === 0x5c) return k + 1 < n ? k + 2 : { done: -1 };
    return k + 1;
  });
}

/**
 * `-?\s*(["']?)(\w+)\1\s[\s\S]*?[\r\n]\2` after `<<`: the end, or -1. The tag is the whole run of
 * word characters (a shorter one would need its quote or `\s` at a word character), and the body
 * ends at the first line break followed by the tag (any text after it: `\2` has no `\b`).
 */
function heredocEnd(text: string, k: number): number {
  if (at(text, k) === 0x2d) k++;
  k = skipSpace(text, k);
  const q = at(text, k);
  const quoted = q === 0x22 || q === 0x27;
  if (quoted) k++;
  const tagStart = k;
  while (k < text.length && isWord(text.charCodeAt(k))) k++;
  if (k === tagStart) return -1;
  const tag = text.slice(tagStart, k);
  if (quoted) {
    if (at(text, k) !== q) return -1;
    k++;
  }
  if (!isSpace(at(text, k))) return -1;
  k++;
  const p = tagAfterLineBreak(text, tag, k);
  return p < 0 ? -1 : p + tag.length;
}

/**
 * `[\s\S]*?[\r\n]tag` from `from`: where the first `tag` after a `\r` or `\n` (at `from` or
 * later) starts, or -1. Searches for the tag itself, so a closed heredoc costs the distance to
 * its tag, as Prism's lazy scan does (a table per tag would cost the whole text for every
 * distinct tag). The last answer per tag is kept on the whole text: it holds for every start
 * between the search's start and the tag found (for a missing tag, every later start), so
 * heredocs with one tag that is missing or far away don't search the same stretch again.
 */
function tagAfterLineBreak(text: string, tag: string, from: number): number {
  const [root, offset] = located(text);
  const start = from + offset;
  const m = memo(root, "shell-session:tag\n" + tag)();
  // m: 0 → where the last search started, 1 → what it found (-1: nothing)
  const searched = m?.get(0);
  const found = m?.get(1);
  let p: number;
  if (
    searched !== undefined &&
    found !== undefined &&
    start >= searched &&
    (found < 0 || start < found)
  ) {
    p = found;
  } else {
    p = root.indexOf(tag, start + 1);
    while (p >= 0 && !isLineBreak(root.charCodeAt(p - 1))) p = root.indexOf(tag, p + 1);
    m?.set(0, start).set(1, p);
  }
  return p < 0 || p + tag.length > offset + text.length ? -1 : p - offset;
}

/** `[\r\n]` */
const isLineBreak = (c: number) => c === 0x0a || c === 0x0d;

/**
 * The command after the shell symbol, from `k`: `(?:[^\\\r\n \t'"<$]|[ \t](?:(?!#)|#.*$)|
 * \\(?:[^\r]|\r\n?)|\$(?!')|<(?!<)|<<str>>)+` as far as it goes (each position has one item that
 * can start there, and an item that fails ends the command: nothing follows the loop to backtrack
 * for). Returns the end; `k` itself when no item matches.
 */
function commandEnd(text: string, k: number): number {
  const n = text.length;
  while (k < n) {
    const c = text.charCodeAt(k);
    switch (c) {
      case 0x0a:
      case 0x0d:
        return k;
      case 0x5c: // `\\(?:[^\r]|\r\n?)`
        if (k + 1 >= n) return k;
        k += text.charCodeAt(k + 1) === 0x0d && at(text, k + 2) === 0x0a ? 3 : 2;
        break;
      case 0x20:
      case 0x09: // `[ \t](?:(?!#)|#.*$)`: a comment runs to the line's end (m flag)
        k = at(text, k + 1) === 0x23 ? lineEnd(text, k + 2) : k + 1;
        break;
      case 0x27: {
        // `'[^']*'`
        const close = nextOccurrence(text, "'", k + 1);
        if (close < 0) return k;
        k = close + 1;
        break;
      }
      case 0x22: {
        const e = doubleQuotedEnd(text, k + 1);
        if (e < 0) return k;
        k = e;
        break;
      }
      case 0x24: {
        // `\$(?!')`, else `\$'(?:[^'\\]|\\[\s\S])*'`
        if (at(text, k + 1) !== 0x27) {
          k++;
          break;
        }
        const e = ansiEnd(text, k + 2);
        if (e < 0) return k;
        k = e;
        break;
      }
      case 0x3c: {
        // `<(?!<)`, else a heredoc
        if (at(text, k + 1) !== 0x3c) {
          k++;
          break;
        }
        const e = heredocEnd(text, k + 2);
        if (e < 0) return k;
        k = e;
        break;
      }
      default:
        k++;
    }
  }
  return k;
}

/** `[$#%](?=\s)` and at least one item of the command at `p`: the command's end, or -1. */
function symbolThenCommand(text: string, p: number): number {
  if (!isSymbol(at(text, p)) || !isSpace(at(text, p + 1))) return -1;
  const end = commandEnd(text, p + 1);
  return end > p + 1 ? end : -1;
}

/**
 * The prompt and command at the line start `i`: the end, or -1. `(?:user@host(?::path)?|path)?`
 * is tried in the regex's order (each part has a single way to match), then without a prompt.
 */
function commandAt(text: string, i: number): number {
  const n = text.length;
  const host = userHostEnd(text, i);
  if (host >= 0) {
    let p = host;
    if (at(text, p) === 0x3a) {
      let r = p + 1;
      while (r < n && isUserPath(text.charCodeAt(r))) r++;
      // without a path (`:` then no path character) the symbol would have to be the `:`
      if (r > p + 1) p = r;
    }
    const e = symbolThenCommand(text, p);
    if (e >= 0) return e;
  }
  const c = at(text, i);
  if (c === 0x2f || c === 0x7e || c === 0x2e) {
    // `[/~.][^\0-\x1F$#%*?"<>@:;|]*`: the run goes on over U+2028 and U+2029 (line starts too),
    // so runs from several line starts can overlap: memoized
    const p = memoized(memo(text, "shell-session:prompt-path"), i + 1, (k) =>
      k < n && isPromptPath(text.charCodeAt(k)) ? k + 1 : { done: k },
    );
    const e = symbolThenCommand(text, p);
    if (e >= 0) return e;
  }
  return symbolThenCommand(text, i);
}

/**
 * Whether the only line terminator in `text` (or in the text it is a fragment of) is `\n`: then
 * the next line is found with `indexOf`, and otherwise by walking the characters. Once per text.
 */
function onlyNewlines(text: string): boolean {
  const [root] = located(text);
  const known = memo(root, "shell-session:newlines")();
  let v = known?.get(0);
  if (v === undefined) {
    v = root.indexOf("\r") < 0 && root.indexOf("\u2028") < 0 && root.indexOf("\u2029") < 0 ? 1 : 0;
    known?.set(0, v);
  }
  return v === 1;
}

/**
 * The next line terminator from `k`, or the end of the text: a short walk first, then the text
 * index. A line that ends in U+2028 or U+2029 ends an output match before it, and the next match
 * starts on the same line: looked up, the line isn't walked again for each.
 */
function lineEndFrom(text: string, k: number, fast: boolean): number {
  if (fast) {
    const i = text.indexOf("\n", k);
    return i < 0 ? text.length : i;
  }
  const stop = Math.min(text.length, k + 256);
  for (let i = k; i < stop; i++) if (isLineTerminator(text.charCodeAt(i))) return i;
  return stop === text.length ? stop : nextLineEnd(text, stop);
}

/**
 * The `command` pattern (`^` with the m flag): the first line start from `from` on that has one.
 * The walk stops at the match, and the next search starts after it: no line is walked twice.
 */
const command: Matcher = (text, from) => {
  const n = text.length;
  const fast = onlyNewlines(text);
  let i = from;
  if (!isLineStart(text, i)) {
    i = lineEndFrom(text, i, fast);
    if (i >= n) return null;
    i++;
  }
  for (;;) {
    const e = commandAt(text, i);
    if (e >= 0) return { index: i, length: e - i };
    i = lineEndFrom(text, i, fast);
    if (i >= n) return null;
    i++;
  }
};

/**
 * `.(?:.*(?:[\r\n]|.$))*` (no m flag: `$` is the end of the text): from the first character that
 * isn't a line break, whole lines ending in `\r` or `\n`, and a last line that ends the text. A
 * line ending in U+2028 or U+2029 ends the match before it (only its first character when it is
 * the first line).
 */
const output: Matcher = (text, from) => {
  const n = text.length;
  let s = from;
  while (s < n && isLineTerminator(text.charCodeAt(s))) s++;
  if (s >= n) return null;
  const fast = onlyNewlines(text);
  let k = s + 1;
  for (;;) {
    const e = lineEndFrom(text, k, fast);
    if (e >= n) {
      if (e > k) k = n;
      break;
    }
    const c = text.charCodeAt(e);
    if (c !== 0x0a && c !== 0x0d) break;
    k = e + 1;
  }
  return { index: s, length: k - s };
};

/** `^[^#$%]+` */
const info: Matcher = (text, from) => {
  if (from !== 0) return null;
  let k = 0;
  while (k < text.length && !isSymbol(text.charCodeAt(k))) k++;
  return k > 0 ? { index: 0, length: k } : null;
};

/** `^[^\s@:$#%*!/\\]+@[^\r\n@:$#%*!/\\]+` */
const user: Matcher = (text, from) => {
  if (from !== 0) return null;
  const e = userHostEnd(text, 0);
  return e < 0 ? null : { index: 0, length: e };
};

/** `[\s\S]+` */
const rest: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

/** `(^[$#%]\s*)\S[\s\S]*` (lookbehind): the command after its symbol and spaces. */
const commandText: Matcher = (text, from) => {
  if (from !== 0 || !isSymbol(at(text, 0))) return null;
  const k = skipSpace(text, 1);
  return k < text.length ? { index: k, length: text.length - k } : null;
};

/** `^[$#%]` */
const symbol: Matcher = (text, from) =>
  from === 0 && isSymbol(at(text, 0)) ? { index: 0, length: 1 } : null;

export const shellSession: Grammar = {
  command: {
    match: command,
    greedy: true,
    inside: {
      info: {
        match: info,
        alias: "punctuation",
        inside: {
          user: { match: user },
          punctuation: { match: literal(":") },
          path: { match: rest },
        },
      },
      bash: { match: commandText, alias: "language-bash", inside: bash },
      "shell-symbol": { match: symbol, alias: "important" },
    },
  },
  output: { match: output },
};

export const definition: LanguageDefinition = { prism: "shell-session", grammar: shellSession };
