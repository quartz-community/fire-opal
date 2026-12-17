// Textile as Obsidian has it: prism-textile.js, which extends markup (a deep copy, with `style`
// and `script` already in it, and its own `tag` pattern: alphanumeric tag names only) and adds
// `phrase` at the end. Everything inside `phrase` isn't greedy. Modifiers' `{…}` hold CSS (`rest`:
// Prism.languages.css as Obsidian has it). Token types in Obsidian's order.
//
// The building blocks of prism-textile.js's patterns, as `withModifier` expands them:
//   MOD  `\([^|()\n]+\)|\[[^\]\n]+\]|\{[^}\n]+\}`
//   PAR  `\)|\((?![^|()\n]+\))`
// At a `(` exactly one of MOD and PAR matches, so a run of `(?:MOD|PAR|…)` units has one way to
// match: backtracking only gives whole units back (see `units`).
import { isDigit, isLineStart, isLineTerminator, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import { css } from "./css";
import type { LanguageDefinition } from "./definition";
import { doctypeInside, markup } from "./markup";

const CR = 0x0d;
const LF = 0x0a;

function is(text: string, i: number, c: string): boolean {
  return i < text.length && text.charCodeAt(i) === c.charCodeAt(0);
}

/** `[a-zA-Z\d]` */
function isAlnum(c: number): boolean {
  return (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
}

const alnumAt = (text: string, i: number) => i < text.length && isAlnum(text.charCodeAt(i));

/** The first of `needles` (single characters) at `from` or later, or -1. */
function firstOf(text: string, from: number, needles: string): number {
  let best = -1;
  for (const n of needles) {
    const i = nextOccurrence(text, n, from);
    if (i >= 0 && (best < 0 || i < best)) best = i;
  }
  return best;
}

// ------------------------------------------------------------------------------------- modifiers

/** MOD at `i`: its end, or -1. */
function modEnd(text: string, i: number): number {
  const c = text[i];
  let close: number;
  let closer: string;
  if (c === "(") {
    close = firstOf(text, i + 1, "|()\n");
    closer = ")";
  } else if (c === "[") {
    close = firstOf(text, i + 1, "]\n");
    closer = "]";
  } else if (c === "{") {
    close = firstOf(text, i + 1, "}\n");
    closer = "}";
  } else return -1;
  return close > i + 1 && text[close] === closer ? close + 1 : -1;
}

/** `MOD|PAR|[<>=]` at `i`: its end, or -1. */
function blockUnit(text: string, i: number): number {
  const c = text[i];
  if (c === "(") {
    const e = modEnd(text, i);
    return e >= 0 ? e : i + 1;
  }
  if (c === ")" || c === "<" || c === ">" || c === "=") return i + 1;
  return modEnd(text, i);
}

/** `MOD|PAR|[<>=^~]` at `i` (a table row's modifier). */
function rowUnit(text: string, i: number): number {
  const c = text[i];
  if (c === "^" || c === "~") return i + 1;
  return blockUnit(text, i);
}

/** `MOD|PAR|[<>=^~_]|[\\/]\d+` at `i` (a table cell's modifier). */
function cellUnit(text: string, i: number): number {
  const c = text[i];
  if (c === "_") return i + 1;
  if (c === "\\" || c === "/") {
    let e = i + 1;
    while (e < text.length && isDigit(text.charCodeAt(e))) e++;
    return e > i + 1 ? e : -1;
  }
  return rowUnit(text, i);
}

/** The end of a run of units from `i` (`(?:UNIT)*`). */
function unitsEnd(text: string, i: number, unit: (text: string, i: number) => number): number {
  for (let e = unit(text, i); e >= 0; e = unit(text, i)) i = e;
  return i;
}

/** Where each unit of the run from `i` ends, `i` first: the places the run can give back to. */
function units(text: string, i: number, unit: (text: string, i: number) => number): number[] {
  const at = [i];
  for (let e = unit(text, i); e >= 0; e = unit(text, i)) at.push((i = e));
  return at;
}

/** Modifier tokens: CSS in `{…}`, classes and ids in `(…)`, languages in `[…]`. */
const modifierTokens: Grammar = {
  // `\{[^{}]+\}`
  css: {
    match: (text, from) => {
      for (let s = text.indexOf("{", from); s >= 0;) {
        let k = s + 1;
        while (k < text.length && text[k] !== "{" && text[k] !== "}") k++;
        if (k > s + 1 && is(text, k, "}")) return { index: s, length: k + 1 - s };
        s = text.indexOf("{", k);
      }
      return null;
    },
    inside: { rest: css },
  },
  // `(\()[^()]+(?=\))`
  "class-id": { match: enclosed("(", ")", "()"), alias: "attr-value" },
  // `(\[)[^\[\]]+(?=\])`
  lang: { match: enclosed("[", "]", "[]"), alias: "attr-value" },
  // `[\\\/]\d+|\S`
  punctuation: {
    match: (text, from) => {
      for (let s = from; s < text.length; s++) {
        const c = text.charCodeAt(s);
        if (isSpace(c)) continue;
        let e = s + 1;
        if (c === 0x5c || c === 0x2f) while (e < text.length && isDigit(text.charCodeAt(e))) e++;
        return { index: s, length: e - s };
      }
      return null;
    },
  },
};

/** `(OPEN)[^STOP]+(?=CLOSE)`: the text between an opener and its closer. */
function enclosed(open: string, close: string, stop: string): Matcher {
  return (text, from) => {
    for (let s = text.indexOf(open, from); s >= 0;) {
      let k = s + 1;
      while (k < text.length && !stop.includes(text[k]!)) k++;
      if (k > s + 1 && is(text, k, close)) return { index: s + 1, length: k - s - 1 };
      s = text.indexOf(open, k);
    }
    return null;
  };
}

/** `[set]` */
function charIn(set: string): Matcher {
  return (text, from) => {
    for (let s = from; s < text.length; s++)
      if (set.includes(text[s]!)) return { index: s, length: 1 };
    return null;
  };
}

/** `[set]+` */
function runOf(set: string): Matcher {
  return (text, from) => {
    for (let s = from; s < text.length; s++) {
      if (!set.includes(text[s]!)) continue;
      let e = s + 1;
      while (e < text.length && set.includes(text[e]!)) e++;
      return { index: s, length: e - s };
    }
    return null;
  };
}

// ------------------------------------------------------------------------------------- phrase

/** `\r?\n\r?\n|\r\r` at `k` */
function blankLineAt(text: string, k: number): boolean {
  const c = text.charCodeAt(k);
  if (c === CR && text.charCodeAt(k + 1) === CR) return true;
  let j = c === LF ? k + 1 : c === CR && text.charCodeAt(k + 1) === LF ? k + 2 : -1;
  if (j < 0) return false;
  const d = text.charCodeAt(j);
  return d === LF || (d === CR && text.charCodeAt(j + 1) === LF);
}

/** `(^|\r|\n)\S[\s\S]*?(?=$|\r?\n\r?\n|\r\r)` */
const phrase: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    let p = -1;
    if (i === 0 && !isSpace(text.charCodeAt(0))) p = 0;
    else {
      const c = text.charCodeAt(i);
      if ((c === CR || c === LF) && i + 1 < n && !isSpace(text.charCodeAt(i + 1))) p = i + 1;
    }
    if (p < 0) continue;
    let k = p + 1;
    while (k < n) {
      const c = text.charCodeAt(k);
      if ((c === CR || c === LF) && blankLineAt(text, k)) break;
      k++;
    }
    return { index: p, length: k - p };
  }
  return null;
};

