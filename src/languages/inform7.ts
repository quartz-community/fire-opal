// Inform 7 as Obsidian has it: prism-inform7.js. Token types in Obsidian's order. The component
// sets `string.inside.substitution.inside.rest` to the language itself and then adds `text` to
// that rest, so `text` is the language's own last token type too.
import { isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import type { LanguageDefinition } from "./definition";
import { oneOf } from "../core/match";
import { nextLineEnd, nextOccurrence } from "../core/textindex";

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

/** `"[^"]*"` */
const string: Matcher = (text, from) => {
  const q = nextOccurrence(text, '"', from);
  if (q < 0) return null;
  const r = nextOccurrence(text, '"', q + 1);
  return r < 0 ? null : { index: q, length: r + 1 - q };
};

/**
 * `\[[^\[\]]+\]`: a `[` whose next bracket is a `]`, not right after it. The brackets are found
 * by lookup: the comment is greedy, searched again after every match.
 */
const bracketed: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "[", from); q >= 0;) {
    const close = nextOccurrence(text, "]", q + 1);
    if (close < 0) return null;
    const open = nextOccurrence(text, "[", q + 1);
    if (open < 0 || close < open) {
      if (close > q + 1) return { index: q, length: close + 1 - q };
      // `[]`: the next `[` is after it
      q = open;
    } else q = open;
  }
  return null;
};

const TITLES = ["book", "chapter", "part", "section", "table", "volume"];
const TITLE_FIRST = new Set(TITLES.map((t) => t.charCodeAt(0)));

/** `^[ \t]*(?:book|chapter|part(?! of)|section|table|volume)\b.+` (i, m flags) */
const title: Matcher = (text, from) => {
  const n = text.length;
  // the line starts from `from` on
  let line = from;
  if (from > 0 && !isLineTerminator(text.charCodeAt(from - 1))) {
    const end = nextLineEnd(text, from);
    if (end >= n) return null;
    line = end + 1;
  }
  for (;;) {
    let k = line;
    while (k < n && (text.charCodeAt(k) === 0x20 || text.charCodeAt(k) === 0x09)) k++;
    if (k >= n) return null;
    const c = text.charCodeAt(k);
    // the words' first letters, without the u flag's folding: b, c, p, s, t, v in either case
    if (TITLE_FIRST.has(c | 0x20)) {
      for (const t of TITLES) {
        if (!startsWithI(text, t, k)) continue;
        const e = k + t.length;
        if (t === "part" && startsWithI(text, " of", e)) continue;
        // \b (the word ends with a letter) and `.+`: at least one character before the line's end
        if (e < n && !isWord(text.charCodeAt(e)) && !isLineTerminator(text.charCodeAt(e)))
          return { index: line, length: nextLineEnd(text, e) - line };
      }
    }
    // an empty or indent-only line ends at `k` (no lookup)
    const end = isLineTerminator(c) ? k : nextLineEnd(text, k);
    if (end >= n) return null;
    line = end + 1;
  }
};

/** A word's expansion: its text (lower case) and a lookahead after it. */
type Expansion = [word: string, after?: (text: string, i: number) => boolean];

const not = (s: string) => (text: string, i: number) => !startsWithI(text, s, i);
/** `(?= *:)` */
const colonFollows = (text: string, i: number) => {
  while (i < text.length && text.charCodeAt(i) === 0x20) i++;
  return text.charCodeAt(i) === 0x3a;
};

/**
 * `\b(?:WORDS)\b(?!-)` (i flag) at `p`, after its lookbehind: the length of the first of the
 * words' expansions (in the regex's order: an optional part taken first, alternatives in order)
 * that ends at a `\b` not before a `-`, or -1. Every expansion starts and ends with a letter.
 */
function wordsAt(expansions: readonly Expansion[]): (text: string, p: number) => number {
  const byFirst: Array<Expansion[] | undefined> = [];
  for (const e of expansions) (byFirst[e[0].charCodeAt(0)] ??= []).push(e);
  return (text, p) => {
    const c = lower(text.charCodeAt(p));
    const candidates = c < 128 ? byFirst[c] : undefined;
    if (!candidates) return -1;
    for (const [w, after] of candidates) {
      if (!startsWithI(text, w, p)) continue;
      const e = p + w.length;
      if (after && !after(text, e)) continue;
      if (e < text.length) {
        const d = text.charCodeAt(e);
        if (isWord(d) || d === 0x2d) continue;
      }
      return w.length;
    }
    return -1;
  };
}

/**
 * `(^|[^-])` + `core` at a word's start (`core` returns a length or -1): the lookbehind's
 * character is at `from` or later (or `^` at 0), and is neither `-` nor (for `\b`) a word
 * character.
 */
