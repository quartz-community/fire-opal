// Fortran as Obsidian has it: prism-fortran.js. Token types in Obsidian's order. The `i` flag
// without `u` folds only ASCII letters onto each other.
import { at, isBoundary, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { located, memo, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** An ASCII letter in lower case. */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

/** `[A-F0-9]` (i flag) */
const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/** `[A-Z]` (i flag) */
const isLetter = (c: number) => lower(c) >= 0x61 && lower(c) <= 0x7a;

/** The end of `\w*` at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** The end of `\d*` at `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `(?:_\w+)?` at `i`: its end. */
function kindSuffix(text: string, i: number): number {
  return at(text, i) === 0x5f && isWord(at(text, i + 1)) ? wordEnd(text, i + 1) : i;
}

/** `(?:\r\n?|\n)` at `i`: its end, or -1. */
function newline(text: string, i: number): number {
  const c = at(text, i);
  if (c === 0x0d) return at(text, i + 1) === 0x0a ? i + 2 : i + 1;
  return c === 0x0a ? i + 1 : -1;
}

/** `[BOZ](['"])[A-F0-9]+\1` (i flag) at `s`: the end, or -1. */
function quotedNumberEnd(text: string, s: number): number {
  const c = lower(text.charCodeAt(s));
  if (c !== 0x62 && c !== 0x6f && c !== 0x7a) return -1;
  const q = at(text, s + 1);
  if (q !== 0x27 && q !== 0x22) return -1;
  let k = s + 2;
  while (k < text.length && isHex(text.charCodeAt(k))) k++;
  return k > s + 2 && at(text, k) === q ? k + 1 : -1;
}

/** The first quoted number in `text` at `from` or later: its start, or -1 (a plain scan). */
function nextQuotedNumber(text: string, from: number): number {
  for (let s = from; s + 3 < text.length; s++) if (quotedNumberEnd(text, s) >= 0) return s;
  return -1;
}

/**
 * `[BOZ](['"])[A-F0-9]+\1` (i flag). Whether a quoted number starts at a position doesn't depend
 * on where the search started, so a long text's quoted numbers are listed once, on the text this
 * fragment is part of (`located`), and looked up: a rematch cascade (`!z'1&\n&\n` repeated)
 * searches from each line to the end of the text in a new fragment each time. A match must end
 * inside the fragment.
 */
const quotedNumber: Matcher = (text, from) => {
  const [root, offset] = located(text);
  const limit = offset + text.length;
  // the list: entry i is the i-th start, entry -1 the count
  const starts = memo(root, "fortran-quoted-numbers")();
  if (!starts) {
    const s = nextQuotedNumber(text, from);
    return s < 0 ? null : { index: s, length: quotedNumberEnd(text, s) - s };
  }
  if (!starts.has(-1)) {
    let n = 0;
    for (let s = nextQuotedNumber(root, 0); s >= 0; s = nextQuotedNumber(root, s + 1))
      starts.set(n++, s);
    starts.set(-1, n);
  }
  const n = starts.get(-1)!;
  // the first start at `from` or later
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (starts.get(mid)! < from + offset) lo = mid + 1;
    else hi = mid;
  }
  for (let i = lo; i < n; i++) {
    const s = starts.get(i)!;
    if (s + 3 >= limit) return null;
    const end = quotedNumberEnd(root, s);
    if (end <= limit) return { index: s - offset, length: end - s };
  }
  return null;
};

/**
 * The body of a string after its opening quote `q` at `k`, and its close:
 * `(?:QQ|&(?:\r\n?|\n)(?:[ \t]*!.*(?:\r\n?|\n)|(?![ \t]*!))|(?!Q).)*(?:Q|&)`. The loop runs
 * along one path (its alternatives exclude each other, or the other one dies at once); where it
 * gets stuck short of a lone quote, the regex backs off to the last doubled quote or `&` on the
 * way and closes on it (`Q` or `&`). The end, or -1.
 */
function stringEnd(text: string, k0: number, q: number): number {
  // The scan runs on the text this fragment is part of (`located`), stopping at the fragment's
  // end as if the text ended there, and long scans (from the 65th step on) are remembered there,
  // so that they outlive the fragment: a rematch cascade (`'&\n!"&\n` repeated) scans from each
  // line to the end of the text in a new fragment each time. For every 16th position on the way
  // (a later scan that joins the path follows it, so it meets one within 16 steps; recording
  // every position made a long scan cost a map entry per character) it keeps the outcome (a lone quote's end, or, without one, the last place to close on, stored as
  // -(position + 2): one before the position it is read at isn't on that reader's way, and it
  // keeps its own) and how far the scan read: a reader whose fragment holds every character the
  // scan read gets the same outcome, and a scan that read up to its fragment's end (seeing no
  // character there) holds only for a fragment with the same end.
  const [root, offset] = located(text);
  const limit = offset + text.length;
  // the furthest character read, + 1; or -(limit + 1) once a read reached `limit`
  let reach = 0;
  const ch = (i: number): number => {
    if (i >= limit) {
      reach = -(limit + 1);
      return -1;
    }
    if (reach >= 0 && i >= reach) reach = i + 1;
    return root.charCodeAt(i);
  };
  /** `(?:\r\n?|\n)` at `i`: its end, or -1. */
  const newlineAt = (i: number): number => {
    const c = ch(i);
    if (c === 0x0d) return ch(i + 1) === 0x0a ? i + 2 : i + 1;
    return c === 0x0a ? i + 1 : -1;
  };
  const quote = q === 0x27 ? "fortran-string-'" : 'fortran-string-"';
  const outcomes = memo(root, quote);
  const reaches = memo(root, `${quote}-reach`);
  let m: Map<number, number> | undefined;
  let r: Map<number, number> | undefined;
  let path: number[] | undefined;
  let steps = 0;
  let close = -1;
  let fallback = -1;
  let k = k0 + offset;
  for (;;) {
    if (++steps > 64) {
      if (steps === 65) {
        m = outcomes();
        r = reaches();
      }
      if (m && r) {
        const v = m.get(k);
        if (v !== undefined) {
          const w = r.get(k)!;
          if (w >= 0 ? w <= limit : w === -(limit + 1)) {
            if (w < 0) reach = w;
            else if (reach >= 0 && w > reach) reach = w;
            if (v >= 0) close = v;
            else if (-v - 2 >= k) fallback = -v - 2;
            break;
          }
        }
        if ((steps & 15) === 0) (path ??= []).push(k);
      }
    }
    const c = ch(k);
    if (c < 0) break;
    if (c === q) {
      // a character after the quote that isn't another quote closes it as no character would,
      // so it doesn't count as read: a reader whose fragment ends after the quote gets it too
      // (a rematch's fragment ends at the swallowed string's end)
      if (k + 1 >= limit) reach = -(limit + 1);
      else if (root.charCodeAt(k + 1) === q) {
        ch(k + 1);
        fallback = k;
        k += 2;
        continue;
      }
      close = k + 1;
      break;
    }
    if (c === 0x26) {
      fallback = k;
      const n = newlineAt(k + 1);
      if (n < 0) {
        k++;
        continue;
      }
      let j = n;
      let s = ch(j);
      while (s === 0x20 || s === 0x09) s = ch(++j);
      if (s !== 0x21) {
        // `(?![ \t]*!)`
        k = n;
        continue;
      }
      // `[ \t]*!.*(?:\r\n?|\n)`
      const n2 = newlineAt(Math.min(nextLineEnd(root, j), limit));
      if (n2 < 0) break;
      k = n2;
      continue;
    }
    if (isLineTerminator(c)) break;
    k++;
  }
  if (m && r && path) {
    const v = close >= 0 ? close : -(fallback + 2);
    for (const p of path) {
      m.set(p, v);
      r.set(p, reach);
    }
  }
  const end = close >= 0 ? close : fallback >= 0 ? fallback + 1 : -1;
  return end < 0 ? -1 : end - offset;
}

/** `(?:\b\w+_)?(['"])` + the body: leftmost, by the quotes. */
const string: Matcher = (text, from) => {
  for (let q = from; q < text.length; q++) {
    const c = text.charCodeAt(q);
    if (c !== 0x27 && c !== 0x22) continue;
    const end = stringEnd(text, q + 1, c);
    if (end < 0) continue;
    // `\b\w+_` before the quote: a whole word (it starts at a \b) ending in `_`, two characters
    // or more, that starts at `from` or later
    let s = q;
    if (at(text, q - 1) === 0x5f) {
      let w = q - 1;
      while (w > from && isWord(text.charCodeAt(w - 1))) w--;
      if (q - w >= 2 && !isWord(at(text, w - 1))) s = w;
    }
    return { index: s, length: end - s };
  }
  return null;
};

/** Inside a string: `(&(?:\r\n?|\n)\s*)!.*` */
const stringComment: Matcher = (text, from) => {
  for (let a = text.indexOf("&", from); a >= 0; a = text.indexOf("&", a + 1)) {
    const n = newline(text, a + 1);
    if (n < 0) continue;
    let j = n;
    while (j < text.length && isSpace(text.charCodeAt(j))) j++;
    if (at(text, j) === 0x21) return { index: j, length: nextLineEnd(text, j) - j };
  }
  return null;
};

/** `!.*` (greedy) */
const comment: Matcher = (text, from) => {
  const s = nextOccurrence(text, "!", from);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 1) - s };
};