// ---------------------------------------------------------------------------------- block-tag

const isLower = (c: number) => c >= 0x61 && c <= 0x7a;

/** `^[a-z]\w*`: its end, or -1. */
function blockNameEnd(text: string): number {
  if (!isLower(text.charCodeAt(0))) return -1;
  let e = 1;
  while (e < text.length && isWord(text.charCodeAt(e))) e++;
  return e;
}

/** `^[a-z]\w*(?:MOD|PAR|[<>=])*\.` */
const blockTag: Matcher = (text, from) => {
  if (from !== 0) return null;
  const e = blockNameEnd(text);
  if (e < 0) return null;
  const u = unitsEnd(text, e, blockUnit);
  return is(text, u, ".") ? { index: 0, length: u + 1 } : null;
};

const blockTagInside: Grammar = {
  // `(^[a-z]\w*)(?:MOD|PAR|[<>=])+(?=\.)`
  modifier: {
    match: (text, from) => {
      if (from !== 0) return null;
      const e = blockNameEnd(text);
      if (e < 0) return null;
      const u = unitsEnd(text, e, blockUnit);
      return u > e && is(text, u, ".") ? { index: e, length: u - e } : null;
    },
    inside: modifierTokens,
  },
  // `^[a-z]\w*`
  tag: {
    match: (text, from) => {
      const e = from === 0 ? blockNameEnd(text) : -1;
      return e < 0 ? null : { index: 0, length: e };
    },
  },
  // `\.$`
  punctuation: {
    match: (text, from) => {
      const s = text.length - 1;
      return s >= from && is(text, s, ".") ? { index: s, length: 1 } : null;
    },
  },
};

