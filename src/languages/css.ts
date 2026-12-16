// CSS as Obsidian has it: prism-css.js extended by prism-css-extras.js (selector parts,
// hexcode, color, unit, number, function). Token types in Obsidian's order.
import { at, isBoundary, isDigit, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { oneOf, search } from "../core/match";
import { memo, memoized, nextBlockClose } from "../core/textindex";
import { COLOR_NAMES } from "./css-colors";
import { quotedEnd } from "./javascript";

function is(text: string, i: number, c: string): boolean {
  return i < text.length && text.charCodeAt(i) === c.charCodeAt(0);
}

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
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

const isLetter = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
/** `[\w-]` */
const isWordOrDash = (c: number) => c === 0x2d || isWord(c);
/** `[-\w]+` at `i`: the end, or -1. */
function dashWordsEnd(text: string, i: number): number {
  let k = i;
  while (k < text.length && isWordOrDash(text.charCodeAt(k))) k++;
  return k > i ? k : -1;
}

/**
 * A lookbehind `(^|[X])` followed by `core`: `core` at the text's start, or after a character
 * `allowed` accepts. Leftmost first.
 */
function afterStartOrChar(
  allowed: (c: number) => boolean,
  core: (text: string, at: number) => number,
  starts: (c: number) => boolean = () => true,
): Matcher {
  // `starts`: what the core's first character can be (a quick test before calling it)
  return (text, from) => {
    for (let s = from; s <= text.length; s++) {
      if (s === 0 && starts(at(text, 0))) {
        const end = core(text, 0);
        if (end >= 0) return { index: 0, length: end };
      }
      if (s + 1 > text.length) break;
      if (allowed(text.charCodeAt(s)) && starts(at(text, s + 1))) {
        const end = core(text, s + 1);
        if (end >= 0) return { index: s + 1, length: end - s - 1 };
      }
    }
    return null;
  };
}

// ------------------------------------------------------------------------------------- comment

/** `\/\*[\s\S]*?\*\/`: needs its `*\/` (no `$`). */
const comment: Matcher = (text, from) => {
  const q = text.indexOf("/*", from);
  if (q < 0) return null;
  // a later `/*` has no `*\/` after it either
  const close = nextBlockClose(text, q + 2);
  return close < 0 ? null : { index: q, length: close + 2 - q };
};

// ------------------------------------------------------------------------------------- atrule

/**
 * `@[\w-](?:[^;{\s"']|\s+(?!\s)|"…"|'…')*?(?:;|(?=\s*\{))`: as short as it can be, up to a `;`
 * (included) or to spaces and a `{` (not included).
 */
const atrule: Matcher = (text, from) => {
  const m = memo(text, "atrule");
  for (let q = text.indexOf("@", from); q >= 0; q = text.indexOf("@", q + 1)) {
    if (!isWordOrDash(at(text, q + 1))) continue;
    // where the at-rule from here ends doesn't depend on where it started: each position once
    const end = memoized(m, q + 2, (k) => {
      if (is(text, k, ";")) return { done: k + 1 };
      if (is(text, skipSpace(text, k), "{")) return { done: k };
      if (k >= text.length) return { done: -1 };
      const c = text.charCodeAt(k);
      if (isSpace(c)) return skipSpace(text, k);
      if (c === 0x22 || c === 0x27) {
        const e = quotedEnd(text, k);
        return e < 0 ? { done: -1 } : e;
      }
      return c === 0x7b ? { done: -1 } : k + 1;
    });
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** `^@[\w-]+` */
const rule: Matcher = (text, from) => {
  if (from !== 0 || !is(text, 0, "@")) return null;
  const e = dashWordsEnd(text, 1);
  return e < 0 ? null : { index: 0, length: e };
};

/**
 * `(?:[^()\s]|\s+(?![\s)])|\((?:[^()]|\([^()]*\))*\))+` at `i`, longest: the end, or -1. What
 * follows has to be `\s*\)`, which only the longest can have.
 */
function argumentsEnd(text: string, i: number): number {
  let k = i;
  while (k < text.length) {
    const c = text.charCodeAt(k);
    if (isSpace(c)) {
      const r = skipSpace(text, k);
      if (r < text.length && text.charCodeAt(r) === 0x29) break;
      k = r;
    } else if (c === 0x28) {
      const e = parens2End(text, k);
      if (e < 0) break;
      k = e;
    } else if (c === 0x29) break;
    else k++;
  }
  return k > i ? k : -1;
}

/** `\((?:[^()]|\([^()]*\))*\)` at `i`. */
function parens2End(text: string, i: number): number {
  let k = i + 1;
  for (;;) {
    const c = at(text, k);
    if (c < 0) return -1;
    if (c === 0x29) return k + 1;
    if (c === 0x28) {
      let m = k + 1;
      while (m < text.length && text.charCodeAt(m) !== 0x28 && text.charCodeAt(m) !== 0x29) m++;
      if (!is(text, m, ")")) return -1;
      k = m + 1;
    } else k++;
  }
}

/** `(\bselector\s*\(\s*(?![\s)]))ARGUMENTS(?=\s*\))` */
const selectorFunctionArgument: Matcher = (text, from) => {
  for (let s = text.indexOf("selector", from); s >= 0; s = text.indexOf("selector", s + 1)) {
    if (!isBoundary(text, s)) continue;
    const open = skipSpace(text, s + 8);
    if (!is(text, open, "(")) continue;
    const q = skipSpace(text, open + 1);
    if (q >= text.length || text.charCodeAt(q) === 0x29) continue;
    const e = argumentsEnd(text, q);
    if (e >= 0 && is(text, skipSpace(text, e), ")")) return { index: q, length: e - q };
  }
  return null;
};

/** `(^|[^\w-])(?:and|not|only|or)(?![\w-])` */
const mediaKeyword = afterStartOrChar(
  (c) => !isWordOrDash(c),
  (text, q) => {
    for (const w of ["and", "not", "only", "or"]) {
      if (text.startsWith(w, q) && !isWordOrDash(at(text, q + w.length))) return q + w.length;
    }
    return -1;
  },
);

// ---------------------------------------------------------------------------------------- url

/** `\burl\((?:"…"|'…'|(?:[^\\\r\n()"']|\\[\s\S])*)\)` (i flag) */
const url: Matcher = (text, from) =>
  search(text, from, (s) => {
    if (lower(at(text, s)) !== 0x75 || !isBoundary(text, s)) return null;
    if (!startsWithI(text, "url", s) || !is(text, s + 3, "(")) return null;
    const k = s + 4;
    const c = at(text, k);
    if (c === 0x22 || c === 0x27) {
      const e = quotedEnd(text, k);
      return e >= 0 && is(text, e, ")") ? { index: s, length: e + 1 - s } : null;
    }
    let e = k;
    while (e < text.length) {
      const d = text.charCodeAt(e);
      if (d === 0x5c) {
        if (e + 1 >= text.length) break;
        e += 2;
      } else if (d === 0x0d || d === 0x0a || d === 0x28 || d === 0x29 || d === 0x22 || d === 0x27)
        break;
      else e++;
    }
    return is(text, e, ")") ? { index: s, length: e + 1 - s } : null;
  });

const urlInside: Grammar = {
  // `^url` (i flag)
  function: {
    match: (text, from) =>
      from === 0 && startsWithI(text, "url", 0) ? { index: 0, length: 3 } : null,
  },
  // `^\(|\)$`
  punctuation: {
    match: (text, from) => {
      if (from === 0 && is(text, 0, "(")) return { index: 0, length: 1 };
      const last = text.length - 1;
      return last >= from && is(text, last, ")") ? { index: last, length: 1 } : null;
    },
  },
  // `^(?:"…"|'…')$`
  string: {
    match: (text, from) =>
      from === 0 && text.length > 0 && quotedEnd(text, 0) === text.length
        ? { index: 0, length: text.length }
        : null,
    alias: "url",
  },
};

// ----------------------------------------------------------------------------------- selectors

/** `:(?:after|before|first-letter|first-line|selection)|::[-\w]+` */
const pseudoElement: Matcher = (text, from) => {
  for (let s = text.indexOf(":", from); s >= 0; s = text.indexOf(":", s + 1)) {
    for (const w of ["after", "before", "first-letter", "first-line", "selection"]) {
      if (text.startsWith(w, s + 1)) return { index: s, length: 1 + w.length };
    }
    if (is(text, s + 1, ":")) {
      const e = dashWordsEnd(text, s + 2);
      if (e >= 0) return { index: s, length: e - s };
    }
  }
  return null;
};

/** `X[-\w]+` for a character X. */
function prefixed(prefix: string): Matcher {
  return (text, from) => {
    for (let s = text.indexOf(prefix, from); s >= 0; s = text.indexOf(prefix, s + 1)) {
      const e = dashWordsEnd(text, s + 1);
      if (e >= 0) return { index: s, length: e - s };
    }
    return null;
  };
}

/** `\[(?:[^[\]"']|("|')…\1)*\]` */
const attribute: Matcher = (text, from) => {
  for (let s = text.indexOf("[", from); s >= 0; s = text.indexOf("[", s + 1)) {
    let k = s + 1;
    while (k < text.length) {
      const c = text.charCodeAt(k);
      if (c === 0x22 || c === 0x27) {
        const e = quotedEnd(text, k);
        if (e < 0) break;
        k = e;
      } else if (c === 0x5b || c === 0x5d) break;
      else k++;
    }
    if (is(text, k, "]")) return { index: s, length: k + 1 - s };
  }
  return null;
};

/** `[-\w\xA0-￿]` without spaces (`(?!\s)[-\w\xA0-￿]`) */
const isNamePart = (c: number) => (c === 0x2d || isWord(c) || c >= 0xa0) && !isSpace(c);

const attributeInside: Grammar = {
  // `^\[|\]$`
  punctuation: {
    match: (text, from) => {
      if (from === 0 && is(text, 0, "[")) return { index: 0, length: 1 };
      const last = text.length - 1;
      return last >= from && is(text, last, "]") ? { index: last, length: 1 } : null;
    },
  },
  // `(\s)[si]$` (i flag)
  "case-sensitivity": {
    match: (text, from) => {
      const last = text.length - 1;
      const c = lower(at(text, last));
      return last - 1 >= from && (c === 0x73 || c === 0x69) && isSpace(text.charCodeAt(last - 1))
        ? { index: last, length: 1 }
        : null;
    },
    alias: "keyword",
  },
  // `^(\s*)(?:(?!\s)[-*\w\xA0-￿])*\|(?!=)`
  namespace: {
    match: (text, from) => {
      if (from !== 0) return null;
      const q = skipSpace(text, 0);
      let k = q;
      while (k < text.length && (isNamePart(text.charCodeAt(k)) || text.charCodeAt(k) === 0x2a))
        k++;
      return is(text, k, "|") && !is(text, k + 1, "=") ? { index: q, length: k + 1 - q } : null;
    },
    inside: {
      // `\|$`
      punctuation: {
        match: (text, from) => {
          const last = text.length - 1;
          return last >= from && is(text, last, "|") ? { index: last, length: 1 } : null;
        },
      },
    },
  },
  // `^(\s*)(?:(?!\s)[-\w\xA0-￿])+`
  "attr-name": {
    match: (text, from) => {
      if (from !== 0) return null;
      const q = skipSpace(text, 0);
      let k = q;
      while (k < text.length && isNamePart(text.charCodeAt(k))) k++;
      return k > q ? { index: q, length: k - q } : null;
    },
  },
  "attr-value": [
    // `("|')…\1`
    {
      match: (text, from) => {
        for (let i = from; i < text.length; i++) {
          const c = text.charCodeAt(i);
          if (c !== 0x22 && c !== 0x27) continue;
          const e = quotedEnd(text, i);
          if (e >= 0) return { index: i, length: e - i };
        }
        return null;
      },
    },
    // `(=\s*)(?:(?!\s)[-\w\xA0-￿])+(?=\s*$)`
    {
      match: (text, from) => {
        for (let s = text.indexOf("=", from); s >= 0; s = text.indexOf("=", s + 1)) {
          const q = skipSpace(text, s + 1);
          let k = q;
          while (k < text.length && isNamePart(text.charCodeAt(k))) k++;
          if (k > q && skipSpace(text, k) === text.length) return { index: q, length: k - q };
        }
        return null;
      },
    },
  ],
  // `[|~*^$]?=`
  operator: {
    match: (text, from) => {
      for (let s = from; s < text.length; s++) {
        const c = text.charCodeAt(s);
        if ("|~*^$".includes(text[s]!) && is(text, s + 1, "=")) return { index: s, length: 2 };
        if (c === 0x3d) return { index: s, length: 1 };
      }
      return null;
    },
  },
};

/** `(\(\s*)[+-]?\d*[\dn](?:\s*[+-]\s*\d+)?(?=\s*\))` */
const nthExpression: Matcher = (text, from) => {
  for (let o = text.indexOf("(", from); o >= 0; o = text.indexOf("(", o + 1)) {
    const q = skipSpace(text, o + 1);
    let k = q;
    if (is(text, k, "+") || is(text, k, "-")) k++;
    let d = k;
    while (d < text.length && isDigit(text.charCodeAt(d))) d++;
    // `\d*[\dn]`: the digits and an `n`, or the digits (the last one as `[\dn]`), or an `n`
    let e: number;
    if (is(text, d, "n")) e = d + 1;
    else if (d > k) e = d;
    else continue;
    // `(?:\s*[+-]\s*\d+)?`
    const sign = skipSpace(text, e);
    if (is(text, sign, "+") || is(text, sign, "-")) {
      const digits = skipSpace(text, sign + 1);
      let f = digits;
      while (f < text.length && isDigit(text.charCodeAt(f))) f++;
      if (f > digits && is(text, skipSpace(text, f), ")")) return { index: q, length: f - q };
    }
    if (is(text, skipSpace(text, e), ")")) return { index: q, length: e - q };
  }
  return null;
};

/** `(\(\s*)(?:even|odd)(?=\s*\))` (i flag) */
const nthWord: Matcher = (text, from) => {
  for (let o = text.indexOf("(", from); o >= 0; o = text.indexOf("(", o + 1)) {
    const q = skipSpace(text, o + 1);
    for (const w of ["even", "odd"]) {
      if (startsWithI(text, w, q) && is(text, skipSpace(text, q + w.length), ")"))
        return { index: q, length: w.length };
    }
  }
  return null;
};

/** `>|\+|~|\|\|` */
const combinator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x3e || c === 0x2b || c === 0x7e) return { index: s, length: 1 };
    if (c === 0x7c && is(text, s + 1, "|")) return { index: s, length: 2 };
  }
  return null;
};

