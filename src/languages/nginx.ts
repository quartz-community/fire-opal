// nginx as Obsidian has it: prism-nginx.js (no other component changes it, no hook). Token types
// in Obsidian's order: `comment`, `directive` (inside: `string`, `comment`, `keyword`, `boolean`,
// `number`, `variable`), `punctuation`.
//
// `directive`'s regex is a lazy loop whose alternatives start with different characters (a plain
// character, `\`, `"`, `'`, whitespace), and each alternative can match in one way only, so the
// loop is a walk from position to position that ends where `(?=\s*[;{])` first holds, or fails.
// Where it goes from a position doesn't depend on where the directive started: the walk is
// memoized, and so are the quoted strings it crosses.
import { isDigit, isLineTerminator, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const HASH = 0x23; // #
const DQ = 0x22; // "
const SQ = 0x27; // '
const BACKSLASH = 0x5c;
const SEMI = 0x3b;
const LBRACE = 0x7b;
const RBRACE = 0x7d;

/** `[a-z]` with the `i` flag (no `u`: ASCII letters only) */
const isLetter = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);

/**
 * `Q(?:[^Q\\]|\\.)*Q` at `i` (a quote `Q` there): the end, or -1. A backslash takes the next
 * character unless that ends a line (or there is none): then the string fails. No backtracking
 * helps: the body can't hold an unescaped quote, so it closes at the first one.
 */
function quotedEnd(text: string, i: number, quote: number): number {
  const n = text.length;
  return memoized(memo(text, quote === DQ ? "nginx-dq" : "nginx-sq"), i + 1, (k) => {
    if (k >= n) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === quote) return { done: k + 1 };
    if (c === BACKSLASH)
      return k + 1 < n && !isLineTerminator(text.charCodeAt(k + 1)) ? k + 2 : { done: -1 };
    // a run of other characters in one step
    for (k++; k < n; k++) {
      const d = text.charCodeAt(k);
      if (d === quote || d === BACKSLASH) break;
    }
    return k;
  });
}

/**
 * `(^|[X])#.*` (no `m`: `^` is the start of the text): a `#` after a character `before`
 * accepts, which has to be at `from` or later.
 */
function hashComment(before: (c: number) => boolean, start: boolean): Matcher {
  return (text, from) => {
    for (let q = nextOccurrence(text, "#", from); q >= 0; q = nextOccurrence(text, "#", q + 1)) {
      if (q === 0) {
        if (!start) continue;
      } else if (q - 1 < from || !before(text.charCodeAt(q - 1))) continue;
      return { index: q, length: nextLineEnd(text, q + 1) - q };
    }
    return null;
  };
}

/** `(^|[\s{};])#.*` */
const comment = hashComment((c) => isSpace(c) || c === LBRACE || c === RBRACE || c === SEMI, true);

/** `(\s)#.*` */
const innerComment = hashComment(isSpace, false);

/** `[^;{}"'\\\s]` */
const isPlain = (c: number) =>
  c !== SEMI &&
  c !== LBRACE &&
  c !== RBRACE &&
  c !== DQ &&
  c !== SQ &&
  c !== BACKSLASH &&
  !isSpace(c);

/**
 * The lazy loop of `directive` from `k` (after its first `\w`) and the lookahead after it:
 * `(?:[^;{}"'\\\s]|\\.|"…"|'…'|\s+(?:#.*(?!.)|(?![#\s])))*?(?=\s*[;{])`. The end of the
 * directive, or -1.
 *
 * At each position the lookahead is tried first. Otherwise the character there picks the one
 * alternative that can match: a plain character; `\` and a character that doesn't end a line;
 * a quoted string (closed); whitespace, all of it (giving any back leaves whitespace, which
 * neither `#` nor `(?![#\s])` accepts) and, if a `#` follows, the rest of that line. A `}`, the
 * end of the text, or an alternative that fails, fails the whole loop: no earlier step had
 * another choice.
 */
function directiveEnd(text: string, k: number): number {
  const n = text.length;
  return memoized(memo(text, "nginx-directive"), k, (p) => {
    if (p >= n) return { done: -1 };
    const c = text.charCodeAt(p);
    if (c === SEMI || c === LBRACE) return { done: p };
    if (isSpace(c)) {
      const q = skipSpace(text, p);
      if (q >= n) return q;
      const d = text.charCodeAt(q);
      if (d === SEMI || d === LBRACE) return { done: p };
      return d === HASH ? nextLineEnd(text, q + 1) : q;
    }
    if (c === BACKSLASH)
      return p + 1 < n && !isLineTerminator(text.charCodeAt(p + 1)) ? p + 2 : { done: -1 };
    if (c === DQ || c === SQ) {
      const e = quotedEnd(text, p, c);
      return e < 0 ? { done: -1 } : e;
    }
    if (c === RBRACE) return { done: -1 };
    // a run of plain characters in one step
    for (p++; p < n; p++) if (!isPlain(text.charCodeAt(p))) break;
    return p;
  });
}

/**
 * `(^|\s)\w(?:…)*?(?=\s*[;{])` (no `m`): a word character at the start of the text or after
 * whitespace (at `from` or later), then the lazy loop.
 */
