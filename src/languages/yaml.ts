// YAML as Obsidian has it: prism-yaml.js (no other component changes it, no hook). Token types
// in Obsidian's order.
//
// Most patterns share two parts:
// - PROPS, YAML's node properties: `TAG(?:[ \t]+ANCHOR)?|ANCHOR(?:[ \t]+TAG)?`, where
//   TAG = `!(?:<[\w\-%#;/?:@&=+$,.!~*'()[\]]+>|(?:[a-zA-Z\d-]*!)?[\w\-%#;/?:@&=+$.~*'()]+)?` and
//   ANCHOR = `[*&][^\s[\]{},]+`. Wherever PROPS is used, `[ \t]+` follows it, and none of the
//   characters a TAG or ANCHOR ends with is a space or tab: of all the ends the regex can give
//   PROPS, only those followed by a space or tab can succeed, and those are the longest runs.
// - The value lookbehind `[:\-,[{]\s*(?:\s PROPS [ \t]+)?`: the greedy `\s*` runs to the first
//   non-space; the value is tried there first, then (one space given back for the `\s`) PROPS
//   there. Giving back more spaces leaves a space where PROPS or the value would start.
// `scalar` and the greedy `string` are found from what follows the lookbehind (`|`/`>`, a quote)
// back (`searchBack`); the other values scan forward for a lookbehind character.
import { isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import type { LanguageDefinition } from "./definition";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";

const code = (text: string, i: number) => (i >= 0 && i < text.length ? text.charCodeAt(i) : -1);

/** A table of ASCII characters. */
function table(chars: string): Uint8Array {
  const t = new Uint8Array(128);
  for (const ch of chars) t[ch.charCodeAt(0)] = 1;
  return t;
}
const has = (t: Uint8Array, c: number) => c >= 0 && c < 128 && t[c] === 1;

/** `[ \t]` */
const isBlank = (c: number) => c === 0x20 || c === 0x09;

/** The end of the `[ \t]*` that starts at `i`. */
function skipBlank(text: string, i: number): number {
  while (i < text.length && isBlank(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the `\s*` that starts at `i`. */
function skipSpaces(text: string, i: number): number {
  while (i < text.length && isSpace(text.charCodeAt(i))) i++;
  return i;
}

/** `\s` with the common characters first. */
const space = (c: number) => c === 0x20 || (c <= 0x0d && c >= 0x09) || (c >= 0xa0 && isSpace(c));

/** `\r` or `\n` (`[^\r\n]` takes U+2028 and U+2029, `.` doesn't). */
const isCrLf = (c: number) => c === 0x0a || c === 0x0d;

/** The end of `[^\r\n]*` from `i`. */
function crLfEnd(text: string, i: number): number {
  while (i < text.length && !isCrLf(text.charCodeAt(i))) i++;
  return i;
}

// ---- tags and anchors ----

/** `[\w\-%#;/?:@&=+$.~*'()]` */
const TAG_PUNCT = table("-%#;/?:@&=+$.~*'()");
const isTagChar = (c: number) => (c >= 0 && isWord(c)) || has(TAG_PUNCT, c);
/** `[\w\-%#;/?:@&=+$,.!~*'()[\]]` */
const URI_PUNCT = table("-%#;/?:@&=+$,.!~*'()[]");
const isUriChar = (c: number) => (c >= 0 && isWord(c)) || has(URI_PUNCT, c);
/** `[a-zA-Z\d-]` */
const isHandleChar = (c: number) => c >= 0 && c !== 0x5f && (isWord(c) || c === 0x2d);

/**
 * The ends TAG can have at `p` (a `!`), in the regex's order: `!<…>`, the longest
 * `![a-zA-Z\d-]*!x+`, the longest `!x+`, `!`. Shorter `x+` runs are left out: they are followed by
 * another tag character, which neither a standalone tag (it takes the first) nor `[ \t]+` (after
 * PROPS) accepts.
 */
function tagEnds(text: string, p: number): number[] {
  const ends: number[] = [];
  if (code(text, p + 1) === 0x3c) {
    let k = p + 2;
    while (isUriChar(code(text, k))) k++;
    if (k > p + 2 && code(text, k) === 0x3e) ends.push(k + 1);
  }
  let k = p + 1;
  while (isHandleChar(code(text, k))) k++;
  if (code(text, k) === 0x21) {
    let j = k + 1;
    while (isTagChar(code(text, j))) j++;
    if (j > k + 1) ends.push(j);
  }
  let j = p + 1;
  while (isTagChar(code(text, j))) j++;
  if (j > p + 1) ends.push(j);
  ends.push(p + 1);
  return ends;
}

/** `[^\s[\]{},]` */
const ANCHOR_STOP = table("[]{},");
const isAnchorChar = (c: number) => c >= 0 && !isSpace(c) && !has(ANCHOR_STOP, c);
const isAnchorStart = (c: number) => c === 0x2a || c === 0x26;

/** `[*&][^\s[\]{},]+` at `p` (a `*` or `&`): the (longest) end, or -1. */
function anchorEnd(text: string, p: number): number {
  let k = p + 1;
  while (isAnchorChar(code(text, k))) k++;
  return k > p + 1 ? k : -1;
}

/**
 * PROPS at `p`, followed by `[ \t]`: calls `then` with each end in the regex's order until it
 * returns true (then true), else false.
 */
function props(text: string, p: number, then: (end: number) => boolean): boolean {
  const c = code(text, p);
  if (c === 0x21) {
    for (const e of tagEnds(text, p)) {
      if (!isBlank(code(text, e))) continue;
      // `(?:[ \t]+ANCHOR)?`, tried first
      const s = skipBlank(text, e);
      if (isAnchorStart(code(text, s))) {
        const a = anchorEnd(text, s);
        if (a >= 0 && isBlank(code(text, a)) && then(a)) return true;
      }
      if (then(e)) return true;
    }
    return false;
  }
  if (isAnchorStart(c)) {
    const a = anchorEnd(text, p);
    if (a < 0 || !isBlank(code(text, a))) return false;
    // `(?:[ \t]+TAG)?`, tried first
    const s = skipBlank(text, a);
    if (code(text, s) === 0x21) {
      for (const e of tagEnds(text, s)) if (isBlank(code(text, e)) && then(e)) return true;
    }
    return then(a);
  }
  return false;
}

const isPropsStart = (c: number) => c === 0x21 || isAnchorStart(c);

// ---- quoted strings ----

/**
 * `"(?:[^"\\\r\n]|\\.)*"` (or with `'`) at `q`: the end, or -1. A scan from a position inside
 * ends where it ends whatever the start: memoized.
 */
function quotedEnd(text: string, q: number): number {
  const quote = text.charCodeAt(q);
  return memoized(memo(text, quote === 0x22 ? "yaml-dq" : "yaml-sq"), q + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === quote) return { done: k + 1 };
    if (c === 0x5c) {
      return k + 1 < text.length && !isLineTerminator(text.charCodeAt(k + 1))
        ? k + 2
        : { done: -1 };
    }
    return isCrLf(c) ? { done: -1 } : k + 1;
  });
}

const isQuote = (c: number) => c === 0x22 || c === 0x27;

// ---- the shared lookbehind `[…]\s*(?:\s PROPS [ \t]+)?` ----

/**
 * The regex's match for a lookbehind character at `s`: `\s*` to the first non-space `w`, where
 * `at` is tried first, then (one space given back) PROPS at `w` and `at` after its `[ \t]+`.
 * `at(j)` returns the end of what follows the lookbehind at `j`, or -1.
 */
function afterLookbehind(text: string, s: number, at: (j: number) => number): Match | null {
  const n = text.length;
  let w = s + 1;
  while (w < n && space(text.charCodeAt(w))) w++;
  const e = at(w);
  if (e >= 0) return { index: w, length: e - w };
  if (w > s + 1 && isPropsStart(code(text, w))) {
    let found: Match | null = null;
    props(text, w, (p) => {
      const j = skipBlank(text, p);
      const end = at(j);
      if (end < 0) return false;
      found = { index: j, length: end - j };
      return true;
    });
    return found;
  }
  return null;
}

/**
 * The lookbehind characters (`before`, at `from` or later) whose lookbehind can end at `j`, in
 * ascending order: the text between them and `j` is `\s*`, or `\s+X[ \t]+`, or
 * `\s+X[ \t]+Y[ \t]+`, with X and Y runs of non-spaces (PROPS is one or two such runs: a tag or
 * an anchor holds no space and is followed by `[ \t]+`).
 */
function lookbehindsBefore(text: string, j: number, from: number, before: Uint8Array): number[] {
  const out: number[] = [];
  const isBefore = (p: number) => p >= from && has(before, text.charCodeAt(p));
  // `\s*`
  let p = j - 1;
  while (p >= from && space(text.charCodeAt(p))) p--;
  const direct = isBefore(p) ? p : -1;
  // PROPS and `[ \t]+`: a run of non-spaces ending at `p`, after blanks
  if (p < j - 1 && isBlank(text.charCodeAt(j - 1))) {
    let q = j - 1;
    while (q >= from && isBlank(text.charCodeAt(q))) q--;
    if (q >= from && !space(text.charCodeAt(q)))
      out.push(...lookbehindsBeforeRun(text, q, from, before));
  }
  if (direct >= 0) out.push(direct);
  return out;
}

/**
 * The lookbehind characters (at `from` or later) whose PROPS ends with the run of non-spaces
 * that holds `i`, in ascending order: `\s+` before the run, or `\s+X[ \t]+` before it.
 */
function lookbehindsBeforeRun(text: string, i: number, from: number, before: Uint8Array): number[] {
  const isBefore = (p: number) => p >= from && has(before, text.charCodeAt(p));
  let b = i;
  while (b >= from && !space(text.charCodeAt(b))) b--;
  if (b < from) return [];
  // the run is PROPS: `\s+` before it
  let p = b;
  while (p >= from && space(text.charCodeAt(p))) p--;
  const one = isBefore(p) ? p : -1;
  // the run is PROPS' second part: `[ \t]+`, a run, `\s+`
  let two = -1;
  let q = b;
  while (q >= from && isBlank(text.charCodeAt(q))) q--;
  if (q < b && q >= from && !space(text.charCodeAt(q))) {
    let a = q;
    while (a >= from && !space(text.charCodeAt(a))) a--;
    if (a >= from) {
      let r = a;
      while (r >= from && space(text.charCodeAt(r))) r--;
      if (isBefore(r)) two = r;
    }
  }
  const out: number[] = [];
  if (two >= 0) out.push(two);
  if (one >= 0) out.push(one);
  return out;
}

/**
 * The leftmost match of `[before]\s*(?:\s PROPS [ \t]+)?` + `at`, found from what follows the
 * lookbehind: each `j` that `next` gives (ascending; `at` can only succeed at one of them) is
 * walked back to its lookbehind characters, tried left to right. Why the first success `s` is
 * the leftmost: a successful lookbehind further left whose `j` came earlier would have been
 * found first, so its `j` comes later, and then `s` lies between it and its `j`, inside its
 * PROPS (an anchor holds `:` and `#`: `: &a:"x"#b "y"`). Those lookbehinds, before the run of
 * non-spaces that holds `s`, are tried first.
 */
function searchBack(
  text: string,
  from: number,
  before: Uint8Array,
  next: (i: number) => number,
  at: (j: number) => number,
): Match | null {
  for (let j = next(from + 1); j >= 0; j = next(j + 1)) {
    for (const s of lookbehindsBefore(text, j, from, before)) {
      const m = afterLookbehind(text, s, at);
      if (!m) continue;
      for (const t of lookbehindsBeforeRun(text, s, from, before)) {
        const left = afterLookbehind(text, t, at);
        if (left) return left;
      }
      return m;
    }
  }
  return null;
}

// ---- scalar ----

const isScalarIndicator = (c: number) => c === 0x7c || c === 0x3e;

/**
 * `[ \t]*(?:((?:\r?\n|\r)[ \t]+)\S[^\r\n]*(?:\2[^\r\n]+)*)` at `k`: the end, or -1. Every
 * quantifier here is either followed by what it can't take or ends the regex: one way.
 */
function scalarBody(text: string, k: number): number {
  const n = skipBlank(text, k);
  const c = code(text, n);
  let i: number;
  if (c === 0x0d) i = code(text, n + 1) === 0x0a ? n + 2 : n + 1;
  else if (c === 0x0a) i = n + 1;
  else return -1;
  const t = skipBlank(text, i);
  if (t === i || t >= text.length || isSpace(text.charCodeAt(t))) return -1;
  const indent = text.slice(n, t);
  let e = crLfEnd(text, t);
  while (text.startsWith(indent, e)) {
    const s = e + indent.length;
    if (s >= text.length || isCrLf(text.charCodeAt(s))) break;
    e = crLfEnd(text, s);
  }
  return e;
}

/** `[\-:]` */
const SCALAR_BEFORE = table("-:");

/** `|` or `>`, whichever comes first at `i` or later, or -1. */
function nextIndicator(text: string, i: number): number {
  const a = nextOccurrence(text, "|", i);
  const b = nextOccurrence(text, ">", i);
  return a < 0 ? b : b < 0 ? a : Math.min(a, b);
}

/**
 * `([\-:]\s*(?:\s PROPS [ \t]+)?[|>])` + the body (lookbehind): a block scalar's text. Found
 * from its `|` or `>` back.
 */
const scalar: Matcher = (text, from) => {
  const m = searchBack(
    text,
    from,
    SCALAR_BEFORE,
    (i) => nextIndicator(text, i),
    (j) => (isScalarIndicator(code(text, j)) ? scalarBody(text, j + 1) : -1),
  );
  return m && { index: m.index + 1, length: m.length - 1 };
};

// ---- comment ----

/** `#.*` */
const comment: Matcher = (text, from) => {
  const i = text.indexOf("#", from);
  return i < 0 ? null : { index: i, length: nextLineEnd(text, i + 1) - i };
};

// ---- key ----

const PLAIN_STOP = table(",[]{}");
/**
 * `[^\s\x00-\x08\x0e-\x1f,[\]{}\x7f-\x84\x86-\x9f\ud800-\udfff￾￿]` (no `u` flag: a
 * surrogate half is a character of its own).
 */
function isPlain(c: number): boolean {
  if (c < 0 || isSpace(c)) return false;
  if (c < 0x80) return c > 0x1f && c !== 0x7f && !has(PLAIN_STOP, c);
  if (c < 0xa0) return c === 0x85;
  if (c >= 0xd800 && c <= 0xdfff) return false;
  return c !== 0xfffe && c !== 0xffff;
}
/** The first character of a plain key: `isPlain` without `!"#%&'*,\-:>?@[\]`{|}`. */
const FIRST_STOP = table("!\"#%&'*,-:>?@[]`{|}");
const isPlainFirst = (c: number) => isPlain(c) && !has(FIRST_STOP, c);

/** `(?=\s*:\s)` at `e` */
function keyFollows(text: string, e: number): boolean {
  const k = skipSpaces(text, e);
  return code(text, k) === 0x3a && k + 1 < text.length && isSpace(text.charCodeAt(k + 1));
}

/** One turn of the plain key's loop from `x`: where the next turn starts, or -1 at the end. */
function plainTurn(text: string, x: number): number {
  const y = skipBlank(text, x);
  const d = code(text, y);
  if (d === 0x3a) return isPlain(code(text, y + 1)) ? y + 2 : -1;
  return d !== 0x23 && isPlain(d) ? y + 1 : -1;
}

/**
 * A plain key at `k` and the lookahead after it: the end, or -1.
 * `(?:F|[?:-]P)(?:[ \t]*(?:(?![#:])P|:P))*(?=\s*:\s)`. Each turn of the loop goes one way, and
 * the lookahead can't hold where another turn follows (a `:` there is followed by `P`, not a
 * space; anything else isn't a `:`), so only the loop's last end can succeed. Where the loop
 * goes from a turn's start doesn't depend on where the key started: a long loop is memoized.
 */
function plainKeyEnd(text: string, k: number): number {
  const c = code(text, k);
  let x: number;
  if (isPlainFirst(c)) x = k + 1;
  else if ((c === 0x3f || c === 0x3a || c === 0x2d) && isPlain(code(text, k + 1))) x = k + 2;
  else return -1;
  // short loops (keys) directly, long ones (plain text after an indicator) memoized
  for (let steps = 0; steps < 64; steps++) {
    const next = plainTurn(text, x);
    if (next < 0) return keyFollows(text, x) ? x : -1;
    x = next;
  }
  return memoized(memo(text, "yaml-plain"), x, (y) => {
    const next = plainTurn(text, y);
    return next >= 0 ? next : { done: keyFollows(text, y) ? y : -1 };
  });
}

/** The first `:` at `from` or later that is followed by a space (`(?=\s*:\s)`'s), or -1. */
function keyColon(text: string, from: number): number {
  for (let c = nextOccurrence(text, ":", from); c >= 0; c = nextOccurrence(text, ":", c + 1)) {
    if (isSpace(code(text, c + 1))) return c;
  }
  return -1;
}

/**
 * `(?:PLAIN|STRING)(?=\s*:\s)` at `j`: the end, or -1. `last` is where the spaces before the
 * first `:\s` at `j` or later start. A plain key holds no `:\s` and no line break and ends
 * there: where it can't, it isn't scanned.
 */
function keyEnd(text: string, j: number, last: number): number {
  if (isQuote(code(text, j))) {
    const q = quotedEnd(text, j);
    return q >= 0 && keyFollows(text, q) ? q : -1;
  }
  if (last <= j) return -1;
  // a short way is looked at, a long one looked up (many keys can start on one long line)
  if (last - j > 64) {
    if (nextLineEnd(text, j) < last) return -1;
  } else {
    for (let k = j; k < last; k++) if (isLineTerminator(text.charCodeAt(k))) return -1;
  }
  return plainKeyEnd(text, j);
}

/** `[:\-,[{\r\n?]` */
const KEY_BEFORE = table(":-,[{\r\n?");

/**
 * `((?:^|[:\-,[{\r\n?])[ \t]*(?:PROPS[ \t]+)?)KEY(?=\s*:\s)` (lookbehind, no `m`): `[ \t]*`
 * runs to the first non-blank, where PROPS is tried first and then the key. Every key is
 * followed by a `:\s`: without one ahead, there is none.
 */
const key: Matcher = (text, from) => {
  // the first `:\s` at `sought` or later, and where the spaces before it start
  let sought = from;
  let colon = -1;
  let last = -1;
  const seek = (i: number): boolean => {
    sought = i;
    colon = keyColon(text, i);
    if (colon < 0) return false;
    last = colon;
    while (last > 0 && isSpace(text.charCodeAt(last - 1))) last--;
    return true;
  };
  if (!seek(from)) return null;
  // (PROPS can move the key's start past a colon, and back)
  const keyAt = (j: number): number =>
    (j < sought || j > colon) && !seek(j) ? -1 : keyEnd(text, j, last);
  const at = (b: number): Match | null => {
    const w = skipBlank(text, b);
    if (isPropsStart(code(text, w))) {
      let found: Match | null = null;
      props(text, w, (e) => {
        const j = skipBlank(text, e);
        const end = keyAt(j);
        if (end < 0) return false;
        found = { index: j, length: end - j };
        return true;
      });
      if (found) return found;
    }
    const end = keyAt(w);
    return end >= 0 ? { index: w, length: end - w } : null;
  };
  if (from === 0) {
    const m = at(0);
    if (m) return m;
  }
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c >= 128 || KEY_BEFORE[c] === 0) continue;
    if ((s < sought || s >= colon) && !seek(s + 1)) return null;
    const m = at(s + 1);
    if (m) return m;
  }
  return null;
};