const selectorInside: Grammar = {
  "pseudo-element": { match: pseudoElement },
  "pseudo-class": { match: prefixed(":") },
  class: { match: prefixed(".") },
  id: { match: prefixed("#") },
  attribute: { match: attribute, greedy: true, inside: attributeInside },
  "n-th": [
    {
      match: nthExpression,
      inside: {
        // `[\dn]+`
        number: {
          match: (text, from) => {
            for (let s = from; s < text.length; s++) {
              let e = s;
              while (
                e < text.length &&
                (isDigit(text.charCodeAt(e)) || text.charCodeAt(e) === 0x6e)
              )
                e++;
              if (e > s) return { index: s, length: e - s };
            }
            return null;
          },
        },
        operator: { match: oneOf("+-") },
      },
    },
    { match: nthWord },
  ],
  combinator: { match: combinator },
  punctuation: { match: oneOf("(),") },
};

/**
 * `(^|[{}\s])[^{}\s](?:[^{};"'\s]|\s+(?![\s{])|"…"|'…')*(?=\s*\{)`: a selector, up to the
 * spaces before its `{`.
 */
const selector = afterStartOrChar(
  (c) => c === 0x7b || c === 0x7d || isSpace(c),
  (text, q) => {
    const first = at(text, q);
    if (first < 0 || first === 0x7b || first === 0x7d || isSpace(first)) return -1;
    // the end from each position of the body doesn't depend on where the selector started (a
    // selector can start after any space, and without a `{` each would scan to the end)
    return memoized(memo(text, "selector"), q + 1, (k) => {
      if (k >= text.length) return { done: -1 };
      const c = text.charCodeAt(k);
      if (isSpace(c)) {
        const r = skipSpace(text, k);
        return r < text.length && text.charCodeAt(r) === 0x7b ? { done: k } : r;
      }
      if (c === 0x22 || c === 0x27) {
        const e = quotedEnd(text, k);
        return e < 0 ? { done: -1 } : e;
      }
      if (c === 0x7b) return { done: k };
      if (c === 0x7d || c === 0x3b) return { done: -1 };
      return k + 1;
    });
  },
);

