// PlantUML as Obsidian has it: prism-plant-uml.js (prismjs 1.30.0), which no other component
// changes. Token types in Prism's order. The expression in an arrow's `[…]` is PlantUML again
// (prism-plant-uml.js sets its `inside` to the grammar itself).
import { isLineStart, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const SPACE = 0x20;
const TAB = 0x09;
const CR = 0x0d;
const LF = 0x0a;
const APOSTROPHE = 0x27;
const SLASH = 0x2f;
const BACKSLASH = 0x5c;
const DASH = 0x2d;
const DOT = 0x2e;
const OPEN = 0x5b; // [
const CLOSE = 0x5d; // ]

const code = (text: string, i: number) => (i >= 0 && i < text.length ? text.charCodeAt(i) : -1);

/** `[ \t]*` from `i`: where it ends. */
function skipBlank(text: string, i: number): number {
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (c !== SPACE && c !== TAB) break;
    i++;
  }
  return i;
}

const isDigit = (c: number) => c >= 0x30 && c <= 0x39;
const isLowerAscii = (c: number) => c >= 0x61 && c <= 0x7a;
const isAsciiLetter = (c: number) => isLowerAscii(c) || (c >= 0x41 && c <= 0x5a);

// ---------------------------------------------------------------------------------------------
// Patterns anchored at a line start (`^` with the `m` flag): comment, preprocessor, delimiter,
// keyword[0], divider. Each is tried at every line start from `from` on (the match, lookbehind
// group included, starts at the line start), and its result there doesn't depend on `from`: the
// first line start that matches is memoized per line start.

/** The first line start at or after `from`, or -1. */
function firstLineStart(text: string, from: number): number {
  if (isLineStart(text, from)) return from;
  const e = nextLineEnd(text, from);
  return e < text.length ? e + 1 : -1;
}

/**
 * A pattern `^…` (m flag): `at(text, lineStart)` gives the match at that line start or null.
 * The first line start from `from` on with a match, by lines (memoized as `name`).
 */
function byLine(name: string, at: (text: string, s: number) => Match | null): Matcher {
  return (text, from) => {
    const first = firstLineStart(text, from);
    if (first < 0) return null;
    const s = memoized(memo(text, name), first, (l) => {
      if (at(text, l)) return { done: l };
      const e = nextLineEnd(text, l);
      return e < text.length ? e + 1 : { done: -1 };
    });
    return s < 0 ? null : at(text, s);
  };
}

/** `(^[ \t]*)(?:'.*|\/'[\s\S]*?'\/)` (m) */
const comment = byLine("plant-uml-comment", (text, s) => {
  const k = skipBlank(text, s);
  const c = code(text, k);
  if (c === APOSTROPHE) return { index: k, length: nextLineEnd(text, k + 1) - k };
  if (c === SLASH && code(text, k + 1) === APOSTROPHE) {
    const close = nextOccurrence(text, "'/", k + 2);
    if (close >= 0) return { index: k, length: close + 2 - k };
  }
  return null;
});

/** `(^[ \t]*)!.*` (m) */
const preprocessor = byLine("plant-uml-preprocessor", (text, s) => {
  const k = skipBlank(text, s);
  if (code(text, k) !== 0x21) return null;
  return { index: k, length: nextLineEnd(text, k + 1) - k };
});

/** `(^[ \t]*)@(?:end|start)uml\b` (m) */
const delimiter = byLine("plant-uml-delimiter", (text, s) => {
  const k = skipBlank(text, s);
  if (code(text, k) !== 0x40) return null;
  for (const w of ["enduml", "startuml"]) {
    if (text.startsWith(w, k + 1)) {
      const e = k + 1 + w.length;
      if (!isWord(code(text, e))) return { index: k, length: e - k };
    }
  }
  return null;
});

/** `^==.+==$` (m): `.+` runs to the line's end and gives back until `==` ends the line. */
const divider = byLine("plant-uml-divider", (text, s) => {
  if (!text.startsWith("==", s)) return null;
  const e = nextLineEnd(text, s + 2);
  if (e - s >= 5 && text.startsWith("==", e - 2)) return { index: s, length: e - s };
  return null;
});