/** `\.(?:FALSE|TRUE)\.(?:_\w+)?` (i flag) */
const boolean: Matcher = (text, from) => {
  for (let s = text.indexOf(".", from); s >= 0; s = text.indexOf(".", s + 1)) {
    for (const w of ["false", "true"]) {
      if (startsWithI(text, w, s + 1) && at(text, s + 1 + w.length) === 0x2e) {
        const end = kindSuffix(text, s + 2 + w.length);
        return { index: s, length: end - s };
      }
    }
  }
  return null;
};

/** `(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:[ED][+-]?\d+)?(?:_\w+)?` (i flag) */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    let e: number;
    if (isDigit(c)) {
      if (isWord(at(text, s - 1))) {
        // inside a word: past it
        s = wordEnd(text, s) - 1;
        continue;
      }
      e = digitsEnd(text, s + 1);
      if (at(text, e) === 0x2e) e = digitsEnd(text, e + 1);
    } else if (c === 0x2e && !isWord(at(text, s - 1)) && isDigit(at(text, s + 1))) {
      e = digitsEnd(text, s + 2);
    } else continue;
    const x = lower(at(text, e));
    if (x === 0x65 || x === 0x64) {
      let d = e + 1;
      const sign = at(text, d);
      if (sign === 0x2b || sign === 0x2d) d++;
      if (isDigit(at(text, d))) e = digitsEnd(text, d + 1);
    }
    return { index: s, length: kindSuffix(text, e) - s };
  }
  return null;
};

