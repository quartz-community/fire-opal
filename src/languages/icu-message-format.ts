// ICU MessageFormat as Obsidian has it: prism-icu-message-format.js (no other component changes
// it, no hook). Token types in Obsidian's order: `argument` (greedy), `escape` (greedy), `string`
// (greedy). An argument's content has the styles; a plural or select style's cases are messages
// in the language again, and a choice style has the language as its `rest`.
import { isBoundary, isDigit, isLineTerminator, isSpace, skipSpace } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { literal, oneOf } from "../core/match";
import { located, memo, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const OPEN = 0x7b; // {
const CLOSE = 0x7d; // }
const QUOTE = 0x27; // '
const COMMA = 0x2c;
const COLON = 0x3a;
const EQUALS = 0x3d;

/** `[{}:=,]`: what may follow a string's opening quote. */
const isStringOpener = (c: number) =>
  c === OPEN || c === CLOSE || c === COLON || c === EQUALS || c === COMMA;

/** `[^{}:=,\s]` */
const isNameChar = (c: number) => !isStringOpener(c) && !isSpace(c);

/**
 * Per-text tables for the patterns that search far (the argument regex, strings), for one end
 * `e` of the text being matched (a fragment's end: a run of quotes the end cuts counts as cut).
 * Kept with the text index's memo for the text, so they live as long as it does.
 */
interface Tables {
  /** By position: a bit per level of the argument regex's states known to fail. */
  dead: Uint8Array;
  /** By position: where a string's body from there ends (see `oddRunEnd`), once computed. */
  odd?: Int32Array;
}
const TABLES = new WeakMap<Map<number, number>, Tables>();

/** The tables for `root` up to `e`, or undefined for a short text (or outside a tokenize). */
function tablesFor(root: string, e: number): Tables | undefined {
  const m = memo(root, `icu-tables-${e}`)();
  if (!m) return undefined;
  let t = TABLES.get(m);
  if (!t) TABLES.set(m, (t = { dead: new Uint8Array(e + 1) }));
  return t;
}

/**
 * `(?:[^']|'')*'(?!')` from `q` (not inside a run of quotes) to the end `e`: the loop pairs the
 * quotes of a run from its start, so the first run of odd length closes the string on its last
 * quote. The end of that run, or -1. It doesn't depend on where the string started: with tables,
 * computed for every position in one pass from the end.
 */
function oddRunEnd(root: string, q: number, e: number, t: Tables | undefined): number {
  if (!t) {
    for (let r = root.indexOf("'", q); r >= 0 && r < e; r = root.indexOf("'", r)) {
      const start = r;
      while (r < e && root.charCodeAt(r) === QUOTE) r++;
      if ((r - start) % 2 === 1) return r;
    }
    return -1;
  }
  if (!t.odd) {
    const odd = new Int32Array(e + 1);
    odd[e] = -1;
    for (let p = e - 1; p >= 0;) {
      if (root.charCodeAt(p) !== QUOTE) {
        odd[p] = odd[p + 1]!;
        p--;
        continue;
      }
      // a run of quotes, back to its start: its positions answer as its start does
      const end = p + 1;
      while (p >= 0 && root.charCodeAt(p) === QUOTE) p--;
      const v = (end - p - 1) % 2 === 1 ? end : odd[end]!;
      for (let r = p + 1; r < end; r++) odd[r] = v;
    }
    t.odd = odd;
  }
  return t.odd[q]!;
}

/** `'[{}:=,](?:[^']|'')*'(?!')` at `s` (a quote) in `root` up to `e`: the end, or -1. */
function stringEnd(root: string, s: number, e: number, t: Tables | undefined): number {
  return s + 1 < e && isStringOpener(root.charCodeAt(s + 1)) ? oddRunEnd(root, s + 2, e, t) : -1;
}

/** How deep the argument regex nests: `nested(…, 8)` in prism-icu-message-format.js. */
const LEVELS = 8;

// argumentEnd's work lists, kept between calls (it doesn't call itself), with their lengths
// kept apart (setting an array's length is slow)
const path: number[] = [];
const choices: number[] = [];

/**
 * The argument regex, `\{(?:[^{}']|'(?![{},'])|''|STRING|SELF)*\}` nested 8 deep, at `s` (a
 * `{`) in `text` up to `e`: the end, or -1. Its loop's only choices are a quote before `:` or `=`
 * (alone first, then as a string) and the nested arguments' own; after a nested argument's `}`
 * the enclosing loop goes on, so what remains to match from a position depends only on the
 * position and the level (8 for the outermost). The search is the regex's backtracking over
 * those states, most recent choice first; a state that failed once fails from any start, so
 * failed states are remembered (a bit per level, by position).
 */
function argumentEnd(
  text: string,
  s: number,
  e: number,
  dead: Uint8Array,
  t: Tables | undefined,
): number {
  // the states on the current path (position * 8 + level - 1), and the choices left: the path's
  // length at the choice, the level, the position to go on from
  let top = 0;
  let chosen = 0;
  let k = LEVELS;
  let p = s + 1;
  for (;;) {
    // characters other than `{`, `}` and a quote have no choice
    let c = -1;
    while (p < e) {
      c = text.charCodeAt(p);
      if (c === OPEN || c === CLOSE || c === QUOTE) break;
      p++;
    }
    let failed = p >= e || (dead[p]! & (1 << (k - 1))) !== 0;
    if (!failed) {
      path[top++] = p * 8 + k - 1;
      if (c === CLOSE) {
        if (k === LEVELS) return p + 1;
        k++;
        p++;
      } else if (c === OPEN) {
        if (k === 1) failed = true;
        else {
          k--;
          p++;
        }
      } else {
        const n = p + 1 < e ? text.charCodeAt(p + 1) : -1;
        if (n === QUOTE) p += 2;
        else if (n === OPEN || n === CLOSE || n === COMMA) {
          const end = stringEnd(text, p, e, t);
          if (end < 0) failed = true;
          else p = end;
        } else {
          if (n === COLON || n === EQUALS) {
            const end = stringEnd(text, p, e, t);
            if (end >= 0) {
              choices[chosen++] = top;
              choices[chosen++] = k;
              choices[chosen++] = end;
            }
          }
          p++;
        }
      }
    }
    if (failed) {
      // the states since the last choice failed: back to it (or, with none left, no match)
      const back = chosen ? choices[chosen - 3]! : 0;
      for (let i = back; i < top; i++) {
        const state = path[i]!;
        dead[state >> 3] |= 1 << (state & 7);
      }
      top = back;
      if (!chosen) return -1;
      p = choices[--chosen]!;
      k = choices[--chosen]!;
      chosen--;
    }
  }
}

/**
 * `\b(?:A|B|…)\b`: the first of `list` at word boundaries. Each word's occurrences come by
 * lookup (the text index remembers the last answer per word, and the patterns run on fragments
 * in order), the nearest first: a search costs the occurrences up to its match, not a pass over
 * every character.
 */
function words(list: readonly string[]): Matcher {
  return (text, from) => {
    const next = list.map((w) => nextOccurrence(text, w, from));
    for (;;) {
      let best = -1;
      for (let j = 0; j < list.length; j++) {
        const i = next[j]!;
        if (i >= 0 && (best < 0 || i < next[best]!)) best = j;
      }
      if (best < 0) return null;
      const i = next[best]!;
      const w = list[best]!;
      if (isBoundary(text, i) && isBoundary(text, i + w.length))
        return { index: i, length: w.length };
      next[best] = nextOccurrence(text, w, i + 1);
    }
  };
}

/**
 * `argument[0]` and `nested-message[0]`: the first `{` that starts an argument. Searched on the
 * text this one is a fragment of (up to the fragment's end), so that failed states outlive the
 * fragment (a cases' text is cut into new fragments after each message).
 */
const argument: Matcher = (text, from) => {
  const [root, offset] = located(text);
  const e = offset + text.length;
  let t: Tables | undefined;
  let dead: Uint8Array | undefined;
  for (
    let s = nextOccurrence(root, "{", from + offset);
    s >= 0 && s < e;
    s = nextOccurrence(root, "{", s + 1)
  ) {
    if (!dead) {
      t = tablesFor(root, e);
      dead = t ? t.dead : new Uint8Array(e + 1);
    }
    const end = argumentEnd(root, s, e, dead, t);
    if (end >= 0) return { index: s - offset, length: end - s };
  }
  return null;
};

/** `escape[0]`: `''` */
const escape: Matcher = (text, from) => {
  const i = nextOccurrence(text, "''", from);
  return i < 0 ? null : { index: i, length: 2 };
};

/**
 * `string[0]`: `'[{}:=,](?:[^']|'')*'(?!')`. Without an odd run of quotes after the first start,
 * there is none after a later one either (their runs are the same, or fewer).
 */
const string: Matcher = (text, from) => {
  const [root, offset] = located(text);
  const e = offset + text.length;
  for (let s = nextOccurrence(text, "'", from); s >= 0; s = nextOccurrence(text, "'", s + 1)) {
    if (s + 1 < text.length && isStringOpener(text.charCodeAt(s + 1))) {
      const end = oddRunEnd(root, s + 2 + offset, e, tablesFor(root, e));
      return end < 0 ? null : { index: s, length: end - offset - s };
    }
  }
  return null;
};

/** `^(\{)[\s\S]+(?=\}$)`: an argument's or a message's inside. */
const inBraces: Matcher = (text, from) =>
  from === 0 &&
  text.length >= 3 &&
  text.charCodeAt(0) === OPEN &&
  text.charCodeAt(text.length - 1) === CLOSE
    ? { index: 1, length: text.length - 2 }
    : null;

/** `.` */
const anyChar: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++)
    if (!isLineTerminator(text.charCodeAt(i))) return { index: i, length: 1 };
  return null;
};