// keyword[0]: `^([ \t]*)(?:ALTERNATIVES)(?=\s|$)` (m). Each alternative gives the end of its
// text (in its own order of choices), and the first one followed by `\s` or the text's end wins.

/** `\s+` then `word` from `i`: the end, or -1 (`\s+` can't give back a letter). */
function spacesThen(text: string, i: number, word: string): number {
  let k = i;
  while (k < text.length && isSpace(text.charCodeAt(k))) k++;
  return k > i && text.startsWith(word, k) ? k + word.length : -1;
}

/** An alternative: the ends it can match at `i`, in the regex's order of choices. */
type Alternative = (text: string, i: number) => number[];

const plain =
  (w: string): Alternative =>
  (text, i) =>
    text.startsWith(w, i) ? [i + w.length] : [];

const PLAIN_KEYWORDS = [
  "activate",
  "actor",
  "agent",
  "alt",
  "annotation",
  "artifact",
  "autoactivate",
  "autonumber",
  "backward",
  "binary",
  "boundary",
  "box",
  "break",
  "caption",
  "card",
  "case",
  "circle",
  "class",
  "clock",
  "cloud",
  "collections",
  "component",
  "concise",
  "control",
  "create",
  "critical",
  "database",
  "deactivate",
  "destroy",
  "detach",
  "diamond",
  "else",
  "elseif",
  "end",
  "endhnote",
  "endrnote",
  "endif",
  "endswitch",
  "endwhile",
  "entity",
  "enum",
  "file",
  "folder",
  "footer",
  "frame",
  "group",
  "hnote",
  "rnote",
  "note",
  "header",
  "hexagon",
  "hide",
  "if",
  "interface",
  "label",
  "legend",
  "loop",
  "map",
  "namespace",
  "network",
  "newpage",
  "node",
  "nwdiag",
  "object",
  "opt",
  "package",
  "page",
  "par",
  "participant",
  "person",
  "queue",
  "rectangle",
  "ref",
  "remove",
  "repeat",
  "restore",
  "return",
  "robust",
  "scale",
  "set",
  "show",
  "skinparam",
  "stack",
  "start",
  "state",
  "stop",
  "storage",
  "switch",
  "title",
  "together",
  "usecase",
  "usecase/",
  "while",
];

const KEYWORD_ALTERNATIVES: Alternative[] = [
  (text, i) => {
    if (!text.startsWith("abstract", i)) return [];
    const e = spacesThen(text, i + 8, "class");
    return e < 0 ? [] : [e];
  },
  (text, i) => {
    if (!text.startsWith("end", i)) return [];
    const ends: number[] = [];
    for (const w of ["box", "fork", "group", "merge", "note", "ref", "split", "title"]) {
      const e = spacesThen(text, i + 3, w);
      if (e >= 0) ends.push(e);
    }
    return ends;
  },
  (text, i) => {
    const ends: number[] = [];
    for (const w of ["fork", "split"]) {
      if (!text.startsWith(w, i)) continue;
      const e = spacesThen(text, i + w.length, "again");
      if (e >= 0) ends.push(e);
      ends.push(i + w.length);
    }
    return ends;
  },
  ...PLAIN_KEYWORDS.map(plain),
];

/** The alternatives that can start with each character, in the regex's order. */
const KEYWORD_BY_FIRST = new Map<number, Alternative[]>();
KEYWORD_ALTERNATIVES.forEach((alt, i) => {
  const letters = ["a", "e", "fs"][i] ?? PLAIN_KEYWORDS[i - 3]![0]!;
  for (const l of letters) {
    const c = l.charCodeAt(0);
    KEYWORD_BY_FIRST.set(c, [...(KEYWORD_BY_FIRST.get(c) ?? []), alt]);
  }
});

