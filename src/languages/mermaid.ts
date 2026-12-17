// Mermaid as Obsidian has it: prism-mermaid.js (no component modifies it, no hook). Token types
// in Prism's order.
import { at, isLineStart, isSpace, isWord, lineEnd } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { literal, oneOf } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const SPACE = 0x20;
const TAB = 0x09;
const LF = 0x0a;
const CR = 0x0d;
const QUOTE = 0x22;
const DASH = 0x2d;
const DOT = 0x2e;
const EQUALS = 0x3d;
const GT = 0x3e;
const LT = 0x3c;
const PIPE = 0x7c;

/** A table of ASCII characters. */
function set(chars: string): (c: number) => boolean {
  const table = new Uint8Array(128);
  for (const ch of chars) table[ch.charCodeAt(0)] = 1;
  return (c) => c >= 0 && c < 128 && table[c] === 1;
}

/** The end of the run of characters `inRun` accepts from `i`. */
function runEnd(text: string, i: number, inRun: (c: number) => boolean): number {
  while (i < text.length && inRun(text.charCodeAt(i))) i++;
  return i;
}

const isBlank = (c: number) => c === SPACE || c === TAB;
/** The end of `[ \t]*` from `i`. */
const skipBlank = (text: string, i: number) => runEnd(text, i, isBlank);
/** `[\w$-]` */
const isNameChar = (c: number) => isWord(c) || c === 0x24 || c === DASH;
/** `[\w-]` */
const isWordOrDash = (c: number) => isWord(c) || c === DASH;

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

/**
 * `"[^"\r\n]*"` at `k` (a `"`): the end, or -1. Only CR and LF end it (U+2028 is inside), and it
 * closes at the next `"`.
 */
function quotedEnd(text: string, k: number): number {
  const close = nextOccurrence(text, '"', k + 1);
  if (close < 0) return -1;
  const lf = nextOccurrence(text, "\n", k + 1);
  if (lf >= 0 && lf < close) return -1;
  const cr = nextOccurrence(text, "\r", k + 1);
  if (cr >= 0 && cr < close) return -1;
  return close + 1;
}

/**
 * The next position of any of `needles` at or after a position, by lookup (a fragment that
 * shrinks match by match would otherwise be searched to its end for a needle it lacks, once per
 * match). Each needle's last answer is kept: the positions asked for only move forward.
 */
function nextOf(text: string, needles: readonly string[]): (from: number) => number {
  const next = needles.map(() => -2);
  return (from) => {
    let best = -1;
    for (let i = 0; i < needles.length; i++) {
      let n = next[i]!;
      if (n !== -1 && n < from) {
        // the first search by lookup (a needle missing from the rest of the text would otherwise
        // be searched to the end on every call of a greedy pattern); later ones in this call run
        // only to the next occurrence, and the lookup costs more than that for `-` or `.`
        next[i] = n =
          n === -2 ? nextOccurrence(text, needles[i]!, from) : text.indexOf(needles[i]!, from);
      }
      if (n >= 0 && (best < 0 || n < best)) best = n;
    }
    return best;
  };
}

/**
 * The first candidate from `q` on (a candidate position, or -1) that `accepts`, where `next(i)`
 * gives the first candidate at `i` or later. Memoized: whether a candidate is accepted doesn't
 * depend on where the search started, and a greedy pattern is searched again from each fragment
 * of a rematch (each search would otherwise run over the same failing candidates to the end).
 */
function firstAccepted(
  text: string,
  name: string,
  q: number,
  next: (i: number) => number,
  accepts: (q: number) => boolean,
): number {
  if (q < 0) return -1;
  return memoized(memo(text, name), q, (k) => {
    if (accepts(k)) return { done: k };
    const n = next(k + 1);
    return n < 0 ? { done: -1 } : n;
  });
}

// comment: `%%.*` (greedy)
const comment: Matcher = (text, from) => {
  const s = nextOccurrence(text, "%%", from);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 2) - s };
};

