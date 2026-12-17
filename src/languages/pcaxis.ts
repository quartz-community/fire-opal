// PC-Axis (statistical data files: `KEY=values;`) as Obsidian has it: prism-pcaxis.js (no other
// component changes it, no hook). Token types in Obsidian's order; `keyword` and `tlist` are
// greedy. No pattern has a flag: `^` is the start of the text (greedy) or of the fragment.
import { isDigit, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, memoized, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const QUOTE = 0x22;
const COMMA = 0x2c;
const OPEN = 0x28;
const CLOSE = 0x29;
const BRACKET_OPEN = 0x5b;
const BRACKET_CLOSE = 0x5d;
const MINUS = 0x2d;
const EQUALS = 0x3d;

function is(text: string, i: number, c: number): boolean {
  return i < text.length && text.charCodeAt(i) === c;
}

/** `[-A-Z\d]` */
function isKeyChar(c: number): boolean {
  return c === MINUS || (c >= 0x41 && c <= 0x5a) || isDigit(c);
}

/** `[-\w]` */
function isLangChar(c: number): boolean {
  return c === MINUS || isWord(c);
}

/** The end of `"[^"]*"` whose opening quote is at `q`, or -1 (no closing quote). */
function quotedEnd(text: string, q: number): number {
  const close = nextOccurrence(text, '"', q + 1);
  return close < 0 ? -1 : close + 1;
}

/** `"[^"]*"`: the first quote that has a closing one (a later quote has none either). */
const quoted: Matcher = (text, from) => {
  const s = nextOccurrence(text, '"', from);
  if (s < 0) return null;
  const end = quotedEnd(text, s);
  return end < 0 ? null : { index: s, length: end - s };
};

/**
 * The end of `(?:,\s*"[^"]*")*` (keyword's sub-keys; `spaced`: tlist's `(?:\s*,\s*"[^"]*")*`)
 * from `e`. Giving repetitions back never helps (a `,` follows, where `)` or `=` is needed). Where
 * the loop ends doesn't depend on where it started, so long loops are memoized (one memo each).
 */
function listEnd(text: string, e: number, spaced: boolean): number {
  return memoized(memo(text, spaced ? "pcaxis-tlist-items" : "pcaxis-keyword-items"), e, (p) => {
    const j = spaced ? skipSpace(text, p) : p;
    if (!is(text, j, COMMA)) return { done: p };
    const q = skipSpace(text, j + 1);
    if (!is(text, q, QUOTE)) return { done: p };
    const end = quotedEnd(text, q);
    return end < 0 ? { done: p } : end;
  });
}

/**
 * The end of the keyword's core at `s` (after `(?:^|;)\s*`), or -1:
 * `[-A-Z\d]+(?:\s*\[[-\w]+\])?(?:\s*\("[^"]*"(?:,\s*"[^"]*")*\))?(?=\s*=)`. Every choice is
 * forced: the name takes all its characters (one given back is followed by a name character,
 * where `[`, `(` or `=` is needed), and an optional group that could match but is skipped leaves
 * its `[` or `(` where the next part needs something else.
 */
function keywordEnd(text: string, s: number): number {
  let pos = s;
  while (pos < text.length && isKeyChar(text.charCodeAt(pos))) pos++;
  if (pos === s) return -1;
  // (?:\s*\[[-\w]+\])?
  let k = skipSpace(text, pos);
  if (is(text, k, BRACKET_OPEN)) {
    let w = k + 1;
    while (w < text.length && isLangChar(text.charCodeAt(w))) w++;
    if (w > k + 1 && is(text, w, BRACKET_CLOSE)) pos = w + 1;
  }
  // (?:\s*\("[^"]*"(?:,\s*"[^"]*")*\))?
  k = skipSpace(text, pos);
  if (is(text, k, OPEN) && is(text, k + 1, QUOTE)) {
    const first = quotedEnd(text, k + 1);
    if (first >= 0) {
      const e = listEnd(text, first, false);
      if (is(text, e, CLOSE)) pos = e + 1;
    }
  }
  // (?=\s*=)
  return is(text, skipSpace(text, pos), EQUALS) ? pos : -1;
}

/**
 * `((?:^|;)\s*)` + the keyword (greedy): starts at the start of the text, then at each `;` (the
 * lookbehind's `\s*` takes every space: the name can't start with one).
 */
const keyword: Matcher = (text, from) => {
  if (from === 0) {
    const s = skipSpace(text, 0);
    const end = keywordEnd(text, s);
    if (end >= 0) return { index: s, length: end - s };
  }
  for (let p = nextOccurrence(text, ";", from); p >= 0; p = nextOccurrence(text, ";", p + 1)) {
    const s = skipSpace(text, p + 1);
    const end = keywordEnd(text, s);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/** `^[-A-Z\d]+` */
const keywordName: Matcher = (text, from) => {
  if (from !== 0) return null;
  let e = 0;
  while (e < text.length && isKeyChar(text.charCodeAt(e))) e++;
  return e > 0 ? { index: 0, length: e } : null;
};

/** `^(\s*)\[[-\w]+\]` */
const language: Matcher = (text, from) => {
  if (from !== 0) return null;
  const s = skipSpace(text, 0);
  if (!is(text, s, BRACKET_OPEN)) return null;
  let w = s + 1;
  while (w < text.length && isLangChar(text.charCodeAt(w))) w++;
  return w > s + 1 && is(text, w, BRACKET_CLOSE) ? { index: s, length: w + 1 - s } : null;
};

/** `^\[|\]$` */
const bracket: Matcher = (text, from) => {
  if (from === 0 && is(text, 0, BRACKET_OPEN)) return { index: 0, length: 1 };
  const last = text.length - 1;
  return last >= from && is(text, last, BRACKET_CLOSE) ? { index: last, length: 1 } : null;
};

/** `[-\w]+` */
const langName: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    if (!isLangChar(text.charCodeAt(i))) continue;
    let e = i + 1;
    while (e < text.length && isLangChar(text.charCodeAt(e))) e++;
    return { index: i, length: e - i };
  }
  return null;
};

/** `^(\s*)\S[\s\S]*`: the rest of the fragment from its first character that isn't a space. */
const subKey: Matcher = (text, from) => {
  if (from !== 0) return null;
  const s = skipSpace(text, 0);
  return s < text.length ? { index: s, length: text.length - s } : null;
};

/** `^\(|\)$|,` */
const subKeyPunctuation: Matcher = (text, from) => {
  const last = text.length - 1;
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if ((c === OPEN && i === 0) || (c === CLOSE && i === last) || c === COMMA)
      return { index: i, length: 1 };
  }
  return null;
};