// ------------------------------------------------------------------------------- values, names

/** `[-\w\xA0-￿]`: what can't come before a variable or a property. */
const isNameChar = (c: number) => c === 0x2d || isWord(c) || c >= 0xa0;

/** `(?!\s)[-_a-z\xA0-￿](?:(?!\s)[-\w\xA0-￿])*` (i flag) at `i`: the end, or -1. */
function cssNameEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c < 0 || isSpace(c)) return -1;
  if (!(c === 0x2d || c === 0x5f || isLetter(c) || c >= 0xa0)) return -1;
  let k = i + 1;
  while (k < text.length && isNamePart(text.charCodeAt(k))) k++;
  return k;
}

/** `(^|[^-\w\xA0-￿])--NAME` (i flag) */
const variable = afterStartOrChar(
  (c) => !isNameChar(c),
  (text, q) => (text.startsWith("--", q) ? cssNameEnd(text, q + 2) : -1),
  (c) => c === 0x2d,
);

/** `(^|[^-\w\xA0-￿])NAME(?=\s*:)` (i flag) */
const property = afterStartOrChar(
  (c) => !isNameChar(c),
  (text, q) => {
    const e = cssNameEnd(text, q);
    return e >= 0 && is(text, skipSpace(text, e), ":") ? e : -1;
  },
  (c) => c === 0x2d || c === 0x5f || isLetter(c) || c >= 0xa0,
);