// --------------------------------------------------------------------------------------- list

/** Each line start (`^` with `m`) at `from` or later, until `at` gives a result. */
function atLineStarts<T>(text: string, from: number, at: (p: number) => T | null): T | null {
  let p = from;
  if (!isLineStart(text, p)) {
    p = nextLineEnd(text, p) + 1;
  }
  while (p <= text.length) {
    const r = at(p);
    if (r) return r;
    if (p >= text.length) break;
    p = nextLineEnd(text, p) + 1;
  }
  return null;
}

/** `^[*#]+`: its end, or -1. */
function bulletsEnd(text: string, p: number): number {
  let k = p;
  while (k < text.length && (text[k] === "*" || text[k] === "#")) k++;
  return k > p ? k : -1;
}

/** `^[*#]+MOD*\s+\S.*` (m flag) */
const list: Matcher = (text, from) =>
  atLineStarts(text, from, (p) => {
    const k = bulletsEnd(text, p);
    if (k < 0) return null;
    const m = unitsEnd(text, k, modEnd);
    const s = skipSpace(text, m);
    if (s === m || s >= text.length) return null;
    return { index: p, length: nextLineEnd(text, s + 1) - p };
  });

const listInside: Grammar = {
  // `(^[*#]+)MOD+`
  modifier: {
    match: (text, from) => {
      const k = from === 0 ? bulletsEnd(text, 0) : -1;
      if (k < 0) return null;
      const u = unitsEnd(text, k, modEnd);
      return u > k ? { index: k, length: u - k } : null;
    },
    inside: modifierTokens,
  },
  // `^[*#]+`
  punctuation: {
    match: (text, from) => {
      const k = from === 0 ? bulletsEnd(text, 0) : -1;
      return k < 0 ? null : { index: 0, length: k };
    },
  },
};

// -------------------------------------------------------------------------------------- inline

/**
 * `MOD*.+?(?=CLOSE)` after an opener, the lazy part on one line: `mods` are where the modifiers
 * end (`mods[0]` the opener's end, given back last). `find(x)` is the first close at `x` or later
 * (-1 if a line terminator or the end comes first), `valid(e)` whether one is at `e`. The places
 * the content starts from overlap, so each one only scans up to where the next one started.
 */
function lazyClose(
  text: string,
  mods: number[],
  find: (x: number) => number,
  valid: (e: number) => boolean,
): [start: number, close: number] | null {
  let r = -1;
  for (let m = mods.length - 1; m >= 0; m--) {
    const c = mods[m]!;
    if (m === mods.length - 1) r = find(c + 1);
    else {
      const stop = mods[m + 1]! + 1;
      for (let e = c + 1; e < stop; e++) {
        if (e >= text.length || isLineTerminator(text.charCodeAt(e))) {
          r = -1;
          break;
        }
        if (valid(e)) {
          r = e;
          break;
        }
      }
    }
    if (r >= 0 && c < text.length && !isLineTerminator(text.charCodeAt(c))) return [c, r];
  }
  return null;
}

