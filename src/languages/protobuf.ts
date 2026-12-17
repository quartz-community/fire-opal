// Protocol Buffers as Obsidian has it: prism-protobuf.js, which extends clike (no other component
// changes it) and inserts `map`, `builtin`, `positional-class-name` and `annotation` before
// `operator`. Token types in Obsidian's order (`scripts/dump-grammar.ts protobuf 3`): clike's
// comments and string, protobuf's own `class-name`, `keyword` and `function`, clike's `boolean`
// and `number`, the inserted four, then clike's `operator` and `punctuation`.
import { at, isDigit, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { clikeMatchers } from "./clike";
import type { LanguageDefinition } from "./definition";

const DOT = 0x2e;

/** `[a-z_]` with the `i` flag (ASCII-only folding without `u`), the same as `[A-Za-z_]`. */
function isNameStart(c: number): boolean {
  return (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;
}

/** `\w*` at `i`: its end. */
function wordsEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** Whether a word that starts at `s` starts there (`\b` before a word character). */
function wordStart(text: string, s: number): boolean {
  return s === 0 || !isWord(text.charCodeAt(s - 1));
}

/**
 * Calls `tryAt(s)` for each word start `s` from `from` on (a word that reaches back before `from`
 * has no `\b` at `from`), skipping whole words: the first match wins.
 */
function atWordStarts(
  text: string,
  from: number,
  tryAt: (s: number, end: number) => Match | null,
): Match | null {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    const end = wordsEnd(text, s + 1);
    if (wordStart(text, s)) {
      const m = tryAt(s, end);
      if (m) return m;
    }
    s = end - 1;
  }
  return null;
}

// ---------------------------------------------------------------------------------- class names

const DECLARATIONS = ["enum", "extend", "message", "service"];

/**
 * `(\b(?:enum|extend|message|service)\s+)[A-Za-z_]\w*(?=\s*\{)` (lookbehind). Only `\b` before
 * the keyword: `\s+` ends it (`extends` fails). Giving back spaces or name characters leaves a
 * character that the next part can't take (a space isn't a letter, a word character isn't a space
 * or `{`): the whole name, or nothing at this start.
 */
const declaredName: Matcher = (text, from) =>
  atWordStarts(text, from, (s) => {
    for (const kw of DECLARATIONS) {
      if (!text.startsWith(kw, s)) continue;
      const k = s + kw.length;
      if (!isSpace(at(text, k))) return null;
      const q = skipSpace(text, k);
      if (!isNameStart(at(text, q))) return null;
      const e = wordsEnd(text, q + 1);
      return at(text, skipSpace(text, e)) === 0x7b ? { index: q, length: e - q } : null;
    }
    return null;
  });

/**
 * `\.?[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*(?=\s*\))` at `q`: a dotted name and a `)` after it, the end
 * or -1. Only the longest name can be followed by `)` (giving back leaves a word character or a
 * `.`), and without the leading `.` a letter would have to be at the `.`.
 */
function typeNameEnd(text: string, q: number): number {
  let k = q;
  if (at(text, k) === DOT) k++;
  if (!isNameStart(at(text, k))) return -1;
  k = wordsEnd(text, k + 1);
  while (at(text, k) === DOT && isNameStart(at(text, k + 1))) k = wordsEnd(text, k + 2);
  return at(text, skipSpace(text, k)) === 0x29 ? k : -1;
}

/** `\(\s*(?:stream\s+)?` and the type name at `p` (a `(`): the match, or null. */
function typeAfterParen(text: string, p: number): Match | null {
  const k = skipSpace(text, p + 1);
  // `(?:stream\s+)?` first, then without it (the name can be `stream` itself)
  if (text.startsWith("stream", k) && isSpace(at(text, k + 6))) {
    const q = skipSpace(text, k + 6);
    const e = typeNameEnd(text, q);
    if (e >= 0) return { index: q, length: e - q };
  }
  const e = typeNameEnd(text, k);
  return e >= 0 ? { index: k, length: e - k } : null;
}

/**
 * `(\b(?:rpc\s+\w+|returns)\s*\(\s*(?:stream\s+)?)\.?[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*(?=\s*\))`
 * (lookbehind): a method's request or response type. `\w+` takes the whole method name (a word
 * character can't start `\s*\(`); if the `rpc` alternative fails, `returns` is tried at the same
 * start.
 */
const methodType: Matcher = (text, from) =>
  atWordStarts(text, from, (s) => {
    if (text.charCodeAt(s) !== 0x72) return null;
    if (text.startsWith("rpc", s) && isSpace(at(text, s + 3))) {
      const k = skipSpace(text, s + 3);
      if (isWord(at(text, k))) {
        const p = skipSpace(text, wordsEnd(text, k + 1));
        if (at(text, p) === 0x28) {
          const m = typeAfterParen(text, p);
          if (m) return m;
        }
      }
    }
    if (text.startsWith("returns", s)) {
      const p = skipSpace(text, s + 7);
      if (at(text, p) === 0x28) return typeAfterParen(text, p);
    }
    return null;
  });

// ------------------------------------------------------------------------------------- keywords

const KEYWORDS = new Set([
  "enum",
  "extend",
  "extensions",
  "import",
  "message",
  "oneof",
  "option",
  "optional",
  "package",
  "public",
  "repeated",
  "required",
  "reserved",
  "returns",
  "rpc",
  "service",
  "stream",
  "syntax",
  "to",
]);

/** `(?=\s*=\s*\d)` at `i` */
function assignsNumber(text: string, i: number): boolean {
  const k = skipSpace(text, i);
  return at(text, k) === 0x3d && isDigit(at(text, skipSpace(text, k + 1)));
}

/**
 * `\b(?:enum|…|rpc(?=\s+\w)|…|to)\b(?!\s*=\s*\d)`. With `\b` on both sides an alternative is the
 * whole word (`option` fails before `optional`, and the lookahead failing leaves no other
 * alternative that fits). `rpc` needs spaces and a word character next, so it is never followed
 * by `=`.
 */
const keyword: Matcher = (text, from) =>
  atWordStarts(text, from, (s, end) => {
    if (end - s > 10 || !KEYWORDS.has(text.slice(s, end))) return null;
    if (end - s === 3 && text.startsWith("rpc", s)) {
      if (!isSpace(at(text, end)) || !isWord(at(text, skipSpace(text, end)))) return null;
    }
    return assignsNumber(text, end) ? null : { index: s, length: end - s };
  });

/**
 * `\b[a-z_]\w*(?=\s*\()` (`i` flag): the whole word (giving back leaves a word character before
 * the `(`), starting with a letter or `_`. From one `(` to the next: the word right before each,
 * across spaces.
 */
const functionName: Matcher = (text, from) => {
  for (let p = text.indexOf("(", from); p >= 0; p = text.indexOf("(", p + 1)) {
    let e = p;
    while (e > from && isSpace(text.charCodeAt(e - 1))) e--;
    let r = e;
    while (r > from && isWord(text.charCodeAt(r - 1))) r--;
    if (r === e || !wordStart(text, r) || !isNameStart(text.charCodeAt(r))) continue;
    return { index: r, length: e - r };
  }
  return null;
};

// ------------------------------------------------------------------------------------------ map

/** `[\w.]+` at `i`: its end (`i` when there is none). */
function wordsDotsEnd(text: string, i: number): number {
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (isWord(c) || c === DOT) i++;
    else break;
  }
  return i;
}

