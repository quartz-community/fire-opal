// Swift as Obsidian has it: prism-swift.js (no other component changes it, no hooks). Token types
// in Obsidian's order (`scripts/dump-grammar.ts swift 3`): `comment` and the two
// `string-literal` patterns (greedy), then directives, attributes, names, keywords, numbers,
// operators and punctuation. A string's interpolation (`\( … )`, `\#( … )`) is Swift again.
import { at, isDigit, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { oneOf, words } from "../core/match";
import {
  located,
  memo,
  memoized,
  nextBlockClose,
  nextLineEnd,
  nextOccurrence,
} from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const QUOTE = 0x22;
const HASH = 0x23;
const COLON = 0x3a;
const SLASH = 0x2f;
const STAR = 0x2a;
const OPEN_PAREN = 0x28;
const CLOSE_PAREN = 0x29;
const CR = 0x0d;
const LF = 0x0a;

/** The end of the `\w*` run from `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the `[ \t]*` run from `i`. */
function skipBlank(text: string, i: number): number {
  for (;;) {
    const c = at(text, i);
    if (c !== 0x20 && c !== 0x09) return i;
    i++;
  }
}

/** `[\s\S]+` */
const rest: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

// ----------------------------------------------------------------------------------- parentheses

/**
 * `(?:[^()]|\([^()]*\))*\)` from `p`: where its `)` is, or -1. The loop takes everything up to
 * the next parenthesis (line breaks and quotes too); a `(` there opens a group whose next
 * parenthesis has to be its `)`. Giving units back leaves a non-`)` next, so the `)` is where the
 * loop stops, or there is none. Where the scan from a position ends doesn't depend on where it
 * started: memoized, on the text this one is a fragment of (an end past the fragment is no end
 * in it: its steps reach the fragment's end, or a group whose `)` is past it).
 */
function roundClose(text: string, p: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "swift-round"), p + offset, (k) => {
    const close = nextOccurrence(root, ")", k);
    if (close < 0) return { done: -1 };
    const open = nextOccurrence(root, "(", k);
    if (open < 0 || close < open) return { done: close };
    // a group: the next parenthesis after its `(` closes it
    const close2 = nextOccurrence(root, ")", open + 1);
    const open2 = nextOccurrence(root, "(", open + 1);
    if (close2 < 0 || (open2 >= 0 && open2 < close2)) return { done: -1 };
    return close2 + 1;
  });
  return e >= 0 && e < offset + text.length ? e - offset : -1;
}

// -------------------------------------------------------------------------------------- comment

/**
 * The end of a block comment whose body starts at `k` (after its `/*`), or -1:
 * `(?:[^/*]|\/(?!\*)|\*(?!\/)|\/\*(?:[^*]|\*(?!\/))*\*\/)*\*\/`. At each position one unit at most
 * applies (a `/*` only as a nested comment, which ends at the first `*\/` after its `/*`), and the
 * loop stops at the first `*\/`: no choices. Memoized (the end doesn't depend on the start).
 */
function blockCommentEnd(text: string, k: number): number {
  return memoized(memo(text, "swift-block-comment"), k, (i) => {
    if (i >= text.length) return { done: -1 };
    const c = text.charCodeAt(i);
    const d = at(text, i + 1);
    if (c === STAR && d === SLASH) return { done: i + 2 };
    if (c === SLASH && d === STAR) {
      const close = nextBlockClose(text, i + 2);
      return close < 0 ? { done: -1 } : close + 2;
    }
    return i + 1;
  });
}

/**
 * `comment` (greedy, lookbehind): `(^|[^\\:])(?:\/\/.*|\/\*…\*\/)`. The comment starts at a `//`
 * or `/*` after a character that is no `\` or `:` (at `from` or later), or at the start.
 */
