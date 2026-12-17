// Arturo as Obsidian has it: prism-arturo.js (no other component changes it, no hook). Token types
// in Obsidian's order. The six `{!lang` strings embed HTML (markup), CSS, JavaScript and SQL;
// Prism's `md` and `shell` weren't defined when the component ran, so those two embed nothing.
import { at, isBoundary, isDigit, isLineStart, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import { css } from "./css";
import type { LanguageDefinition } from "./definition";
import { javascript } from "./javascript";
import { markup } from "./markup";
import { sql } from "./sql";

const BACKSLASH = 0x5c;
const QUOTE = 0x22;
const LF = 0x0a;
const CR = 0x0d;

/** The end of the run of `\w` that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `;.*` (greedy) */
const comment: Matcher = (text, from) => {
  const q = nextOccurrence(text, ";", from);
  return q < 0 ? null : { index: q, length: nextLineEnd(text, q + 1) - q };
};

/**
 * The first start at or after `from` that `ok` accepts, trying the occurrences of `needle` in
 * order. Whether a start is accepted doesn't depend on `from`, so the walk over rejected starts is
 * memoized (a greedy pattern is searched again after every match).
 */
function firstAccepted(
  text: string,
  name: string,
  needle: string,
  from: number,
  ok: (p: number) => boolean | "none",
): number {
  return memoized(memo(text, name), from, (k) => {
    const p = nextOccurrence(text, needle, k);
    if (p < 0) return { done: -1 };
    const r = ok(p);
    if (r === "none") return { done: -1 };
    return r ? { done: p } : p + 1;
  });
}

/** `` `.` `` (greedy): one code unit that isn't a line terminator, between backticks. */
const character: Matcher = (text, from) => {
  const p = firstAccepted(text, "arturo-character", "`", from, (q) => {
    const c = at(text, q + 1);
    return c >= 0 && !isLineTerminator(c) && at(text, q + 2) === 0x60;
  });
  return p < 0 ? null : { index: p, length: 3 };
};

/** Whether `c` is in `[\w+-]`. */
function isTag(c: number): boolean {
  return c === 0x2b || c === 0x2d || (c >= 0 && isWord(c));
}

/** The end of the digits that start at `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `\d+(?:\.\d+(?:\.\d+(?:-[\w+-]+)?)?)?\b` at `p` (a digit): the end, or -1. Each `\d+` takes its
 * whole run (a shorter one is followed by a digit, where neither `.`, `-` nor `\b` can follow).
 * The optional parts are given back from the innermost while `\b` fails; a part's `.` or `-` is
 * a `\b` after the digits before it.
 */
function numberEnd(text: string, p: number): number {
  const e1 = digitsEnd(text, p);
  if (at(text, e1) === 0x2e && isDigit(at(text, e1 + 1))) {
    const e2 = digitsEnd(text, e1 + 1);
    if (at(text, e2) === 0x2e && isDigit(at(text, e2 + 1))) {
      const e3 = digitsEnd(text, e2 + 1);
      if (at(text, e3) === 0x2d && isTag(at(text, e3 + 1))) {
        let e4 = e3 + 1;
        while (isTag(at(text, e4))) e4++;
        // `[\w+-]+` gives back to the last `\b` it can stop at
        for (let q = e4; q >= e3 + 2; q--) if (isBoundary(text, q)) return q;
      }
      if (isBoundary(text, e3)) return e3;
    }
    if (isBoundary(text, e2)) return e2;
    // the dot after the first digits
    return e1;
  }
  return isBoundary(text, e1) ? e1 : -1;
}

/** `\b\d+(?:\.\d+(?:\.\d+(?:-[\w+-]+)?)?)?\b` */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    // a word: only its start is a boundary
    if (isDigit(c) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      const e = numberEnd(text, i);
      if (e >= 0) return { index: i, length: e - i };
    }
    i = wordEnd(text, i);
  }
  return null;
};

/**
 * `(?:[^"\\\r\n]|\\.)*"` from `k` (after the opening quote): the end, or -1. A backslash is only
 * ever an escape, and `.` doesn't take a line terminator (U+2028 included), while the body takes
 * U+2028 and U+2029. Where it ends doesn't depend on where the string started: memoized.
 */
function stringEnd(text: string, k: number): number {
  return memoized(memo(text, "arturo-string"), k, (i) => {
    if (i >= text.length) return { done: -1 };
    const c = text.charCodeAt(i);
    if (c === QUOTE) return { done: i + 1 };
    if (c === BACKSLASH) {
      if (i + 1 >= text.length || isLineTerminator(text.charCodeAt(i + 1))) return { done: -1 };
      return i + 2;
    }
    return c === LF || c === CR ? { done: -1 } : i + 1;
  });
}