// style: `^([ \t]*(?:classDef|linkStyle|style)[ \t]+[\w$-]+[ \t]+)\w.*[^\s;]` (m)

const STYLE_WORDS = ["classDef", "linkStyle", "style"];

/** The style at the line that starts at `l`, or null. */
function styleAt(text: string, l: number): Match | null {
  const p = skipBlank(text, l);
  const word = STYLE_WORDS.find((w) => text.startsWith(w, p));
  if (!word) return null;
  // every quantifier here is followed by a character it can't take: no backtracking
  const q = p + word.length;
  const r = skipBlank(text, q);
  if (r === q) return null;
  const t = runEnd(text, r, isNameChar);
  if (t === r) return null;
  const w = skipBlank(text, t);
  if (w === t || !isWord(at(text, w))) return null;
  // `.*[^\s;]`: the last character of the line that is neither a space nor `;`, after the `\w`
  for (let k = lineEnd(text, w + 1) - 1; k > w; k--) {
    const c = text.charCodeAt(k);
    if (!isSpace(c) && c !== 0x3b) return { index: w, length: k + 1 - w };
  }
  return null;
}

const style: Matcher = (text, from) => {
  // a style line has one of the words after its indentation: from each, back to the line start
  const next = nextOf(text, STYLE_WORDS);
  for (let p = next(from); p >= 0; p = next(p + 1)) {
    let l = p;
    while (l > from && isBlank(text.charCodeAt(l - 1))) l--;
    if (!isLineStart(text, l)) continue;
    const m = styleAt(text, l);
    if (m) return m;
  }
  return null;
};

/** `\b\w[\w-]*(?=[ \t]*:)` */
const styleProperty: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isWord(text.charCodeAt(s)) || isWord(at(text, s - 1))) continue;
    // giving back `[\w-]` leaves one of them before the lookahead: the whole run or nothing,
    // and every later start in the run ends at the same place
    const e = runEnd(text, s + 1, isWordOrDash);
    if (at(text, skipBlank(text, e)) === 0x3a) return { index: s, length: e - s };
    s = e - 1;
  }
  return null;
};

// inter-arrow-label (greedy):
// `([^<>ox.=-])(?:-[-.]|==)(?![<>ox.=-])[ \t]*(?:"[^"\r\n]*"|[^\s".=-](?:[^\r\n.=-]*[^\s.=-])?)
//  [ \t]*(?:\.+->?|--+[->]|==+[=>])(?![<>ox.=-])`

/** `[<>ox.=-]` */
const isArrowChar = set("<>ox.=-");
/** `(?![<>ox.=-])` at `i` */
const notArrowChar = (text: string, i: number) => !isArrowChar(at(text, i));

/** `(?:\.+->?|--+[->]|==+[=>])(?![<>ox.=-])` at `a`: the end, or -1. */
function arrowTail(text: string, a: number): number {
  const c = at(text, a);
  if (c === DOT) {
    const d = runEnd(text, a, (x) => x === DOT);
    if (at(text, d) !== DASH) return -1;
    // `>?` taken first; without it the lookahead sees the `>`
    if (at(text, d + 1) === GT) return notArrowChar(text, d + 2) ? d + 2 : -1;
    return notArrowChar(text, d + 1) ? d + 1 : -1;
  }
  if (c === DASH || c === EQUALS) {
    const r = runEnd(text, a, (x) => x === c);
    // the run then `>`; or, without a `>`, its last character as `[->]` / `[=>]` (three or more).
    // Giving back more leaves the run's character (or the `>`) for the lookahead.
    if (at(text, r) === GT) return r - a >= 2 && notArrowChar(text, r + 1) ? r + 1 : -1;
    return r - a >= 3 && notArrowChar(text, r) ? r : -1;
  }
  return -1;
}

/** `[\r\n.=-]`: what ends an unquoted label. */
const endsLabel = set("\r\n.=-");

