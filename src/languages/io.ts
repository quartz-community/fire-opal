// Io as Obsidian has it: prism-io.js (no other component changes it, no hook). Token types in
// Obsidian's order.
import { at, isBoundary, isDigit, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** The next comment opener (`/*`, `//` or `#`) at `q` or later, or -1. */
function nextCommentOpener(text: string, q: number): number {
  let best = -1;
  for (const o of ["/*", "//", "#"]) {
    const i = nextOccurrence(text, o, q);
    if (i >= 0 && (best < 0 || i < best)) best = i;
  }
  return best;
}

/**
 * `(^|[^\\])(?:\/\*[\s\S]*?(?:\*\/|$)|\/\/.*|#.*)` (greedy): a block comment (to its `*\/`, or
 * to the end of the text) or a line comment, after anything but a backslash.
 */
/**
 * A greedy matcher whose result depends only on `from` (and the text), remembered per `from`
 * on a long text: Prism's rematch cascades search again and again from the same positions.
 * The match's start and end are stored (-1: none).
 */
function byFrom(name: string, find: Matcher): Matcher {
  return (text, from) => {
    const m = memo(text, name)();
    if (!m) return find(text, from);
    const known = m.get(from);
    if (known !== undefined) {
      if (known < 0) return null;
      const end = m.get(-1 - from)!;
      return { index: known, length: end - known };
    }
    const found = find(text, from);
    m.set(from, found ? found.index : -1);
    if (found) m.set(-1 - from, found.index + found.length);
    return found;
  };
}

const comment: Matcher = byFrom("io-comment", (text, from) => {
  const q = firstCommentStart(text, from);
  if (q < 0) return null;
  if (text.startsWith("/*", q)) {
    const close = nextBlockClose(text, q + 2);
    return { index: q, length: (close >= 0 ? close + 2 : text.length) - q };
  }
  const end = nextLineEnd(text, q + (text.charCodeAt(q) === 0x23 ? 1 : 2));
  return { index: q, length: end - q };
});

/** Where the first comment a search from `from` finds starts (after its lookbehind), or -1. */
function firstCommentStart(text: string, from: number): number {
  for (let q = nextCommentOpener(text, from); q >= 0; q = nextCommentOpener(text, q + 1)) {
    // the lookbehind character must lie at `from` or later (`^` only when `from` is 0)
    if (q === 0 ? from !== 0 : q - 1 < from || text.charCodeAt(q - 1) === 0x5c) continue;
    return q;
  }
  return -1;
}

/**
 * The body of `"""(?:\\[\s\S]|(?!""")[^\\])*"""` from `k`: the position of its closing `"""`,
 * or -1. The loop stops only at a `"""` (which closes) or a backslash at the end (no `"""` at
 * any earlier step, so backtracking finds none).
 */
function tripleBodyEnd(text: string, k: number): number {
  return memoized(memo(text, "io-triple-body"), k, (i) => {
    if (i >= text.length) return { done: -1 };
    const c = text.charCodeAt(i);
    if (c === 0x5c) return i + 1 < text.length ? i + 2 : { done: -1 };
    if (c === 0x22 && text.startsWith('"""', i)) return { done: i };
    return i + 1;
  });
}

/**
 * `"""(?:\\[\s\S]|(?!""")[^\\])*"""` (greedy). The first `"""` from `from` decides: if its
 * body fails, every later start fails too. The failed body's path (steps of one, or two over an
 * escape) reaches each later start t or, when t is escaped, t + 1; it would close at a `"""`
 * there, so it steps on over t's quotes to t + 3, where t's own body starts, and fails the same
 * way (starts at s + 1 and s + 2 lie inside s's quotes and join its path at s + 4 and s + 5).
 */
const tripleQuotedString: Matcher = byFrom("io-triple", (text, from) => {
  const s = nextOccurrence(text, '"""', from);
  if (s < 0) return null;
  const close = tripleBodyEnd(text, s + 3);
  return close < 0 ? null : { index: s, length: close + 3 - s };
});

/**
 * The body of `"(?:\\.|[^\\\r\n"])*"` from `k`: the position of its closing quote, or -1. It
 * fails at `\r`, `\n` and a backslash before a line terminator (or the end); U+2028 and U+2029
 * stay inside unescaped.
 */
function stringBodyEnd(text: string, k: number): number {
  return memoized(memo(text, "io-string-body"), k, (i) => {
    if (i >= text.length) return { done: -1 };
    const c = text.charCodeAt(i);
    if (c === 0x22) return { done: i };
    if (c === 0x5c) {
      const n = at(text, i + 1);
      return n < 0 || isLineTerminator(n) ? { done: -1 } : i + 2;
    }
    if (c === 0x0a || c === 0x0d) return { done: -1 };
    return i + 1;
  });
}

/** `"(?:\\.|[^\\\r\n"])*"` (greedy) */
const string: Matcher = byFrom("io-string", (text, from) => {
  for (let s = nextOccurrence(text, '"', from); s >= 0; s = nextOccurrence(text, '"', s + 1)) {
    const close = stringBodyEnd(text, s + 1);
    if (close >= 0) return { index: s, length: close + 1 - s };
  }
  return null;
});

const KEYWORDS = [
  "activate",
  "activeCoroCount",
  "asString",
  "block",
  "break",
  "call",
  "catch",
  "clone",
  "collectGarbage",
  "compileString",
  "continue",
  "do",
  "doFile",
  "doMessage",
  "doString",
  "else",
  "elseif",
  "exit",
  "for",
  "foreach",
  "forward",
  "getEnvironmentVariable",
  "getSlot",
  "hasSlot",
  "if",
  "ifFalse",
  "ifNil",
  "ifNilEval",
  "ifTrue",
  "isActive",
  "isNil",
  "isResumable",
  "list",
  "message",
  "method",
  "parent",
  "pass",
  "pause",
  "perform",
  "performWithArgList",
  "print",
  "println",
  "proto",
  "raise",
  "raiseResumable",
  "removeSlot",
  "resend",
  "resume",
  "schedulerSleepSeconds",
  "self",
  "sender",
  "setSchedulerSleepSeconds",
  "setSlot",
  "shallowCopy",
  "slotNames",
  "super",
  "system",
  "then",
  "thisBlock",
  "thisContext",
  "try",
  "type",
  "uniqueId",
  "updateSlot",
  "wait",
  "while",
  "write",
  "yield",
];

const BUILTINS = [
  "Array",
  "AudioDevice",
  "AudioMixer",
  "BigNum",
  "Block",
  "Box",
  "Buffer",
  "CFunction",
  "CGI",
  "Color",
  "Curses",
  "DBM",
  "DNSResolver",
  "DOConnection",
  "DOProxy",
  "DOServer",
  "Date",
  "Directory",
  "Duration",
  "DynLib",
  "Error",
  "Exception",
  "FFT",
  "File",
  "Fnmatch",
  "Font",
  "Future",
  "GL",
  "GLE",
  "GLScissor",
  "GLU",
  "GLUCylinder",
  "GLUQuadric",
  "GLUSphere",
  "GLUT",
  "Host",
  "Image",
  "Importer",
  "LinkList",
  "List",
  "Lobby",
  "Locals",
  "MD5",
  "MP3Decoder",
  "MP3Encoder",
  "Map",
  "Message",
  "Movie",
  "Notification",
  "Number",
  "Object",
  "OpenGL",
  "Point",
  "Protos",
  "Random",
  "Regex",
  "SGML",
  "SGMLElement",
  "SGMLParser",
  "SQLite",
  "Sequence",
  "Server",
  "ShowMessage",
  "SleepyCat",
  "SleepyCatCursor",
  "Socket",
  "SocketManager",
  "Sound",
  "Soup",
  "Store",
  "String",
  "Tree",
  "UDPSender",
  "UPDReceiver",
  "URL",
  "User",
  "Warning",
  "WeakLink",
];

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/** `(?:e-?\d+)?` (i flag) at `i`: its end. */
function exponentEnd(text: string, i: number): number {
  if (lower(at(text, i)) !== 0x65) return i;
  let k = i + 1;
  if (at(text, k) === 0x2d) k++;
  if (!isDigit(at(text, k))) return i;
  while (k < text.length && isDigit(text.charCodeAt(k))) k++;
  return k;
}

/** `\b0x[\da-f]+\b|(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:e-?\d+)?` (i flag) */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (isDigit(c)) {
      if (!isBoundary(text, s)) continue;
      if (c === 0x30 && lower(at(text, s + 1)) === 0x78) {
        let e = s + 2;
        while (e < text.length && isHex(text.charCodeAt(e))) e++;
        if (e > s + 2 && !isWord(at(text, e))) return { index: s, length: e - s };
      }
      let e = s + 1;
      while (e < text.length && isDigit(text.charCodeAt(e))) e++;
      if (at(text, e) === 0x2e) {
        e++;
        while (e < text.length && isDigit(text.charCodeAt(e))) e++;
      }
      return { index: s, length: exponentEnd(text, e) - s };
    }
    // \B before a `.`: no word character before it
    if (c === 0x2e && !isWord(at(text, s - 1)) && isDigit(at(text, s + 1))) {
      let e = s + 2;
      while (e < text.length && isDigit(text.charCodeAt(e))) e++;
      return { index: s, length: exponentEnd(text, e) - s };
    }
  }
  return null;
};