/** `!important\b` (i flag) */
const important: Matcher = (text, from) => {
  for (let s = text.indexOf("!", from); s >= 0; s = text.indexOf("!", s + 1)) {
    if (startsWithI(text, "important", s + 1) && isBoundary(text, s + 10))
      return { index: s, length: 10 };
  }
  return null;
};

/** `(\s)[+\-*\/](?=\s)` */
const operator: Matcher = (text, from) => {
  for (let s = from; s + 2 < text.length; s++) {
    if (!isSpace(text.charCodeAt(s))) continue;
    const c = text.charCodeAt(s + 1);
    if ((c === 0x2b || c === 0x2d || c === 0x2a || c === 0x2f) && isSpace(text.charCodeAt(s + 2)))
      return { index: s + 1, length: 1 };
  }
  return null;
};

const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

/** `\B#[\da-f]{3,8}\b` (i flag) */
const hexcode: Matcher = (text, from) => {
  for (let s = text.indexOf("#", from); s >= 0; s = text.indexOf("#", s + 1)) {
    // \B before a `#`: no word character before it
    const before = at(text, s - 1);
    if (before >= 0 && isWord(before)) continue;
    let e = s + 1;
    while (e < text.length && isHex(text.charCodeAt(e))) e++;
    const n = e - s - 1;
    if (n >= 3 && n <= 8 && !isWord(at(text, e))) return { index: s, length: e - s };
  }
  return null;
};