const comment: Matcher = (text, from) => {
  const nextStart = (q: number) => {
    const a = nextOccurrence(text, "//", q);
    const b = nextOccurrence(text, "/*", q);
    return a < 0 ? b : b < 0 ? a : Math.min(a, b);
  };
  for (let q = nextStart(from); q >= 0; q = nextStart(q + 1)) {
    if (q === 0) {
      if (from !== 0) continue;
    } else {
      const before = text.charCodeAt(q - 1);
      if (q - 1 < from || before === BACKSLASH || before === COLON) continue;
    }
    if (text.charCodeAt(q + 1) === SLASH) {
      return { index: q, length: nextLineEnd(text, q + 2) - q };
    }
    const end = blockCommentEnd(text, q + 2);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

// -------------------------------------------------------------------------------------- strings

/**
 * The loop of a single-line string from `k` (after its `"`):
 * `(?:\\(?:\(…\)|\r\n|[^(])|[^\\\r\n"])*`. Where it stops: a `"`, a line break, a backslash it
 * can't take (at the end, or before a `(` without its `)`), or the end. Each position has one
 * unit at most, so nothing is given back. Memoized.
 */
function lineStringStop(text: string, k: number): number {
  return memoized(memo(text, "swift-string-line"), k, (i) => {
    if (i >= text.length) return { done: i };
    const c = text.charCodeAt(i);
    if (c === BACKSLASH) {
      if (i + 1 >= text.length) return { done: i };
      const d = text.charCodeAt(i + 1);
      if (d === OPEN_PAREN) {
        const close = roundClose(text, i + 2);
        return close < 0 ? { done: i } : close + 1;
      }
      return d === CR && at(text, i + 2) === LF ? i + 3 : i + 2;
    }
    if (c === QUOTE || c === CR || c === LF) return { done: i };
    return i + 1;
  });
}

/**
 * The loop of a multi-line string from `k` (after its `"""`):
 * `(?:\\(?:\(…\)|[^(])|[^\\"]|"(?!""))*`. It stops at a `"""`, a backslash it can't take, or the
 * end; nothing is given back (a unit never starts at a `"""`). Memoized.
 */
function blockStringStop(text: string, k: number): number {
  return memoized(memo(text, "swift-string-block"), k, (i) => {
    if (i >= text.length) return { done: i };
    const c = text.charCodeAt(i);
    if (c === BACKSLASH) {
      if (i + 1 >= text.length) return { done: i };
      if (text.charCodeAt(i + 1) === OPEN_PAREN) {
        const close = roundClose(text, i + 2);
        return close < 0 ? { done: i } : close + 1;
      }
      return i + 2;
    }
    if (c === QUOTE && at(text, i + 1) === QUOTE && at(text, i + 2) === QUOTE) return { done: i };
    return i + 1;
  });
}

/** `(?!["#])` at `i` */
const notQuoteOrHash = (text: string, i: number) => {
  const c = at(text, i);
  return c !== QUOTE && c !== HASH;
};

/**
 * The string at `q` (a `"`): its end, or -1. The single-line form first (it closes where its loop
 * stops, if that is a `"` with no `"` or `#` after it), then the multi-line one.
 */
function stringEnd(text: string, q: number): number {
  const e = lineStringStop(text, q + 1);
  if (at(text, e) === QUOTE && notQuoteOrHash(text, e + 1)) return e + 1;
  if (at(text, q + 1) !== QUOTE || at(text, q + 2) !== QUOTE) return -1;
  const b = blockStringStop(text, q + 3);
  if (b + 3 <= text.length && text.startsWith('"""', b) && notQuoteOrHash(text, b + 3))
    return b + 3;
  return -1;
}

/**
 * `string-literal[0]` (greedy, lookbehind): `(^|[^"#])(?:"…"|"""…""")(?!["#])`. A `"` after a
 * character that is no `"` or `#` (at `from` or later), or at the start.
 */
const stringLiteral: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    if (q === 0) {
      if (from !== 0) continue;
    } else {
      const before = text.charCodeAt(q - 1);
      if (q - 1 < from || before === QUOTE || before === HASH) continue;
    }
    const end = stringEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** Whether `"` and `h` `#`s are at `i`. */
function rawCloseAt(text: string, i: number, h: number): boolean {
  if (at(text, i) !== QUOTE || i + 1 + h > text.length) return false;
  for (let j = i + 1; j <= i + h; j++) if (text.charCodeAt(j) !== HASH) return false;
  return true;
}

/**
 * A raw string's backslash at `i` followed by a `#`: `\\#+\(…\)`, the end, or -1 (`#+` takes the
 * run: a `(` has to follow it).
 */
function rawInterpolationEnd(text: string, i: number): number {
  let j = i + 1;
  while (at(text, j) === HASH) j++;
  if (at(text, j) !== OPEN_PAREN) return -1;
  const close = roundClose(text, j + 1);
  return close < 0 ? -1 : close + 1;
}

/**
 * A single-line raw string's body from `k`, closed by `"` and `h` `#`s:
 * `(?:\\(?:#+\(…\)|\r\n|[^#])|[^\\\r\n])*?"#{h}`. Lazy: the first `"###` the units reach closes
 * it. A line break, a backslash before a `#` that opens no interpolation, or the end fails it.
 * (`\` then CR LF could also take the CR alone, but the LF after it ends that way.) The end, or
 * -1; memoized per `h`.
 */
function rawLineEnd(text: string, k: number, h: number): number {
  return memoized(memo(text, `swift-raw-line-${h}`), k, (i) => {
    if (i >= text.length) return { done: -1 };
    if (rawCloseAt(text, i, h)) return { done: i + 1 + h };
    const c = text.charCodeAt(i);
    if (c === BACKSLASH) {
      if (i + 1 >= text.length) return { done: -1 };
      const d = text.charCodeAt(i + 1);
      if (d === HASH) {
        const end = rawInterpolationEnd(text, i);
        return end < 0 ? { done: -1 } : end;
      }
      return d === CR && at(text, i + 2) === LF ? i + 3 : i + 2;
    }
    if (c === CR || c === LF) return { done: -1 };
    return i + 1;
  });
}

/**
 * A multi-line raw string's body from `k`, closed by `"""` and `h` `#`s:
 * `(?:\\(?:#+\(…\)|[^#])|[^\\])*?"""#{h}`. The end, or -1; memoized per `h`.
 */
function rawBlockEnd(text: string, k: number, h: number): number {
  return memoized(memo(text, `swift-raw-block-${h}`), k, (i) => {
    if (i >= text.length) return { done: -1 };
    if (text.charCodeAt(i) === QUOTE && at(text, i + 1) === QUOTE && rawCloseAt(text, i + 2, h))
      return { done: i + 3 + h };
    if (text.charCodeAt(i) === BACKSLASH) {
      if (i + 1 >= text.length) return { done: -1 };
      if (text.charCodeAt(i + 1) === HASH) {
        const end = rawInterpolationEnd(text, i);
        return end < 0 ? { done: -1 } : end;
      }
      return i + 2;
    }
    return i + 1;
  });
}

/**
 * `string-literal[1]` (greedy, lookbehind): `(^|[^"#])(#+)(?:"…"|"""…""")\2`. The `#` run is
 * taken whole (a shorter one has a `#` after it, not a `"`), after a character that is no `"`
 * (at `from` or later) or at the start; its length closes the string.
 */
const rawStringLiteral: Matcher = (text, from) => {
  for (let t = nextOccurrence(text, '#"', from); t >= 0; t = nextOccurrence(text, '#"', t + 1)) {
    let r = t;
    while (r > 0 && text.charCodeAt(r - 1) === HASH) r--;
    if (r === 0) {
      if (from !== 0) continue;
    } else if (r - 1 < from || text.charCodeAt(r - 1) === QUOTE) continue;
    const q = t + 1;
    const h = q - r;
    let end = rawLineEnd(text, q + 1, h);
    if (end < 0 && at(text, q + 1) === QUOTE && at(text, q + 2) === QUOTE)
      end = rawBlockEnd(text, q + 3, h);
    if (end >= 0) return { index: r, length: end - r };
  }
  return null;
};

/**
 * `interpolation` in a string: `(\\\()(?:[^()]|\([^()]*\))*(?=\))` (lookbehind): after a `\(` (at
 * `from` or later), up to its `)`.
 */
const interpolation: Matcher = (text, from) => {
  for (let p = text.indexOf("\\(", from); p >= 0; p = text.indexOf("\\(", p + 1)) {
    const close = roundClose(text, p + 2);
    if (close >= 0) return { index: p + 2, length: close - p - 2 };
  }
  return null;
};

/** `interpolation` in a raw string: `(\\#+\()(?:[^()]|\([^()]*\))*(?=\))` (lookbehind). */
const rawInterpolation: Matcher = (text, from) => {
  for (let p = text.indexOf("\\#", from); p >= 0; p = text.indexOf("\\#", p + 1)) {
    let j = p + 1;
    while (at(text, j) === HASH) j++;
    if (at(text, j) !== OPEN_PAREN) continue;
    const close = roundClose(text, j + 1);
    if (close >= 0) return { index: j + 1, length: close - j - 1 };
  }
  return null;
};

/** `^\)|\\\($` (no `m`): a `)` that starts the text, else a `\(` that ends it. */
const interpolationPunctuation: Matcher = (text, from) => {
  if (from === 0 && at(text, 0) === CLOSE_PAREN) return { index: 0, length: 1 };
  const n = text.length;
  if (
    n - 2 >= from &&
    text.charCodeAt(n - 2) === BACKSLASH &&
    text.charCodeAt(n - 1) === OPEN_PAREN
  )
    return { index: n - 2, length: 2 };
  return null;
};

/** `^\)|\\#+\($` (no `m`): a `)` that starts the text, else `\`, `#`s and `(` that end it. */
const rawInterpolationPunctuation: Matcher = (text, from) => {
  if (from === 0 && at(text, 0) === CLOSE_PAREN) return { index: 0, length: 1 };
  const n = text.length;
  if (at(text, n - 1) !== OPEN_PAREN) return null;
  let s = n - 1;
  while (s > 0 && text.charCodeAt(s - 1) === HASH) s--;
  if (s === n - 1 || s - 1 < from || text.charCodeAt(s - 1) !== BACKSLASH) return null;
  return { index: s - 1, length: n - s + 1 };
};

/** `\\(?=[\r\n])`: a backslash before a CR or LF. */
const lineContinuation: Matcher = (text, from) => {
  for (let p = text.indexOf("\\", from); p >= 0; p = text.indexOf("\\", p + 1)) {
    const c = at(text, p + 1);
    if (c === CR || c === LF) return { index: p, length: 1 };
  }
  return null;
};

// ----------------------------------------------------------------------------------- directives

/** `\((?:[^()]|\([^()]*\))*\)` at `j` (a `(`): the end, or -1. */
function roundEnd(text: string, j: number): number {
  const close = roundClose(text, j + 1);
  return close < 0 ? -1 : close + 1;
}

/**
 * One condition of `#if`/`#elseif` at `p`, the end or -1:
 * `[ \t]*(?:![ \t]*)?(?:\b\w+\b(?:[ \t]*ROUND)?|ROUND)(?:[ \t]*(?:&&|\|\|))?`. Every part is
 * taken whole when it can be (giving back blanks leaves a blank where a word, `(` or `!` is
 * needed), and the optional parts are left out (blanks given back) when they fail.
 */
function conditionEnd(text: string, p: number): number {
  let k = skipBlank(text, p);
  if (at(text, k) === 0x21) k = skipBlank(text, k + 1);
  const c = at(text, k);
  let end: number;
  if (c >= 0 && isWord(c) && (k === 0 || !isWord(text.charCodeAt(k - 1)))) {
    end = wordEnd(text, k);
    const j = skipBlank(text, end);
    if (at(text, j) === OPEN_PAREN) {
      const r = roundEnd(text, j);
      if (r >= 0) end = r;
    }
  } else if (c === OPEN_PAREN) {
    end = roundEnd(text, k);
    if (end < 0) return -1;
  } else return -1;
  const j = skipBlank(text, end);
  const a = at(text, j);
  if ((a === 0x26 || a === 0x7c) && at(text, j + 1) === a) end = j + 2;
  return end;
}

/** Whether `text` has `w` at `i` with no word character after it. */
function wordThenBoundary(text: string, i: number, w: string): boolean {
  return text.startsWith(w, i) && !isWord(at(text, i + w.length));
}

/**
 * The directive at `h` (a `#`), the end or -1: `#(?:(?:elseif|if)\b(?:CONDITION)+|(?:else|endif)\b)`.
 * The conditions repeat as long as one follows (nothing comes after them in the pattern).
 */
function directiveEnd(text: string, h: number): number {
  const k = h + 1;
  const keywordEnd = wordThenBoundary(text, k, "elseif")
    ? k + 6
    : wordThenBoundary(text, k, "if")
      ? k + 2
      : -1;
  if (keywordEnd >= 0) {
    let end = -1;
    for (let e = conditionEnd(text, keywordEnd); e >= 0; e = conditionEnd(text, e)) end = e;
    if (end >= 0) return end;
  }
  if (wordThenBoundary(text, k, "else")) return k + 4;
  if (wordThenBoundary(text, k, "endif")) return k + 5;
  return -1;
}

/** `directive` */
const directive: Matcher = (text, from) => {
  for (let h = text.indexOf("#", from); h >= 0; h = text.indexOf("#", h + 1)) {
    const end = directiveEnd(text, h);
    if (end >= 0) return { index: h, length: end - h };
  }
  return null;
};

/** `^#\w+` (no `m`) */
const directiveName: Matcher = (text, from) => {
  if (from !== 0 || at(text, 0) !== HASH) return null;
  const end = wordEnd(text, 1);
  return end > 1 ? { index: 0, length: end } : null;
};

/**
 * `\b\d+(?:\.\d+)*\b` in a directive: at a word start (a digit), the digits and `.digits` groups;
 * a word character after them gives back the last group (a `.` follows the rest), or fails
 * without one.
 */
const directiveNumber: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isDigit(text.charCodeAt(s)) || (s > 0 && isWord(text.charCodeAt(s - 1)))) continue;
    let e = s;
    while (isDigit(at(text, e))) e++;
    let lastGroup = -1;
    while (at(text, e) === 0x2e && isDigit(at(text, e + 1))) {
      lastGroup = e;
      e += 2;
      while (isDigit(at(text, e))) e++;
    }
    if (!isWord(at(text, e))) return { index: s, length: e - s };
    if (lastGroup >= 0) return { index: s, length: lastGroup - s };
    // inside the word: no word start until it ends
    s = wordEnd(text, e) - 1;
  }
  return null;
};