/** The first `close` at `x` or later on the line, by a plain scan (-1: none). */
function plainFind(text: string, close: string, x: number): number {
  for (let e = x; e < text.length; e++) {
    if (isLineTerminator(text.charCodeAt(e))) return -1;
    if (text.startsWith(close, e)) return e;
  }
  return -1;
}

/** `d(?![a-zA-Z\d])` at `e` */
const inlineCloseAt = (text: string, d: string, e: number) =>
  text.startsWith(d, e) && !alnumAt(text, e + d.length);

/**
 * The first inline close `d(?![a-zA-Z\d])` at `x` or later before a line terminator (-1: none).
 * Memoized on the text the fragment is part of: a fragment ends after every inline match, and an
 * opener without a close scans to the line's end.
 */
function inlineFind(text: string, d: string, x: number): number {
  const n = text.length;
  if (x >= n) return -1;
  const [root, offset] = located(text);
  const y =
    memoized(memo(root, `textile-inline-${d}`), x + offset, (k) =>
      k >= root.length || isLineTerminator(root.charCodeAt(k)) || inlineCloseAt(root, d, k)
        ? { done: k }
        : k + 1,
    ) - offset;
  if (y < n) {
    if (isLineTerminator(text.charCodeAt(y))) return -1;
    if (y + d.length <= n) return y;
  }
  // the fragment's end, where the lookahead sees the end of the text
  const e = n - d.length;
  return e >= x && text.startsWith(d, e) ? e : -1;
}

const SINGLE = "*_%@+-^~";

/** Group 2 of `inline`'s regex at `p`: the delimiters it tries, in order. */
function delimiters(text: string, p: number): string[] {
  const out: string[] = [];
  if (text.startsWith("**", p)) out.push("**");
  if (text.startsWith("__", p)) out.push("__");
  if (text.startsWith("??", p)) out.push("??");
  if (p < text.length && SINGLE.includes(text[p]!)) out.push(text[p]!);
  return out;
}

/** `(\*\*|__|\?\?|[*_%@+\-^~])MOD*.+?\2(?![a-zA-Z\d])` at `p`: the end, or -1. */
function inlineEnd(text: string, p: number): number {
  for (const d of delimiters(text, p)) {
    const found = lazyClose(
      text,
      units(text, p + d.length, modEnd),
      (x) => inlineFind(text, d, x),
      (e) => inlineCloseAt(text, d, e),
    );
    if (found) return found[1] + d.length;
  }
  return -1;
}

const isDelimiter = (c: number) =>
  c === 0x2a ||
  c === 0x5f ||
  c === 0x3f ||
  c === 0x25 ||
  c === 0x40 ||
  c === 0x2b ||
  c === 0x2d ||
  c === 0x5e ||
  c === 0x7e;

/** `(^|[^a-zA-Z\d])(\*\*|__|\?\?|[*_%@+\-^~])MOD*.+?\2(?![a-zA-Z\d])` */
const inline: Matcher = (text, from) => {
  for (let q = from === 0 ? 0 : from + 1; q < text.length; q++) {
    if (!isDelimiter(text.charCodeAt(q))) continue;
    if (q > 0 && isAlnum(text.charCodeAt(q - 1))) continue;
    const e = inlineEnd(text, q);
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

/** `(^PREFIX MOD*).+?(?=CLOSE)` for each opener in `openers` (in order; the close is the opener). */
function inlineContent(openers: string[]): Matcher {
  return (text, from) => {
    if (from !== 0) return null;
    for (const d of openers) {
      if (!text.startsWith(d, 0)) continue;
      const found = lazyClose(
        text,
        units(text, d.length, modEnd),
        (x) => plainFind(text, d, x),
        (e) => text.startsWith(d, e),
      );
      if (found) return { index: found[0], length: found[1] - found[0] };
    }
    return null;
  };
}

/** `(^\*\*|__|\?\?|[*_%@+\-^~])MOD+` */
const inlineModifier: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const alternatives: number[] = [];
    if (s === 0 && text.startsWith("**", 0)) alternatives.push(2);
    if (text.startsWith("__", s) || text.startsWith("??", s)) alternatives.push(2);
    if (SINGLE.includes(text[s]!)) alternatives.push(1);
    for (const n of alternatives) {
      const u = unitsEnd(text, s + n, modEnd);
      if (u > s + n) return { index: s + n, length: u - s - n };
    }
  }
  return null;
};