function atWordStarts(core: (text: string, p: number) => number): Matcher {
  return (text, from) => {
    const n = text.length;
    for (let p = from === 0 ? 0 : from + 1; p < n; p++) {
      if (!isWord(text.charCodeAt(p))) continue;
      const b = p > 0 ? text.charCodeAt(p - 1) : -1;
      if (b !== 0x2d && !(b >= 0 && isWord(b))) {
        const length = core(text, p);
        if (length >= 0) return { index: p, length };
      }
      // the rest of the word: no boundary inside it
      while (p + 1 < n && isWord(text.charCodeAt(p + 1))) p++;
    }
    return null;
  };
}

/** Expansions of `stem(?:a|b)?`-like words: each of `ends` after `stem`, in order. */
const ex = (stem: string, ...ends: string[]): Expansion[] => ends.map((e) => [stem + e]);
const one = (...ws: string[]): Expansion[] => ws.map((w) => [w]);

const numberWordAt = wordsAt(
  one(
    "eight",
    "eleven",
    "five",
    "four",
    "nine",
    "one",
    "seven",
    "six",
    "ten",
    "three",
    "twelve",
    "two",
  ),
);

/** The end of the digits from `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `\b\d+(?:\.\d+)?(?:\^\d+)?(?:(?!\d)\w+)?\b(?!-)` at `p` (a digit after a non-word character):
 * the end, or -1. The match ends where its word ends; before a `-` the regex gives back the
 * `^\d+` (ending at the `^`), or else the `.\d+` (ending at the `.`).
 */
function numeralEnd(text: string, p: number): number {
  const n = text.length;
  let e = digitsEnd(text, p);
  let dot = -1;
  let caret = -1;
  if (e + 1 < n && text.charCodeAt(e) === 0x2e && isDigit(text.charCodeAt(e + 1))) {
    dot = e;
    e = digitsEnd(text, e + 1);
  }
  if (e + 1 < n && text.charCodeAt(e) === 0x5e && isDigit(text.charCodeAt(e + 1))) {
    caret = e;
    e = digitsEnd(text, e + 1);
  }
  while (e < n && isWord(text.charCodeAt(e))) e++;
  if (e >= n || text.charCodeAt(e) !== 0x2d) return e;
  return caret >= 0 ? caret : dot;
}

/** `(^|[^-])(?:\b\d+(?:\.\d+)?(?:\^\d+)?(?:(?!\d)\w+)?|\b(?:eight|…|two))\b(?!-)` (i flag) */
const number = atWordStarts((text, p) => {
  if (!isDigit(text.charCodeAt(p))) return numberWordAt(text, p);
  const e = numeralEnd(text, p);
  return e < 0 ? -1 : e - p;
});

const notOut = not(" out");
const notTo = not(" to");

/** `(^|[^-])\b(?:answering|…|wear(?:ing|s)?)\b(?!-)` (i flag) */
const verb = atWordStarts(
  wordsAt([
    ...one("answering", "applying to", "are", "asking", "attacking"),
    ...ex("be", "ing", ""),
    ...one("burning", "buying", "called", "carries"),
    ["carry", notOut],
    ...one("carrying", "climbing", "closing"),
    ...ex("conceal", "ing", "s", ""),
    ...one("consulting"),
    ...ex("contain", "ing", "s", ""),
    ...one("cutting", "drinking", "dropping", "eating"),
    ...ex("enclos", "es", "e", "ing"),
    ...one("entering", "examining", "exiting", "getting", "giving", "going"),
    ...ex("ha", "s", "ve", "ving"),
    ...ex("hold", "ing", "s", ""),
    ...ex("impl", "ies", "y"),
    ...ex("incorporat", "es", "e", "ing"),
    ...one("inserting", "is", "jumping", "kissing", "listening", "locking", "looking"),
    ...ex("mean", "ing", "s", ""),
    ...one("opening"),
    ...ex("provid", "es", "e", "ing"),
    ...one("pulling", "pushing", "putting"),
    ...ex("relat", "es", "e", "ing"),
    ...one("removing", "searching"),
    ...ex("see", "ing", "s", ""),
    ...one("setting", "showing", "singing", "sleeping", "smelling", "squeezing"),
    ...ex("support", "ing", "s", ""),
    ...one(
      "swearing",
      "switching",
      "taking",
      "tasting",
      "telling",
      "thinking",
      "throwing",
      "touching",
      "turning",
      "tying",
    ),
    ...ex("unlock", "ing", "s", ""),
    ...ex("var", "ies", "y", "ying"),
    ...one("waiting", "waking", "waving"),
    ...ex("wear", "ing", "s", ""),
  ]),
);

/** `(^|[^-])\b(?:after|…|yes)\b(?!-)` (i flag) */
const keyword = atWordStarts(
  wordsAt([
    ...one("after", "before", "carry out", "check", "continue the action"),
    ["definition", colonFollows],
    ...one("do nothing", "else", "end if", "end the story", "end unless", "every turn", "if"),
    ...one("include", "instead of", "instead", "let", "move", "no", "now", "otherwise"),
    ...one("repeat", "report", "resume the story", "rule for", "running through"),
    ...ex("say", "ing", ""),
    ...one("stop the action", "test"),
    ...ex("try", "ing", ""),
    ...one("understand", "unless", "use", "when", "while", "yes"),
  ]),
);