/** The inter-arrow label whose `-` or `=` opener is at `q`: the end, or -1. */
function interArrowLabelAt(text: string, q: number): number {
  const c = text.charCodeAt(q);
  const d = at(text, q + 1);
  if (c === DASH ? d !== DASH && d !== DOT : d !== EQUALS) return -1;
  if (!notArrowChar(text, q + 2)) return -1;
  const p = skipBlank(text, q + 2);
  const first = at(text, p);
  if (first === QUOTE) {
    const e = quotedEnd(text, p);
    return e < 0 ? -1 : arrowTail(text, skipBlank(text, e));
  }
  if (first < 0 || isSpace(first) || first === DOT || first === EQUALS || first === DASH) return -1;
  // the label's characters run to the first `[\r\n.=-]`, where the arrow has to start; what lies
  // between the label's last non-space and it has to be `[ \t]*`
  const r = runEnd(text, p + 1, (x) => !endsLabel(x));
  const a = at(text, r);
  if (a !== DOT && a !== EQUALS && a !== DASH) return -1;
  for (let k = r - 1; k > p; k--) {
    const x = text.charCodeAt(k);
    if (!isSpace(x)) break;
    if (!isBlank(x)) return -1;
  }
  return arrowTail(text, r);
}

/**
 * The next `-` or `=` at `i` or later that has no `[<>ox.=-]` before it (the lookbehind), or -1:
 * in a run of those characters only its first can be an opener.
 */
function nextOpener(text: string, i: number): number {
  for (;;) {
    const dash = nextOccurrence(text, "-", i);
    const equals = nextOccurrence(text, "=", i);
    const q = dash < 0 ? equals : equals < 0 ? dash : Math.min(dash, equals);
    if (q <= 0 || !isArrowChar(text.charCodeAt(q - 1))) return q;
    i = runEnd(text, q, isArrowChar);
  }
}

const interArrowLabel: Matcher = (text, from) => {
  // the opener (`-` or `=`) has the lookbehind character before it, at `from` or later
  const q = firstAccepted(
    text,
    "mermaid-inter-arrow-label",
    nextOpener(text, from + 1),
    (i) => nextOpener(text, i),
    (k) => interArrowLabelAt(text, k) >= 0,
  );
  return q < 0 ? null : { index: q, length: interArrowLabelAt(text, q) - q };
};

/** `(?:\.+->?|--+[->]|==+[=>])$`: leftmost, to the end of the text. */
const labelArrow: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === DOT) {
      // every start in a run of dots ends alike
      const d = runEnd(text, s, (x) => x === DOT);
      if (at(text, d) === DASH && (d + 1 === n || (at(text, d + 1) === GT && d + 2 === n)))
        return { index: s, length: n - s };
      s = d - 1;
    } else if (c === DASH || c === EQUALS) {
      // the run's first start has the most characters: if it fails, the later ones do
      const r = runEnd(text, s, (x) => x === c);
      if ((at(text, r) === GT && r + 1 === n && r - s >= 2) || (r === n && r - s >= 3))
        return { index: s, length: n - s };
      s = r - 1;
    }
  }
  return null;
};

/** `^([\s\S]{2}[ \t]*)\S(?:[\s\S]*\S)?` */
const labelText: Matcher = (text, from) => {
  if (from !== 0 || text.length < 3) return null;
  const p = skipBlank(text, 2);
  if (p >= text.length || isSpace(text.charCodeAt(p))) return null;
  let e = text.length - 1;
  while (isSpace(text.charCodeAt(e))) e--;
  return { index: p, length: e + 1 - p };
};

/** `^\S+` */
const arrowHead: Matcher = (text, from) => {
  if (from !== 0) return null;
  const e = runEnd(text, 0, (c) => !isSpace(c));
  return e === 0 ? null : { index: 0, length: e };
};

/**
 * Prism's `(^|[^X])core` for a `core` that has one of `needles` at most `reach` characters after
 * its start: from each needle back to the starts it allows, in order, each after a character
 * `allowed` accepts (at `from` or later) or at the start. `core(text, at)` returns the end of a
 * match at `at`, or -1.
 */
