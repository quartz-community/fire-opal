// Web IDL as Obsidian has it: prism-web-idl.js (no other component changes it). Token types in
// Obsidian's order. The class names' types are tokenized with the grammar without `class-name`
// (prism-web-idl.js's `typeInside`: the same pattern objects).
//
// Prism builds most patterns from two pieces:
//   ID   = (?:\B-|\b_|\b)[A-Za-z][\w-]*(?![\w-])
//   TYPE = (?:\b(?:unsigned\s+)?long\s+long(?![\w-])
//          |\b(?:unrestricted|unsigned)\s+[a-z]+(?![\w-])
//          |(?!(?:unrestricted|unsigned)\b)ID(?:\s*<(?:[^<>]|<[^<>]*>)*>)?
//          )(?:\s*\?)?
import { at, isBoundary, isDigit, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** `[\w-]` */
const isIdChar = (c: number) => c === 0x2d || isWord(c);
/** `[A-Za-z]` */
const isLetter = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
/** `[a-z]` */
const isLower = (c: number) => c >= 0x61 && c <= 0x7a;

/** The end of the `[\w-]*` that starts at `i`. */
function idCharsEnd(text: string, i: number): number {
  while (i < text.length && isIdChar(text.charCodeAt(i))) i++;
  return i;
}

/**
 * ID at `s`: the end, or -1. Its `[\w-]*` can't give back (the `(?![\w-])` after it), so an ID
 * ends where the run of `[\w-]` it starts in ends. `\B-` and `\b_` need a non-word character
 * (or the start) before them, as `\b` before a letter does.
 */
function idAt(text: string, s: number): number {
  return idStarts(text, s) ? idCharsEnd(text, s + 1) : -1;
}

/** Whether an ID starts at `s`. */
function idStarts(text: string, s: number): boolean {
  if (s >= text.length || isWord(at(text, s - 1))) return false;
  const c = text.charCodeAt(s);
  return c === 0x2d || c === 0x5f ? isLetter(at(text, s + 1)) : isLetter(c);
}

/** `\s+` at `i`: its end, or -1 for no space. */
function spaces(text: string, i: number): number {
  const j = skipSpace(text, i);
  return j > i ? j : -1;
}

/** `long\s+long(?![\w-])` at `i`: the end, or -1. */
function longLong(text: string, i: number): number {
  if (!text.startsWith("long", i)) return -1;
  const j = spaces(text, i + 4);
  if (j < 0 || !text.startsWith("long", j) || isIdChar(at(text, j + 4))) return -1;
  return j + 4;
}

/**
 * `\s*<(?:[^<>]|<[^<>]*>)*>` at `i`: the end, or -1. The loop takes characters and `<…>` pairs
 * without choices (no element starts with `>`, a pair's `[^<>]*` ends at its `>`), so giving
 * back never puts a `>` next: it ends at its first `>`, or nowhere.
 */
function genericEnd(text: string, i: number): number {
  let k = skipSpace(text, i);
  if (at(text, k) !== 0x3c) return -1;
  for (k++; k < text.length; k++) {
    const c = text.charCodeAt(k);
    if (c === 0x3e) return k + 1;
    if (c === 0x3c) {
      let m = k + 1;
      while (m < text.length && text.charCodeAt(m) !== 0x3c && text.charCodeAt(m) !== 0x3e) m++;
      if (at(text, m) !== 0x3e) return -1;
      k = m;
    }
  }
  return -1;
}

/** `\s*\?` at `i`: the end, or -1. */
function question(text: string, i: number): number {
  const j = skipSpace(text, i);
  return at(text, j) === 0x3f ? j + 1 : -1;
}

/** `X(?:\s*\?)?` ended at `end`, then `accept`: with the `?` first, then without. */
function withQuestion(text: string, end: number, accept: (e: number) => boolean): number {
  const q = question(text, end);
  if (q >= 0 && accept(q)) return q;
  return accept(end) ? end : -1;
}

/** `(?:unrestricted|unsigned)` at `p`: its end, or -1. */
function unWord(text: string, p: number): number {
  if (text.startsWith("unrestricted", p)) return p + 12;
  if (text.startsWith("unsigned", p)) return p + 8;
  return -1;
}

/**
 * TYPE's third alternative after its ID (ending at `idEnd`), then `accept`: with the generic
 * part first, each with the `?` first.
 */
function idTypeEnd(text: string, idEnd: number, accept: (e: number) => boolean): number {
  const g = genericEnd(text, idEnd);
  if (g >= 0) {
    const e = withQuestion(text, g, accept);
    if (e >= 0) return e;
  }
  return withQuestion(text, idEnd, accept);
}

/**
 * TYPE's first two alternatives at `p` (a letter after a non-word character), then `accept`:
 * the end, or -1.
 */
function keywordTypeEnd(text: string, p: number, accept: (e: number) => boolean): number {
  // \b(?:unsigned\s+)?long\s+long(?![\w-]) (p is `u` or `l`: one way at most)
  let k = -1;
  if (text.startsWith("unsigned", p)) {
    const j = spaces(text, p + 8);
    if (j >= 0) k = longLong(text, j);
  } else k = longLong(text, p);
  if (k >= 0) {
    const e = withQuestion(text, k, accept);
    if (e >= 0) return e;
  }
  // \b(?:unrestricted|unsigned)\s+[a-z]+(?![\w-])
  const u = unWord(text, p);
  if (u >= 0) {
    const j = spaces(text, u);
    if (j >= 0 && isLower(at(text, j))) {
      let m = j + 1;
      while (isLower(at(text, m))) m++;
      if (!isIdChar(at(text, m))) {
        const e = withQuestion(text, m, accept);
        if (e >= 0) return e;
      }
    }
  }
  return -1;
}

/** `(?!(?:unrestricted|unsigned)\b)` at `p` */
function notUnWord(text: string, p: number): boolean {
  const u = unWord(text, p);
  return u < 0 || !isBoundary(text, u);
}

/** TYPE at `p` (its first way that `accept` takes): the end, or -1. */
function typeEnd(text: string, p: number, accept: (e: number) => boolean): number {
  const c = at(text, p);
  if ((c === 0x75 || c === 0x6c) && !isWord(at(text, p - 1))) {
    const e = keywordTypeEnd(text, p, accept);
    if (e >= 0) return e;
  }
  if (!notUnWord(text, p)) return -1;
  const idEnd = idAt(text, p);
  return idEnd < 0 ? -1 : idTypeEnd(text, idEnd, accept);
}

const always = () => true;

/**
 * `(\b(?:w1|w2|…)REST)…`: a keyword at a word start (`\b`), then `rest(word, end)` gives the
 * token (after the lookbehind group) or null. No keyword of a list starts another, so at most one
 * is at a position: each is found by `indexOf`, the nearest first.
 */
function afterKeyword(
  list: readonly string[],
  rest: (text: string, word: string, end: number) => Match | null,
): Matcher {
  return (text, from) => {
    const next = list.map((w) => nextOccurrence(text, w, from));
    for (;;) {
      let k = -1;
      for (let i = 0; i < next.length; i++)
        if (next[i]! >= 0 && (k < 0 || next[i]! < next[k]!)) k = i;
      if (k < 0) return null;
      const s = next[k]!;
      const w = list[k]!;
      if (s === 0 || !isWord(text.charCodeAt(s - 1))) {
        const m = rest(text, w, s + w.length);
        if (m) return m;
      }
      next[k] = nextOccurrence(text, w, s + 1);
    }
  };
}

/** `\s+ID` after a keyword: the ID. */
const spacesThenId = (text: string, _w: string, end: number): Match | null => {
  const j = spaces(text, end);
  if (j < 0) return null;
  const e = idAt(text, j);
  return e < 0 ? null : { index: j, length: e - j };
};

/** `(\bnamespace\s+)ID` */
const namespace = afterKeyword(["namespace"], spacesThenId);

/** `(^|[^\w-])(?:iterable|maplike|setlike)\s*<(?:[^<>]|<[^<>]*>)*>` */
const collection: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c !== 0x69 && c !== 0x6d && c !== 0x73) continue;
    // the lookbehind: `^` at 0, else a character at `from` or later
    if (s === 0 ? from !== 0 : s - 1 < from || isIdChar(text.charCodeAt(s - 1))) continue;
    const w = c === 0x69 ? "iterable" : c === 0x6d ? "maplike" : "setlike";
    if (!text.startsWith(w, s)) continue;
    const e = genericEnd(text, s + w.length);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

