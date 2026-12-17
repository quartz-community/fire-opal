// HTTP messages as Obsidian has them: prism-http.js (no other component changes it, no hook).
// Token types in Obsidian's order: `request-line`, `response-status`, the seven content-type
// bodies prism-http.js inserts before `header` at load time, `header`. No pattern is greedy, so
// there are no rematches: each pattern runs on the text between earlier tokens.
//
// What prism-http.js embeds depends on what was loaded before it. In Obsidian's load order
// `uri`, `hpkp`, `hsts` and `json` come after `http`: the request target has no inner grammar,
// the HPKP and HSTS header values have none either (only their aliases), and
// `application/json` bodies are JavaScript (`langs.json || langs.javascript`). CSP header
// values are CSP; XML bodies are `xml`, HTML bodies markup, CSS bodies CSS, plain text bodies
// Prism's empty `plain` grammar.
import { isLineStart, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { memo, nextLineEnd } from "../core/textindex";
import { csp } from "./csp";
import { css } from "./css";
import type { LanguageDefinition } from "./definition";
import { javascript } from "./javascript";
import { markup, xml } from "./markup";

const CR = 0x0d;
const LF = 0x0a;
const SPACE = 0x20;
const TAB = 0x09;
const COLON = 0x3a;
const SLASH = 0x2f;
const DOT = 0x2e;
const DASH = 0x2d;
const PLUS = 0x2b;

/** ASCII lower case: `i` without `u` folds no other character onto an ASCII letter. */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** Whether `word` (lower case) is at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i < 0 || i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

const isDigit = (c: number) => c >= 0x30 && c <= 0x39;
/** `[\d.]` */
const isVersion = (c: number) => isDigit(c) || c === DOT;
/** `[\w-]` */
const isWordDash = (c: number) => isWord(c) || c === DASH;
/** `[\w.-]` */
const isWordDotDash = (c: number) => isWord(c) || c === DOT || c === DASH;

/** The end of the run of characters `ok` accepts from `i`. */
function run(text: string, i: number, ok: (c: number) => boolean): number {
  while (i < text.length && ok(text.charCodeAt(i))) i++;
  return i;
}

/** The end of `\S*` from `i`. */
function nonSpaceEnd(text: string, i: number): number {
  while (i < text.length && !isSpace(text.charCodeAt(i))) i++;
  return i;
}

/**
 * Tries `at` at each line start (`^` with `m`) from `from` on whose first character `first`
 * accepts; the first match wins.
 */
function searchLines(
  text: string,
  from: number,
  first: (c: number) => boolean,
  at: (i: number) => Match | null,
): Match | null {
  const n = text.length;
  let i = from;
  if (!isLineStart(text, i)) {
    while (i < n && !isLineTerminator(text.charCodeAt(i))) i++;
    if (i >= n) return null;
    i++;
  }
  for (;;) {
    if (i >= n) return null;
    if (first(text.charCodeAt(i))) {
      const m = at(i);
      if (m) return m;
    }
    while (i < n && !isLineTerminator(text.charCodeAt(i))) i++;
    if (i >= n) return null;
    i++;
  }
}

/** The end of `HTTP\/[\d.]+` at `i`, or -1. */
function versionEnd(text: string, i: number): number {
  if (!text.startsWith("HTTP/", i)) return -1;
  const e = run(text, i + 5, isVersion);
  return e > i + 5 ? e : -1;
}

/** The end of `(?:https?:\/\/|\/)` at `i`, or -1 (the alternatives start differently). */
function targetStartEnd(text: string, i: number): number {
  if (text.startsWith("http://", i)) return i + 7;
  if (text.startsWith("https://", i)) return i + 8;
  return text.charCodeAt(i) === SLASH ? i + 1 : -1;
}

const METHODS = [
  "CONNECT",
  "DELETE",
  "GET",
  "HEAD",
  "OPTIONS",
  "PATCH",
  "POST",
  "PRI",
  "PUT",
  "SEARCH",
  "TRACE",
];

/** The first letters of the methods. */
const METHOD_FIRST = new Uint8Array(128);
for (const m of METHODS) METHOD_FIRST[m.charCodeAt(0)] = 1;
const isMethodStart = (c: number) => c < 128 && METHOD_FIRST[c] === 1;

/**
 * `^(?:CONNECT|…|TRACE)\s(?:https?:\/\/|\/)\S*\sHTTP\/[\d.]+` (m). No method is a prefix of
 * another, and `\S*` can only give back non-space characters, so the `\s` after it is the first
 * whitespace after the target's start (a line break too: the match can span lines).
 */
const requestLine: Matcher = (text, from) =>
  searchLines(text, from, isMethodStart, (i) => {
    let m = -1;
    for (const method of METHODS) {
      if (text.startsWith(method, i)) {
        m = i + method.length;
        break;
      }
    }
    if (m < 0 || m >= text.length || !isSpace(text.charCodeAt(m))) return null;
    const t = targetStartEnd(text, m + 1);
    if (t < 0) return null;
    const s = nonSpaceEnd(text, t);
    if (s >= text.length) return null;
    const e = versionEnd(text, s + 1);
    return e < 0 ? null : { index: i, length: e - i };
  });

/** `^[A-Z]+\b`: only at 0 (no `m`); a shorter run would end between two letters. */
const method: Matcher = (text, from) => {
  if (from !== 0) return null;
  const e = run(text, 0, (c) => c >= 0x41 && c <= 0x5a);
  return e > 0 && !isWord(e < text.length ? text.charCodeAt(e) : -1)
    ? { index: 0, length: e }
    : null;
};

/** `^(\s)(?:https?:\/\/|\/)\S*(?=\s)` */
const requestTarget: Matcher = (text, from) => {
  if (from !== 0 || text.length === 0 || !isSpace(text.charCodeAt(0))) return null;
  const t = targetStartEnd(text, 1);
  if (t < 0) return null;
  const s = nonSpaceEnd(text, t);
  return s < text.length ? { index: 1, length: s - 1 } : null;
};

/** `^(\s)HTTP\/[\d.]+` */
const requestVersion: Matcher = (text, from) => {
  if (from !== 0 || text.length === 0 || !isSpace(text.charCodeAt(0))) return null;
  const e = versionEnd(text, 1);
  return e < 0 ? null : { index: 1, length: e - 1 };
};

/** `^HTTP\/[\d.]+ \d+ .+` (m): no quantifier can give back (each is followed by a character it doesn't take). */
const responseStatus: Matcher = (text, from) =>
  searchLines(
    text,
    from,
    (c) => c === 0x48,
    (i) => {
      const v = versionEnd(text, i);
      if (v < 0 || text.charCodeAt(v) !== SPACE) return null;
      const d = run(text, v + 1, isDigit);
      if (d === v + 1 || text.charCodeAt(d) !== SPACE) return null;
      const e = nextLineEnd(text, d + 1);
      return e > d + 1 ? { index: i, length: e - i } : null;
    },
  );

/** `^HTTP\/[\d.]+` */
const responseVersion: Matcher = (text, from) => {
  if (from !== 0) return null;
  const e = versionEnd(text, 0);
  return e < 0 ? null : { index: 0, length: e };
};

/** `^(\s)\d+(?=\s)` */
const statusCode: Matcher = (text, from) => {
  if (from !== 0 || text.length === 0 || !isSpace(text.charCodeAt(0))) return null;
  const d = run(text, 1, isDigit);
  return d > 1 && d < text.length && isSpace(text.charCodeAt(d))
    ? { index: 1, length: d - 1 }
    : null;
};

/** `^(\s).+` */
const reasonPhrase: Matcher = (text, from) => {
  if (from !== 0 || text.length === 0 || !isSpace(text.charCodeAt(0))) return null;
  const e = nextLineEnd(text, 1);
  return e > 1 ? { index: 1, length: e - 1 } : null;
};

/** The end of `(?:\r\n?|\n)` at `i` followed by a character `ok` accepts, or -1. */
function breakThen(text: string, i: number, ok: (c: number) => boolean): number {
  const c = text.charCodeAt(i);
  let j: number;
  // `\r\n?`: with the `\n` first; without it the next character is that `\n`, which no `ok` takes
  if (c === CR) j = text.charCodeAt(i + 1) === LF ? i + 2 : i + 1;
  else if (c === LF) j = i + 1;
  else return -1;
  return j < text.length && ok(text.charCodeAt(j)) ? j : -1;
}

const isBlank = (c: number) => c === SPACE || c === TAB;

/**
 * `^[\w-]+:.+(?:(?:\r\n?|\n)[ \t].+)*` (m): the run of `[\w-]` (a `:` isn't in it), the rest
 * of the line, and each following line that starts with a space or a tab and has something
 * after it. A continuation `.+` that gives back leaves no line break for the next one.
 */
const header: Matcher = (text, from) =>
  searchLines(text, from, isWordDash, (i) => {
    const r = run(text, i, isWordDash);
    if (r === i || text.charCodeAt(r) !== COLON) return null;
    let e = nextLineEnd(text, r + 1);
    if (e === r + 1) return null;
    for (;;) {
      const j = breakThen(text, e, isBlank);
      if (j < 0) break;
      const f = nextLineEnd(text, j + 1);
      if (f === j + 1) break;
      e = f;
    }
    return { index: i, length: e - i };
  });

/**
 * `(^(?:NAME):[ \t]*(?![ \t]))[^]+` (i): at 0 only; `nameEnd` gives the end of the name at 0
 * or -1. The spaces are all taken (the lookahead), and something has to follow them.
 */
function headerValue(nameEnd: (text: string) => number): Matcher {
  return (text, from) => {
    if (from !== 0) return null;
    const n = nameEnd(text);
    if (n < 0 || text.charCodeAt(n) !== COLON) return null;
    const v = run(text, n + 1, isBlank);
    return v < text.length ? { index: v, length: text.length - v } : null;
  };
}

/** `^[^:]+` */
const headerName: Matcher = (text, from) => {
  if (from !== 0) return null;
  const c = text.indexOf(":");
  const e = c < 0 ? text.length : c;
  return e > 0 ? { index: 0, length: e } : null;
};

/** `^:` */
const colon: Matcher = (text, from) =>
  from === 0 && text.charCodeAt(0) === COLON ? { index: 0, length: 1 } : null;

/**
 * The end of `(?:(?:\r\n?|\n)[\w-].*)*` from `i`: following lines that start with `[\w-]`
 * (other headers). It doesn't depend on where it started, so it is memoized, at every line (not
 * after 64 steps as `memoized` does): each Content-Type header whose TYPE matches walks the
 * header lines after it, and in a long run of them (`content-type: text/css\n` repeated) every
 * walk would otherwise take 64 steps before it found the first one's result. Only a matching
 * Content-Type header gets here, so the lookups cost nothing in ordinary text.
 */
function headerLinesEnd(text: string, i: number): number {
  const m = memo(text, "http-header-lines")();
  const path: number[] = [];
  let k = i;
  let end: number;
  for (;;) {
    const known = m?.get(k);
    if (known !== undefined) {
      end = known;
      break;
    }
    if (m) path.push(k);
    const j = breakThen(text, k, isWordDash);
    if (j < 0) {
      end = k;
      break;
    }
    k = nextLineEnd(text, j + 1);
  }
  for (const p of path) m!.set(p, end);
  return end;
}

/**
 * `(content-type:\s*TYPE(?:(?:\r\n?|\n)[\w-].*)*(?:\r(?:\n|(?!\n))|\n))[^ \t\w-][\s\S]*` (i):
 * a body after a Content-Type header whose value is exactly TYPE (a line break right after it),
 * the other header lines after it, and one line break. Backtracking changes nothing: fewer
 * header lines leave a `[\w-]` after the break, and a `.*` that gives back leaves no break.
 * `types(text, p)` gives the ends of TYPE's alternatives at `p` in order (-1: no match).
 */
function contentType(types: (text: string, p: number) => number[]): Matcher {
  return (text, from) => {
    const n = text.length;
    // Not greedy: called once per fragment (a match runs to the fragment's end), so a plain
    // search scans each fragment once. The `e` before the `:` rules out most colons quickly.
    for (let q = text.indexOf(":", from + 12); q >= 0; q = text.indexOf(":", q + 1)) {
      if ((text.charCodeAt(q - 1) | 0x20) !== 0x65 || !startsWithI(text, "content-type", q - 12))
        continue;
      // `\s*` gives back nothing: every TYPE starts with a `\w`
      let p = q + 1;
      while (p < n && isSpace(text.charCodeAt(p))) p++;
      for (const t of types(text, p)) {
        if (t < 0) continue;
        const k = headerLinesEnd(text, t);
        const c = text.charCodeAt(k);
        let b: number;
        // `\r(?:\n|(?!\n))|\n`
        if (c === CR) b = text.charCodeAt(k + 1) === LF ? k + 2 : k + 1;
        else if (c === LF) b = k + 1;
        else continue;
        if (b >= n) continue;
        const d = text.charCodeAt(b);
        if (isBlank(d) || isWordDash(d)) continue;
        return { index: b, length: n - b };
      }
    }
    return null;
  };
}

/** A content type, case-insensitively: its end at `p`, or -1. */
function typeEnd(text: string, p: number, type: string): number {
  return startsWithI(text, type, p) ? p + type.length : -1;
}

/**
 * `\w+\/(?:[\w.-]+\+)+SUFFIX(?![+\w.-])` (i): each `[\w.-]+` takes its whole run and needs a
 * `+` after it; with fewer `+` parts, SUFFIX would start a part that a `[\w.-]` or `+` follows.
 */
function suffixEnd(text: string, p: number, suffix: string): number {
  const w = run(text, p, isWord);
  if (w === p || text.charCodeAt(w) !== SLASH) return -1;
  let k = w + 1;
  let parts = 0;
  for (;;) {
    const r = run(text, k, isWordDotDash);
    if (r === k || text.charCodeAt(r) !== PLUS) break;
    k = r + 1;
    parts++;
  }
  if (parts === 0 || !startsWithI(text, suffix, k)) return -1;
  const e = k + suffix.length;
  const c = e < text.length ? text.charCodeAt(e) : -1;
  return c === PLUS || (c >= 0 && isWordDotDash(c)) ? -1 : e;
}

const plain: Grammar = {};

const httpHeader: Grammar = {
  "header-value": [
    {
      match: headerValue((t) => (startsWithI(t, "content-security-policy", 0) ? 23 : -1)),
      alias: ["csp", "languages-csp"],
      inside: csp,
    },
    {
      match: headerValue((t) => {
        if (!startsWithI(t, "public-key-pins", 0)) return -1;
        // `(?:-Report-Only)?` is taken when it is there and a `:` follows it
        return startsWithI(t, "-report-only:", 15) ? 27 : 15;
      }),
      alias: ["hpkp", "languages-hpkp"],
    },
    {
      match: headerValue((t) => (startsWithI(t, "strict-transport-security", 0) ? 25 : -1)),
      alias: ["hsts", "languages-hsts"],
    },
    {
      // `[^:]+` takes everything up to the first `:`
      match: headerValue((t) => {
        const c = t.indexOf(":");
        return c > 0 ? c : -1;
      }),
    },
  ],
  "header-name": { match: headerName, alias: "keyword" },
  punctuation: { match: colon },
};

export const http: Grammar = {
  "request-line": {
    match: requestLine,
    inside: {
      method: { match: method, alias: "property" },
      "request-target": { match: requestTarget, alias: "url" },
      "http-version": { match: requestVersion, alias: "property" },
    },
  },
  "response-status": {
    match: responseStatus,
    inside: {
      "http-version": { match: responseVersion, alias: "property" },
      "status-code": { match: statusCode, alias: "number" },
      "reason-phrase": { match: reasonPhrase, alias: "string" },
    },
  },
  "application-javascript": {
    match: contentType((t, p) => [typeEnd(t, p, "application/javascript")]),
    inside: javascript,
  },
  "application-json": {
    match: contentType((t, p) => [typeEnd(t, p, "application/json"), suffixEnd(t, p, "json")]),
    inside: javascript,
  },
  "application-xml": {
    match: contentType((t, p) => [typeEnd(t, p, "application/xml"), suffixEnd(t, p, "xml")]),
    inside: xml,
  },
  "text-xml": { match: contentType((t, p) => [typeEnd(t, p, "text/xml")]), inside: xml },
  "text-html": { match: contentType((t, p) => [typeEnd(t, p, "text/html")]), inside: markup },
  "text-css": { match: contentType((t, p) => [typeEnd(t, p, "text/css")]), inside: css },
  "text-plain": { match: contentType((t, p) => [typeEnd(t, p, "text/plain")]), inside: plain },
  header: { match: header, inside: httpHeader },
};

export const definition: LanguageDefinition = { prism: "http", grammar: http };