/** `!|&&|\|\||[<>]=?` */
const directiveOperator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x21) return { index: s, length: 1 };
    if ((c === 0x26 || c === 0x7c) && at(text, s + 1) === c) return { index: s, length: 2 };
    if (c === 0x3c || c === 0x3e) return { index: s, length: at(text, s + 1) === 0x3d ? 2 : 1 };
  }
  return null;
};

const LITERALS = [
  "colorLiteral",
  "column",
  "dsohandle",
  "file",
  "fileID",
  "fileLiteral",
  "filePath",
  "function",
  "imageLiteral",
  "line",
];

/**
 * `literal`: `#(?:colorLiteral|…|file(?:ID|Literal|Path)?|…|line)\b`. Every alternative needs a
 * `\b` after it, so the word after the `#` has to be one of them, whole.
 */
const literal: Matcher = (text, from) => {
  for (let h = text.indexOf("#", from); h >= 0; h = text.indexOf("#", h + 1)) {
    const end = wordEnd(text, h + 1);
    if (end > h + 1 && LITERALS.includes(text.slice(h + 1, end)))
      return { index: h, length: end - h };
  }
  return null;
};

/** `#` and a word: `#\w+\b` (`other-directive`), `@\w+` (`attribute`). */
function prefixedWord(prefix: string): Matcher {
  return (text, from) => {
    for (let h = text.indexOf(prefix, from); h >= 0; h = text.indexOf(prefix, h + 1)) {
      const end = wordEnd(text, h + 1);
      if (end > h + 1) return { index: h, length: end - h };
    }
    return null;
  };
}