/** `(\b(?:attribute|const|deleter|getter|optional|setter)\s+)TYPE` */
const memberType = afterKeyword(
  ["attribute", "const", "deleter", "getter", "optional", "setter"],
  (text, _w, end) => {
    const j = spaces(text, end);
    if (j < 0) return null;
    const e = typeEnd(text, j, always);
    return e < 0 ? null : { index: j, length: e - j };
  },
);

/** `(\bcallback\s+ID\s*=\s*)TYPE` */
const callbackType = afterKeyword(["callback"], (text, _w, end) => {
  const j = spaces(text, end);
  if (j < 0) return null;
  const idEnd = idAt(text, j);
  if (idEnd < 0) return null;
  const eq = skipSpace(text, idEnd);
  if (at(text, eq) !== 0x3d) return null;
  const p = skipSpace(text, eq + 1);
  const e = typeEnd(text, p, always);
  return e < 0 ? null : { index: p, length: e - p };
});

/** `(\btypedef\b\s*)TYPE` */
const typedefType = afterKeyword(["typedef"], (text, _w, end) => {
  if (!isBoundary(text, end)) return null;
  const p = skipSpace(text, end);
  const e = typeEnd(text, p, always);
  return e < 0 ? null : { index: p, length: e - p };
});

/** `(?!(?:interface|mixin)\b)ID` at `j` */
function definedName(text: string, j: number): Match | null {
  for (const w of ["interface", "mixin"])
    if (text.startsWith(w, j) && isBoundary(text, j + w.length)) return null;
  const e = idAt(text, j);
  return e < 0 ? null : { index: j, length: e - j };
}