// ---------------------------------------------------------------------------------- link-ref

/** `^\[[^\]]+\]\S+$` (m flag) */
const linkRef: Matcher = (text, from) =>
  atLineStarts(text, from, (p) => {
    if (!is(text, p, "[")) return null;
    const q = nextOccurrence(text, "]", p + 1);
    if (q <= p + 1) return null;
    let e = q + 1;
    while (e < text.length && !isSpace(text.charCodeAt(e))) e++;
    if (e === q + 1 || (e < text.length && !isLineTerminator(text.charCodeAt(e)))) return null;
    return { index: p, length: e - p };
  });

const linkRefInside: Grammar = {
  // `(^\[)[^\]]+(?=\])`
  string: {
    match: (text, from) => {
      if (from !== 0 || !is(text, 0, "[")) return null;
      const q = text.indexOf("]", 1);
      return q > 1 ? { index: 1, length: q - 1 } : null;
    },
  },
  // `(^\])\S+$`
  url: {
    match: (text, from) => {
      if (from !== 0 || !is(text, 0, "]") || text.length < 2) return null;
      for (let e = 1; e < text.length; e++) if (isSpace(text.charCodeAt(e))) return null;
      return { index: 1, length: text.length - 1 };
    },
  },
  // `[\[\]]`
  punctuation: { match: charIn("[]") },
};

// --------------------------------------------------------------------------------- link, image

/** `.+?(?=[^\w/]?(?:\s|$))` after its first character: the end, from `x`. */
function urlTailEnd(text: string, x: number): number {
  const n = text.length;
  for (let e = x; ; e++) {
    if (e >= n) return n;
    const c = text.charCodeAt(e);
    if (isSpace(c)) return e;
    if (!isWord(c) && c !== 0x2f && (e + 1 === n || isSpace(text.charCodeAt(e + 1)))) return e;
  }
}

/** `"MOD*[^"]+":.+?(?=[^\w/]?(?:\s|$))` */
const link: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, '"', from); s >= 0; s = nextOccurrence(text, '"', s + 1)) {
    const mods = units(text, s + 1, modEnd);
    for (let m = mods.length - 1; m >= 0; m--) {
      const c = mods[m]!;
      const q = nextOccurrence(text, '"', c);
      if (q <= c || !is(text, q + 1, ":")) continue;
      const t = q + 2;
      if (t >= text.length || isLineTerminator(text.charCodeAt(t))) continue;
      return { index: s, length: urlTailEnd(text, t + 1) - s };
    }
  }
  return null;
};

/** `(:).+` */
const afterColon: Matcher = (text, from) => {
  for (let s = text.indexOf(":", from); s >= 0; s = text.indexOf(":", s + 1)) {
    if (s + 1 >= text.length || isLineTerminator(text.charCodeAt(s + 1))) continue;
    let e = s + 2;
    while (e < text.length && !isLineTerminator(text.charCodeAt(e))) e++;
    return { index: s + 1, length: e - s - 1 };
  }
  return null;
};

const linkInside: Grammar = {
  // `(^"MOD*)[^"]+(?=")`
  text: {
    match: (text, from) => {
      if (from !== 0 || !is(text, 0, '"')) return null;
      const mods = units(text, 1, modEnd);
      for (let m = mods.length - 1; m >= 0; m--) {
        const c = mods[m]!;
        const q = text.indexOf('"', c);
        if (q > c) return { index: c, length: q - c };
      }
      return null;
    },
  },
  // `(^")MOD+`
  modifier: {
    match: (text, from) => {
      if (from !== 0 || !is(text, 0, '"')) return null;
      const u = unitsEnd(text, 1, modEnd);
      return u > 1 ? { index: 1, length: u - 1 } : null;
    },
    inside: modifierTokens,
  },
  url: { match: afterColon },
  // `[":]`
  punctuation: { match: charIn('":') },
};

/** `[^!\s()]` */
const isSourceChar = (c: number) => c !== 0x21 && c !== 0x28 && c !== 0x29 && !isSpace(c);