// ---- directive ----

/** `(^[ \t]*)%.+` (m flag, lookbehind) */
const directive: Matcher = (text, from) => {
  for (let p = text.indexOf("%", from); p >= 0; p = text.indexOf("%", p + 1)) {
    let s = p;
    while (s > from && isBlank(text.charCodeAt(s - 1))) s--;
    if (s !== 0 && !isLineTerminator(text.charCodeAt(s - 1))) continue;
    if (p + 1 >= text.length || isLineTerminator(text.charCodeAt(p + 1))) continue;
    return { index: p, length: nextLineEnd(text, p + 1) - p };
  }
  return null;
};

// ---- values ----

/** `(?=[ \t]*(?:$|,|\]|\}|(?:[\r\n]\s*)?#))` (m flag) at `e` */
const VALUE_STOP = table(",]}#");
function valueFollows(text: string, e: number): boolean {
  const k = skipBlank(text, e);
  if (k >= text.length) return true;
  const c = text.charCodeAt(k);
  return isLineTerminator(c) || has(VALUE_STOP, c);
}

/**
 * A value at `j` followed by the value lookahead: the end, or -1. Each returns what its regex
 * would: every quantifier in these values that could give back leaves a character (a digit, `.`,
 * `:`, a letter, `Z`, a sign, or spaces before one of those) the lookahead rejects.
 */