// ---------------------------------------------------------------------------------------- names

/**
 * `function-definition`: `(\bfunc\s+)\w+` (lookbehind): `func` at a word start (at `from` or
 * later), spaces, and the whole word after them.
 */
const functionDefinition: Matcher = (text, from) => {
  for (let s = text.indexOf("func", from); s >= 0; s = text.indexOf("func", s + 1)) {
    if (s > 0 && isWord(text.charCodeAt(s - 1))) continue;
    if (!isSpace(at(text, s + 4))) continue;
    const k = skipSpace(text, s + 5);
    const end = wordEnd(text, k);
    if (end > k) return { index: k, length: end - k };
  }
  return null;
};

/** `(?:for|repeat|while)\b` at `k` */
function loopKeywordAt(text: string, k: number): boolean {
  return (
    wordThenBoundary(text, k, "for") ||
    wordThenBoundary(text, k, "repeat") ||
    wordThenBoundary(text, k, "while")
  );
}

/**
 * `label` (lookbehind): `\b(break|continue)\s+\w+|\b[a-zA-Z_]\w*(?=\s*:\s*(?:for|repeat|while)\b)`.
 * Both start at a word start. The first's lookbehind group is the keyword, so its token is the
 * spaces and the word after it; the second (no group) is the whole word before `: for` and the
 * like.
 */