/** `(\b(?:callback|dictionary|enum|interface(?:\s+mixin)?)\s+)(?!(?:interface|mixin)\b)ID` */
const definition_ = afterKeyword(
  ["callback", "dictionary", "enum", "interface"],
  (text, w, end) => {
    if (w === "interface") {
      // `(?:\s+mixin)?` first, then without
      const j = spaces(text, end);
      if (j >= 0 && text.startsWith("mixin", j)) {
        const k = spaces(text, j + 5);
        if (k >= 0) {
          const m = definedName(text, k);
          if (m) return m;
        }
      }
    }
    const j = spaces(text, end);
    return j < 0 ? null : definedName(text, j);
  },
);

/** `(:\s*)ID` */
const inheritance: Matcher = (text, from) => {
  for (let k = text.indexOf(":", from); k >= 0; k = text.indexOf(":", k + 1)) {
    const j = skipSpace(text, k + 1);
    const e = idAt(text, j);
    if (e >= 0) return { index: j, length: e - j };
  }
  return null;
};

/**
 * IDs leftmost, by runs of `[\w-]`: every ID that starts in a run ends where it ends, so what
 * follows (`after(end)`) is decided once per run. `start(p, end)` decides for a start of its own.
 */
function idRuns(
  text: string,
  from: number,
  after: (end: number) => boolean,
  start?: (p: number, end: number) => number,
): Match | null {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isIdChar(text.charCodeAt(s))) continue;
    const end = idCharsEnd(text, s);
    let decided: boolean | undefined;
    for (let p = s; p < end; p++) {
      // inside the run only a `-` is a non-word character before a start
      if (p === s ? !idStarts(text, p) : text.charCodeAt(p - 1) !== 0x2d || !idStarts(text, p))
        continue;
      if (start) {
        const e = start(p, end);
        if (e >= 0) return { index: p, length: e - p };
        continue;
      }
      decided ??= after(end);
      if (!decided) break;
      return { index: p, length: end - p };
    }
    s = end;
  }
  return null;
}