/**
 * `\b(?:ALTERNATIVES)\b` (i flag): `variants` lists every concrete text the alternatives can
 * match, in the order the regex tries them (alternatives in order; within one, an optional part
 * taken first). `accept(text, end, variant)` is a lookahead after a variant.
 */
function keywords(
  variants: readonly string[],
  accept?: (text: string, end: number, variant: string) => boolean,
): Matcher {
  const byFirst: Array<string[] | undefined> = [];
  for (const v of variants) (byFirst[v.charCodeAt(0)] ??= []).push(v);
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      const c = text.charCodeAt(i);
      if (!isWord(c)) continue;
      const candidates = byFirst[lower(c)];
      if (candidates && !isWord(at(text, i - 1))) {
        for (const v of candidates) {
          if (
            startsWithI(text, v, i) &&
            isBoundary(text, i + v.length) &&
            (!accept || accept(text, i + v.length, v))
          )
            return { index: i, length: v.length };
        }
      }
      // past the word: no other start in it is a \b
      i = wordEnd(text, i + 1) - 1;
    }
    return null;
  };
}

/** ` ?`: with the space first, then without. */
const spaced = (a: string, b: string) => [`${a} ${b}`, `${a}${b}`];

const TYPES = [
  "character",
  "complex",
  ...spaced("double", "precision"),
  "integer",
  "logical",
  "real",
];

const BLOCKS = [
  ...spaced("block", "data"),
  "do",
  "file",
  "forall",
  "function",
  "if",
  "interface",
  "module",
  "program",
  "select",
  "subroutine",
  "type",
  "where",
];