/** `^(\s*)[^{}:=,\s]+` */
const argumentName: Matcher = (text, from) => {
  if (from !== 0) return null;
  const s = skipSpace(text, 0);
  let i = s;
  while (i < text.length && isNameChar(text.charCodeAt(i))) i++;
  return i > s ? { index: s, length: i - s } : null;
};

/** `\s*,\s*` at `i`: the end, or -1. */
function commaEnd(text: string, i: number): number {
  const c = skipSpace(text, i);
  return c < text.length && text.charCodeAt(c) === COMMA ? skipSpace(text, c + 1) : -1;
}

/**
 * `^(\s*,\s*(?:NAMES)\s*,\s*)\S(?:[\s\S]*\S)?`: the style from its first character that isn't a
 * space to its last.
 */
function style(names: readonly string[]): Matcher {
  return (text, from) => {
    if (from !== 0) return null;
    const w = commaEnd(text, 0);
    if (w < 0) return null;
    const name = names.find((n) => text.startsWith(n, w));
    if (name === undefined) return null;
    const q = commaEnd(text, w + name.length);
    if (q < 0 || q >= text.length) return null;
    let last = text.length;
    while (isSpace(text.charCodeAt(last - 1))) last--;
    return { index: q, length: last - q };
  };
}

/** `^(\s*)[+-]?(?:\d+(?:\.\d*)?|∞)\s*[<#≤]` */
const range: Matcher = (text, from) => {
  if (from !== 0) return null;
  const s = skipSpace(text, 0);
  let i = s;
  const sign = text.charCodeAt(i);
  if (sign === 0x2b || sign === 0x2d) i++;
  if (isDigit(text.charCodeAt(i))) {
    while (isDigit(text.charCodeAt(i))) i++;
    if (text.charCodeAt(i) === 0x2e) {
      i++;
      while (isDigit(text.charCodeAt(i))) i++;
    }
  } else if (text.charCodeAt(i) === 0x221e) i++;
  else return null;
  i = skipSpace(text, i);
  const op = text.charCodeAt(i);
  return op === 0x3c || op === 0x23 || op === 0x2264 ? { index: s, length: i + 1 - s } : null;
};