type Value = (text: string, j: number) => number;

/** `[ \t]*`'s fixed counterpart `\d{n}` at `i`: the end, or -1. */
function digits(text: string, i: number, n: number): number {
  for (let k = 0; k < n; k++) if (!isDigit(code(text, i + k))) return -1;
  return i + n;
}
/** `\d\d?` at `i`: the end, or -1. */
function oneOrTwo(text: string, i: number): number {
  if (!isDigit(code(text, i))) return -1;
  return isDigit(code(text, i + 1)) ? i + 2 : i + 1;
}
/** `\d*` at `i`: the end. */
function digitRun(text: string, i: number): number {
  while (isDigit(code(text, i))) i++;
  return i;
}
/** `(?:\.\d*)?` at `i`: the end. */
function fraction(text: string, i: number): number {
  return code(text, i) === 0x2e ? digitRun(text, i + 1) : i;
}
/** `:\d{2}` at `i`: the end, or -1. */
function colonTwo(text: string, i: number): number {
  return code(text, i) === 0x3a ? digits(text, i + 1, 2) : -1;
}

/**
 * `\d{4}-\d\d?-\d\d?(?:[tT]|[ \t]+)\d\d?:\d{2}:\d{2}(?:\.\d*)?(?:[ \t]*(?:Z|[-+]\d\d?(?::\d{2})?))?`
 * at `j`: the end, or -1.
 */