/** `^([ \t]*)(?:…)(?=\s|$)` (m) */
function keywordAt(text: string, s: number): Match | null {
  const k = skipBlank(text, s);
  const candidates = KEYWORD_BY_FIRST.get(code(text, k));
  if (!candidates) return null;
  for (const alt of candidates) {
    for (const e of alt(text, k)) {
      if (e >= text.length || isSpace(text.charCodeAt(e))) return { index: k, length: e - k };
    }
  }
  return null;
}

const keywordLine = byLine("plant-uml-keyword", keywordAt);

// ---------------------------------------------------------------------------------------------
// arrow: `(^|[^-.<>?|\\[\]ox])` PREFIX (?:BODY RIGHT | LEFT BODY RIGHT?) SUFFIX
// `(?![-.<>?|\\\]ox])`, with
//   PREFIX = [[?]?[ox]?          SUFFIX = [ox]?[\]?]?
//   BODY   = -+D-+ | \.+D\.+ | -+(?:ATTR-*)? | ATTR-+ | \.+(?:ATTR\.*)? | ATTR\.+
//   D      = [drlu]|do|down|le|left|ri|right|up       ATTR = \[[^[\]]*\]
//   LEFT   = <{1,2}|\/{1,2}|\\{1,2}|<\||[#*^+}xo]
//   RIGHT  = >{1,2}|\/{1,2}|\\{1,2}|\|>|[#*^+{xo]
// Runs of `-` and `.` are always taken whole: what can follow one (D, RIGHT, SUFFIX, the
// lookahead) never accepts a `-` or `.`, so giving one back fails. Everything else is tried in
// the regex's order of choices.

/** The end of the run of `ch` from `i` (memoized: a run's end doesn't depend on its start). */
function runEnd(text: string, i: number, ch: number, name: string): number {
  if (code(text, i) !== ch) return i;
  return memoized(memo(text, name), i, (k) => (code(text, k) === ch ? k + 1 : { done: k }));
}
const dashes = (text: string, i: number) => runEnd(text, i, DASH, "plant-uml-dashes");
const dots = (text: string, i: number) => runEnd(text, i, DOT, "plant-uml-dots");

/** `\[[^[\]]*\]` at `i`: the end, or -1. */
function attrEnd(text: string, i: number): number {
  if (code(text, i) !== OPEN) return -1;
  const close = nextOccurrence(text, "]", i + 1);
  if (close < 0) return -1;
  const open = nextOccurrence(text, "[", i + 1);
  return open >= 0 && open < close ? -1 : close + 1;
}

const DIRECTIONS = ["d", "r", "l", "u", "do", "down", "le", "left", "ri", "right", "up"];

/** `RUN D RUN` from `i` (`run` takes `-` or `.`): the end, or -1. */
function directed(text: string, i: number, run: typeof dashes, ch: number): number {
  const a = run(text, i);
  if (a === i) return -1;
  for (const d of DIRECTIONS) {
    if (text.startsWith(d, a) && code(text, a + d.length) === ch) return run(text, a + d.length);
  }
  return -1;
}

/** BODY's ends from `i`, in the regex's order. */
function bodies(text: string, i: number): number[] {
  const ends: number[] = [];
  const c = code(text, i);
  if (c === DASH) {
    const e1 = directed(text, i, dashes, DASH);
    if (e1 >= 0) ends.push(e1);
  } else if (c === DOT) {
    const e2 = directed(text, i, dots, DOT);
    if (e2 >= 0) ends.push(e2);
  }
  if (c === DASH) {
    const a = dashes(text, i);
    const attr = attrEnd(text, a);
    if (attr >= 0) ends.push(dashes(text, attr));
    ends.push(a);
  }
  if (c === OPEN) {
    const attr = attrEnd(text, i);
    if (attr >= 0 && code(text, attr) === DASH) ends.push(dashes(text, attr));
  }
  if (c === DOT) {
    const a = dots(text, i);
    const attr = attrEnd(text, a);
    if (attr >= 0) ends.push(dots(text, attr));
    ends.push(a);
  }
  if (c === OPEN) {
    const attr = attrEnd(text, i);
    if (attr >= 0 && code(text, attr) === DOT) ends.push(dots(text, attr));
  }
  return ends;
}