/**
 * `(?:MOD|PAR|[<>=])*(?![<>=])[^!\s()]+(?:\([^)]+\))?!` after an image's `!` (at `s`): where the
 * source starts and where its closing `!` is. Units are given back from the last: a `[…]` or
 * `{…}` given back can be the start of the source.
 */
function imageSource(text: string, s: number): [start: number, bang: number] | null {
  const at = units(text, s + 1, blockUnit);
  let run = -1;
  for (let k = at.length - 1; k >= 0; k--) {
    const p = at[k]!;
    // the end of `[^!\s()]+` from p: the first character it doesn't take
    if (k === at.length - 1) {
      run = p;
      while (run < text.length && isSourceChar(text.charCodeAt(run))) run++;
    } else {
      const stop = at[k + 1]!;
      for (let e = p; e < stop; e++) {
        if (!isSourceChar(text.charCodeAt(e))) {
          run = e;
          break;
        }
      }
    }
    if (p >= text.length || run === p) continue;
    const c = text[p];
    if (c === "<" || c === ">" || c === "=") continue;
    if (is(text, run, "(")) {
      const close = nextOccurrence(text, ")", run + 1);
      if (close > run + 1 && is(text, close + 1, "!")) return [p, close + 1];
    } else if (is(text, run, "!")) return [p, run];
  }
  return null;
}

/** `!(?:MOD|PAR|[<>=])*(?![<>=])[^!\s()]+(?:\([^)]+\))?!(?::.+?(?=[^\w/]?(?:\s|$)))?` */
const image: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "!", from); s >= 0; s = nextOccurrence(text, "!", s + 1)) {
    const found = imageSource(text, s);
    if (!found) continue;
    let end = found[1] + 1;
    if (is(text, end, ":") && end + 1 < text.length && !isLineTerminator(text.charCodeAt(end + 1)))
      end = urlTailEnd(text, end + 2);
    return { index: s, length: end - s };
  }
  return null;
};

const imageInside: Grammar = {
  // `(^!(?:MOD|PAR|[<>=])*)(?![<>=])[^!\s()]+(?:\([^)]+\))?(?=!)`
  source: {
    match: (text, from) => {
      if (from !== 0 || !is(text, 0, "!")) return null;
      const found = imageSource(text, 0);
      return found ? { index: found[0], length: found[1] - found[0] } : null;
    },
    alias: "url",
  },
  // `(^!)(?:MOD|PAR|[<>=])+`
  modifier: {
    match: (text, from) => {
      if (from !== 0 || !is(text, 0, "!")) return null;
      const u = unitsEnd(text, 1, blockUnit);
      return u > 1 ? { index: 1, length: u - 1 } : null;
    },
    inside: modifierTokens,
  },
  url: { match: afterColon },
  // `[!:]`
  punctuation: { match: charIn("!:") },
};

// ----------------------------------------------------------------- footnote, acronym, mark

/** `\b\[\d+\]` */
const footnote: Matcher = (text, from) => {
  for (let s = text.indexOf("[", from); s >= 0; s = text.indexOf("[", s + 1)) {
    if (s === 0 || !isWord(text.charCodeAt(s - 1))) continue;
    let d = s + 1;
    while (d < text.length && isDigit(text.charCodeAt(d))) d++;
    if (d > s + 1 && is(text, d, "]")) return { index: s, length: d + 1 - s };
  }
  return null;
};

const isUpperOrDigit = (c: number) => (c >= 0x41 && c <= 0x5a) || isDigit(c);

/** `\b[A-Z\d]+\([^)]+\)` */
const acronym: Matcher = (text, from) => {
  for (let q = text.indexOf("(", from + 1); q >= 0; q = text.indexOf("(", q + 1)) {
    let t = q;
    while (t > from && isUpperOrDigit(text.charCodeAt(t - 1))) t--;
    if (t === q || (t > 0 && isWord(text.charCodeAt(t - 1)))) continue;
    const close = nextOccurrence(text, ")", q + 1);
    if (close < 0) return null;
    if (close > q + 1) return { index: t, length: close + 1 - t };
  }
  return null;
};