const label: Matcher = (text, from): Match | null => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const e = wordEnd(text, s);
    if (s === 0 || !isWord(text.charCodeAt(s - 1))) {
      for (const kw of ["break", "continue"]) {
        const k = s + kw.length;
        if (text.startsWith(kw, s) && isSpace(at(text, k))) {
          const w = skipSpace(text, k + 1);
          const end = wordEnd(text, w);
          if (end > w) return { index: k, length: end - k };
        }
      }
      if (!isDigit(c)) {
        let k = skipSpace(text, e);
        if (at(text, k) === COLON) {
          k = skipSpace(text, k + 1);
          if (loopKeywordAt(text, k)) return { index: s, length: e - s };
        }
      }
    }
    s = e - 1;
  }
  return null;
};

const KEYWORDS = [
  "Any",
  "Protocol",
  "Self",
  "Type",
  "actor",
  "as",
  "assignment",
  "associatedtype",
  "associativity",
  "async",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "continue",
  "convenience",
  "default",
  "defer",
  "deinit",
  "didSet",
  "do",
  "dynamic",
  "else",
  "enum",
  "extension",
  "fallthrough",
  "fileprivate",
  "final",
  "for",
  "func",
  "get",
  "guard",
  "higherThan",
  "if",
  "import",
  "in",
  "indirect",
  "infix",
  "init",
  "inout",
  "internal",
  "is",
  "isolated",
  "lazy",
  "left",
  "let",
  "lowerThan",
  "mutating",
  "none",
  "nonisolated",
  "nonmutating",
  "open",
  "operator",
  "optional",
  "override",
  "postfix",
  "precedencegroup",
  "prefix",
  "private",
  "protocol",
  "public",
  "repeat",
  "required",
  "rethrows",
  "return",
  "right",
  "safe",
  "self",
  "set",
  "some",
  "static",
  "struct",
  "subscript",
  "super",
  "switch",
  "throw",
  "throws",
  "try",
  "typealias",
  "unowned",
  "unsafe",
  "var",
  "weak",
  "where",
  "while",
  "willSet",
];