/** `X{1,2}` at `i`: its ends, longest first. */
function oneOrTwo(text: string, i: number, ch: number, ends: number[]): void {
  if (code(text, i) !== ch) return;
  if (code(text, i + 1) === ch) ends.push(i + 2);
  ends.push(i + 1);
}

/** RIGHT's ends from `i`, in the regex's order. */
function rights(text: string, i: number): number[] {
  const ends: number[] = [];
  oneOrTwo(text, i, 0x3e, ends);
  oneOrTwo(text, i, SLASH, ends);
  oneOrTwo(text, i, BACKSLASH, ends);
  const c = code(text, i);
  if (c === 0x7c && code(text, i + 1) === 0x3e) ends.push(i + 2);
  if (c >= 0 && "#*^+{xo".includes(String.fromCharCode(c))) ends.push(i + 1);
  return ends;
}

/** LEFT's ends from `i`, in the regex's order. */
function lefts(text: string, i: number): number[] {
  const ends: number[] = [];
  oneOrTwo(text, i, 0x3c, ends);
  oneOrTwo(text, i, SLASH, ends);
  oneOrTwo(text, i, BACKSLASH, ends);
  const c = code(text, i);
  if (c === 0x3c && code(text, i + 1) === 0x7c) ends.push(i + 2);
  if (c >= 0 && "#*^+}xo".includes(String.fromCharCode(c))) ends.push(i + 1);
  return ends;
}

const isOX = (c: number) => c === 0x6f || c === 0x78;

/** `[-.<>?|\\\]ox]`: what the lookahead after the arrow rejects. */
function rejectedAfter(c: number): boolean {
  return c >= 0 && "-.<>?|\\]ox".includes(String.fromCharCode(c));
}

/** SUFFIX and the lookahead from `i`: the arrow's end, or -1. */
function tail(text: string, i: number): number {
  const ox = isOX(code(text, i)) ? [i + 1, i] : [i];
  for (const a of ox) {
    const c = code(text, a);
    const close = c === CLOSE || c === 0x3f ? [a + 1, a] : [a];
    for (const b of close) if (!rejectedAfter(code(text, b))) return b;
  }
  return -1;
}

/** The arrow (without the lookbehind) at `s`: its end, or -1. */
function arrowAt(text: string, s: number): number {
  const c0 = code(text, s);
  const p1s = c0 === OPEN || c0 === 0x3f ? [s + 1, s] : [s];
  for (const p1 of p1s) {
    const p2s = isOX(code(text, p1)) ? [p1 + 1, p1] : [p1];
    for (const q of p2s) {
      // BODY RIGHT
      for (const b of bodies(text, q))
        for (const r of rights(text, b)) {
          const e = tail(text, r);
          if (e >= 0) return e;
        }
      // LEFT BODY RIGHT?
      for (const l of lefts(text, q))
        for (const b of bodies(text, l)) {
          for (const r of rights(text, b)) {
            const e = tail(text, r);
            if (e >= 0) return e;
          }
          const e = tail(text, b);
          if (e >= 0) return e;
        }
    }
  }
  return -1;
}

/** `[^-.<>?|\\[\]ox]`: the character before an arrow. */
function allowedBefore(c: number): boolean {
  return !"-.<>?|\\[]ox".includes(String.fromCharCode(c));
}

/**
 * The arrow pattern. Every arrow's BODY starts with `-`, `.` or `[` at most four characters
 * after the arrow's start (PREFIX and LEFT take at most two each): the starts are tried in order
 * in the windows before those characters.
 */