/** `"(?:[^"\\\r\n]|\\.)*"` (greedy) */
const string: Matcher = (text, from) => {
  const p = firstAccepted(
    text,
    "arturo-string-start",
    '"',
    from,
    (q) => stringEnd(text, q + 1) >= 0,
  );
  return p < 0 ? null : { index: p, length: stringEnd(text, p + 1) - p };
};

/** `\{\/.*?\/\}` (greedy): the first `/}` after `{/`, on the same line. */
const regex: Matcher = (text, from) => {
  const p = firstAccepted(text, "arturo-regex", "{/", from, (q) => {
    const e = nextOccurrence(text, "/}", q + 2);
    // no `/}` after this one: none after a later one either
    if (e < 0) return "none";
    return e < nextLineEnd(text, q + 2);
  });
  return p < 0 ? null : { index: p, length: nextOccurrence(text, "/}", p + 2) + 2 - p };
};

/** The last `}` in `text`, or -1 (remembered for a long text). */
function lastBrace(text: string): number {
  const m = memo(text, "arturo-last-brace")();
  const known = m?.get(0);
  if (known !== undefined) return known;
  const b = text.lastIndexOf("}");
  m?.set(0, b);
  return b;
}

/**
 * `\{!(?:NAME)$[\s\S]*\}` (`m`, greedy): `{!NAME` at a line's end, to the last `}` of the text.
 */
function languageString(name: string): Matcher {
  const needle = "{!" + name;
  return (text, from) => {
    const p = firstAccepted(text, "arturo-lang-" + name, needle, from, (q) => {
      const e = q + needle.length;
      // the last `}` comes after the line terminator, or after no later `{!NAME` either
      if (lastBrace(text) <= e) return "none";
      return isLineTerminator(text.charCodeAt(e));
    });
    return p < 0 ? null : { index: p, length: lastBrace(text) + 1 - p };
  };
}

/**
 * `(^\{!\w+\b)[\s\S]+(?=\}$)` (lookbehind): the text between `{!word` at the start and a `}` at
 * the very end, at least one character. `\w+` can't give back (`\b` inside a word fails).
 */
const embedded: Matcher = (text, from) => {
  if (from !== 0 || !text.startsWith("{!")) return null;
  const e = wordEnd(text, 2);
  const last = text.length - 1;
  if (e === 2 || last < e + 1 || text.charCodeAt(last) !== 0x7d) return null;
  return { index: e, length: last - e };
};

/** `[\s\S]+` */
const all: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

function languageStringPattern(name: string, language: string, inside?: Grammar) {
  return {
    match: languageString(name),
    greedy: true,
    inside: {
      embedded: inside
        ? { match: embedded, alias: "language-" + language, inside }
        : { match: embedded, alias: "language-" + language },
      string: { match: all },
    },
  };
}

/**
 * `».*|\{:[\s\S]*?:\}|\{[\s\S]*?\}|^-{6}$[\s\S]*` (`m`, greedy): the leftmost of a `»` to the
 * line's end, a `{` to the first `:}` (after `{:`) or else the first `}`, and a line of exactly
 * six dashes to the end of the text.
 */
const multistring: Matcher = (text, from) => {
  const n = text.length;
  let best: Match | null = null;
  const g = nextOccurrence(text, "»", from);
  if (g >= 0) best = { index: g, length: nextLineEnd(text, g + 1) - g };
  const b = nextOccurrence(text, "{", from);
  // a `{` without a `}` after it: no later one has one either
  if (b >= 0 && (!best || b < best.index)) {
    let end = -1;
    if (at(text, b + 1) === 0x3a) {
      const c = nextOccurrence(text, ":}", b + 2);
      if (c >= 0) end = c + 2;
    }
    if (end < 0) {
      const c = nextOccurrence(text, "}", b + 1);
      if (c >= 0) end = c + 1;
    }
    if (end >= 0) best = { index: b, length: end - b };
  }
  const d = firstAccepted(
    text,
    "arturo-dashes",
    "------",
    from,
    (q) => isLineStart(text, q) && (q + 6 === n || isLineTerminator(text.charCodeAt(q + 6))),
  );
  if (d >= 0 && (!best || d < best.index)) best = { index: d, length: n - d };
  return best;
};