function dateTime(text: string, j: number): number {
  let k = digits(text, j, 4);
  if (k < 0 || code(text, k) !== 0x2d) return -1;
  k = oneOrTwo(text, k + 1);
  if (k < 0 || code(text, k) !== 0x2d) return -1;
  k = oneOrTwo(text, k + 1);
  if (k < 0) return -1;
  const c = code(text, k);
  if (c === 0x74 || c === 0x54) k++;
  else if (isBlank(c)) k = skipBlank(text, k);
  else return -1;
  k = oneOrTwo(text, k);
  if (k < 0) return -1;
  k = colonTwo(text, k);
  if (k < 0) return -1;
  k = colonTwo(text, k);
  if (k < 0) return -1;
  k = fraction(text, k);
  // the time zone, tried first
  const z = skipBlank(text, k);
  const d = code(text, z);
  if (d === 0x5a) return z + 1;
  if (d === 0x2d || d === 0x2b) {
    const h = oneOrTwo(text, z + 1);
    if (h >= 0) {
      const m = colonTwo(text, h);
      return m >= 0 ? m : h;
    }
  }
  return k;
}

/** datetime's value: three alternatives, each tried with the lookahead. */
const datetime: Value = (text, j) => {
  const a = dateTime(text, j);
  if (a >= 0 && valueFollows(text, a)) return a;
  // `\d{4}-\d{2}-\d{2}`
  let b = digits(text, j, 4);
  if (b >= 0 && code(text, b) === 0x2d) b = digits(text, b + 1, 2);
  else b = -1;
  if (b >= 0 && code(text, b) === 0x2d) b = digits(text, b + 1, 2);
  else b = -1;
  if (b >= 0 && valueFollows(text, b)) return b;
  // `\d\d?:\d{2}(?::\d{2}(?:\.\d*)?)?`
  let c = oneOrTwo(text, j);
  if (c >= 0) c = colonTwo(text, c);
  if (c >= 0) {
    const s = colonTwo(text, c);
    if (s >= 0) c = fraction(text, s);
    if (valueFollows(text, c)) return c;
  }
  return -1;
};