/** `ID(?=\s+(?:implements|includes)\b)` */
const implementer: Matcher = (text, from) =>
  idRuns(text, from, (end) => {
    const j = spaces(text, end);
    if (j < 0) return false;
    for (const w of ["implements", "includes"])
      if (text.startsWith(w, j) && isBoundary(text, j + w.length)) return true;
    return false;
  });

/** `(\b(?:implements|includes)\s+)ID` */
const implemented = afterKeyword(["implements", "includes"], spacesThenId);

/** `(?=\s*(?:\.{3}\s*)?ID\s*[(),;=])` at `i` */
function nameFollows(text: string, i: number): boolean {
  let j = skipSpace(text, i);
  if (text.startsWith("...", j)) j = skipSpace(text, j + 3);
  const e = idAt(text, j);
  if (e < 0) return false;
  const c = at(text, skipSpace(text, e));
  return c === 0x28 || c === 0x29 || c === 0x2c || c === 0x3b || c === 0x3d;
}

const followedByName = (text: string) => (e: number) => nameFollows(text, e);

/**
 * `TYPE(?=\s*(?:\.{3}\s*)?ID\s*[(),;=])`: the lookahead makes TYPE back off (the `?`, the
 * generic part, its alternatives). The third alternative depends only on where the ID ends, so
 * it is decided once per run of `[\w-]`; the first two only start at `u` and `l`.
 */
const typeBeforeName: Matcher = (text, from) => {
  const accept = followedByName(text);
  let runEnd = -1;
  let byId = -1;
  return idRuns(
    text,
    from,
    () => false,
    (p, end) => {
      const c = text.charCodeAt(p);
      if ((c === 0x75 || c === 0x6c) && !isWord(at(text, p - 1))) {
        const e = keywordTypeEnd(text, p, accept);
        if (e >= 0) return e;
      }
      if (!notUnWord(text, p)) return -1;
      if (runEnd !== end) {
        runEnd = end;
        byId = idTypeEnd(text, end, accept);
      }
      return byId;
    },
  );
};

/** `\/\/.*|\/\*[\s\S]*?\*\/` (greedy) */
const comment: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "/", from); q >= 0; q = nextOccurrence(text, "/", q + 1)) {
    const c = at(text, q + 1);
    if (c === 0x2f) return { index: q, length: nextLineEnd(text, q + 2) - q };
    if (c !== 0x2a) continue;
    const close = nextBlockClose(text, q + 2);
    if (close >= 0) return { index: q, length: close + 2 - q };
    // no `*/` from here on: only a line comment can follow
    const line = nextOccurrence(text, "//", q + 1);
    return line < 0 ? null : { index: line, length: nextLineEnd(text, line + 2) - line };
  }
  return null;
};

/** `"[^"]*"` (greedy) */
const string: Matcher = (text, from) => {
  const q = nextOccurrence(text, '"', from);
  if (q < 0) return null;
  const close = nextOccurrence(text, '"', q + 1);
  return close < 0 ? null : { index: q, length: close + 1 - q };
};

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case (`i` without `u`). */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    const c = text.charCodeAt(i + k);
    if ((c >= 0x41 && c <= 0x5a ? c + 0x20 : c) !== word.charCodeAt(k)) return false;
  }
  return true;
}

function digitsEnd(text: string, i: number): number {
  while (isDigit(at(text, i))) i++;
  return i;
}

/** `e[+-]?\d+` (i flag) at `i`: the end, or -1. */
function exponent(text: string, i: number): number {
  if ((at(text, i) | 0x20) !== 0x65) return -1;
  let j = i + 1;
  const s = at(text, j);
  if (s === 0x2b || s === 0x2d) j++;
  const e = digitsEnd(text, j);
  return e > j ? e : -1;
}

/** `(?![\w-])` at `i` */
const free = (text: string, i: number) => !isIdChar(at(text, i));

/** `X(?:e[+-]?\d+)?(?![\w-])` with X ended at `i`: the end, or -1. */
function withExponent(text: string, i: number): number {
  const e = exponent(text, i);
  if (e >= 0 && free(text, e)) return e;
  return free(text, i) ? i : -1;
}