/** `\b\((?:C|R|TM)\)` */
const mark: Matcher = (text, from) => {
  for (let s = text.indexOf("(", from); s >= 0; s = text.indexOf("(", s + 1)) {
    if (s === 0 || !isWord(text.charCodeAt(s - 1))) continue;
    if (text.startsWith("(C)", s) || text.startsWith("(R)", s)) return { index: s, length: 3 };
    if (text.startsWith("(TM)", s)) return { index: s, length: 4 };
  }
  return null;
};

const parentheses: Grammar = { punctuation: { match: charIn("()") } };

// --------------------------------------------------------------------------------------- table

/**
 * `^(?:(?:MOD|PAR|[<>=^~])+\.\s*)?(?:\|(?:(?:CELL)+\.|(?!(?:CELL)+\.))[^|]*)+\|` (m flag), CELL
 * being `MOD|PAR|[<>=^~_]|[\\/]\d+`. A cell's `[^|]*` takes line breaks too and always ends at a
 * `|` or the end: the cells run on to the end of the text, then give back the last one, so a
 * table ends at the last `|`.
 */
const table: Matcher = (text, from) => {
  let last = -2;
  return atLineStarts(text, from, (p) => {
    let q = p;
    const u = unitsEnd(text, p, rowUnit);
    if (u > p && is(text, u, ".")) {
      const g = skipSpace(text, u + 1);
      if (is(text, g, "|")) q = g;
    }
    if (!is(text, q, "|")) return null;
    if (last === -2) last = text.lastIndexOf("|");
    return last > q ? { index: p, length: last + 1 - p } : null;
  });
};

const tableInside: Grammar = {
  // `(^|\|(?:\r?\n|\r)?)(?:CELL)+(?=\.)`
  modifier: {
    match: (text, from) => {
      if (from === 0) {
        const u = unitsEnd(text, 0, cellUnit);
        if (u > 0 && is(text, u, ".")) return { index: 0, length: u };
      }
      for (let s = text.indexOf("|", from); s >= 0; s = text.indexOf("|", s + 1)) {
        let j = s + 1;
        if (is(text, j, "\r")) j += is(text, j + 1, "\n") ? 2 : 1;
        else if (is(text, j, "\n")) j++;
        const u = unitsEnd(text, j, cellUnit);
        if (u > j && is(text, u, ".")) return { index: j, length: u - j };
      }
      return null;
    },
    inside: modifierTokens,
  },
  // `\||^\.`
  punctuation: {
    match: (text, from) => {
      for (let s = from; s < text.length; s++) {
        if (text[s] === "|" || (s === 0 && text[0] === ".")) return { index: s, length: 1 };
      }
      return null;
    },
  },
};

// -------------------------------------------------------------------------------------- tag

/** `[a-z0-9]` (i flag) */
const isTagNameChar = isAlnum;

/** `("|')(?:\\[\s\S]|(?!\1)[^\\])*\1` at `j`: the end, or -1. */
function quotedEnd(text: string, j: number): number {
  const q = text[j];
  if (q !== '"' && q !== "'") return -1;
  return memoized(memo(text, `textile-tag-${q}`), j + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text[k];
    if (c === "\\") return k + 1 < text.length ? k + 2 : { done: -1 };
    return c === q ? { done: k + 1 } : k + 1;
  });
}

/** `[^\s>\/=]` */
const isAttrNameChar = (c: number) => !isSpace(c) && c !== 0x3e && c !== 0x2f && c !== 0x3d;

/** One `\s+[^\s>\/=]+(?:=(?:QUOTED|[^\s'">=]+))?` at `a`: its end, or -1. */
function attributeEnd(text: string, a: number): number {
  const n = skipSpace(text, a);
  if (n === a) return -1;
  let v = n;
  while (v < text.length && isAttrNameChar(text.charCodeAt(v))) v++;
  if (v === n) return -1;
  if (!is(text, v, "=")) return v;
  const w = v + 1;
  const q = quotedEnd(text, w);
  if (q >= 0) return q;
  let x = w;
  while (x < text.length) {
    const c = text.charCodeAt(x);
    if (isSpace(c) || c === 0x27 || c === 0x22 || c === 0x3e || c === 0x3d) break;
    x++;
  }
  return x > w ? x : v;
}