/** `(?=\s+[a-z_]\w*\s*[=;])` (`i` flag) at `i`: a field name and `=` or `;`. */
function fieldFollows(text: string, i: number): boolean {
  if (!isSpace(at(text, i))) return false;
  const k = skipSpace(text, i);
  if (!isNameStart(at(text, k))) return false;
  const c = at(text, skipSpace(text, wordsEnd(text, k + 1)));
  return c === 0x3d || c === 0x3b;
}

/** `map` with the `i` flag at `s` */
function isMap(text: string, s: number): boolean {
  return (
    (text.charCodeAt(s) | 0x20) === 0x6d &&
    (text.charCodeAt(s + 1) | 0x20) === 0x61 &&
    (text.charCodeAt(s + 2) | 0x20) === 0x70
  );
}

/**
 * `\bmap<\s*[\w.]+\s*,\s*[\w.]+\s*>(?=\s+[a-z_]\w*\s*[=;])` (`i` flag). No quantifier gives back
 * anything the next part could take (`[\w.]` vs spaces, `,` and `>`; spaces vs a letter). From one
 * `<` to the next, with `map` right before it.
 */
const map: Matcher = (text, from) => {
  for (let p = text.indexOf("<", from + 3); p >= 0; p = text.indexOf("<", p + 1)) {
    const s = p - 3;
    if (!isMap(text, s) || !wordStart(text, s)) continue;
    let k = skipSpace(text, p + 1);
    let e = wordsDotsEnd(text, k);
    if (e === k) continue;
    k = skipSpace(text, e);
    if (at(text, k) !== 0x2c) continue;
    k = skipSpace(text, k + 1);
    e = wordsDotsEnd(text, k);
    if (e === k) continue;
    k = skipSpace(text, e);
    if (at(text, k) !== 0x3e || !fieldFollows(text, k + 1)) continue;
    return { index: s, length: k + 1 - s };
  }
  return null;
};