/** `(^|[^-])\b(?:adjacent(?! to)|…|worn)\b(?!-)` (i flag) */
const property = atWordStarts(
  wordsAt([
    ["adjacent", notTo],
    ...one("carried", "closed", "concealed", "contained", "dark", "described", "edible"),
    ...one("empty", "enclosed", "enterable", "even", "female", "fixed in place", "full"),
    ...one("handled", "held", "improper-named", "incorporated", "inedible", "invisible"),
    ...one("lighted", "lit"),
    ...ex("lock", "able", "ed"),
    ...one("male", "marked for listing", "mentioned", "negative", "neuter"),
    ...ex("non-", "empty", "full", "recurring"),
    ...one("odd", "opaque"),
    ...ex("open", "able", ""),
    ...one("plural-named", "portable", "positive", "privately-named", "proper-named"),
    ...one("provided", "publically-named", "pushable between rooms", "recurring", "related"),
    ...one("rubbing", "scenery", "seen", "singular-named", "supported", "swinging"),
    ...ex("switch", "able", "ed off", "ed on", "ed"),
    ...ex("touch", "able", "ed"),
    ...one("transparent", "unconcealed", "undescribed", "unlit", "unlocked"),
    ...one("unmarked for listing", "unmentioned", "unopenable", "untouchable", "unvisited"),
    ...one("variable", "visible", "visited", "wearable", "worn"),
  ]),
);

/** `(^|[^-])\b(?:above|…|within)\b(?!-)` (i flag) */
const position = atWordStarts(
  wordsAt([
    ...one("above", "adjacent to", "back side of", "below", "between", "down", "east"),
    ...one("everywhere", "front side", "here", "in", "inside from", "inside"),
    ...ex("north", "east", "west", ""),
    ...one("nowhere", "on top of", "on", "other side", "outside from", "outside"),
    ...one("parts of", "part of", "regionally in"),
    ...ex("south", "east", "west", ""),
    ...one("through", "up", "west", "within"),
  ]),
);

/** `(^|[^-])\b(?:actions?|…|wom[ae]n)\b(?!-)` (i flag) */
const type = atWordStarts(
  wordsAt([
    ...ex("action", "s", ""),
    ...ex("activit", "ies", "y"),
    ...ex("actor", "s", ""),
    ...ex("animal", "s", ""),
    ...ex("backdrop", "s", ""),
    ...ex("container", "s", ""),
    ...ex("device", "s", ""),
    ...ex("direction", "s", ""),
    ...ex("door", "s", ""),
    ...ex("holder", "s", ""),
    ...ex("kind", "s", ""),
    ...ex("list", "s", ""),
    ...one("man", "men", "nobody", "nothing"),
    ...ex("noun", "s", ""),
    ...ex("number", "s", ""),
    ...ex("object", "s", ""),
    ...one("people"),
    ...ex("person", "s", ""),
    ...one("player's holdall", "player"),
    ...ex("region", "s", ""),
    ...ex("relation", "s", ""),
    ...ex("room", "s", ""),
    ...ex("rule", "books", "book", "s", ""),
    ...ex("scene", "s", ""),
    ...one("someone", "something"),
    ...ex("supporter", "s", ""),
    ...ex("table", "s", ""),
    ...ex("text", "s", ""),
    ...ex("thing", "s", ""),
    ...one("time"),
    ...ex("vehicle", "s", ""),
    ...one("woman", "women"),
  ]),
);

/** `\S(?:\s*\S)*`: from the first non-space character to the last one of the text. */
const text: Matcher = (s, from) => {
  let i = from;
  while (i < s.length && isSpace(s.charCodeAt(i))) i++;
  if (i >= s.length) return null;
  let e = s.length;
  while (isSpace(s.charCodeAt(e - 1))) e--;
  return { index: i, length: e - i };
};

const substitutionInside: Grammar = {
  delimiter: { match: oneOf("[]"), alias: "punctuation" },
};

export const inform7: Grammar = {
  string: {
    match: string,
    inside: { substitution: { match: bracketed, inside: substitutionInside } },
  },
  comment: { match: bracketed, greedy: true },
  title: { match: title, alias: "important" },
  number: { match: number },
  verb: { match: verb, alias: "operator" },
  keyword: { match: keyword },
  property: { match: property, alias: "symbol" },
  position: { match: position, alias: "keyword" },
  type: { match: type, alias: "variable" },
  punctuation: { match: oneOf(".,:;(){}") },
  text: { match: text, alias: "comment" },
};
substitutionInside.rest = inform7;

export const definition: LanguageDefinition = { prism: "inform7", grammar: inform7 };
