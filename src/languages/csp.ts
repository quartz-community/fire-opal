// Content-Security-Policy header values as Obsidian has them: prism-csp.js. Token types in
// Obsidian's order. No pattern is greedy, so each runs on the text between tokens: `^` and `$`
// are the fragment's edges.
//
// Every value pattern is `([ \t])(?:core)(?=[\s;]|$)` with the `i` flag (no `u`: only ASCII
// letters fold). Each core's quantifiers stop at a character that can't be part of them, and none
// of their shorter choices is followed by `[\s;]` or the end, so backtracking never changes a
// result: a core matches at a start exactly when its greedy reading ends at a delimiter.
import { at, isDigit, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { literal } from "../core/match";
import { nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** `[a-z]` (i flag) */
const isLetter = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
/** `[a-z0-9-]` (i flag) */
const isLabel = (c: number) => isLetter(c) || isDigit(c) || c === 0x2d;
/** `[a-z0-9.+-]` (i flag) */
const isSchemeChar = (c: number) => isLabel(c) || c === 0x2e || c === 0x2b;
/** `[-+/\w=]` */
const isToken = (c: number) => isWord(c) || c === 0x2d || c === 0x2b || c === 0x2f || c === 0x3d;
/** `[a-z-]` (i flag) */
const isLetterOrDash = (c: number) => isLetter(c) || c === 0x2d;
/** `[^\s;,']` for ASCII */
const PATH = new Uint8Array(128);
for (let c = 0; c < 128; c++)
  PATH[c] = isSpace(c) || c === 0x3b || c === 0x2c || c === 0x27 ? 0 : 1;
/** `[^\s;,']` */
const isPathChar = (c: number) => (c < 128 ? PATH[c] === 1 : !isSpace(c));

/** `[\s;]` */
const isDelimiter = (c: number) => c === 0x3b || isSpace(c);

/** `(?=[\s;]|$)` at `i` */
function delimited(text: string, i: number): boolean {
  return i >= text.length || isDelimiter(text.charCodeAt(i));
}

/** The end of the run of characters `accept` takes from `i`. */
function run(text: string, i: number, accept: (c: number) => boolean): number {
  while (i < text.length && accept(text.charCodeAt(i))) i++;
  return i;
}

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

/** `[ \t]` */
const isBlank = (c: number) => c === 0x20 || c === 0x09;

/**
 * The next occurrences of several needles, the earliest first. The first search of each is a
 * lookup (`nextOccurrence`): one that doesn't occur again costs nothing, however often a matcher
 * is called. Later searches in the same call are plain `indexOf`: each scans only to that
 * needle's next occurrence, which the next call's lookup finds again (and remembers).
 */
class Needles {
  private readonly at: number[];
  constructor(
    private readonly text: string,
    private readonly needles: readonly string[],
    from: number,
  ) {
    this.at = needles.map((n) => nextOccurrence(text, n, from));
  }
  /** The first occurrence of any needle at `p` or later, or -1. */
  next(p: number): number {
    let k = -1;
    for (let j = 0; j < this.at.length; j++) {
      let q = this.at[j]!;
      if (q >= 0 && q < p) this.at[j] = q = this.text.indexOf(this.needles[j]!, p);
      if (q >= 0 && (k < 0 || q < k)) k = q;
    }
    return k;
  }
}

const QUOTE_AFTER_BLANK = [" '", "\t'"];

/**
 * `([ \t])(?:'core)(?=[\s;]|$)` for a core that starts with a quote: from one space or tab
 * followed by a `'` to the next (the space or tab at `from` or later). `core(text, i)` returns
 * the end of the core at `i` (the quote), or -1; the lookahead is checked here.
 */
function quoted(core: (text: string, i: number) => number): Matcher {
  return (text, from) => {
    const needles = new Needles(text, QUOTE_AFTER_BLANK, from);
    for (let s = needles.next(from); s >= 0; s = needles.next(s + 1)) {
      const end = core(text, s + 1);
      if (end >= 0 && delimited(text, end)) return { index: s + 1, length: end - s - 1 };
    }
    return null;
  };
}

/**
 * `([ \t])(?:core)(?=[\s;]|$)` for a core that holds none of `[\s;,']` and needs one of the
 * characters `needs`: the core can only be the whole run of `[^\s;,']` after the space or tab,
 * and only where that run ends at `[\s;]` or the end. Each needed character gives the one start
 * its run can have; goes from one to the next, past the run after trying it. `core(text, i, end)`
 * (the run is `i` to `end`) returns the end of the core at `i`, or -1.
 */
function inWord(
  needs: readonly string[],
  core: (text: string, i: number, end: number) => number,
): Matcher {
  return (text, from) => {
    const needles = new Needles(text, needs, from + 1);
    for (let k = needles.next(from + 1); k >= 0;) {
      let b = k - 1;
      while (b >= from && isPathChar(text.charCodeAt(b))) b--;
      let e = k + 1;
      while (e < text.length && isPathChar(text.charCodeAt(e))) e++;
      if (b >= from && isBlank(text.charCodeAt(b)) && delimited(text, e)) {
        if (core(text, b + 1, e) === e) return { index: b + 1, length: e - b - 1 };
      }
      k = needles.next(e + 1);
    }
    return null;
  };
}

const DIRECTIVES: readonly string[] = [
  "base-uri",
  "block-all-mixed-content",
  ...[
    "child",
    "connect",
    "default",
    "font",
    "frame",
    "img",
    "manifest",
    "media",
    "object",
    "prefetch",
    "script",
    "style",
    "worker",
  ].map((w) => `${w}-src`),
  "disown-opener",
  "form-action",
  "frame-ancestors",
  "frame-options",
  "input-protection",
  "input-protection-clip",
  "input-protection-selectors",
  "navigate-to",
  "plugin-types",
  "policy-uri",
  "referrer",
  "reflected-xss",
  "report-to",
  "report-uri",
  "require-sri-for",
  "sandbox",
  "script-src-attr",
  "script-src-elem",
  "style-src-attr",
  "style-src-elem",
  "upgrade-insecure-requests",
];

/** The directives by first letter (both cases), and which ASCII characters start one. */
const DIRECTIVES_BY_FIRST: string[][] = Array.from({ length: 128 }, () => []);
const DIRECTIVE_FIRST = new Uint8Array(128);
/** The length of the shortest directive. */
const SHORTEST_DIRECTIVE = Math.min(...DIRECTIVES.map((d) => d.length));
/** `[a-z-]` (i flag) for ASCII */
const LETTER_OR_DASH = new Uint8Array(128);
for (let c = 0; c < 128; c++) LETTER_OR_DASH[c] = isLetterOrDash(c) ? 1 : 0;
for (const d of DIRECTIVES) {
  const c = d.charCodeAt(0);
  DIRECTIVES_BY_FIRST[c]!.push(d);
  DIRECTIVES_BY_FIRST[c - 0x20] = DIRECTIVES_BY_FIRST[c]!;
  DIRECTIVE_FIRST[c] = DIRECTIVE_FIRST[c - 0x20] = 1;
}

/**
 * `(^|[\s;])(?:base-uri|…|upgrade-insecure-requests)(?=[\s;]|$)` (i flag). Every name is ASCII
 * letters and dashes and the lookahead takes neither, so a name matches only as the whole run of
 * them: whichever alternative would have matched it, one name fits. `^` holds only at 0 (`from`
 * 0), and a name starts with a letter, so the `[\s;]` alternative at 0 never competes with it.
 */
const directive: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from === 0 ? 0 : from + 1; i + SHORTEST_DIRECTIVE <= n;) {
    // a name covers the next SHORTEST_DIRECTIVE characters: past one that no name has
    const last = text.charCodeAt(i + SHORTEST_DIRECTIVE - 1);
    if (last >= 128 || !LETTER_OR_DASH[last]) {
      i += SHORTEST_DIRECTIVE;
      continue;
    }
    const c = text.charCodeAt(i);
    if (DIRECTIVE_FIRST[c] && (i === 0 || isDelimiter(text.charCodeAt(i - 1)))) {
      for (const name of DIRECTIVES_BY_FIRST[c]!) {
        if (startsWithI(text, name, i) && delimited(text, i + name.length))
          return { index: i, length: name.length };
      }
    }
    i++;
  }
  return null;
};