const directive: Matcher = (text, from) => {
  const n = text.length;
  if (from === 0 && n > 0 && isWord(text.charCodeAt(0))) {
    const e = directiveEnd(text, 1);
    if (e >= 0) return { index: 0, length: e };
  }
  for (let s = from; s + 1 < n; s++) {
    if (!isSpace(text.charCodeAt(s)) || !isWord(text.charCodeAt(s + 1))) continue;
    const e = directiveEnd(text, s + 2);
    if (e >= 0) return { index: s + 1, length: e - s - 1 };
  }
  return null;
};

/**
 * `((?:^|[^\\])(?:\\\\)*)(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')`: a quote after an even run
 * of backslashes, which starts at the start of the text or after another character (that
 * character at `from` or later). Quotes in order give the matches' starts in order.
 */
const string: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "'", from);
  while (dq >= 0 || sq >= 0) {
    let q: number;
    if (sq < 0 || (dq >= 0 && dq < sq)) {
      q = dq;
      dq = nextOccurrence(text, '"', q + 1);
    } else {
      q = sq;
      sq = nextOccurrence(text, "'", q + 1);
    }
    let r = q;
    while (r > 0 && text.charCodeAt(r - 1) === BACKSLASH) r--;
    if ((q - r) % 2 !== 0) continue;
    if (r === 0 ? from !== 0 : r - 1 < from) continue;
    const e = quotedEnd(text, q, text.charCodeAt(q));
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

/** `\\["'\\nrt]` */
const escape: Matcher = (text, from) => {
  for (let s = text.indexOf("\\", from); s >= 0; s = text.indexOf("\\", s + 1)) {
    const c = text[s + 1];
    if (c !== undefined && "\"'\\nrt".includes(c)) return { index: s, length: 2 };
  }
  return null;
};

/** `[^\x00-\x1F\s"'\\()$]` */
const isVariableRest = (c: number) =>
  c > 0x1f &&
  !isSpace(c) &&
  c !== DQ &&
  c !== SQ &&
  c !== BACKSLASH &&
  c !== 0x28 &&
  c !== 0x29 &&
  c !== 0x24;

/** `[^}\s"'\\]` */
const isBracedName = (c: number) =>
  c !== RBRACE && !isSpace(c) && c !== DQ && c !== SQ && c !== BACKSLASH;

/** `\$(?:\w[a-z\d]*(?:_[^\x00-\x1F\s"'\\()$]*)?|\{[^}\s"'\\]+\})` (i flag) */
const variableMatch: Matcher = (text, from) => {
  const n = text.length;
  for (let s = text.indexOf("$", from); s >= 0; s = text.indexOf("$", s + 1)) {
    const c = s + 1 < n ? text.charCodeAt(s + 1) : -1;
    if (c >= 0 && isWord(c)) {
      let e = s + 2;
      while (e < n && (isLetter(text.charCodeAt(e)) || isDigit(text.charCodeAt(e)))) e++;
      if (e < n && text.charCodeAt(e) === 0x5f) {
        e++;
        while (e < n && isVariableRest(text.charCodeAt(e))) e++;
      }
      return { index: s, length: e - s };
    }
    if (c === LBRACE) {
      let e = s + 2;
      while (e < n && isBracedName(text.charCodeAt(e))) e++;
      if (e > s + 2 && e < n && text.charCodeAt(e) === RBRACE)
        return { index: s, length: e + 1 - s };
    }
  }
  return null;
};

/** `^\S+` (no `m`) */
const keyword: Matcher = (text, from) => {
  if (from !== 0) return null;
  let e = 0;
  while (e < text.length && !isSpace(text.charCodeAt(e))) e++;
  return e > 0 ? { index: 0, length: e } : null;
};

/** Whether `(?!\S)` holds at `i`. */
const endsWord = (text: string, i: number) => i >= text.length || isSpace(text.charCodeAt(i));

/** `(\s)(?:off|on)(?!\S)` */
const boolean: Matcher = (text, from) => {
  // both words start with `o`: the match starts at the whitespace before one
  for (let o = text.indexOf("o", from + 1); o >= 0; o = text.indexOf("o", o + 1)) {
    if (!isSpace(text.charCodeAt(o - 1))) continue;
    if (text.startsWith("off", o) && endsWord(text, o + 3)) return { index: o, length: 3 };
    if (text.startsWith("on", o) && endsWord(text, o + 2)) return { index: o, length: 2 };
  }
  return null;
};

/**
 * `(\s)\d+[a-z]*(?!\S)` (i flag). Giving digits or letters back leaves a digit or a letter
 * before the lookahead, so the runs are taken whole.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s + 1 < n; s++) {
    if (!isSpace(text.charCodeAt(s)) || !isDigit(text.charCodeAt(s + 1))) continue;
    let e = s + 2;
    while (e < n && isDigit(text.charCodeAt(e))) e++;
    while (e < n && isLetter(text.charCodeAt(e))) e++;
    if (endsWord(text, e)) return { index: s + 1, length: e - s - 1 };
  }
  return null;
};

const variable: Pattern = { match: variableMatch };

export const nginx: Grammar = {
  comment: { match: comment, greedy: true },
  directive: {
    match: directive,
    greedy: true,
    inside: {
      string: {
        match: string,
        greedy: true,
        inside: {
          escape: { match: escape, alias: "entity" },
          variable,
        },
      },
      comment: { match: innerComment, greedy: true },
      keyword: { match: keyword, greedy: true },
      boolean: { match: boolean },
      number: { match: number },
      variable,
    },
  },
  punctuation: { match: oneOf("{};") },
};

export const definition: LanguageDefinition = { prism: "nginx", grammar: nginx };