/** `(^|[^\w-])(?:COLOR NAMES)(?![\w-])` (i flag): the whole run of `[\w-]` is a name. */
const colorName = afterStartOrChar(
  (c) => !isWordOrDash(c),
  (text, q) => {
    if (!isLetter(at(text, q))) return -1;
    let e = q;
    while (e < text.length && isWordOrDash(text.charCodeAt(e))) e++;
    let name = "";
    for (let k = q; k < e; k++) name += String.fromCharCode(lower(text.charCodeAt(k)));
    return COLOR_NAMES.has(name) ? e : -1;
  },
  isLetter,
);

/** `\s*\d{1,3}` + `%?` (if `percent`) + `\s*`, at `i`: the end, or -1. */
function component(text: string, i: number, percent: boolean): number {
  const d = skipSpace(text, i);
  let e = d;
  while (e < text.length && isDigit(text.charCodeAt(e))) e++;
  if (e === d || e - d > 3) return -1;
  if (percent && is(text, e, "%")) e++;
  return skipSpace(text, e);
}

/** `\s*\)\B` at `i`: the end, or -1. */
function closeEnd(text: string, i: number): number {
  const k = skipSpace(text, i);
  return is(text, k, ")") && !isWord(at(text, k + 1)) ? k + 1 : -1;
}

