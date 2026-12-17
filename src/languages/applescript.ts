// AppleScript as Obsidian has it: prism-applescript.js (no other component changes it, no hook).
// Token types in Obsidian's order. No pattern is greedy and none has an `inside` grammar, so
// there are no rematches: every matcher runs on the text between the tokens found so far.
import { at, isBoundary, isDigit, isLineTerminator, isWord, lineEnd } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import {
  indexOf,
  located,
  memo,
  memoized,
  nextOccurrence,
  type TextIndex,
} from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const QUOTE = 0x22;
const BACKSLASH = 0x5c;

/** A memoized end on the text `text` is a fragment of, mapped back: past the fragment is none. */
function inFragment(e: number, offset: number, length: number): number {
  return e >= 0 && e <= offset + length ? e - offset : -1;
}

/**
 * The lazy loop of `\(\*(?:\(\*(?:[^*]|\*(?!\)))*\*\)|(?!\(\*)[\s\S])*?\*\)` from `k` (after the
 * opening `(*`): its end, or -1. The loop tries `*)` before each unit, so the first `*)` it
 * reaches at a unit boundary closes the comment. A `(*` can only be taken as a nested comment
 * (the other unit refuses it), which ends at the first `*)` after its own `(*`; with none, the
 * comment fails (no unit has another choice). The walk jumps from one `*)` or `(*` to the next:
 * nothing else changes its course.
 *
 * The end from a position doesn't depend on where the comment started: memoized, on the text
 * this one is a fragment of, from the first step (not after `memoized`'s first 64): `(*)`
 * repeated fails at every `(*`, each walking two chains of nested comments to the end.
 */
function commentBodyEnd(text: string, k: number): number {
  const [root, offset] = located(text);
  const known = memo(root, "applescript-comment")();
  const path: number[] = [];
  let p = k + offset;
  let e: number;
  for (;;) {
    if (known) {
      const end = known.get(p);
      if (end !== undefined) {
        e = end;
        break;
      }
      path.push(p);
    }
    const close = nextOccurrence(root, "*)", p);
    if (close < 0) {
      e = -1;
      break;
    }
    const open = nextOccurrence(root, "(*", p);
    if (open < 0 || close < open) {
      e = close + 2;
      break;
    }
    // a nested comment: its `*)` comes after its own `(*`
    const inner = nextOccurrence(root, "*)", open + 2);
    if (inner < 0) {
      e = -1;
      break;
    }
    p = inner + 2;
  }
  if (known) for (const q of path) known.set(q, e);
  return inFragment(e, offset, text.length);
}

/** `comment[0]`: the first `(*` that starts a closed comment (one level of nesting). */
const blockComment: Matcher = (text, from) => {
  for (let s = text.indexOf("(*", from); s >= 0; s = text.indexOf("(*", s + 2)) {
    const end = commentBodyEnd(text, s + 2);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/** `X.+`: the first `X` with at least one character before the line ends. */
function lineComment(x: string): Matcher {
  return (text, from) => {
    for (let s = text.indexOf(x, from); s >= 0; s = text.indexOf(x, s + 1)) {
      const body = s + x.length;
      const end = lineEnd(text, body);
      if (end > body) return { index: s, length: end - s };
    }
    return null;
  };
}

/**
 * `"(?:\\.|[^"\\\r\n])*"` from `k` (after the opening quote): the end, or -1. The units never
 * start with a quote, so the first unescaped `"` closes it. CR and LF fail it (U+2028 and
 * U+2029 are string characters), as does a backslash before a line terminator (`.`: U+2028 too)
 * or the end. Memoized, on the text this one is a fragment of.
 */
function stringEnd(text: string, k: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "applescript-string"), k + offset, (p) => {
    if (p >= root.length) return { done: -1 };
    const c = root.charCodeAt(p);
    if (c === QUOTE) return { done: p + 1 };
    if (c === BACKSLASH) {
      if (p + 1 >= root.length || isLineTerminator(root.charCodeAt(p + 1))) return { done: -1 };
      return p + 2;
    }
    return c === 0x0a || c === 0x0d ? { done: -1 } : p + 1;
  });
  return inFragment(e, offset, text.length);
}