/** `\$\d+\b`: a `$`, all the digits after it, and no word character after them. */
const shortArgument: Matcher = (text, from) => {
  for (let p = text.indexOf("$", from); p >= 0; p = text.indexOf("$", p + 1)) {
    let e = p + 1;
    while (isDigit(at(text, e))) e++;
    if (e > p + 1 && !isWord(at(text, e))) return { index: p, length: e - p };
  }
  return null;
};

/** Calls `test(s, e)` at each word start `s` from `from` (`e`: the word's end), until it matches. */
function atWordStarts(
  text: string,
  from: number,
  test: (s: number, e: number) => Match | null,
): Match | null {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    const e = wordEnd(text, s);
    if (s === 0 || !isWord(text.charCodeAt(s - 1))) {
      const m = test(s, e);
      if (m) return m;
    }
    s = e;
  }
  return null;
}

/** `[\de_]` with `i` (ASCII folding) */
const isDecimalPart = (c: number) => isDigit(c) || c === 0x5f || c === 0x65 || c === 0x45;
/** `[\d_]` */
const isDigitOrUnderscore = (c: number) => isDigit(c) || c === 0x5f;
/** `[a-f0-9_]` with `i` */
const isHexPart = (c: number) =>
  isDigitOrUnderscore(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);
/** `[a-f0-9p_]` with `i` */
const isHexFractionPart = (c: number) => isHexPart(c) || c === 0x70 || c === 0x50;