/** The alpha of `rgba()`/`hsla()`: `\s*(?:0|0?\.\d+|1)\s*\)\B` at `i`. */
function alphaEnd(text: string, i: number): number {
  const k = skipSpace(text, i);
  if (is(text, k, "0")) {
    const e = closeEnd(text, k + 1);
    if (e >= 0) return e;
  }
  const dot = is(text, k, "0") && is(text, k + 1, ".") ? k + 1 : is(text, k, ".") ? k : -1;
  if (dot >= 0) {
    let e = dot + 1;
    while (e < text.length && isDigit(text.charCodeAt(e))) e++;
    if (e > dot + 1) {
      const end = closeEnd(text, e);
      if (end >= 0) return end;
    }
  }
  if (is(text, k, "1")) return closeEnd(text, k + 1);
  return -1;
}

/** `\b(?:hsl|rgb)\(…\)\B|\b(?:hsl|rgb)a\(…\)\B` (i flag) */
const colorFunction: Matcher = (text, from) =>
  search(text, from, (s) => {
    const c = lower(at(text, s));
    if ((c !== 0x68 && c !== 0x72) || !isBoundary(text, s)) return null;
    if (!startsWithI(text, "hsl", s) && !startsWithI(text, "rgb", s)) return null;
    const three = (k: number) => {
      const a = component(text, k, false);
      if (a < 0 || !is(text, a, ",")) return -1;
      const b = component(text, a + 1, true);
      if (b < 0 || !is(text, b, ",")) return -1;
      return component(text, b + 1, true);
    };
    if (is(text, s + 3, "(")) {
      const e = three(s + 4);
      const end = e >= 0 ? closeEnd(text, e) : -1;
      if (end >= 0) return { index: s, length: end - s };
    }
    if (lower(at(text, s + 3)) === 0x61 && is(text, s + 4, "(")) {
      const e = three(s + 5);
      if (e >= 0 && is(text, e, ",")) {
        const end = alphaEnd(text, e + 1);
        if (end >= 0) return { index: s, length: end - s };
      }
    }
    return null;
  });

/** `\\[\da-f]{1,8}` (i flag) */
const entity: Matcher = (text, from) => {
  for (let s = text.indexOf("\\", from); s >= 0; s = text.indexOf("\\", s + 1)) {
    let e = s + 1;
    while (e < text.length && e - s <= 8 && isHex(text.charCodeAt(e))) e++;
    if (e > s + 1) return { index: s, length: e - s };
  }
  return null;
};

/** `(\b\d+)(?:%|[a-z]+(?![\w-]))`: the unit after a number (lower case: no i flag). */
const unit: Matcher = (text, from) =>
  search(text, from, (s) => {
    if (!isDigit(at(text, s)) || !isBoundary(text, s)) return null;
    let d = s + 1;
    while (d < text.length && isDigit(text.charCodeAt(d))) d++;
    if (is(text, d, "%")) return { index: d, length: 1 };
    let e = d;
    while (e < text.length && text.charCodeAt(e) >= 0x61 && text.charCodeAt(e) <= 0x7a) e++;
    return e > d && !isWordOrDash(at(text, e)) ? { index: d, length: e - d } : null;
  });