/** `string`: the first `"` that starts a closed string. */
const string: Matcher = (text, from) => {
  for (let s = text.indexOf('"', from); s >= 0; s = text.indexOf('"', s + 1)) {
    const end = stringEnd(text, s + 1);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/** The end of the `\d*` run at `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `(?:e-?\d+)?\b` (i flag) at `q`: the end, or -1. The exponent's digits are taken whole (giving
 * one back leaves no `\b` between two digits); without its `\b`, the exponent is given back.
 */
function tail(text: string, q: number): number {
  const c = at(text, q);
  if (c === 0x65 || c === 0x45) {
    let k = q + 1;
    if (at(text, k) === 0x2d) k++;
    if (isDigit(at(text, k))) {
      const r = digitsEnd(text, k);
      if (isBoundary(text, r)) return r;
    }
  }
  return isBoundary(text, q) ? q : -1;
}

// ---------------------------------------------------------------------------------- tables
// The patterns after the strings scan every fragment the earlier ones leave, character by
// character. For a long text, one pass finds where each of them could start (runs of word
// characters, digits, operator and punctuation characters), and a matcher steps through those
// positions instead (each check made on the fragment itself). A fragment's edges are the only
// places its view differs from the whole text's (no character before its start, none after its
// end); one that cuts a word is scanned instead (`cutsWord`).

/** Where the scanning patterns can start in a long text, ascending. */
interface Tables {
  /** Runs of word characters: where each starts and ends. */
  runStart: Int32Array;
  runEnd: Int32Array;
  /** Per run: `first character << 6 | length` (0 for a run of 64 or more). */
  runKey: Uint16Array;
  /** A run that starts with a digit, or a `.` before a digit. */
  numbers: Int32Array;
  /** `operator[0]`'s characters. */
  symbols: Int32Array;
  /** `punctuation`'s characters. */
  punctuation: Int32Array;
  /** Per word list: the runs one of its entries could start (by its first character and length). */
  lists: Array<[Int32Array, Int32Array] | undefined>;
  /** Per matcher: where its last search ended. */
  cursors: Array<Cursor | undefined>;
}

/**
 * The tables live on the text's index (a property of our own), so they go when it does: at the
 * end of the tokenize.
 */
const TABLES = Symbol("applescript tables");
type Indexed = TextIndex & { [TABLES]?: Tables };

/** Matchers' numbers, for their slots in the tables. */
let matchers = 0;

/** `[&=*+\-\/^<>]`, the ASCII characters of `operator[0]`. */
const SYMBOL = new Uint8Array(128);
for (const ch of "&=*+-/^<>") SYMBOL[ch.charCodeAt(0)] = 1;
/** `[{}():,]`, the ASCII characters of `punctuation`. */
const PUNCTUATION = new Uint8Array(128);
for (const ch of "{}():,") PUNCTUATION[ch.charCodeAt(0)] = 1;
/** `\w` for ASCII. */
const WORD = new Uint8Array(128);
for (let c = 0; c < 128; c++) WORD[c] = isWord(c) ? 1 : 0;

/** ≠ ≤ ≥ ÷ */
const isWideSymbol = (c: number) => c === 0x2260 || c === 0x2264 || c === 0x2265 || c === 0xf7;
/** ¬ « » 《 》 */
const isWidePunctuation = (c: number) =>
  c === 0xac || c === 0xab || c === 0xbb || c === 0x300a || c === 0x300b;

/** The tables of a long text being tokenized, or undefined. */
function tablesOf(root: string): Tables | undefined {
  const index = indexOf(root);
  if (!index) return undefined;
  let t = (index as Indexed)[TABLES];
  if (!t) {
    const runStart: number[] = [];
    const runEnd: number[] = [];
    const runKey: number[] = [];
    const numbers: number[] = [];
    const symbols: number[] = [];
    const punctuation: number[] = [];
    const n = root.length;
    for (let i = 0; i < n;) {
      const c = root.charCodeAt(i);
      if (c < 128) {
        if (WORD[c]) {
          runStart.push(i);
          if (isDigit(c)) numbers.push(i);
          for (i++; i < n; i++) {
            const d = root.charCodeAt(i);
            if (d >= 128 || !WORD[d]) break;
          }
          runEnd.push(i);
          const length = i - runStart[runStart.length - 1]!;
          runKey.push(length < 64 ? (c << 6) | length : 0);
          continue;
        }
        if (c === 0x2e) {
          if (isDigit(at(root, i + 1))) numbers.push(i);
        } else if (SYMBOL[c]) symbols.push(i);
        else if (PUNCTUATION[c]) punctuation.push(i);
      } else if (isWideSymbol(c)) symbols.push(i);
      else if (isWidePunctuation(c)) punctuation.push(i);
      i++;
    }
    t = {
      runStart: Int32Array.from(runStart),
      runEnd: Int32Array.from(runEnd),
      runKey: Uint16Array.from(runKey),
      numbers: Int32Array.from(numbers),
      symbols: Int32Array.from(symbols),
      punctuation: Int32Array.from(punctuation),
      lists: [],
      cursors: [],
    };
    (index as Indexed)[TABLES] = t;
  }
  return t;
}

/**
 * The first index in `sorted` whose value is `from` or more. A matcher's searches move forward
 * through a text (Prism tries a pattern on one fragment after the other), so a cursor remembers
 * where the last one ended and steps on from there; a search behind it starts over.
 */
class Cursor {
  private value = 0;
  private index = 0;

  first(sorted: Int32Array, from: number): number {
    let i = 0;
    if (from >= this.value) {
      i = this.index;
      // a few steps, then by halves
      let steps = 0;
      while (i < sorted.length && sorted[i]! < from && ++steps < 8) i++;
      if (i < sorted.length && sorted[i]! < from) i = lowerBound(sorted, from, i);
    } else {
      i = lowerBound(sorted, from, 0);
    }
    this.value = from;
    this.index = i;
    return i;
  }
}

/** The cursor of matcher `key` (one per table it searches) in `t`. */
function cursorOf(t: Tables, key: number): Cursor {
  return (t.cursors[key] ??= new Cursor());
}

/** The first index from `lo` on whose value is `from` or more (binary search). */
function lowerBound(sorted: Int32Array, from: number, lo: number): number {
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < from) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Whether the fragment `[offset, end)` of `root` starts or ends inside a run of word characters,
 * where the tables (runs, starts after a non-word character) don't hold for the fragment. It
 * never does while tokenizing: every token that starts with a word character needs a non-word
 * character (or its fragment's start) before it, and every token that ends with one needs a
 * non-word character (or its fragment's end) after it, so no token edge falls inside a word.
 * Checked anyway (the matcher then scans the fragment).
 */
function cutsWord(root: string, offset: number, end: number): boolean {
  return (
    (offset > 0 && isWord(root.charCodeAt(offset - 1)) && isWord(at(root, offset))) ||
    (end < root.length &&
      end > 0 &&
      isWord(root.charCodeAt(end - 1)) &&
      isWord(root.charCodeAt(end)))
  );
}

/**
 * A matcher that only needs to look at the positions in one table: `tryAt(text, i)` tries a match
 * at the fragment's position `i` (all checks on the fragment), `plain` scans a short text.
 */
function byTable(
  table: (t: Tables) => Int32Array,
  tryAt: (text: string, i: number) => Match | null,
  plain: Matcher,
): Matcher {
  const key = matchers++;
  return (text, from) => {
    const [root, offset] = located(text);
    const t = tablesOf(root);
    if (!t || cutsWord(root, offset, offset + text.length)) return plain(text, from);
    const positions = table(t);
    const end = offset + text.length;
    for (let j = cursorOf(t, key).first(positions, offset + from); j < positions.length; j++) {
      const s = positions[j]!;
      if (s >= end) break;
      const m = tryAt(text, s - offset);
      if (m) return m;
    }
    return null;
  };
}

// ---------------------------------------------------------------------------------- numbers

/** A number at `s` (a digit or a `.`), checked on `text`. */
function numberAt(text: string, s: number): Match | null {
  if (isWord(at(text, s - 1))) return null;
  if (text.charCodeAt(s) === 0x2e) {
    // `\B\.\d+`
    if (!isDigit(at(text, s + 1))) return null;
    const end = tail(text, digitsEnd(text, s + 1));
    return end < 0 ? null : { index: s, length: end - s };
  }
  // `\b\d+(?:\.\d*)?`
  const p = digitsEnd(text, s);
  let end = -1;
  if (at(text, p) === 0x2e) {
    const r = digitsEnd(text, p + 1);
    end = tail(text, r);
    if (end < 0 && r > p + 1) end = tail(text, p + 1);
  }
  if (end < 0) end = tail(text, p);
  return end < 0 ? null : { index: s, length: end - s };
}

/**
 * `(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:e-?\d+)?\b` (i flag). The integer digits are taken whole (a
 * shorter run leaves a digit next, no exponent and no `\b`). The fraction is tried with all its
 * digits, then with none (a `\b` between `.` and a digit; the positions between digits have
 * none), then not at all: `1.5x` is `1.`, `1. ` is `1`. Only a digit or a `.` starts one, and
 * neither after a word character.
 */
const number: Matcher = byTable(
  (t) => t.numbers,
  numberAt,
  (text, from) => {
    const n = text.length;
    for (let s = from; s < n; s++) {
      const c = text.charCodeAt(s);
      if (c === 0x2e || isDigit(c)) {
        const m = numberAt(text, s);
        if (m) return m;
      }
    }
    return null;
  },
);

// ---------------------------------------------------------------------------------- symbols

/** `[&=≠≤≥*+\-\/÷^]|[<>]=?` at a character of the class. */
function symbolAt(text: string, s: number): Match {
  const c = text.charCodeAt(s);
  return { index: s, length: (c === 0x3c || c === 0x3e) && at(text, s + 1) === 0x3d ? 2 : 1 };
}

/** `operator[0]`: `[&=≠≤≥*+\-\/÷^]|[<>]=?` */
const symbolOperator: Matcher = byTable(
  (t) => t.symbols,
  symbolAt,
  (text, from) => {
    for (let s = from; s < text.length; s++) {
      const c = text.charCodeAt(s);
      if (c < 128 ? SYMBOL[c] : isWideSymbol(c)) return symbolAt(text, s);
    }
    return null;
  },
);

/** `punctuation`: `[{}():,¬«»《》]` */
const punctuation: Matcher = byTable(
  (t) => t.punctuation,
  (_, s) => ({ index: s, length: 1 }),
  (text, from) => {
    for (let s = from; s < text.length; s++) {
      const c = text.charCodeAt(s);
      if (c < 128 ? PUNCTUATION[c] : isWidePunctuation(c)) return { index: s, length: 1 };
    }
    return null;
  },
);

/** Every string `parts` (a sequence of choices) spells, in the regex's backtracking order. */
function spell(...parts: string[][]): string[] {
  let out = [""];
  for (const choices of parts) out = out.flatMap((head) => choices.map((c) => head + c));
  return out;
}

const NEGATED = ["does not", "doesn't"];
const IS = ["is", "isn't", "is not"];

/**
 * `operator[1]`'s alternatives, each spelled out with its optional parts taken first: the order
 * in which the regex tries them at a start, each then needing its `\b`.
 */
const WORD_OPERATORS = [
  // (?:begin|end|start)s? with
  ...spell(["begin", "end", "start"], ["s", ""], [" with"]),
  // (?:contains?|(?:does not|doesn't) contain)
  "contains",
  "contain",
  ...spell(NEGATED, [" contain"]),
  // (?:is|isn't|is not) (?:contained by|in)
  ...spell(IS, [" "], ["contained by", "in"]),
  // (?:(?:is|isn't|is not) )?(?:greater|less) than(?: or equal)?(?: to)?
  ...spell(
    [...IS.map((w) => w + " "), ""],
    ["greater", "less"],
    [" than"],
    [" or equal", ""],
    [" to", ""],
  ),
  // (?:comes|(?:does not|doesn't) come) (?:after|before)
  ...spell(["comes", ...NEGATED.map((w) => w + " come")], [" "], ["after", "before"]),
  // (?:is|isn't|is not) equal(?: to)?
  ...spell(IS, [" equal"], [" to", ""]),
  // (?:(?:does not|doesn't) equal|equal to|equals|is not|isn't)
  ...spell(NEGATED, [" equal"]),
  "equal to",
  "equals",
  "is not",
  "isn't",
  // (?:a )?(?:ref(?: to)?|reference to)
  ...spell(["a ", ""], ["ref to", "ref", "reference to"]),
  // (?:and|as|div|mod|not|or)
  "and",
  "as",
  "div",
  "mod",
  "not",
  "or",
];

// ---------------------------------------------------------------------------------- words

/** A node of a word list's trie. */
interface TrieNode {
  next: Map<number, TrieNode>;
  /** The place in the list of the entry that ends here, or -1. */
  entry: number;
}

/**
 * `\b(?:a|b|…)\b`: the first of `list` (in order) at a word boundary. Like `words` in
 * core/match.ts, but only a run of word characters that an entry's first run could be (by its
 * first character and length: an entry spells literal characters, so its first run must be the
 * text's word) is looked at, with one walk down a trie of the entries, and a long text is searched
 * by its runs of word characters, only those an entry could start.
 */
function wordList(list: readonly string[]): Matcher {
  // which first runs (`first character << 6 | length`) an entry can start with: every entry's
  // first run is shorter than 64 and starts with an ASCII letter
  const startable = new Uint8Array(128 << 6);
  // the entries as a trie: each node knows the entry (by its place in the list) that ends there
  const trie: TrieNode = { next: new Map(), entry: -1 };
  list.forEach((w, place) => {
    let run = 1;
    while (run < w.length && isWord(w.charCodeAt(run))) run++;
    startable[(w.charCodeAt(0) << 6) | run] = 1;
    let node = trie;
    for (let k = 0; k < w.length; k++) {
      const c = w.charCodeAt(k);
      let child = node.next.get(c);
      if (!child) node.next.set(c, (child = { next: new Map(), entry: -1 }));
      node = child;
    }
    node.entry = place;
  });
  /**
   * At `i`, a run of word characters that ends at `e`, with no word character before it: the
   * first entry in the list that the text spells there with a `\b` after it (the entries that
   * match are prefixes of each other, so one walk down the trie finds them all).
   */
  const tryAt = (text: string, i: number, e: number): Match | null => {
    if (e - i >= 64 || !startable[(text.charCodeAt(i) << 6) | (e - i)]) return null;
    let node: TrieNode | undefined = trie;
    let best = -1;
    let bestEnd = 0;
    for (let k = i; k < text.length;) {
      node = node.next.get(text.charCodeAt(k++));
      if (!node) break;
      if (node.entry >= 0 && (best < 0 || node.entry < best) && isBoundary(text, k)) {
        best = node.entry;
        bestEnd = k;
      }
    }
    return best < 0 ? null : { index: i, length: bestEnd - i };
  };
  /** The end of the run of word characters at `i`. */
  const runEnd = (text: string, i: number): number => {
    const n = text.length;
    while (i < n) {
      const d = text.charCodeAt(i);
      if (d >= 128 || !WORD[d]) break;
      i++;
    }
    return i;
  };
  const plain: Matcher = (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      const c = text.charCodeAt(i);
      if (c >= 128 || !WORD[c]) continue;
      const e = runEnd(text, i + 1);
      if (i === 0 || !isWord(text.charCodeAt(i - 1))) {
        const m = tryAt(text, i, e);
        if (m) return m;
      }
      // past the word (the character after it is no word start either)
      i = e;
    }
    return null;
  };
  const key = matchers++;
  /** The runs an entry could start: by first character and length. */
  const runsOf = (t: Tables): [Int32Array, Int32Array] => {
    let runs = t.lists[key];
    if (!runs) {
      const { runStart, runEnd, runKey } = t;
      const starts = new Int32Array(runKey.length);
      const ends = new Int32Array(runKey.length);
      let n = 0;
      for (let k = 0; k < runKey.length; k++) {
        if (startable[runKey[k]!]) {
          starts[n] = runStart[k]!;
          ends[n++] = runEnd[k]!;
        }
      }
      runs = [starts.subarray(0, n), ends.subarray(0, n)];
      t.lists[key] = runs;
    }
    return runs;
  };
  return (text, from) => {
    const [root, offset] = located(text);
    const t = tablesOf(root);
    const end = offset + text.length;
    if (!t || cutsWord(root, offset, end)) return plain(text, from);
    const [starts, ends] = runsOf(t);
    for (let j = cursorOf(t, key).first(starts, offset + from); j < starts.length; j++) {
      const s = starts[j]!;
      if (s >= end) break;
      const m = tryAt(text, s - offset, ends[j]! - offset);
      if (m) return m;
    }
    return null;
  };
}

export const applescript: Grammar = {
  comment: [{ match: blockComment }, { match: lineComment("--") }, { match: lineComment("#") }],
  string: { match: string },
  number: { match: number },
  operator: [{ match: symbolOperator }, { match: wordList(WORD_OPERATORS) }],
  keyword: {
    match: wordList([
      "about",
      "above",
      "after",
      "against",
      "apart from",
      "around",
      "aside from",
      "at",
      "back",
      "before",
      "beginning",
      "behind",
      "below",
      "beneath",
      "beside",
      "between",
      "but",
      "by",
      "considering",
      "continue",
      "copy",
      "does",
      "eighth",
      "else",
      "end",
      "equal",
      "error",
      "every",
      "exit",
      "false",
      "fifth",
      "first",
      "for",
      "fourth",
      "from",
      "front",
      "get",
      "given",
      "global",
      "if",
      "ignoring",
      "in",
      "instead of",
      "into",
      "is",
      "it",
      "its",
      "last",
      "local",
      "me",
      "middle",
      "my",
      "ninth",
      "of",
      "on",
      "onto",
      "out of",
      "over",
      "prop",
      "property",
      "put",
      "repeat",
      "return",
      "returning",
      "second",
      "set",
      "seventh",
      "since",
      "sixth",
      "some",
      "tell",
      "tenth",
      "that",
      "the",
      "then",
      "third",
      "through",
      "thru",
      "timeout",
      "times",
      "to",
      "transaction",
      "true",
      "try",
      "until",
      "where",
      "while",
      "whose",
      "with",
      "without",
    ]),
  },
  "class-name": {
    match: wordList([
      "POSIX file",
      "RGB color",
      "alias",
      "application",
      "boolean",
      "centimeters",
      "centimetres",
      "class",
      "constant",
      "cubic centimeters",
      "cubic centimetres",
      "cubic feet",
      "cubic inches",
      "cubic meters",
      "cubic metres",
      "cubic yards",
      "date",
      "degrees Celsius",
      "degrees Fahrenheit",
      "degrees Kelvin",
      "feet",
      "file",
      "gallons",
      "grams",
      "inches",
      "integer",
      "kilograms",
      "kilometers",
      "kilometres",
      "list",
      "liters",
      "litres",
      "meters",
      "metres",
      "miles",
      "number",
      "ounces",
      "pounds",
      "quarts",
      "real",
      "record",
      "reference",
      "script",
      "square feet",
      "square kilometers",
      "square kilometres",
      "square meters",
      "square metres",
      "square miles",
      "square yards",
      "text",
      "yards",
    ]),
  },
  punctuation: { match: punctuation },
};

export const definition: LanguageDefinition = { prism: "applescript", grammar: applescript };