/** `(?:END ?)?(?:BLOCKS)`: `END ` first, then `END`, then none. */
const END_BLOCKS = [...BLOCKS.map((b) => `end ${b}`), ...BLOCKS.map((b) => `end${b}`), ...BLOCKS];

/** `MODULE(?! PROCEDURE)` */
const notProcedure = (text: string, end: number, variant: string) =>
  !variant.endsWith("module") || !startsWithI(text, " procedure", end);

const STATEMENTS = [
  "allocatable",
  "allocate",
  "backspace",
  "call",
  "case",
  "close",
  "common",
  "contains",
  "continue",
  "cycle",
  "data",
  "deallocate",
  "dimension",
  "do",
  "end",
  "equivalence",
  "exit",
  "external",
  "format",
  ...spaced("go", "to"),
  "implicit none",
  "implicit",
  "inquire",
  "intent",
  "intrinsic",
  "module procedure",
  "namelist",
  "nullify",
  "open",
  "optional",
  "parameter",
  "pointer",
  "print",
  "private",
  "public",
  "read",
  "return",
  "rewind",
  "save",
  "select",
  "stop",
  "target",
  "while",
  "write",
];

const OTHERS = [
  "assignment",
  "default",
  "elemental",
  "else",
  "elseif",
  "elsewhere",
  "entry",
  "in",
  "include",
  "inout",
  "kind",
  "null",
  "only",
  "operator",
  "out",
  "pure",
  "recursive",
  "result",
  "sequence",
  "stat",
  "then",
  "use",
];

/** `\*\*|\/\/|=>|[=\/]=|[<>]=?|::|[+\-*=%]|\.[A-Z]+\.` (i flag) at `s`: the length, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  switch (c) {
    case 0x2a: // *
      return n === 0x2a ? 2 : 1;
    case 0x2f: // /
      return n === 0x2f || n === 0x3d ? 2 : 0;
    case 0x3d: // =
      return n === 0x3e || n === 0x3d ? 2 : 1;
    case 0x3c: // <
    case 0x3e: // >
      return n === 0x3d ? 2 : 1;
    case 0x3a: // :
      return n === 0x3a ? 2 : 0;
    case 0x2b: // +
    case 0x2d: // -
    case 0x25: // %
      return 1;
    case 0x2e: {
      // .
      let k = s + 1;
      while (k < text.length && isLetter(text.charCodeAt(k))) k++;
      return k > s + 1 && at(text, k) === 0x2e ? k + 1 - s : 0;
    }
  }
  return 0;
}

const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const length = operatorLength(text, s);
    if (length) return { index: s, length };
  }
  return null;
};

/** `(^|(?!\().)\/(?!\))` */
const slash: Matcher = (text, from) => {
  // the lookbehind character is at `from` or later: a `/` at `from + 1` or later, or at 0
  for (let p = text.indexOf("/", from); p >= 0; p = text.indexOf("/", p + 1)) {
    if (at(text, p + 1) === 0x29) continue;
    if (p === 0) return { index: 0, length: 1 };
    if (p - 1 < from) continue;
    const b = text.charCodeAt(p - 1);
    if (b !== 0x28 && !isLineTerminator(b)) return { index: p, length: 1 };
  }
  return null;
};

/** `\(\/|\/\)|[(),;:&]` */
const punctuation: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    const n = at(text, s + 1);
    if (c === 0x28) return { index: s, length: n === 0x2f ? 2 : 1 };
    if (c === 0x2f) {
      if (n === 0x29) return { index: s, length: 2 };
      continue;
    }
    if (c === 0x29 || c === 0x2c || c === 0x3b || c === 0x3a || c === 0x26)
      return { index: s, length: 1 };
  }
  return null;
};

export const fortran: Grammar = {
  "quoted-number": { match: quotedNumber, alias: "number" },
  string: { match: string, inside: { comment: { match: stringComment } } },
  comment: { match: comment, greedy: true },
  boolean: { match: boolean },
  number: { match: number },
  keyword: [
    { match: keywords(TYPES) },
    { match: keywords(END_BLOCKS, notProcedure) },
    { match: keywords(STATEMENTS) },
    { match: keywords(OTHERS) },
  ],
  operator: [{ match: operator }, { match: slash }],
  punctuation: { match: punctuation },
};

export const definition: LanguageDefinition = { prism: "fortran", grammar: fortran };