// ------------------------------------------------------------------------- positional class name

/** `[a-z_]\w*(?:\.[a-z_]\w*)*` (`i` flag) at `q` (a letter or `_`): the longest one's end. */
function dottedEnd(text: string, q: number): number {
  let k = wordsEnd(text, q + 1);
  while (at(text, k) === DOT && isNameStart(at(text, k + 1))) k = wordsEnd(text, k + 2);
  return k;
}

/**
 * `(?:\b|\B\.)[a-z_]\w*(?:\.[a-z_]\w*)*(?=\s+[a-z_]\w*\s*[=;])` (`i` flag): a field's type. A
 * start is a word start with a letter or `_`, or a `.` with no word character before it and a
 * letter or `_` after it. Only the longest dotted name can be followed by a space. Every start
 * inside a dotted name (each part after a `.`) ends where it does, so when one fails they all do:
 * the search goes on after the name.
 */
const positionalClassName: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    let q: number;
    if (isWord(c)) {
      if (!wordStart(text, s) || !isNameStart(c)) {
        s = wordsEnd(text, s + 1) - 1;
        continue;
      }
      q = s;
    } else if (c === DOT && wordStart(text, s) && isNameStart(at(text, s + 1))) {
      q = s + 1;
    } else continue;
    const e = dottedEnd(text, q);
    if (fieldFollows(text, e)) return { index: s, length: e - s };
    s = e - 1;
  }
  return null;
};

/**
 * `(\[\s*)[a-z_]\w*(?=\s*=)` (`i` flag, lookbehind): an option name in `[…]`. From one `[` to the
 * next; the whole name or nothing.
 */
const annotation: Matcher = (text, from) => {
  for (let p = text.indexOf("[", from); p >= 0; p = text.indexOf("[", p + 1)) {
    const q = skipSpace(text, p + 1);
    if (!isNameStart(at(text, q))) continue;
    const e = wordsEnd(text, q + 1);
    if (at(text, skipSpace(text, e)) === 0x3d) return { index: q, length: e - q };
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

/** `\b(?:bool|bytes|double|s?fixed(?:32|64)|float|[su]?int(?:32|64)|string)\b`: whole words. */
const builtin = words([
  "bool",
  "bytes",
  "double",
  "fixed32",
  "fixed64",
  "sfixed32",
  "sfixed64",
  "float",
  "int32",
  "int64",
  "sint32",
  "sint64",
  "uint32",
  "uint64",
  "string",
]);

const c = clikeMatchers;

export const protobufMatchers = {
  declaredName,
  methodType,
  keyword,
  function: functionName,
  map,
  mapPunctuation: oneOf("<>.,"),
  builtin,
  positionalClassName,
  dot: oneOf("."),
  annotation,
};

const p = protobufMatchers;

export const protobuf: Grammar = {
  comment: [
    { match: c.blockComment, greedy: true },
    { match: c.lineComment, greedy: true },
  ],
  string: { match: c.string, greedy: true },
  "class-name": [{ match: p.declaredName }, { match: p.methodType }],
  keyword: { match: p.keyword },
  boolean: { match: c.boolean },
  function: { match: p.function },
  number: { match: c.number },
  map: {
    match: p.map,
    alias: "class-name",
    inside: { punctuation: { match: p.mapPunctuation }, builtin: { match: p.builtin } },
  },
  builtin: { match: p.builtin },
  "positional-class-name": {
    match: p.positionalClassName,
    alias: "class-name",
    inside: { punctuation: { match: p.dot } },
  },
  annotation: { match: p.annotation },
  operator: { match: c.operator },
  punctuation: { match: c.punctuation },
};

export const definition: LanguageDefinition = { prism: "protobuf", grammar: protobuf };