/**
 * The end of the tlist at `s` (after `TLIST`), or -1:
 * `\s*\(\s*\w+(?:(?:\s*,\s*"[^"]*")+|\s*,\s*"[^"]*"-"[^"]*")?\s*\)`. Both alternatives start with
 * the same item; the first needs `)` after its last item, the second `-"…"` right after the
 * first. Skipping the group leaves a `,` where `)` is needed.
 */
function tlistEnd(text: string, s: number): number {
  let k = skipSpace(text, s);
  if (!is(text, k, OPEN)) return -1;
  k = skipSpace(text, k + 1);
  let w = k;
  while (w < text.length && isWord(text.charCodeAt(w))) w++;
  if (w === k) return -1;
  const j = skipSpace(text, w);
  if (is(text, j, COMMA)) {
    const q = skipSpace(text, j + 1);
    const first = is(text, q, QUOTE) ? quotedEnd(text, q) : -1;
    if (first >= 0) {
      const c = skipSpace(text, listEnd(text, first, true));
      if (is(text, c, CLOSE)) return c + 1;
      if (is(text, first, MINUS) && is(text, first + 1, QUOTE)) {
        const second = quotedEnd(text, first + 1);
        if (second >= 0) {
          const c2 = skipSpace(text, second);
          if (is(text, c2, CLOSE)) return c2 + 1;
        }
      }
    }
  }
  return is(text, j, CLOSE) ? j + 1 : -1;
}

/** `TLIST…` (greedy) */
const tlist: Matcher = (text, from) => {
  for (
    let s = nextOccurrence(text, "TLIST", from);
    s >= 0;
    s = nextOccurrence(text, "TLIST", s + 1)
  ) {
    const end = tlistEnd(text, s + 5);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/** `^TLIST` */
const tlistFunction: Matcher = (text, from) =>
  from === 0 && text.startsWith("TLIST") ? { index: 0, length: 5 } : null;

/** `^(\s*\(\s*)\w+` */
const tlistProperty: Matcher = (text, from) => {
  if (from !== 0) return null;
  let k = skipSpace(text, 0);
  if (!is(text, k, OPEN)) return null;
  k = skipSpace(text, k + 1);
  let w = k;
  while (w < text.length && isWord(text.charCodeAt(w))) w++;
  return w > k ? { index: k, length: w - k } : null;
};

/**
 * `(^|\s)\d+(?:\.\d+)?(?!\S)`. The digits take all of theirs (one given back leaves a digit,
 * which `(?!\S)` refuses and `\.` doesn't take); the fraction is taken when a space or the end
 * follows it, else skipped, and then a `.` follows the digits: no match at that start.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    if (!isDigit(text.charCodeAt(i))) continue;
    if (i === 0 ? from !== 0 : i - 1 < from || !isSpace(text.charCodeAt(i - 1))) continue;
    let d = i + 1;
    while (d < n && isDigit(text.charCodeAt(d))) d++;
    if (is(text, d, 0x2e) && d + 1 < n && isDigit(text.charCodeAt(d + 1))) {
      let f = d + 2;
      while (f < n && isDigit(text.charCodeAt(f))) f++;
      if (f === n || isSpace(text.charCodeAt(f))) return { index: i, length: f - i };
    }
    if (d === n || isSpace(text.charCodeAt(d))) return { index: i, length: d - i };
    i = d - 1;
  }
  return null;
};

/** `NO|YES` */
const boolean: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x4e && is(text, i + 1, 0x4f)) return { index: i, length: 2 };
    if (c === 0x59 && text.startsWith("YES", i)) return { index: i, length: 3 };
  }
  return null;
};

export const pcaxis: Grammar = {
  string: { match: quoted },
  keyword: {
    match: keyword,
    greedy: true,
    inside: {
      keyword: { match: keywordName },
      language: {
        match: language,
        inside: {
          punctuation: { match: bracket },
          property: { match: langName },
        },
      },
      "sub-key": {
        match: subKey,
        inside: {
          parameter: { match: quoted, alias: "property" },
          punctuation: { match: subKeyPunctuation },
        },
      },
    },
  },
  operator: { match: oneOf("=") },
  tlist: {
    match: tlist,
    greedy: true,
    inside: {
      function: { match: tlistFunction },
      property: { match: tlistProperty },
      string: { match: quoted },
      punctuation: { match: oneOf("(),") },
      operator: { match: oneOf("-") },
    },
  },
  punctuation: { match: oneOf(";,") },
  number: { match: number },
  boolean: { match: boolean },
};

export const definition: LanguageDefinition = { prism: "pcaxis", grammar: pcaxis };