/** An ASCII letter in lower case (`i` without `u` folds only ASCII letters). */
const lower = (c: number) => (c >= 0x41 && c <= 0x5a ? c + 0x20 : c);

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

/** `false|true` (i flag) */
const boolean: Value = (text, j) => {
  const e = startsWithI(text, "false", j) ? j + 5 : startsWithI(text, "true", j) ? j + 4 : -1;
  return e >= 0 && valueFollows(text, e) ? e : -1;
};

/** `null|~` (i flag) */
const nil: Value = (text, j) => {
  const e = startsWithI(text, "null", j) ? j + 4 : code(text, j) === 0x7e ? j + 1 : -1;
  return e >= 0 && valueFollows(text, e) ? e : -1;
};

const string: Value = (text, j) => {
  if (!isQuote(code(text, j))) return -1;
  const e = quotedEnd(text, j);
  return e >= 0 && valueFollows(text, e) ? e : -1;
};

const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);
const isOctal = (c: number) => c >= 0x30 && c <= 0x37;

/**
 * `[+-]?(?:0x[\da-f]+|0o[0-7]+|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|\.inf|\.nan)` (i flag).
 * The alternatives can't succeed at the same place (`0x1` leaves `x` after `0`, `.5` isn't
 * `.inf`), so each is tried with the lookahead in turn.
 */