function arrowSearch(
  needles: readonly string[],
  reach: number,
  allowed: (c: number) => boolean,
  core: (text: string, at: number) => number,
): Matcher {
  return (text, from) => {
    const next = nextOf(text, needles);
    // the core at `c` has its regex match start at `c - 1` (or at 0 for `^`): in order of `c`
    let c = from === 0 ? 0 : from + 1;
    for (let k = next(c); k >= 0; k = next(c)) {
      // a core before `k - reach` would have a needle before `k`
      for (c = Math.max(c, k - reach); c <= k; c++) {
        if (c > 0 && !allowed(text.charCodeAt(c - 1))) continue;
        const end = core(text, c);
        if (end >= 0) return { index: c, length: end - c };
      }
    }
    return null;
  };
}

// arrow[0], ER diagram: `(^|[^{}|o.-])[|}][|o](?:--|\.\.)[|o][|{](?![{}|o.-])`
const isErOuter = set("{}|o.-");
const erArrow = arrowSearch(
  ["-", "."],
  2,
  (c) => !isErOuter(c),
  (text, c) => {
    const a = at(text, c);
    const b = at(text, c + 1);
    if (a !== PIPE && a !== 0x7d) return -1;
    if (b !== PIPE && b !== 0x6f) return -1;
    if (!text.startsWith("--", c + 2) && !text.startsWith("..", c + 2)) return -1;
    const d = at(text, c + 4);
    const e = at(text, c + 5);
    if ((d !== PIPE && d !== 0x6f) || (e !== PIPE && e !== 0x7b)) return -1;
    return isErOuter(at(text, c + 6)) ? -1 : c + 6;
  },
);

// arrow[1], flow chart:
// `(^|[^<>ox.=-])(?:[<ox](?:==+|--+|-\.*-)[>ox]?|(?:==+|--+|-\.*-)[>ox]|===+|---+|-\.+-)
//  (?![<>ox.=-])`

const isFlowEnd = set(">ox");
const isDash = (x: number) => x === DASH;
const isDot = (x: number) => x === DOT;
const isEquals = (x: number) => x === EQUALS;

/**
 * `(?:==+|--+|-\.*-)` at `p`, then `tail(end)` (an end, or -1), trying the line's ends in the
 * regex's order. A run given back leaves `=` or `-` next, which neither `[>ox]` nor the lookahead
 * accepts: only whole runs count.
 */
function line(text: string, p: number, tail: (e: number) => number): number {
  const c = at(text, p);
  if (c === EQUALS) {
    const r = runEnd(text, p, isEquals);
    return r - p >= 2 ? tail(r) : -1;
  }
  if (c !== DASH) return -1;
  const r = runEnd(text, p, isDash);
  if (r - p >= 2) {
    const end = tail(r);
    if (end >= 0) return end;
  }
  const d = runEnd(text, p + 1, isDot);
  return at(text, d) === DASH ? tail(d + 1) : -1;
}

function flowArrowEnd(text: string, c: number): number {
  const first = at(text, c);
  // `[<ox](?:…)[>ox]?`
  if (first === LT || first === 0x6f || first === 0x78) {
    const end = line(text, c + 1, (e) =>
      isFlowEnd(at(text, e)) && notArrowChar(text, e + 1) ? e + 1 : notArrowChar(text, e) ? e : -1,
    );
    if (end >= 0) return end;
  }
  // `(?:…)[>ox]`
  const end = line(text, c, (e) =>
    isFlowEnd(at(text, e)) && notArrowChar(text, e + 1) ? e + 1 : -1,
  );
  if (end >= 0) return end;
  // `===+`, `---+`
  if (first === EQUALS || first === DASH) {
    const r = runEnd(text, c, first === DASH ? isDash : isEquals);
    if (r - c >= 3 && notArrowChar(text, r)) return r;
  }
  // `-\.+-`
  if (first === DASH) {
    const d = runEnd(text, c + 1, isDot);
    if (d > c + 1 && at(text, d) === DASH && notArrowChar(text, d + 1)) return d + 1;
  }
  return -1;
}