/** `[a-z][a-z0-9.+-]*` at `i`: the end, or -1. */
function schemeName(text: string, i: number): number {
  return isLetter(at(text, i)) ? run(text, i + 1, isSchemeChar) : -1;
}

/** `[a-z][a-z0-9.+-]*:` */
const scheme = inWord([":"], (text, i, end) => {
  if (text.charCodeAt(end - 1) !== 0x3a) return -1;
  const e = schemeName(text, i);
  return e >= 0 && at(text, e) === 0x3a ? e + 1 : -1;
});

/** `'none'` */
const none = quoted((text, i) => (startsWithI(text, "'none'", i) ? i + 6 : -1));

/** `'<prefix>[-+/\w=]+'` with `prefix` lower case and `[-+/\w=]` taking no `'`. */
function quotedToken(text: string, i: number, prefix: string): number {
  if (!startsWithI(text, prefix, i)) return -1;
  const s = i + prefix.length;
  const e = run(text, s, isToken);
  return e > s && at(text, e) === 0x27 ? e + 1 : -1;
}

/** `'nonce-[-+/\w=]+'` */
const nonce = quoted((text, i) => quotedToken(text, i, "'nonce-"));

/** `'sha(?:256|384|512)-[-+/\w=]+'` */
const hash = quoted((text, i) => {
  for (const bits of ["256", "384", "512"]) {
    const e = quotedToken(text, i, `'sha${bits}-`);
    if (e >= 0) return e;
  }
  return -1;
});