/** `\S+` */
const nonSpaces: Matcher = (text, from) => {
  let s = from;
  while (s < text.length && isSpace(text.charCodeAt(s))) s++;
  if (s >= text.length) return null;
  let i = s + 1;
  while (i < text.length && !isSpace(text.charCodeAt(i))) i++;
  return { index: s, length: i - s };
};

/** `^offset:\s*\d+` */
const offsetMatch: Matcher = (text, from) => {
  if (from !== 0 || !text.startsWith("offset:")) return null;
  let i = skipSpace(text, 7);
  const d = i;
  while (isDigit(text.charCodeAt(i))) i++;
  return i > d ? { index: 0, length: i } : null;
};

/** `[^{}:=,\s]+` from `s` on (or, with `numbered`, `=\d+|[^{}:=,\s]+`). */
function selector(numbered: boolean): Matcher {
  return (text, from) => {
    for (let s = from; s < text.length; s++) {
      const c = text.charCodeAt(s);
      if (numbered && c === EQUALS && isDigit(text.charCodeAt(s + 1))) {
        let i = s + 2;
        while (isDigit(text.charCodeAt(i))) i++;
        return { index: s, length: i - s };
      }
      if (isNameChar(c)) {
        let i = s + 1;
        while (i < text.length && isNameChar(text.charCodeAt(i))) i++;
        return { index: s, length: i - s };
      }
    }
    return null;
  };
}

/** `^(?:A|B|…)$`: the whole text is one of `list`. */
function whole(list: readonly string[]): Matcher {
  return (text, from) =>
    from === 0 && list.includes(text) ? { index: 0, length: text.length } : null;
}