const flowArrow = arrowSearch(["-", "="], 1, (c) => !isArrowChar(c), flowArrowEnd);

// arrow[2], sequence diagram:
// `(^|[^<>()x-])(?:--?(?:>>|[x>)])(?![<>()x])|(?:<<|[x<(])--?(?!-))`

const isSequenceChar = set("<>()x");

/** `-` at `h`, then `-?(?!-)`: the end, or -1 (giving the second `-` back leaves it next). */
function dashes(text: string, h: number): number {
  if (at(text, h) !== DASH) return -1;
  const e = at(text, h + 1) === DASH ? h + 2 : h + 1;
  return at(text, e) === DASH ? -1 : e;
}

function sequenceArrowEnd(text: string, c: number): number {
  const first = at(text, c);
  if (first === DASH) {
    // `-?` taken first; given back, the head would have to be a `-`
    const k = at(text, c + 1) === DASH ? c + 2 : c + 1;
    if (text.startsWith(">>", k) && !isSequenceChar(at(text, k + 2))) return k + 2;
    const h = at(text, k);
    if ((h === 0x78 || h === GT || h === 0x29) && !isSequenceChar(at(text, k + 1))) return k + 1;
    return -1;
  }
  if (first === LT && at(text, c + 1) === LT) {
    const e = dashes(text, c + 2);
    if (e >= 0) return e;
  }
  return first === 0x78 || first === LT || first === 0x28 ? dashes(text, c + 1) : -1;
}

const sequenceArrow = arrowSearch(
  ["-"],
  2,
  (c) => c !== DASH && !isSequenceChar(c),
  sequenceArrowEnd,
);

// arrow[3], class diagram:
// `(^|[^<>|*o.-])(?:[*o]--|--[*o]|<\|?(?:--|\.\.)|(?:--|\.\.)\|?>|--|\.\.)(?![<>|*o.-])`

const isClassChar = set("<>|*o.-");
const isStarOrO = (c: number) => c === 0x2a || c === 0x6f;
const classEnd = (text: string, e: number) => !isClassChar(at(text, e));

function classArrowEnd(text: string, c: number): number {
  const first = at(text, c);
  const dashed = text.startsWith("--", c);
  const line = dashed || text.startsWith("..", c);
  // the alternatives in order, each with the lookahead
  if (isStarOrO(first) && text.startsWith("--", c + 1) && classEnd(text, c + 3)) return c + 3;
  if (dashed && isStarOrO(at(text, c + 2)) && classEnd(text, c + 3)) return c + 3;
  if (first === LT) {
    const h = at(text, c + 1) === PIPE ? c + 2 : c + 1;
    if ((text.startsWith("--", h) || text.startsWith("..", h)) && classEnd(text, h + 2))
      return h + 2;
  }
  if (!line) return -1;
  if (at(text, c + 2) === PIPE && at(text, c + 3) === GT) {
    if (classEnd(text, c + 4)) return c + 4;
  } else if (at(text, c + 2) === GT && classEnd(text, c + 3)) return c + 3;
  return classEnd(text, c + 2) ? c + 2 : -1;
}

const classArrow = arrowSearch(["-", "."], 2, (c) => !isClassChar(c), classArrowEnd);

// label (greedy): `(^|[^|<])\|(?:[^\r\n"|]|"[^"\r\n]*")+\|`

/** `[^\r\n"|]` */
const isLabelChar = (c: number) => c !== LF && c !== CR && c !== QUOTE && c !== PIPE;

/** Where `(?:[^\r\n"|]|"[^"\r\n]*")+` stops from `k` (the same wherever it started). */
function labelStop(text: string, k: number): number {
  // a step is a run of plain characters, or a string: only strings are worth remembering
  return memoized(memo(text, "mermaid-label"), k, (i) => {
    i = runEnd(text, i, isLabelChar);
    if (at(text, i) !== QUOTE) return { done: i };
    const e = quotedEnd(text, i);
    return e < 0 ? { done: i } : e;
  });
}