const WORD_OPERATORS = ["and", "not", "or", "return"];

/** prism-io.js's operator alternatives at `s`, in order: the length, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  switch (c) {
    // [=!*/%+\-^&|]=
    case 0x3d: // =
      return n === 0x3d ? 2 : 1; // `==`, else `:?:?=` takes `=`
    case 0x21: // !
    case 0x5e: // ^
      return n === 0x3d ? 2 : 0;
    case 0x2a: // * (`*=`, `**`, `*`)
    case 0x2f: // / (`/=`, `//`, `/`)
    case 0x2b: // + (`+=`, `++`, `+`)
    case 0x2d: // - (`-=`, `--`, `-`)
    case 0x7c: // | (`|=`, `||`, `|`)
    case 0x26: // & (`&=`, `&&`, `&`)
      return n === 0x3d || n === c ? 2 : 1;
    case 0x25: // % (`%=`, `%`)
      return n === 0x3d ? 2 : 1;
    case 0x3e: // >>?=?
    case 0x3c: {
      // <<?=?
      let k = s + 1;
      if (n === c) k++;
      if (at(text, k) === 0x3d) k++;
      return k - s;
    }
    case 0x3a: // :?:?=
      if (n === 0x3d) return 2;
      return n === 0x3a && at(text, s + 2) === 0x3d ? 3 : 0;
    case 0x40: // @@?
    case 0x3f: // \?\??
      return n === c ? 2 : 1;
    case 0x2e: // \.\.
      return n === 0x2e ? 2 : 0;
  }
  // \b(?:and|not|or|return)\b
  if (c === 0x61 || c === 0x6e || c === 0x6f || c === 0x72) {
    if (!isBoundary(text, s)) return 0;
    for (const w of WORD_OPERATORS) {
      if (text.startsWith(w, s) && isBoundary(text, s + w.length)) return w.length;
    }
  }
  return 0;
}

/** The characters an operator can start with (ASCII). */
const OPERATOR_START = new Uint8Array(128);
for (const ch of "=!^*/+-|&%><:@?.anor") OPERATOR_START[ch.charCodeAt(0)] = 1;

const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c >= 128 || !OPERATOR_START[c]) continue;
    const length = operatorLength(text, s);
    if (length) return { index: s, length };
  }
  return null;
};

export const io: Grammar = {
  comment: { match: comment, greedy: true },
  "triple-quoted-string": { match: tripleQuotedString, greedy: true, alias: "string" },
  string: { match: string, greedy: true },
  keyword: { match: words(KEYWORDS) },
  builtin: { match: words(BUILTINS) },
  boolean: { match: words(["false", "nil", "true"]) },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("{}[];(),.:") },
};

export const definition: LanguageDefinition = { prism: "io", grammar: io };