/** `-?(?:\d+(?:\.\d+)?|\.\d+)` at `i`: the end, or -1. */
function cssNumberEnd(text: string, i: number): number {
  const at0 = (k: number) => {
    if (isDigit(at(text, k))) {
      let e = k + 1;
      while (e < text.length && isDigit(text.charCodeAt(e))) e++;
      if (is(text, e, ".") && isDigit(at(text, e + 1))) {
        e += 2;
        while (e < text.length && isDigit(text.charCodeAt(e))) e++;
      }
      return e;
    }
    if (is(text, k, ".") && isDigit(at(text, k + 1))) {
      let e = k + 2;
      while (e < text.length && isDigit(text.charCodeAt(e))) e++;
      return e;
    }
    return -1;
  };
  if (is(text, i, "-")) {
    const e = at0(i + 1);
    if (e >= 0) return e;
  }
  return at0(i);
}

/** `(^|[^\w.-])-?(?:\d+(?:\.\d+)?|\.\d+)` */
const number = afterStartOrChar(
  (c) => !isWord(c) && c !== 0x2e && c !== 0x2d,
  cssNumberEnd,
  (c) => isDigit(c) || c === 0x2e || c === 0x2d,
);

const isFunctionChar = (c: number) => c === 0x2d || isDigit(c) || isLetter(c);

/** `(^|[^-a-z0-9])[-a-z0-9]+(?=\()` (i flag) */
const fn = afterStartOrChar(
  (c) => !isFunctionChar(c),
  (text, q) => {
    let e = q;
    while (e < text.length && isFunctionChar(text.charCodeAt(e))) e++;
    return e > q && is(text, e, "(") ? e : -1;
  },
  isFunctionChar,
);

/** `[\w-]+(?=\()` */
const colorFunctionName: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isWordOrDash(text.charCodeAt(s))) continue;
    let e = s;
    while (e < text.length && isWordOrDash(text.charCodeAt(e))) e++;
    if (is(text, e, "(")) return { index: s, length: e - s };
    s = e;
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

export const css: Grammar = {};

const unitPattern = { match: unit };
const numberPattern = { match: number };

Object.assign(css, {
  comment: { match: comment },
  atrule: {
    match: atrule,
    inside: {
      rule: { match: rule },
      "selector-function-argument": {
        match: selectorFunctionArgument,
        alias: "selector",
        inside: selectorInside,
      },
      keyword: { match: mediaKeyword },
      rest: css,
    },
  },
  url: { match: url, greedy: true, inside: urlInside },
  selector: { match: selector, inside: selectorInside },
  string: {
    match: (text: string, from: number): Match | null => {
      for (let i = from; i < text.length; i++) {
        const c = text.charCodeAt(i);
        if (c !== 0x22 && c !== 0x27) continue;
        const e = quotedEnd(text, i);
        if (e >= 0) return { index: i, length: e - i };
      }
      return null;
    },
    greedy: true,
  },
  variable: { match: variable },
  property: { match: property },
  important: { match: important },
  operator: { match: operator },
  hexcode: { match: hexcode, alias: "color" },
  color: [
    { match: colorName },
    {
      match: colorFunction,
      inside: {
        unit: unitPattern,
        number: numberPattern,
        function: { match: colorFunctionName },
        punctuation: { match: oneOf("(),") },
      },
    },
  ],
  entity: { match: entity },
  unit: unitPattern,
  number: numberPattern,
  function: { match: fn },
  punctuation: { match: oneOf("(){};:,") },
} satisfies Grammar);

/**
 * CSS's matchers and building blocks, for the languages built on CSS (SCSS, Sass, Less, …):
 * reuse them where Prism's copy of CSS has the same regex.
 */
export const cssMatchers = {
  comment,
  atrule,
  rule,
  selectorFunctionArgument,
  mediaKeyword,
  url,
  selector,
  string: (css.string as Pattern).match,
  variable,
  property,
  important,
  operator,
  hexcode,
  colorName,
  colorFunction,
  colorFunctionName,
  entity,
  unit,
  number,
  fn,
  afterStartOrChar,
  cssNameEnd,
  cssNumberEnd,
  selectorInside,
  urlInside,
};