/** The end of the label whose opening `|` is at `q`, or -1. */
function labelEnd(text: string, q: number): number {
  // the body can't take a `|` (outside a string), so it stops before the closing one
  const k = labelStop(text, q + 1);
  return k > q + 1 && at(text, k) === PIPE ? k + 1 : -1;
}

const label: Matcher = (text, from) => {
  // `^`: a label at the very start
  if (from === 0 && at(text, 0) === PIPE) {
    const end = labelEnd(text, 0);
    if (end >= 0) return { index: 0, length: end };
  }
  // else the `|` has the lookbehind character before it, at `from` or later
  const q = firstAccepted(
    text,
    "mermaid-label-start",
    nextOccurrence(text, "|", from + 1),
    (i) => nextOccurrence(text, "|", i),
    (k) => {
      const b = text.charCodeAt(k - 1);
      return b !== PIPE && b !== LT && labelEnd(text, k) >= 0;
    },
  );
  return q < 0 ? null : { index: q, length: labelEnd(text, q) - q };
};

// text: `(?:[(\[{]+|\b>)(?:[^\r\n"()\[\]{}]|"[^"\r\n]*")+(?:[)\]}]+|>)`

const isOpener = set("([{");
const isCloser = set(")]}");
const endsText = set('\r\n"()[]{}');
/** `[^\r\n"()\[\]{}]` */
const isTextChar = (c: number) => !endsText(c);

/** Where `(?:[^\r\n"()\[\]{}]|"[^"\r\n]*")+` stops from `k` (the same wherever it started). */
function textStop(text: string, k: number): number {
  // a step is a run of plain characters, or a string: only strings are worth remembering
  return memoized(memo(text, "mermaid-text"), k, (i) => {
    i = runEnd(text, i, isTextChar);
    if (at(text, i) !== QUOTE) return { done: i };
    const e = quotedEnd(text, i);
    return e < 0 ? { done: i } : e;
  });
}

/** The body from `b`, then the closing: the end, or -1. */
function textBodyEnd(text: string, b: number): number {
  const stop = textStop(text, b);
  if (stop === b) return -1;
  if (isCloser(at(text, stop))) return runEnd(text, stop, isCloser);
  // backtracking: the body gives back pieces until a `>` (outside a string, after its first
  // piece) closes it. Strings are whole between `b` and `stop`: going backwards, a `"` closes one
  const second = at(text, b) === QUOTE ? quotedEnd(text, b) : b + 1;
  let inString = false;
  for (let k = stop - 1; k >= second; k--) {
    const c = text.charCodeAt(k);
    if (c === QUOTE) inString = !inString;
    else if (c === GT && !inString) return k + 1;
  }
  return -1;
}

const TEXT_STARTS = ["(", "[", "{", ">"];

const textToken: Matcher = (text, from) => {
  const next = nextOf(text, TEXT_STARTS);
  for (let s = next(from); s >= 0; s = next(s + 1)) {
    if (text.charCodeAt(s) === GT) {
      if (!isWord(at(text, s - 1))) continue;
      const end = textBodyEnd(text, s + 1);
      if (end >= 0) return { index: s, length: end - s };
      continue;
    }
    // the openers are taken whole (the body can't start with one): every start in the run ends
    // alike
    const r = runEnd(text, s, isOpener);
    const end = textBodyEnd(text, r);
    if (end >= 0) return { index: s, length: end - s };
    s = r - 1;
  }
  return null;
};

// string (greedy): `"[^"\r\n]*"`
const string: Matcher = (text, from) => {
  const s = firstAccepted(
    text,
    "mermaid-string",
    nextOccurrence(text, '"', from),
    (i) => nextOccurrence(text, '"', i),
    (k) => quotedEnd(text, k) >= 0,
  );
  return s < 0 ? null : { index: s, length: quotedEnd(text, s) - s };
};

