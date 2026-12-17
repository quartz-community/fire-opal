// DNS zone files as Obsidian has them: prism-dns-zone-file.js (no other component changes it, no
// hook; `dns-zone` is an alias). Token types in Obsidian's order. Only `string` is greedy.
//
// Two kinds of `$`: `keyword` and `variable[0]` have the `m` flag (`^` holds at the start of the
// text and after each of `\n`, `\r`, U+2028, U+2029, `isLineStart`); `variable[1]`, `class` and
// `type` have none, so their `(^|\s)` holds at the start of the text only, and their
// `(?=\s|$)` at its end (a line terminator is `\s` anyway). Nothing has the `i` flag: `in`,
// `mx` and `$ttl` are plain text.
import { isLineStart, isLineTerminator, isSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const LF = 0x0a;
const CR = 0x0d;

/** `[ \t]` */
const isBlank = (c: number) => c === 0x20 || c === 0x09;

/** `;.*`: the first `;`, to the end of its line. */
const comment: Matcher = (text, from) => {
  const q = nextOccurrence(text, ";", from);
  if (q < 0) return null;
  return { index: q, length: nextLineEnd(text, q + 1) - q };
};

/**
 * The end of `"(?:\\.|[^"\\\r\n])*"` with its opening quote at `q`, or -1. The two
 * alternatives start with different characters (a backslash, anything but a quote, a backslash,
 * `\r`, `\n`), so the loop has one way through, and giving iterations back never leaves a quote
 * next: the string closes at the first quote the loop reaches, and fails where the loop stops
 * on something else (`\r`, `\n`, a backslash before a line terminator or at the end, the end).
 * U+2028 and U+2029 are in `[^"\\\r\n]` but not in `.`: a string goes on across them, an
 * escape can't take them. Where a scan from a position ends doesn't depend on the quote it
 * started from (`"\"\"\"…` unclosed: each quote scans the same tail), so it is memoized.
 */
function stringEnd(text: string, q: number): number {
  const n = text.length;
  return memoized(memo(text, "dns-zone-file-string"), q + 1, (k) => {
    if (k >= n) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === QUOTE) return { done: k + 1 };
    if (c === BACKSLASH) {
      if (k + 1 < n && !isLineTerminator(text.charCodeAt(k + 1))) return k + 2;
      return { done: -1 };
    }
    if (c === LF || c === CR) return { done: -1 };
    return k + 1;
  });
}

/** `"(?:\\.|[^"\\\r\n])*"`: the first quote that opens a closed string. */
const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    const end = stringEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/**
 * `(^\$ORIGIN[ \t]+)\S+` (m flag): `$ORIGIN` at a line start (at `from` or later), the longest
 * run of blanks, then the longest run of `\S`. Giving blanks back never helps (`\S+` can't
 * start on a blank), so a `$ORIGIN` followed by blanks and then other whitespace (`\v`, U+00A0,
 * a line break) or the end has none.
 */
const originVariable: Matcher = (text, from) => {
  const n = text.length;
  for (
    let q = nextOccurrence(text, "$ORIGIN", from);
    q >= 0;
    q = nextOccurrence(text, "$ORIGIN", q + 1)
  ) {
    if (!isLineStart(text, q)) continue;
    let k = q + 7;
    while (k < n && isBlank(text.charCodeAt(k))) k++;
    if (k === q + 7) continue;
    let e = k;
    while (e < n && !isSpace(text.charCodeAt(e))) e++;
    if (e > k) return { index: k, length: e - k };
  }
  return null;
};

/** Whether `(?=\s|$)` (no `m`) holds at `i`. */
const spaceOrEnd = (text: string, i: number) => i >= text.length || isSpace(text.charCodeAt(i));

/**
 * Whether `(^|\s)` (no `m`) holds before `s` with the lookbehind starting at `from` or later:
 * `^` at 0 (then `from` is 0), or a `\s` at `s - 1 >= from`.
 */
const afterSpace = (text: string, from: number, s: number) =>
  s === 0 ? from === 0 : s - 1 >= from && isSpace(text.charCodeAt(s - 1));

/** `(^|\s)@(?=\s|$)` */
const atVariable: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "@", from); q >= 0; q = nextOccurrence(text, "@", q + 1)) {
    if (afterSpace(text, from, q) && spaceOrEnd(text, q + 1)) return { index: q, length: 1 };
  }
  return null;
};

/**
 * `^\$(?:INCLUDE|ORIGIN|TTL)(?=\s|$)` (m flag): a `$` at a line start (at `from` or later), a
 * directive, then `\s` or the end (`$` with `m` also holds before a line terminator, which is
 * `\s`). No directive is a prefix of another.
 */
const keyword: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "$", from); q >= 0; q = nextOccurrence(text, "$", q + 1)) {
    if (!isLineStart(text, q)) continue;
    for (const w of ["INCLUDE", "ORIGIN", "TTL"]) {
      if (text.startsWith(w, q + 1) && spaceOrEnd(text, q + 1 + w.length))
        return { index: q, length: w.length + 1 };
    }
  }
  return null;
};