/** `(,\s*)::[^{}:=,\s]+` */
const argSkeleton: Matcher = (text, from) => {
  for (let c = text.indexOf(",", from); c >= 0; c = text.indexOf(",", c + 1)) {
    const s = skipSpace(text, c + 1);
    if (!text.startsWith("::", s)) continue;
    let i = s + 2;
    while (i < text.length && isNameChar(text.charCodeAt(i))) i++;
    if (i > s + 2) return { index: s, length: i - s };
  }
  return null;
};

const ARG_STYLES = ["currency", "full", "integer", "long", "medium", "percent", "short"];

/** `(,\s*)(?:currency|full|integer|long|medium|percent|short)(?=\s*$)` */
const argStyle: Matcher = (text, from) => {
  for (let c = text.indexOf(",", from); c >= 0; c = text.indexOf(",", c + 1)) {
    const s = skipSpace(text, c + 1);
    const name = ARG_STYLES.find((n) => text.startsWith(n, s));
    if (name !== undefined && skipSpace(text, s + name.length) === text.length)
      return { index: s, length: name.length };
  }
  return null;
};

/**
 * `(^\s*,\s*(?=\S))` and `(?:[^{}']|'[^']*'|\{(?:SELF)?\})+` nested 8 deep, then `$`: the rest of
 * the text is braces nested at most 8 deep (the 8th empty) and quoted texts, which may hold
 * anything but a quote. Nothing in it has a choice.
 */
const argStyleText: Matcher = (text, from) => {
  if (from !== 0) return null;
  const q = commaEnd(text, 0);
  if (q < 0 || q >= text.length) return null;
  let depth = 0;
  let i = q;
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (c === OPEN) {
      if (depth === LEVELS - 1) {
        // the innermost level: `\{(?:[])?\}`
        if (text.charCodeAt(i + 1) !== CLOSE) return null;
        i += 2;
        continue;
      }
      depth++;
    } else if (c === CLOSE) {
      if (depth === 0) return null;
      depth--;
    } else if (c === QUOTE) {
      const close = text.indexOf("'", i + 1);
      if (close < 0) return null;
      i = close;
    }
    i++;
  }
  return depth === 0 ? { index: q, length: text.length - q } : null;
};

const escapePattern: Pattern = { match: escape, greedy: true, alias: "operator" };

/** The language itself: filled in below (the cases' messages and a choice's `rest` are it). */
const icuMessageFormat: Grammar = {};

const nestedMessage: Pattern = {
  match: argument,
  inside: {
    message: { match: inBraces, inside: icuMessageFormat },
    "message-delimiter": { match: anyChar, alias: "punctuation" },
  },
};

Object.assign(icuMessageFormat, {
  argument: {
    match: argument,
    greedy: true,
    inside: {
      content: {
        match: inBraces,
        inside: {
          "argument-name": { match: argumentName },
          "choice-style": {
            match: style(["choice"]),
            inside: {
              punctuation: { match: literal("|") },
              range: {
                match: range,
                inside: {
                  operator: { match: oneOf("<#≤") },
                  number: { match: nonSpaces },
                },
              },
              rest: icuMessageFormat,
            },
          },
          "plural-style": {
            match: style(["plural", "selectordinal"]),
            inside: {
              offset: { match: offsetMatch },
              "nested-message": nestedMessage,
              selector: {
                match: selector(true),
                inside: {
                  keyword: { match: whole(["few", "many", "one", "other", "two", "zero"]) },
                },
              },
            },
          },
          "select-style": {
            match: style(["select"]),
            inside: {
              "nested-message": nestedMessage,
              selector: {
                match: selector(false),
                inside: { keyword: { match: whole(["other"]) } },
              },
            },
          },
          keyword: { match: words(["choice", "plural", "select", "selectordinal"]) },
          "arg-type": {
            match: words(["date", "duration", "number", "ordinal", "spellout", "time"]),
            alias: "keyword",
          },
          "arg-skeleton": { match: argSkeleton },
          "arg-style": { match: argStyle },
          "arg-style-text": { match: argStyleText, alias: "string" },
          punctuation: { match: literal(",") },
        },
      },
      "argument-delimiter": { match: anyChar, alias: "operator" },
    },
  },
  escape: escapePattern,
  string: { match: string, greedy: true, inside: { escape: escapePattern } },
} satisfies Grammar);

export const icu: Grammar = icuMessageFormat;

export const definition: LanguageDefinition = { prism: "icu-message-format", grammar: icu };