// annotation: `<<(?:abstract|choice|enumeration|fork|interface|join|service)>>|
// \[\[(?:choice|fork|join)\]\]` (i)
const ANGLE_ANNOTATIONS = [
  "abstract",
  "choice",
  "enumeration",
  "fork",
  "interface",
  "join",
  "service",
];
const BRACKET_ANNOTATIONS = ["choice", "fork", "join"];

const annotation: Matcher = (text, from) => {
  const next = nextOf(text, ["<<", "[["]);
  for (let s = next(from); s >= 0; s = next(s + 1)) {
    const angle = text.charCodeAt(s) === LT;
    const close = angle ? ">>" : "]]";
    for (const w of angle ? ANGLE_ANNOTATIONS : BRACKET_ANNOTATIONS) {
      if (startsWithI(text, w, s + 2) && text.startsWith(close, s + 2 + w.length))
        return { index: s, length: w.length + 4 };
    }
  }
  return null;
};

// keyword (greedy, m): `(^[ \t]*)(?:…)(?![\w$-])`, one case-sensitive list and one with `i`

/** Longer than every keyword: a longer run of `[\w$-]` is none. */
const MAX_KEYWORD = 20;

/** The line starts from `from` on, each tried with `at` until one matches. */
/** The first line start at `i` or later, or -1. */
function nextLineStart(text: string, i: number): number {
  if (isLineStart(text, i)) return i;
  const e = nextLineEnd(text, i);
  return e >= text.length ? -1 : e + 1;
}

function atLineStarts(name: string, at: (text: string, p: number) => Match | null): Matcher {
  return (text, from) => {
    const l = firstAccepted(
      text,
      name,
      nextLineStart(text, from),
      (i) => nextLineStart(text, i),
      (k) => at(text, skipBlank(text, k)) !== null,
    );
    return l < 0 ? null : at(text, skipBlank(text, l));
  };
}

/** The run of `[\w$-]` at `p` (the keyword's lookahead needs all of it), or "" if too long. */
function nameAt(text: string, p: number): string {
  let e = p;
  while (e < text.length && isNameChar(text.charCodeAt(e))) {
    if (++e - p > MAX_KEYWORD) return "";
  }
  return text.slice(p, e);
}

const KEYWORDS = new Set([
  "action",
  "callback",
  "class",
  "classDef",
  "classDiagram",
  "click",
  "direction",
  "erDiagram",
  "flowchart",
  "gantt",
  "gitGraph",
  "graph",
  "journey",
  "link",
  "linkStyle",
  "pie",
  "requirementDiagram",
  "sequenceDiagram",
  "stateDiagram",
  "stateDiagram-v2",
  "style",
  "subgraph",
]);

/** The first letters of `KEYWORDS`. */
const isKeywordStart = set("acdefgjlprs");

const keyword = atLineStarts("mermaid-keyword", (text, p) => {
  if (!isKeywordStart(at(text, p))) return null;
  const name = nameAt(text, p);
  return name && KEYWORDS.has(name) ? { index: p, length: name.length } : null;
});

const KEYWORDS_I = new Set([
  "activate",
  "alt",
  "and",
  "as",
  "autonumber",
  "deactivate",
  "else",
  "loop",
  "opt",
  "par",
  "participant",
  "rect",
  "state",
]);

/** `WORD(?![\w$-])` (i) at `i`: its end, or -1. */
function wordEnd(text: string, word: string, i: number): number {
  return startsWithI(text, word, i) && !isNameChar(at(text, i + word.length))
    ? i + word.length
    : -1;
}

/** The first letters of `KEYWORDS_I`, `end` and `note`, in either case. */
const isKeywordIStart = set("adelnoprsADELNOPRS");