/** `\w+\b\??:`: a word (or the rest of one) with `:` or `?:` after it. */
const label: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    if (!isWord(text.charCodeAt(i))) continue;
    const e = wordEnd(text, i);
    const c = at(text, e);
    if (c === 0x3a) return { index: i, length: e + 1 - i };
    if (c === 0x3f && at(text, e + 1) === 0x3a) return { index: i, length: e + 2 - i };
    i = e;
  }
  return null;
};

/** `X(?:\w+\b\??:?)`: `X`, a word, then `?` and `:` where they come. */
function sigilWord(sigil: string): Matcher {
  return (text, from) => {
    for (let s = text.indexOf(sigil, from); s >= 0; s = text.indexOf(sigil, s + 1)) {
      let e = wordEnd(text, s + 1);
      if (e === s + 1) continue;
      if (at(text, e) === 0x3f) e++;
      if (at(text, e) === 0x3a) e++;
      return { index: s, length: e - s };
    }
    return null;
  };
}

/** `#\w+` */
const color: Matcher = (text, from) => {
  for (let s = text.indexOf("#", from); s >= 0; s = text.indexOf("#", s + 1)) {
    const e = wordEnd(text, s + 1);
    if (e > s + 1) return { index: s, length: e - s };
  }
  return null;
};

const PREDICATES = new Set([
  "all",
  "and",
  "any",
  "ascii",
  "attr",
  "attribute",
  "attributeLabel",
  "binary",
  "block",
  "char",
  "contains",
  "database",
  "date",
  "dictionary",
  "empty",
  "equal",
  "even",
  "every",
  "exists",
  "false",
  "floating",
  "function",
  "greater",
  "greaterOrEqual",
  "if",
  "in",
  "inline",
  "integer",
  "is",
  "key",
  "label",
  "leap",
  "less",
  "lessOrEqual",
  "literal",
  "logical",
  "lower",
  "nand",
  "negative",
  "nor",
  "not",
  "notEqual",
  "null",
  "numeric",
  "odd",
  "or",
  "path",
  "pathLabel",
  "positive",
  "prefix",
  "prime",
  "regex",
  "same",
  "set",
  "some",
  "sorted",
  "standalone",
  "string",
  "subset",
  "suffix",
  "superset",
  "symbol",
  "symbolLiteral",
  "true",
  "try",
  "type",
  "unless",
  "upper",
  "when",
  "whitespace",
  "word",
  "xnor",
  "xor",
  "zero",
]);

/**
 * `\b(?:all|…|zero)\?`: a whole word from the list with `?` after it (the `?` can only follow
 * the word's last character, so only the whole word can be the alternative).
 */
const predicate: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    if (!isWord(text.charCodeAt(i))) continue;
    const e = wordEnd(text, i);
    if (
      at(text, e) === 0x3f &&
      (i === 0 || !isWord(text.charCodeAt(i - 1))) &&
      PREDICATES.has(text.slice(i, e))
    )
      return { index: i, length: e + 1 - i };
    i = e;
  }
  return null;
};