/** The end of the run of `accept` from `i`. */
function runEnd(text: string, i: number, accept: (c: number) => boolean): number {
  while (i < text.length && accept(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `X+(?:\.Y+)?\b` at `k`, X and Y character classes of word characters: the end, or -1. With the
 * fraction, its end needs a non-word character after it; otherwise the fraction is given back
 * (its `.` makes the `\b`). Without one, the run needs a non-word character after it (a shorter
 * run has a word character next).
 */
function runWithFraction(
  text: string,
  k: number,
  int: (c: number) => boolean,
  fraction: (c: number) => boolean,
): number {
  const r = runEnd(text, k, int);
  if (r === k) return -1;
  if (at(text, r) === 0x2e && fraction(at(text, r + 1))) {
    const f = runEnd(text, r + 1, fraction);
    if (!isWord(at(text, f))) return f;
    return r;
  }
  return isWord(at(text, r)) ? -1 : r;
}

/**
 * `number` (`i`): `\b(?:[\d_]+(?:\.[\de_]+)?|0x[a-f0-9_]+(?:\.[a-f0-9p_]+)?|0b[01_]+|0o[0-7_]+)\b`
 * at a word start, the alternatives in order.
 */
const number: Matcher = (text, from) =>
  atWordStarts(text, from, (s) => {
    let end = runWithFraction(text, s, isDigitOrUnderscore, isDecimalPart);
    if (end < 0 && text.charCodeAt(s) === 0x30) {
      const x = at(text, s + 1) | 0x20;
      if (x === 0x78) end = runWithFraction(text, s + 2, isHexPart, isHexFractionPart);
      else if (x === 0x62 || x === 0x6f) {
        const accept =
          x === 0x62
            ? (c: number) => c === 0x30 || c === 0x31 || c === 0x5f
            : (c: number) => (c >= 0x30 && c <= 0x37) || c === 0x5f;
        const r = runEnd(text, s + 2, accept);
        if (r > s + 2 && !isWord(at(text, r))) end = r;
      }
    }
    return end >= 0 ? { index: s, length: end - s } : null;
  });

const isUpper = (c: number) => c >= 0x41 && c <= 0x5a;
const isLower = (c: number) => c >= 0x61 && c <= 0x7a;

/**
 * `class-name`: `\b[A-Z](?:[A-Z_\d]*[a-z]\w*)?\b`: a word that starts with a capital and is one
 * letter long or has a lower-case letter (the group then takes the whole word).
 */
const className: Matcher = (text, from) =>
  atWordStarts(text, from, (s, e) => {
    if (!isUpper(text.charCodeAt(s))) return null;
    if (e === s + 1) return { index: s, length: 1 };
    for (let k = s + 1; k < e; k++)
      if (isLower(text.charCodeAt(k))) return { index: s, length: e - s };
    return null;
  });

/** `function` (`i`): `\b[a-z_]\w*(?=\s*\()`: a word that doesn't start with a digit, then `(`. */
const fn: Matcher = (text, from) =>
  atWordStarts(text, from, (s, e) =>
    !isDigit(text.charCodeAt(s)) && at(text, skipSpace(text, e)) === OPEN_PAREN
      ? { index: s, length: e - s }
      : null,
  );

/**
 * `constant`: `\b(?:[A-Z_]{2,}|k[A-Z][A-Za-z_]+)\b`: a whole word of two or more capitals and
 * `_`, or `k`, a capital and letters or `_`.
 */
const constant: Matcher = (text, from) =>
  atWordStarts(text, from, (s, e) => {
    const isCapOrUnderscore = (c: number) => isUpper(c) || c === 0x5f;
    if (e - s >= 2 && runEnd(text, s, isCapOrUnderscore) === e) return { index: s, length: e - s };
    if (
      text.charCodeAt(s) === 0x6b &&
      isUpper(at(text, s + 1)) &&
      e - s >= 3 &&
      runEnd(text, s + 2, (c) => isUpper(c) || isLower(c) || c === 0x5f) === e
    )
      return { index: s, length: e - s };
    return null;
  });

const OPERATOR_CHARS = new Uint8Array(128);
for (const ch of "-+*/%=!<>&|^~?") OPERATOR_CHARS[ch.charCodeAt(0)] = 1;
const isOperatorChar = (c: number) => c >= 0 && c < 128 && OPERATOR_CHARS[c] === 1;
const isOperatorOrDot = (c: number) => c === 0x2e || isOperatorChar(c);

/** `operator`: `[-+*\/%=!<>&|^~?]+|\.[.\-+*\/%=!<>&|^~?]+` */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (isOperatorChar(c)) return { index: s, length: runEnd(text, s, isOperatorChar) - s };
    if (c === 0x2e && isOperatorOrDot(at(text, s + 1)))
      return { index: s, length: runEnd(text, s + 1, isOperatorOrDot) - s };
  }
  return null;
};

export const swiftMatchers = {
  comment,
  stringLiteral,
  rawStringLiteral,
  interpolation,
  rawInterpolation,
  interpolationPunctuation,
  rawInterpolationPunctuation,
  lineContinuation,
  rest,
  directive,
  directiveName,
  directiveNumber,
  directiveOperator,
  literal,
  otherDirective: prefixedWord("#"),
  attribute: prefixedWord("@"),
  functionDefinition,
  label,
  keyword: words(KEYWORDS),
  boolean: words(["false", "true"]),
  nil: words(["nil"]),
  shortArgument,
  omit: words(["_"]),
  number,
  className,
  fn,
  constant,
  operator,
  punctuation: oneOf("{}[]();,.:\\"),
};

const m = swiftMatchers;

/** The expression of an interpolation: Swift again (set below, once `swift` exists). */
const interpolationPattern: Pattern = { match: m.interpolation };
const rawInterpolationPattern: Pattern = { match: m.rawInterpolation };

export const swift: Grammar = {
  comment: { match: m.comment, greedy: true },
  "string-literal": [
    {
      match: m.stringLiteral,
      greedy: true,
      inside: {
        interpolation: interpolationPattern,
        "interpolation-punctuation": { match: m.interpolationPunctuation, alias: "punctuation" },
        punctuation: { match: m.lineContinuation },
        string: { match: m.rest },
      },
    },
    {
      match: m.rawStringLiteral,
      greedy: true,
      inside: {
        interpolation: rawInterpolationPattern,
        "interpolation-punctuation": {
          match: m.rawInterpolationPunctuation,
          alias: "punctuation",
        },
        string: { match: m.rest },
      },
    },
  ],
  directive: {
    match: m.directive,
    alias: "property",
    inside: {
      "directive-name": { match: m.directiveName },
      boolean: { match: m.boolean },
      number: { match: m.directiveNumber },
      operator: { match: m.directiveOperator },
      punctuation: { match: oneOf("(),") },
    },
  },
  literal: { match: m.literal, alias: "constant" },
  "other-directive": { match: m.otherDirective, alias: "property" },
  attribute: { match: m.attribute, alias: "atrule" },
  "function-definition": { match: m.functionDefinition, alias: "function" },
  label: { match: m.label, alias: "important" },
  keyword: { match: m.keyword },
  boolean: { match: m.boolean },
  nil: { match: m.nil, alias: "constant" },
  "short-argument": { match: m.shortArgument },
  omit: { match: m.omit, alias: "keyword" },
  number: { match: m.number },
  "class-name": { match: m.className },
  function: { match: m.fn },
  constant: { match: m.constant },
  operator: { match: m.operator },
  punctuation: { match: m.punctuation },
};

interpolationPattern.inside = swift;
rawInterpolationPattern.inside = swift;

export const definition: LanguageDefinition = { prism: "swift", grammar: swift };
