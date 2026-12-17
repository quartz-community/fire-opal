// URI (alias `url`) as Obsidian has it: prism-uri.js (no other component changes it, no hook).
// Token types in Obsidian's order: `scheme` (greedy), `fragment`, `query`, `authority`, `path`.
//
// Every pattern is a run of one character class after a fixed start, and none of the classes
// contains the character that has to follow it (`@` after the user info, `]` after an IP
// literal, `.` after `v` and hex digits, `:` after a scheme), so no quantifier ever gives back:
// each run is taken whole and the next character decides. `authority`'s host can always match
// empty, so a `//` at a line start always gives an authority. Only `scheme` is greedy and it
// comes first: it runs once over the whole text, there are no rematches. The `i` flag (scheme
// only, without `u`) folds ASCII letters only.
import { isDigit, isLineStart, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { literal, oneOf } from "../core/match";
import { nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** A character class: `\w` (if `word`) and the ASCII characters of `chars`. */
function charClass(chars: string, word: boolean): (c: number) => boolean {
  const table = new Uint8Array(128);
  for (let c = 0; c < 128; c++) if (word && isWord(c)) table[c] = 1;
  for (const ch of chars) table[ch.charCodeAt(0)] = 1;
  return (c) => c >= 0 && c < 128 && table[c] === 1;
}

/** `[\w\-.~!$&'()*+,;=%:@/?]`: a fragment's or query's characters. */
const isQueryChar = charClass("-.~!$&'()*+,;=%:@/?", true);
/** `[\w\-.~!$&'()*+,;=%:]`: user info. */
const isUserChar = charClass("-.~!$&'()*+,;=%:", true);
/** `[\w\-.~!$&'()*+,;=%]`: a registered name or IPv4 address. */
const isHostChar = charClass("-.~!$&'()*+,;=%", true);
/** `[\w\-.~!$&'()*+,;=]`: the rest of an IPvFuture. */
const isFutureChar = charClass("-.~!$&'()*+,;=", true);
/** `[\w\-.~!$&'()*+,;=%:@/]`: a path. */
const isPathChar = charClass("-.~!$&'()*+,;=%:@/", true);
/** `[0-9a-fA-F:.]`: an IPv6 address (or IPv4 inside brackets). */
const isIp6Char = charClass("0123456789abcdefABCDEF:.", false);
/** `[0-9a-fA-F]` */
const isHex = charClass("0123456789abcdefABCDEF", false);
/**
 * `[a-z]` with `i` (no `u`: ASCII letters only). `scheme` asks it only about characters
 * `isSchemeRest` already took.
 */
const isLetter = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
/** `[a-z0-9+.-]` with `i` */
const isSchemeChar = charClass("+.-", true);
const isSchemeRest = (c: number) => c !== 0x5f && isSchemeChar(c); // `\w` without `_`

const COLON = 0x3a;

/** The end of the run of characters `is` accepts that starts at `i`. */
function runEnd(text: string, i: number, is: (c: number) => boolean): number {
  while (i < text.length && is(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `^[a-z][a-z0-9+.-]*:` (i and m flags). The run holds no `:`, so a match ends at the first `:`
 * after its start: each `:` (in order, by lookup) has one candidate start, the start of the run
 * of scheme characters before it, which has to be a line start and a letter (a line start inside
 * the run is impossible: line terminators are no scheme characters). Matches come in the order of
 * their `:`, so the first candidate that holds is the leftmost.
 */
const scheme: Matcher = (text, from) => {
  for (let c = nextOccurrence(text, ":", from); c >= 0; c = nextOccurrence(text, ":", c + 1)) {
    let b = c;
    while (b > from && isSchemeRest(text.charCodeAt(b - 1))) b--;
    if (b < c && isLetter(text.charCodeAt(b)) && isLineStart(text, b))
      return { index: b, length: c + 1 - b };
  }
  return null;
};

/** `X[\w\-.~!$&'()*+,;=%:@/?]*` for the character X (`#` or `?`). */
function delimitedRun(x: string): Matcher {
  return (text, from) => {
    const s = nextOccurrence(text, x, from);
    return s < 0 ? null : { index: s, length: runEnd(text, s + 1, isQueryChar) - s };
  };
}

/**
 * `\[(?:[0-9a-fA-F:.]{2,48}|v[0-9a-fA-F]+\.[\w\-.~!$&'()*+,;=]+)\]` at `i` (a `[`): the end, or
 * -1. Neither class holds `]` (nor the hex digits `.`), so each run is taken whole: an IPv6 run
 * longer than 48 characters fails, as giving back leaves a class character before the `]`.
 */
function ipLiteralEnd(text: string, i: number): number {
  const j = i + 1;
  const k = runEnd(text, j, isIp6Char);
  if (k - j >= 2 && k - j <= 48 && text.charCodeAt(k) === 0x5d) return k + 1;
  if (text.charCodeAt(j) !== 0x76) return -1; // v (no i flag)
  const h = runEnd(text, j + 1, isHex);
  if (h === j + 1 || text.charCodeAt(h) !== 0x2e) return -1;
  const r = runEnd(text, h + 1, isFutureChar);
  return r > h + 1 && text.charCodeAt(r) === 0x5d ? r + 1 : -1;
}

/**
 * `^\/\/(?:[\w\-.~!$&'()*+,;=%:]*@)?(?:<IP-literal>|[\w\-.~!$&'()*+,;=%]*)(?::\d*)?` (m flag).
 * The host can be empty, so every `//` at a line start matches: the `//`s in order (by lookup),
 * the first at a line start.
 */
const authority: Matcher = (text, from) => {
  let p = nextOccurrence(text, "//", from);
  while (p >= 0 && !isLineStart(text, p)) p = nextOccurrence(text, "//", p + 1);
  if (p < 0) return null;
  let i = p + 2;
  const u = runEnd(text, i, isUserChar);
  if (text.charCodeAt(u) === 0x40) i = u + 1; // @
  let end = text.charCodeAt(i) === 0x5b ? ipLiteralEnd(text, i) : -1;
  if (end < 0) end = runEnd(text, i, isHostChar);
  if (text.charCodeAt(end) === COLON) end = runEnd(text, end + 1, isDigit);
  return { index: p, length: end - p };
};

/**
 * `^[\w\-.~!$&'()*+,;=%:@/]+` (m flag): the first line start at `from` or after whose character
 * is a path character, and the run from there. One pass over the characters (a lookup of line
 * ends per line cost more on ordinary text, whose lines are short).
 */
const path: Matcher = (text, from) => {
  const n = text.length;
  let p = isLineStart(text, from) ? from : -1;
  for (let i = from; ; i++) {
    if (p >= 0 && p < n && isPathChar(text.charCodeAt(p))) {
      return { index: p, length: runEnd(text, p + 1, isPathChar) - p };
    }
    p = -1;
    // to the next line terminator
    for (; i < n; i++) {
      const c = text.charCodeAt(i);
      if (c <= 0x0d ? c === 0x0a || c === 0x0d : c === 0x2028 || c === 0x2029) break;
    }
    if (i >= n) return null;
    p = i + 1;
  }
};

// Inside: patterns anchored with `^` (no `m`) match only at the start of the token's text, and
// with `lastIndex` past it not at all; `$` (no `m`) only at its end.

/** `^X` for a character X. */
function first(x: string): Matcher {
  return (text, from) => (from === 0 && text.startsWith(x) ? { index: 0, length: x.length } : null);
}

/** `X$` for a character X. */
function last(x: string): Matcher {
  return (text, from) => {
    const i = text.length - 1;
    return i >= from && text.charCodeAt(i) === x.charCodeAt(0) ? { index: i, length: 1 } : null;
  };
}

/** `^[class]+` */
function leadingRun(is: (c: number) => boolean): Matcher {
  return (text, from) => {
    if (from !== 0) return null;
    const e = runEnd(text, 0, is);
    return e > 0 ? { index: 0, length: e } : null;
  };
}

/** `[\s\S]+` */
const rest: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

/** `^X[\s\S]+` (or `^[\s\S]+` for X empty): the whole text. */
function wholeAfter(x: string): Matcher {
  return (text, from) =>
    from === 0 && text.length > x.length && text.startsWith(x)
      ? { index: 0, length: text.length }
      : null;
}

/** `^[\w\-.~!$&'()*+,;=%:]*@` */
const userInfoSegment: Matcher = (text, from) => {
  if (from !== 0) return null;
  const e = runEnd(text, 0, isUserChar);
  return text.charCodeAt(e) === 0x40 ? { index: 0, length: e + 1 } : null;
};

/** `:\d*$`: only the `:` right before the trailing digits can match. */
const portSegment: Matcher = (text, from) => {
  let d = text.length;
  while (d > 0 && isDigit(text.charCodeAt(d - 1))) d--;
  return d - 1 >= from && text.charCodeAt(d - 1) === COLON
    ? { index: d - 1, length: text.length - d + 1 }
    : null;
};

/** `^\[[\s\S]+\]$` */
const ipLiteral: Matcher = (text, from) => {
  const n = text.length;
  return from === 0 && n >= 3 && text.charCodeAt(0) === 0x5b && text.charCodeAt(n - 1) === 0x5d
    ? { index: 0, length: n }
    : null;
};

/** `^\[|\]$`: the `[` at the start, else the `]` at the end. */
const ipLiteralDelimiter: Matcher = (text, from) =>
  from === 0 && text.charCodeAt(0) === 0x5b ? { index: 0, length: 1 } : last("]")(text, from);

/** `(?:[03-9]\d?|[12]\d{0,2})` over the whole of `text[s, e)`. */
function isOctet(text: string, s: number, e: number): boolean {
  const len = e - s;
  if (len < 1) return false;
  for (let i = s; i < e; i++) if (!isDigit(text.charCodeAt(i))) return false;
  const c = text.charCodeAt(s);
  return c === 0x31 || c === 0x32 ? len <= 3 : len <= 2;
}

/**
 * `^(?:(?:[03-9]\d?|[12]\d{0,2})\.){3}(?:[03-9]\d?|[12]\d{0,2})$`: no octet holds a `.`, so
 * the text splits at its dots into exactly four octets.
 */
const ipv4Address: Matcher = (text, from) => {
  if (from !== 0) return null;
  let s = 0;
  for (let k = 0; k < 3; k++) {
    const dot = text.indexOf(".", s);
    if (dot < 0 || !isOctet(text, s, dot)) return null;
    s = dot + 1;
  }
  return isOctet(text, s, text.length) ? { index: 0, length: text.length } : null;
};

/** `^[^=][\s\S]*` */
const pair: Matcher = (text, from) =>
  from === 0 && text.length > 0 && text.charCodeAt(0) !== 0x3d
    ? { index: 0, length: text.length }
    : null;

/** `(^=)[\s\S]+` (lookbehind) */
const value: Matcher = (text, from) =>
  from === 0 && text.length >= 2 && text.charCodeAt(0) === 0x3d
    ? { index: 1, length: text.length - 1 }
    : null;

export const uri: Grammar = {
  scheme: {
    match: scheme,
    greedy: true,
    inside: { "scheme-delimiter": { match: last(":") } },
  },
  fragment: {
    match: delimitedRun("#"),
    inside: { "fragment-delimiter": { match: first("#") } },
  },
  query: {
    match: delimitedRun("?"),
    inside: {
      "query-delimiter": { match: first("?"), greedy: true },
      "pair-delimiter": { match: oneOf("&;") },
      pair: {
        match: pair,
        inside: {
          key: { match: leadingRun((c) => c !== 0x3d) },
          value: { match: value },
        },
      },
    },
  },
  authority: {
    match: authority,
    inside: {
      "authority-delimiter": { match: first("//") },
      "user-info-segment": {
        match: userInfoSegment,
        inside: {
          "user-info-delimiter": { match: last("@") },
          "user-info": { match: leadingRun(isUserChar) },
        },
      },
      "port-segment": {
        match: portSegment,
        inside: {
          "port-delimiter": { match: first(":") },
          port: { match: leadingRun(isDigit) },
        },
      },
      host: {
        match: rest,
        inside: {
          "ip-literal": {
            match: ipLiteral,
            inside: {
              "ip-literal-delimiter": { match: ipLiteralDelimiter },
              "ipv-future": { match: wholeAfter("v") },
              "ipv6-address": { match: wholeAfter("") },
            },
          },
          "ipv4-address": { match: ipv4Address },
        },
      },
    },
  },
  path: {
    match: path,
    inside: { "path-separator": { match: literal("/") } },
  },
};

export const definition: LanguageDefinition = { prism: "uri", grammar: uri };