const BUILTINS = [
  "abs",
  "acos",
  "acosh",
  "acsec",
  "acsech",
  "actan",
  "actanh",
  "add",
  "after",
  "alert",
  "alias",
  "and",
  "angle",
  "append",
  "arg",
  "args",
  "arity",
  "array",
  "as",
  "asec",
  "asech",
  "asin",
  "asinh",
  "atan",
  "atan2",
  "atanh",
  "attr",
  "attrs",
  "average",
  "before",
  "benchmark",
  "blend",
  "break",
  "call",
  "capitalize",
  "case",
  "ceil",
  "chop",
  "clear",
  "clip",
  "close",
  "color",
  "combine",
  "conj",
  "continue",
  "copy",
  "cos",
  "cosh",
  "crc",
  "csec",
  "csech",
  "ctan",
  "ctanh",
  "cursor",
  "darken",
  "dec",
  "decode",
  "define",
  "delete",
  "desaturate",
  "deviation",
  "dialog",
  "dictionary",
  "difference",
  "digest",
  "digits",
  "div",
  "do",
  "download",
  "drop",
  "dup",
  "e",
  "else",
  "empty",
  "encode",
  "ensure",
  "env",
  "escape",
  "execute",
  "exit",
  "exp",
  "extend",
  "extract",
  "factors",
  "fdiv",
  "filter",
  "first",
  "flatten",
  "floor",
  "fold",
  "from",
  "function",
  "gamma",
  "gcd",
  "get",
  "goto",
  "hash",
  "hypot",
  "if",
  "inc",
  "indent",
  "index",
  "infinity",
  "info",
  "input",
  "insert",
  "inspect",
  "intersection",
  "invert",
  "jaro",
  "join",
  "keys",
  "kurtosis",
  "last",
  "let",
  "levenshtein",
  "lighten",
  "list",
  "ln",
  "log",
  "loop",
  "lower",
  "mail",
  "map",
  "match",
  "max",
  "median",
  "min",
  "mod",
  "module",
  "mul",
  "nand",
  "neg",
  "new",
  "nor",
  "normalize",
  "not",
  "now",
  "null",
  "open",
  "or",
  "outdent",
  "pad",
  "palette",
  "panic",
  "path",
  "pause",
  "permissions",
  "permutate",
  "pi",
  "pop",
  "popup",
  "pow",
  "powerset",
  "powmod",
  "prefix",
  "print",
  "prints",
  "process",
  "product",
  "query",
  "random",
  "range",
  "read",
  "relative",
  "remove",
  "rename",
  "render",
  "repeat",
  "replace",
  "request",
  "return",
  "reverse",
  "round",
  "sample",
  "saturate",
  "script",
  "sec",
  "sech",
  "select",
  "serve",
  "set",
  "shl",
  "shr",
  "shuffle",
  "sin",
  "sinh",
  "size",
  "skewness",
  "slice",
  "sort",
  "spin",
  "split",
  "sqrt",
  "squeeze",
  "stack",
  "strip",
  "sub",
  "suffix",
  "sum",
  "switch",
  "symbols",
  "symlink",
  "sys",
  "take",
  "tan",
  "tanh",
  "terminal",
  "terminate",
  "to",
  "truncate",
  "try",
  "type",
  "unclip",
  "union",
  "unique",
  "unless",
  "until",
  "unzip",
  "upper",
  "values",
  "var",
  "variance",
  "volume",
  "webview",
  "while",
  "with",
  "wordwrap",
  "write",
  "xnor",
  "xor",
  "zip",
];

/** `->|=>|\||::` */
const sugar: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x7c) return { index: i, length: 1 };
    const d = at(text, i + 1);
    if ((c === 0x2d || c === 0x3d) && d === 0x3e) return { index: i, length: 2 };
    if (c === 0x3a && d === 0x3a) return { index: i, length: 2 };
  }
  return null;
};

/** One-character alternatives of `symbol`. */
const SYMBOL_ONE = new Set([..."ø@#+|*$%/^~=>\\"].map((c) => c.charCodeAt(0)));

/** `<:|-:|ø|@|#|\+|\||\*|\$|---|-|%|\/|\.\.|\^|~|=|<|>|\\` */
const symbol: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (SYMBOL_ONE.has(c)) return { index: i, length: 1 };
    const d = at(text, i + 1);
    if (c === 0x3c) return { index: i, length: d === 0x3a ? 2 : 1 };
    if (c === 0x2d) {
      if (d === 0x3a) return { index: i, length: 2 };
      return { index: i, length: d === 0x2d && at(text, i + 2) === 0x2d ? 3 : 1 };
    }
    if (c === 0x2e && d === 0x2e) return { index: i, length: 2 };
  }
  return null;
};

export const arturo: Grammar = {
  comment: { match: comment, greedy: true },
  character: { match: character, alias: "char", greedy: true },
  number: { match: number },
  string: { match: string, greedy: true },
  regex: { match: regex, greedy: true },
  "html-string": languageStringPattern("html", "html", markup),
  "css-string": languageStringPattern("css", "css", css),
  "js-string": languageStringPattern("js", "js", javascript),
  "md-string": languageStringPattern("md", "md"),
  "sql-string": languageStringPattern("sql", "sql", sql),
  "sh-string": languageStringPattern("sh", "shell"),
  multistring: { match: multistring, alias: "string", greedy: true },
  label: { match: label, alias: "property" },
  literal: { match: sigilWord("'"), alias: "constant" },
  type: { match: sigilWord(":"), alias: "class-name" },
  color: { match: color },
  predicate: { match: predicate, alias: "keyword" },
  "builtin-function": { match: words(BUILTINS), alias: "keyword" },
  sugar: { match: sugar, alias: "operator" },
  punctuation: { match: oneOf("()[],") },
  symbol: { match: symbol },
  boolean: { match: words(["false", "maybe", "true"]) },
};

export const definition: LanguageDefinition = { prism: "arturo", grammar: arturo };