/**
 * `<\/?(?!\d)[a-z0-9]+(?:\s+[^\s>\/=]+(?:=(?:("|')(?:\\[\s\S]|(?!\1)[^\\])*\1|[^\s'">=]+))?)*
 * \s*\/?>` (i flag). Each part has one way to match (a shorter name or value is followed by a
 * character nothing after it accepts).
 */
const tag: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "<", from); s >= 0; s = nextOccurrence(text, "<", s + 1)) {
    let k = s + 1;
    if (is(text, k, "/")) k++;
    if (k >= text.length || isDigit(text.charCodeAt(k)) || !isTagNameChar(text.charCodeAt(k)))
      continue;
    while (k < text.length && isTagNameChar(text.charCodeAt(k))) k++;
    // where the attributes from here end doesn't depend on which tag they belong to
    const a = memoized(memo(text, "textile-tag-attributes"), k, (p) => {
      const e = attributeEnd(text, p);
      return e < 0 ? { done: p } : e;
    });
    const f = skipSpace(text, a);
    if (is(text, f, "/") && is(text, f + 1, ">")) return { index: s, length: f + 2 - s };
    if (is(text, f, ">")) return { index: s, length: f + 1 - s };
  }
  return null;
};

// ------------------------------------------------------------------------------------- grammar

/** `inline`, `link`, `image`, `footnote`, `acronym` and `mark`: what bold text and cells hold. */
const nested: Grammar = {};

const inlinePattern: Pattern = {
  match: inline,
  inside: {
    bold: { match: inlineContent(["**", "*"]), inside: nested },
    italic: { match: inlineContent(["__", "_"]), inside: nested },
    cite: { match: inlineContent(["??"]), alias: "string" },
    code: { match: inlineContent(["@"]), alias: "keyword" },
    inserted: { match: inlineContent(["+"]), inside: nested },
    deleted: { match: inlineContent(["-"]), inside: nested },
    span: { match: inlineContent(["%"]), inside: nested },
    modifier: { match: inlineModifier, inside: modifierTokens },
    punctuation: { match: runOf("*_%?@+-^~") },
  },
};
const linkPattern: Pattern = { match: link, inside: linkInside };
const imagePattern: Pattern = { match: image, inside: imageInside };
const footnotePattern: Pattern = {
  match: footnote,
  alias: "comment",
  inside: { punctuation: { match: charIn("[]") } },
};
const acronymPattern: Pattern = {
  match: acronym,
  inside: {
    // `(\()[^()]+(?=\))`
    comment: { match: enclosed("(", ")", "()") },
    punctuation: { match: charIn("()") },
  },
};
const markPattern: Pattern = { match: mark, alias: "comment", inside: parentheses };

Object.assign(nested, {
  inline: inlinePattern,
  link: linkPattern,
  image: imagePattern,
  footnote: footnotePattern,
  acronym: acronymPattern,
  mark: markPattern,
} satisfies Grammar);
Object.assign(tableInside, nested);

export const textile: Grammar = {};

Object.assign(textile, {
  comment: markup.comment,
  prolog: markup.prolog,
  // markup's, but its internal subset is textile here (Prism's copy refers to the copy)
  doctype: { ...(markup.doctype as Pattern), inside: doctypeInside(textile) },
  style: markup.style,
  script: markup.script,
  cdata: markup.cdata,
  tag: { match: tag, greedy: true, inside: (markup.tag as Pattern).inside },
  entity: markup.entity,
  phrase: {
    match: phrase,
    inside: {
      "block-tag": {
        match: blockTag,
        inside: blockTagInside,
      },
      list: { match: list, inside: listInside },
      table: { match: table, inside: tableInside },
      inline: inlinePattern,
      "link-ref": { match: linkRef, inside: linkRefInside },
      link: linkPattern,
      image: imagePattern,
      footnote: footnotePattern,
      acronym: acronymPattern,
      mark: markPattern,
    },
  },
} satisfies Grammar);

export const definition: LanguageDefinition = { prism: "textile", grammar: textile };