const keywordI = atLineStarts("mermaid-keyword-i", (text, p) => {
  if (!isKeywordIStart(at(text, p))) return null;
  const name = nameAt(text, p);
  if (!name) return null;
  let lowered = "";
  for (let k = 0; k < name.length; k++) lowered += String.fromCharCode(lower(name.charCodeAt(k)));
  const e = p + name.length;
  if (lowered === "end") {
    // `end(?:[ \t]+note)?`: with the note if it is a whole word, else `end` alone
    const q = skipBlank(text, e);
    const withNote = q > e ? wordEnd(text, "note", q) : -1;
    return { index: p, length: (withNote >= 0 ? withNote : e) - p };
  }
  if (KEYWORDS_I.has(lowered)) return { index: p, length: name.length };
  if (lowered === "note") {
    // `note[ \t]+(?:over|(?:left|right)[ \t]+of)`
    const q = skipBlank(text, e);
    if (q === e) return null;
    const over = wordEnd(text, "over", q);
    if (over >= 0) return { index: p, length: over - p };
    for (const side of ["left", "right"]) {
      if (!startsWithI(text, side, q)) continue;
      const r = q + side.length;
      const t = skipBlank(text, r);
      const of = t > r ? wordEnd(text, "of", t) : -1;
      if (of >= 0) return { index: p, length: of - p };
    }
  }
  return null;
});

// entity: `#[a-z0-9]+;`
const isEntityChar = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39);
const entity: Matcher = (text, from) => {
  for (let s = text.indexOf("#", from); s >= 0; s = text.indexOf("#", s + 1)) {
    const e = runEnd(text, s + 1, isEntityChar);
    if (e > s + 1 && at(text, e) === 0x3b) return { index: s, length: e + 1 - s };
  }
  return null;
};

// operator: `(\w[ \t]*)&(?=[ \t]*\w)|:::|:`

/** The start of `\w[ \t]*` before the `&` at `k`, or -1. */
function ampersandStart(text: string, k: number): number {
  let s = k - 1;
  while (s >= 0 && isBlank(text.charCodeAt(s))) s--;
  return s >= 0 && isWord(text.charCodeAt(s)) ? s : -1;
}

const operator: Matcher = (text, from) => {
  const colon = text.indexOf(":", from);
  // an `&` whose match (from its `\w`) starts before the colon
  for (let k = text.indexOf("&", from + 1); k >= 0; k = text.indexOf("&", k + 1)) {
    const s = ampersandStart(text, k);
    if (s >= 0 && colon >= 0 && s > colon) break;
    if (s >= from && isWord(at(text, skipBlank(text, k + 1)))) return { index: k, length: 1 };
    if (colon >= 0 && k > colon) break;
  }
  if (colon < 0) return null;
  return { index: colon, length: text.startsWith(":::", colon) ? 3 : 1 };
};

export const mermaid: Grammar = {
  comment: { match: comment, greedy: true },
  style: {
    match: style,
    inside: {
      property: { match: styleProperty },
      operator: { match: literal(":") },
      punctuation: { match: literal(",") },
    },
  },
  "inter-arrow-label": {
    match: interArrowLabel,
    greedy: true,
    inside: {
      arrow: { match: labelArrow, alias: "operator" },
      label: { match: labelText, alias: "property" },
      "arrow-head": { match: arrowHead, alias: ["arrow", "operator"] },
    },
  },
  arrow: [
    { match: erArrow, alias: "operator" },
    { match: flowArrow, alias: "operator" },
    { match: sequenceArrow, alias: "operator" },
    { match: classArrow, alias: "operator" },
  ],
  label: { match: label, greedy: true, alias: "property" },
  text: { match: textToken, alias: "string" },
  string: { match: string, greedy: true },
  annotation: { match: annotation, alias: "important" },
  keyword: [
    { match: keyword, greedy: true },
    { match: keywordI, greedy: true },
  ],
  entity: { match: entity },
  operator: { match: operator },
  punctuation: { match: oneOf("(){};") },
};

export const definition: LanguageDefinition = { prism: "mermaid", grammar: mermaid };