const number: Value = (text, j) => {
  let p = j;
  const s = code(text, p);
  if (s === 0x2b || s === 0x2d) p++;
  const c = code(text, p);
  if (c === 0x30) {
    const x = lower(code(text, p + 1));
    if (x === 0x78 || x === 0x6f) {
      const ok = x === 0x78 ? isHex : isOctal;
      let k = p + 2;
      while (ok(code(text, k))) k++;
      if (k > p + 2 && valueFollows(text, k)) return k;
    }
  }
  let k = -1;
  if (isDigit(c)) k = fraction(text, digitRun(text, p));
  else if (c === 0x2e && isDigit(code(text, p + 1))) k = digitRun(text, p + 1);
  if (k >= 0) {
    // `(?:e[+-]?\d+)?`, tried first
    if (lower(code(text, k)) === 0x65) {
      let e = k + 1;
      const t = code(text, e);
      if (t === 0x2b || t === 0x2d) e++;
      const d = digitRun(text, e);
      if (d > e) k = d;
    }
    return valueFollows(text, k) ? k : -1;
  }
  if (c === 0x2e && (startsWithI(text, "inf", p + 1) || startsWithI(text, "nan", p + 1))) {
    return valueFollows(text, p + 4) ? p + 4 : -1;
  }
  return -1;
};