const arrow: Matcher = (text, from) => {
  // the next `-`, `.` or `[` from `k`
  const nextBody = (k: number): number => {
    let best = -1;
    for (const ch of ["-", ".", "["]) {
      const i = nextOccurrence(text, ch, k);
      if (i >= 0 && (best < 0 || i < best)) best = i;
    }
    return best;
  };
  let tried = from; // starts before this one are done
  for (let b = nextBody(from); b >= 0; b = nextBody(b + 1)) {
    for (let s = Math.max(tried, b - 4); s <= b; s++) {
      if (s === 0 && from === 0) {
        const e = arrowAt(text, 0);
        if (e >= 0) return { index: 0, length: e };
      }
      if (s > from && allowedBefore(text.charCodeAt(s - 1))) {
        const e = arrowAt(text, s);
        if (e >= 0) return { index: s, length: e - s };
      }
    }
    tried = b + 1;
  }
  return null;
};

/** `(\[)[^[\]]+(?=\])` */
const expression: Matcher = (text, from) => {
  for (let i = text.indexOf("[", from); i >= 0; i = text.indexOf("[", i + 1)) {
    let k = i + 1;
    while (k < text.length) {
      const c = text.charCodeAt(k);
      if (c === OPEN || c === CLOSE) break;
      k++;
    }
    if (k > i + 1 && code(text, k) === CLOSE) return { index: i + 1, length: k - i - 1 };
  }
  return null;
};

/** `\[(?=$|\])|^\]` (no m: `$` and `^` are the text's ends) */
const arrowPunctuation: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === OPEN && (i + 1 === text.length || text.charCodeAt(i + 1) === CLOSE))
      return { index: i, length: 1 };
    if (i === 0 && c === CLOSE) return { index: 0, length: 1 };
  }
  return null;
};

/** `"[^"]*"` */
const string: Matcher = (text, from) => {
  const open = nextOccurrence(text, '"', from);
  if (open < 0) return null;
  const close = nextOccurrence(text, '"', open + 1);
  return close < 0 ? null : { index: open, length: close + 1 - open };
};

/** `(\[[ \t]*[\r\n]+(?![\r\n]))[^\]]*(?=\])`: the runs are taken whole (giving back fails). */
const textBlock: Matcher = (text, from) => {
  for (let i = nextOccurrence(text, "[", from); i >= 0; i = nextOccurrence(text, "[", i + 1)) {
    const k = skipBlank(text, i + 1);
    let n = k;
    while (n < text.length) {
      const c = text.charCodeAt(n);
      if (c !== CR && c !== LF) break;
      n++;
    }
    if (n === k) continue;
    // `[^\]]*` to the next `]`: none after this `[`, none after a later one
    const close = nextOccurrence(text, "]", n);
    if (close < 0) return null;
    return { index: n, length: close - n };
  }
  return null;
};

/** `\b(?:elseif|equals|not|while)(?=\s*\()` */
const keywordCall: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    if (i === 0 || !isWord(text.charCodeAt(i - 1))) {
      for (const w of ["elseif", "equals", "not", "while"]) {
        if (!text.startsWith(w, i)) continue;
        let k = i + w.length;
        while (k < n && isSpace(text.charCodeAt(k))) k++;
        if (code(text, k) === 0x28) return { index: i, length: w.length };
      }
    }
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

/** `@(?:\d+(?:[:/]\d+){2}|[+-]?\d+|:[a-z]\w*(?:[+-]\d+)?)\b` (i) */
function timeEnd(text: string, at: number): number {
  const digits = (i: number) => {
    while (isDigit(code(text, i))) i++;
    return i;
  };
  const boundaryAfterWord = (e: number) => !isWord(code(text, e));
  const i = at + 1;
  const c = code(text, i);
  if (isDigit(c)) {
    // \d+(?:[:/]\d+){2}\b
    let e = digits(i);
    let ok = true;
    for (let r = 0; r < 2 && ok; r++) {
      const s = code(text, e);
      if ((s === 0x3a || s === SLASH) && isDigit(code(text, e + 1))) e = digits(e + 1);
      else ok = false;
    }
    if (ok && boundaryAfterWord(e)) return e;
    // [+-]?\d+\b
    const f = digits(i);
    return boundaryAfterWord(f) ? f : -1;
  }
  if ((c === 0x2b || c === DASH) && isDigit(code(text, i + 1))) {
    const f = digits(i + 1);
    return boundaryAfterWord(f) ? f : -1;
  }
  if (c === 0x3a && isAsciiLetter(code(text, i + 1))) {
    let e = i + 2;
    while (isWord(code(text, e))) e++;
    const s = code(text, e);
    if ((s === 0x2b || s === DASH) && isDigit(code(text, e + 1))) {
      const f = digits(e + 1);
      if (boundaryAfterWord(f)) return f;
    }
    return e;
  }
  return -1;
}