/** `[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::[\d*]+)?(?:\/[^\s;,']*)?` at `i`: the greedy end, or -1. */
function hostName(text: string, i: number): number {
  let e = run(text, i, isLabel);
  if (e === i) return -1;
  let labels = 0;
  while (at(text, e) === 0x2e && isLabel(at(text, e + 1))) {
    e = run(text, e + 1, isLabel);
    labels++;
  }
  if (labels === 0) return -1;
  if (at(text, e) === 0x3a) {
    const p = run(text, e + 1, (c) => isDigit(c) || c === 0x2a);
    if (p > e + 1) e = p;
  }
  if (at(text, e) === 0x2f) e = run(text, e + 1, isPathChar);
  return e;
}

/**
 * `[a-z][a-z0-9.+-]*:\/\/[^\s;,']*|\*[^\s;,']*|[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::[\d*]+)?(?:\/[^\s;,']*)?`
 * followed by `(?=[\s;]|$)`, alternatives in order. None of them takes `[\s;,']`, so a match is
 * the whole run after the space or tab, and a run that stops at `,` or `'` has none (the URL fails
 * its lookahead, and so does the host name tried at the same start); in a run that ends at `[\s;]`
 * a URL or a `*` always matches, and a host name only when its greedy reading reaches the end.
 */
const host: Matcher = inWord([".", ":", "*"], (text, i, end) => {
  // a URL or a `*` takes the whole run; a host name has to reach its end
  const s = schemeName(text, i);
  if (s >= 0 && text.startsWith("://", s)) return end;
  if (text.charCodeAt(i) === 0x2a) return end;
  return hostName(text, i);
});

/** `'<prefix>[a-z-]+'` (i flag) with `prefix` lower case. */
function quotedWord(prefix: string) {
  return quoted((text, i) => {
    if (!startsWithI(text, prefix, i)) return -1;
    const s = i + prefix.length;
    const e = run(text, s, isLetterOrDash);
    return e > s && at(text, e) === 0x27 ? e + 1 : -1;
  });
}

export const csp: Grammar = {
  directive: { match: directive, alias: "property" },
  scheme: { match: scheme },
  none: { match: none, alias: "keyword" },
  nonce: { match: nonce, alias: "number" },
  hash: { match: hash, alias: "number" },
  host: { match: host, alias: "url", inside: { important: { match: literal("*") } } },
  keyword: [
    { match: quotedWord("'unsafe-"), alias: "unsafe" },
    { match: quotedWord("'"), alias: "safe" },
  ],
  punctuation: { match: literal(";") },
};

export const definition: LanguageDefinition = { prism: "csp", grammar: csp };