/** `[:\-,[{]` */
const VALUE_BEFORE = table(":-,[{");

/**
 * `([:\-,[{]\s*(?:\s PROPS [ \t]+)?)VALUE(?=…)` (lookbehind, m flag). `first`: the characters
 * the value can start with (all ASCII), checked before it is tried.
 */
function value(kind: number, first: string): Matcher {
  const starts = table(first);
  // one call site per value (a shared one would see four functions and inline none)
  const v: Value = (text, j) =>
    kind === 0
      ? datetime(text, j)
      : kind === 1
        ? boolean(text, j)
        : kind === 2
          ? nil(text, j)
          : number(text, j);
  return (text, from) => {
    const n = text.length;
    for (let s = from; s < n; s++) {
      const c = text.charCodeAt(s);
      if (c >= 128 || VALUE_BEFORE[c] === 0) continue;
      let w = s + 1;
      while (w < n && space(text.charCodeAt(w))) w++;
      // nothing but spaces to the end: no value
      if (w === n) return null;
      const d = text.charCodeAt(w);
      if (d < 128 && starts[d] === 1) {
        const e = v(text, w);
        if (e >= 0) return { index: w, length: e - w };
      } else if (w > s + 1 && isPropsStart(d)) {
        let found: Match | null = null;
        props(text, w, (p) => {
          const j = skipBlank(text, p);
          const end = v(text, j);
          if (end < 0) return false;
          found = { index: j, length: end - j };
          return true;
        });
        if (found) return found;
      }
      // the spaces after `s` lead to the same `w`
      if (w > s + 1) s = w - 1;
    }
    return null;
  };
}