/** `\s` by table for ASCII. */
const SPACE = new Uint8Array(128);
for (let c = 0; c < 128; c++) SPACE[c] = isSpace(c) ? 1 : 0;
const space = (c: number) => (c < 128 ? SPACE[c] === 1 : isSpace(c));

/**
 * `(^|\s)(?:W1|W2|…)(?=\s|$)`: as the lookahead wants `\s` or the end right after the word and
 * no word holds `\s`, the one alternative that can match at a start is the whole run of `\S`
 * there (`AAAA` tries `A` first, whose lookahead fails on the next `A`; `NSAP-PTR` tries `NSAP`
 * first, which fails on `-`). A start is tried only where its first character starts a word
 * (all of them ASCII), and a run longer than the longest word is given up unread past it; the
 * run's words are looked up by first character and length.
 */
function spacedWord(list: readonly string[]): Matcher {
  const longest = Math.max(...list.map((w) => w.length));
  // by first character, then by length
  const byFirst: Array<Array<string[] | undefined> | undefined> = [];
  for (const w of list) ((byFirst[w.charCodeAt(0)] ??= [])[w.length] ??= []).push(w);
  /** The end of a word at `s` followed by `\s` or the end, or -1. */
  const at = (text: string, s: number): number => {
    const byLength = byFirst[text.charCodeAt(s)];
    if (!byLength) return -1;
    const n = text.length;
    const limit = Math.min(n, s + longest + 1);
    let e = s + 1;
    while (e < limit && !space(text.charCodeAt(e))) e++;
    if (e < n && !space(text.charCodeAt(e))) return -1;
    const words = byLength[e - s];
    if (words) for (const w of words) if (text.startsWith(w, s)) return e;
    return -1;
  };
  return (text, from) => {
    const n = text.length;
    if (from === 0 && n > 0) {
      const e = at(text, 0);
      if (e >= 0) return { index: 0, length: e };
    }
    for (let i = from; i < n - 1; i++) {
      // past printable ASCII (no space among it) in a tight loop
      let c = text.charCodeAt(i);
      while (c > 0x20 && c < 0x7f && ++i < n - 1) c = text.charCodeAt(i);
      if (!space(c)) continue;
      const s = i + 1;
      if (space(text.charCodeAt(s))) continue;
      const e = at(text, s);
      if (e >= 0) return { index: s, length: e - s };
      i = s;
    }
    return null;
  };
}

/**
 * `[()]`: the nearer of the next `(` and the next `)`, by lookup (a long run of one with the
 * other far away or missing would otherwise scan to it after every match).
 */
const punctuation: Matcher = (text, from) => {
  const a = nextOccurrence(text, "(", from);
  const b = nextOccurrence(text, ")", from);
  const q = a < 0 ? b : b < 0 ? a : Math.min(a, b);
  return q < 0 ? null : { index: q, length: 1 };
};

// https://tools.ietf.org/html/rfc1035#page-13
const CLASSES = ["CH", "CS", "HS", "IN"];

// https://en.wikipedia.org/wiki/List_of_DNS_record_types
const TYPES = [
  "A",
  "A6",
  "AAAA",
  "AFSDB",
  "APL",
  "ATMA",
  "CAA",
  "CDNSKEY",
  "CDS",
  "CERT",
  "CNAME",
  "DHCID",
  "DLV",
  "DNAME",
  "DNSKEY",
  "DS",
  "EID",
  "GID",
  "GPOS",
  "HINFO",
  "HIP",
  "IPSECKEY",
  "ISDN",
  "KEY",
  "KX",
  "LOC",
  "MAILA",
  "MAILB",
  "MB",
  "MD",
  "MF",
  "MG",
  "MINFO",
  "MR",
  "MX",
  "NAPTR",
  "NB",
  "NBSTAT",
  "NIMLOC",
  "NINFO",
  "NS",
  "NSAP",
  "NSAP-PTR",
  "NSEC",
  "NSEC3",
  "NSEC3PARAM",
  "NULL",
  "NXT",
  "OPENPGPKEY",
  "PTR",
  "PX",
  "RKEY",
  "RP",
  "RRSIG",
  "RT",
  "SIG",
  "SINK",
  "SMIMEA",
  "SOA",
  "SPF",
  "SRV",
  "SSHFP",
  "TA",
  "TKEY",
  "TLSA",
  "TSIG",
  "TXT",
  "UID",
  "UINFO",
  "UNSPEC",
  "URI",
  "WKS",
  "X25",
];

export const dnsZoneFile: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  variable: [{ match: originVariable }, { match: atVariable }],
  keyword: { match: keyword },
  class: { match: spacedWord(CLASSES), alias: "keyword" },
  type: { match: spacedWord(TYPES), alias: "keyword" },
  punctuation: { match: punctuation },
};

export const definition: LanguageDefinition = { prism: "dns-zone-file", grammar: dnsZoneFile };