const time: Matcher = (text, from) => {
  for (let i = nextOccurrence(text, "@", from); i >= 0; i = nextOccurrence(text, "@", i + 1)) {
    const e = timeEnd(text, i);
    if (e >= 0) return { index: i, length: e - i };
  }
  return null;
};

/** `#(?:[a-z_]+|[a-fA-F0-9]+)\b` */
const color: Matcher = (text, from) => {
  for (let i = nextOccurrence(text, "#", from); i >= 0; i = nextOccurrence(text, "#", i + 1)) {
    let e = i + 1;
    while (isLowerAscii(code(text, e)) || code(text, e) === 0x5f) e++;
    if (e > i + 1 && !isWord(code(text, e))) return { index: i, length: e - i };
    e = i + 1;
    for (;;) {
      const c = code(text, e);
      if (isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46)) e++;
      else break;
    }
    if (e > i + 1 && !isWord(code(text, e))) return { index: i, length: e - i };
  }
  return null;
};

/** `\$\w+|%[a-z]+%` */
const variable: Matcher = (text, from) => {
  const next = (k: number) => {
    const a = nextOccurrence(text, "$", k);
    const b = nextOccurrence(text, "%", k);
    return a < 0 ? b : b < 0 ? a : Math.min(a, b);
  };
  for (let i = next(from); i >= 0; i = next(i + 1)) {
    let e = i + 1;
    if (text.charCodeAt(i) === 0x24) {
      while (isWord(code(text, e))) e++;
      if (e > i + 1) return { index: i, length: e - i };
    } else {
      while (isLowerAscii(code(text, e))) e++;
      if (e > i + 1 && code(text, e) === 0x25) return { index: i, length: e + 1 - i };
    }
  }
  return null;
};

/** `[:,;()[\]{}]|\.{3}` */
const punctuation: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (
      c === 0x3a ||
      c === 0x2c ||
      c === 0x3b ||
      c === 0x28 ||
      c === 0x29 ||
      c === OPEN ||
      c === CLOSE ||
      c === 0x7b ||
      c === 0x7d
    )
      return { index: i, length: 1 };
    if (c === DOT && code(text, i + 1) === DOT && code(text, i + 2) === DOT)
      return { index: i, length: 3 };
  }
  return null;
};

const expressionPattern: Pattern = { match: expression };

export const plantUml: Grammar = {
  comment: { match: comment, greedy: true },
  preprocessor: {
    match: preprocessor,
    greedy: true,
    alias: "property",
    inside: { variable: { match: variable } },
  },
  delimiter: { match: delimiter, greedy: true, alias: "punctuation" },
  arrow: {
    match: arrow,
    greedy: true,
    alias: "operator",
    inside: {
      expression: expressionPattern,
      punctuation: { match: arrowPunctuation },
    },
  },
  string: { match: string, greedy: true },
  text: { match: textBlock, greedy: true, alias: "string" },
  keyword: [
    { match: keywordLine, greedy: true },
    { match: keywordCall },
    { match: words(["as", "is", "then"]) },
  ],
  divider: { match: divider, greedy: true, alias: "important" },
  time: { match: time, greedy: true, alias: "number" },
  color: { match: color, alias: "symbol" },
  variable: { match: variable },
  punctuation: { match: punctuation },
};

// the expression in an arrow's brackets is PlantUML again
expressionPattern.inside = plantUml;

export const definition: LanguageDefinition = { prism: "plant-uml", grammar: plantUml };