// ---- tag, important, punctuation ----

/** TAG on its own: the first end. */
const tag: Matcher = (text, from) => {
  const p = text.indexOf("!", from);
  return p < 0 ? null : { index: p, length: tagEnds(text, p)[0]! - p };
};

/** `[*&][^\s[\]{},]+` */
const important: Matcher = (text, from) => {
  for (let p = from; p < text.length; p++) {
    if (!isAnchorStart(text.charCodeAt(p))) continue;
    const e = anchorEnd(text, p);
    if (e >= 0) return { index: p, length: e - p };
  }
  return null;
};

const PUNCTUATION = table(":[]{}-,|>?");

/** `---|[:[\]{}\-,|>?]|\.\.\.` */
const punctuation: Matcher = (text, from) => {
  for (let p = from; p < text.length; p++) {
    const c = text.charCodeAt(p);
    if (c === 0x2d && text.startsWith("---", p)) return { index: p, length: 3 };
    if (has(PUNCTUATION, c)) return { index: p, length: 1 };
    if (c === 0x2e && text.startsWith("...", p)) return { index: p, length: 3 };
  }
  return null;
};

/** The next quote at `i` or later, or -1. */
function nextQuote(text: string, i: number): number {
  const a = nextOccurrence(text, '"', i);
  const b = nextOccurrence(text, "'", i);
  return a < 0 ? b : b < 0 ? a : Math.min(a, b);
}

/** The string value: found from its quote back. */
const stringValue: Matcher = (text, from) =>
  searchBack(
    text,
    from,
    VALUE_BEFORE,
    (i) => nextQuote(text, i),
    (j) => string(text, j),
  );

export const yaml: Grammar = {
  scalar: { match: scalar, alias: "string" },
  comment: { match: comment },
  key: { match: key, greedy: true, alias: "atrule" },
  directive: { match: directive, alias: "important" },
  datetime: { match: value(0, "0123456789"), alias: "number" },
  boolean: { match: value(1, "fFtT"), alias: "important" },
  null: { match: value(2, "nN~"), alias: "important" },
  string: { match: stringValue, greedy: true },
  number: { match: value(3, "0123456789+-.") },
  tag: { match: tag },
  important: { match: important },
  punctuation: { match: punctuation },
};

export const definition: LanguageDefinition = { prism: "yaml", grammar: yaml };