const isHex = (c: number) => isDigit(c) || ((c | 0x20) >= 0x61 && (c | 0x20) <= 0x66);

/** `-?(?:0x[0-9a-f]+|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|NaN|Infinity)(?![\w-])` (i flag) */
function numberEnd(text: string, q: number): number {
  const k = at(text, q) === 0x2d ? q + 1 : q;
  const c = at(text, k);
  if (isDigit(c)) {
    if (c === 0x30 && (at(text, k + 1) | 0x20) === 0x78) {
      let h = k + 2;
      while (isHex(at(text, h))) h++;
      if (h > k + 2 && free(text, h)) return h;
    }
    // \d+ can't give back (a digit would follow); the fraction can, all of it
    const d = digitsEnd(text, k);
    if (at(text, d) === 0x2e) {
      const e = withExponent(text, digitsEnd(text, d + 1));
      if (e >= 0) return e;
    }
    return withExponent(text, d);
  }
  if (c === 0x2e) return isDigit(at(text, k + 1)) ? withExponent(text, digitsEnd(text, k + 1)) : -1;
  if (startsWithI(text, "nan", k)) return free(text, k + 3) ? k + 3 : -1;
  if (startsWithI(text, "infinity", k)) return free(text, k + 8) ? k + 8 : -1;
  return -1;
}

/** `(^|[^\w-])` + the number */
const number: Matcher = (text, from) => {
  for (let q = from === 0 ? 0 : from + 1; q < text.length; q++) {
    const c = text.charCodeAt(q);
    // a number starts with one of `-0123456789.nNiI`
    if (!(isDigit(c) || c === 0x2d || c === 0x2e || (c | 0x20) === 0x6e || (c | 0x20) === 0x69))
      continue;
    if (q > 0 && isIdChar(text.charCodeAt(q - 1))) continue;
    const e = numberEnd(text, q);
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

/** `\.{3}|[=:?<>-]` */
const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x2e) {
      if (text.startsWith("...", i)) return { index: i, length: 3 };
    } else if (c === 0x3d || c === 0x3a || c === 0x3f || c === 0x3c || c === 0x3e || c === 0x2d)
      return { index: i, length: 1 };
  }
  return null;
};

/** The grammar without `class-name`: what a type is tokenized with (filled below). */
const typeInside: Grammar = {};

export const webIdl: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true },
  namespace: { match: namespace },
  "class-name": [
    { match: collection, inside: typeInside },
    { match: memberType, inside: typeInside },
    { match: callbackType, inside: typeInside },
    { match: typedefType, inside: typeInside },
    { match: definition_ },
    { match: inheritance },
    { match: implementer },
    { match: implemented },
    { match: typeBeforeName, inside: typeInside },
  ],
  builtin: {
    match: words([
      "ArrayBuffer",
      "BigInt64Array",
      "BigUint64Array",
      "ByteString",
      "DOMString",
      "DataView",
      "Float32Array",
      "Float64Array",
      "FrozenArray",
      "Int16Array",
      "Int32Array",
      "Int8Array",
      "ObservableArray",
      "Promise",
      "USVString",
      "Uint16Array",
      "Uint32Array",
      "Uint8Array",
      "Uint8ClampedArray",
    ]),
  },
  keyword: [
    {
      match: words(
        "async attribute callback const constructor deleter dictionary enum getter implements includes inherit interface mixin namespace null optional or partial readonly required setter static stringifier typedef unrestricted".split(
          " ",
        ),
      ),
    },
    {
      match: words(
        "any bigint boolean byte double float iterable long maplike object octet record sequence setlike short symbol undefined unsigned void".split(
          " ",
        ),
      ),
    },
  ],
  boolean: { match: words(["false", "true"]) },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("(){}[].,;") },
};

for (const [type, value] of Object.entries(webIdl))
  if (type !== "class-name") typeInside[type] = value;

export const definition: LanguageDefinition = { prism: "web-idl", grammar: webIdl };
