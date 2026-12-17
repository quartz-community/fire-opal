// UO Razor Script as Obsidian has it: prism-uorazor.js (no other component changes it). Token
// types in Prism's order. The comments and strings are greedy (searched in the whole text); the
// rest run on the text between tokens, so `^` and `$` in `tag-name` and `delimiter` are the edges
// of the fragment being matched. Most patterns after `source-commands` are Twig's.
import { at, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const QUOTE = 0x22;
const PERCENT = 0x25;
const APOSTROPHE = 0x27;
const HYPHEN = 0x2d;
const BACKSLASH = 0x5c;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;

/** A greedy `<opener>.*`: the first `opener` at `from` or later, to the end of its line. */
function lineComment(opener: string): Matcher {
  return (text, from) => {
    const q = nextOccurrence(text, opener, from);
    if (q < 0) return null;
    return { index: q, length: nextLineEnd(text, q + opener.length) - q };
  };
}

/**
 * Where `quote`'s string whose body starts at `k` in `root` ends: the closing quote + 1, or -1.
 * `(?:\\.|(?!\1)[^\\\r\n])*\1`: a backslash takes the next character unless it is a line
 * terminator (`.`) or there is none; a CR or LF fails it (U+2028 doesn't). Giving units back
 * leaves a backslash or a character that isn't the quote next, so the first quote the units
 * reach closes it. The body from a position ends the same wherever the string started: memoized.
 */
function stringBody(root: string, k: number, quote: number): number {
  return memoized(
    memo(root, quote === QUOTE ? "uorazor-string-double" : "uorazor-string-single"),
    k,
    (i) => {
      if (i >= root.length) return { done: -1 };
      const c = root.charCodeAt(i);
      if (c === quote) return { done: i + 1 };
      if (c === BACKSLASH) {
        if (i + 1 >= root.length || isLineTerminator(root.charCodeAt(i + 1))) return { done: -1 };
        return i + 2;
      }
      return c === 0x0a || c === 0x0d ? { done: -1 } : i + 1;
    },
  );
}

/**
 * `("|')(?:\\.|(?!\1)[^\\\r\n])*\1` (greedy): the first quote, of either kind, that opens a
 * closed string. Each kind is found by lookup; one that doesn't close is passed over.
 */
const string: Matcher = (text, from) => {
  const n = text.length;
  const [root, offset] = located(text);
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "'", from);
  while (dq >= 0 || sq >= 0) {
    const double = sq < 0 || (dq >= 0 && dq < sq);
    const q = double ? dq : sq;
    const e = stringBody(root, q + 1 + offset, double ? QUOTE : APOSTROPHE);
    if (e >= 0 && e <= offset + n) return { index: q, length: e - offset - q };
    if (double) dq = nextOccurrence(text, '"', q + 1);
    else sq = nextOccurrence(text, "'", q + 1);
  }
  return null;
};

/** `^['"]|['"]$` (no `m`): a quote at the start, else one at the end. */
const stringPunctuation: Matcher = (text, from) => {
  const n = text.length;
  const isQuote = (c: number) => c === QUOTE || c === APOSTROPHE;
  if (from === 0 && n > 0 && isQuote(text.charCodeAt(0))) return { index: 0, length: 1 };
  return n - 1 >= from && n > 0 && isQuote(text.charCodeAt(n - 1))
    ? { index: n - 1, length: 1 }
    : null;
};

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/**
 * `\b(?:a|b|…)\b` with the `i` flag: at each word start, the first word (in the list's order)
 * equal to the text there ignoring ASCII case and followed by a `\b` (`friend` before `friendly`:
 * `friendly` is found once `friend`'s `\b` fails). Inside a word nothing starts.
 */
function wordsIgnoringCase(list: readonly string[]): Matcher {
  const byFirst = new Map<number, string[]>();
  for (const w of list) {
    const c = w.charCodeAt(0);
    byFirst.set(c, [...(byFirst.get(c) ?? []), w]);
  }
  const matchesAt = (text: string, w: string, i: number): boolean => {
    if (i + w.length > text.length) return false;
    for (let k = 0; k < w.length; k++)
      if (lower(text.charCodeAt(i + k)) !== w.charCodeAt(k)) return false;
    return !isWord(at(text, i + w.length));
  };
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      const c = text.charCodeAt(i);
      if (!isWord(c)) continue;
      const candidates = byFirst.get(lower(c));
      if (candidates && !isWord(at(text, i - 1))) {
        for (const w of candidates)
          if (matchesAt(text, w, i)) return { index: i, length: w.length };
      }
      // past the word (no boundary inside it)
      while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
    }
    return null;
  };
}

const SOURCE_LAYERS = [
  "arms",
  "backpack",
  "blue",
  "bracelet",
  "cancel",
  "clear",
  "cloak",
  "criminal",
  "earrings",
  "enemy",
  "facialhair",
  "friend",
  "friendly",
  "gloves",
  "gray",
  "grey",
  "ground",
  "hair",
  "head",
  "innerlegs",
  "innertorso",
  "innocent",
  "lefthand",
  "middletorso",
  "murderer",
  "neck",
  "nonfriendly",
  "onehandedsecondary",
  "outerlegs",
  "outertorso",
  "pants",
  "red",
  "righthand",
  "ring",
  "self",
  "shirt",
  "shoes",
  "talisman",
  "waist",
];

const SOURCE_COMMANDS = [
  "alliance",
  "attack",
  "cast",
  "clearall",
  "clearignore",
  "clearjournal",
  "clearlist",
  "clearsysmsg",
  "createlist",
  "createtimer",
  "dclick",
  "dclicktype",
  "dclickvar",
  "dress",
  "dressconfig",
  "drop",
  "droprelloc",
  "emote",
  "getlabel",
  "guild",
  "gumpclose",
  "gumpresponse",
  "hotkey",
  "ignore",
  "lasttarget",
  "lift",
  "lifttype",
  "menu",
  "menuresponse",
  "msg",
  "org",
  "organize",
  "organizer",
  "overhead",
  "pause",
  "poplist",
  "potion",
  "promptresponse",
  "pushlist",
  "removelist",
  "removetimer",
  "rename",
  "restock",
  "say",
  "scav",
  "scavenger",
  "script",
  "setability",
  "setlasttarget",
  "setskill",
  "settimer",
  "setvar",
  "sysmsg",
  "target",
  "targetloc",
  "targetrelloc",
  "targettype",
  "undress",
  "unignore",
  "unsetvar",
  "useobject",
  "useonce",
  "useskill",
  "usetype",
  "virtue",
  "wait",
  "waitforgump",
  "waitformenu",
  "waitforprompt",
  "waitforstat",
  "waitforsysmsg",
  "waitfortarget",
  "walk",
  "wfsysmsg",
  "wft",
  "whisper",
  "yell",
];

const FUNCTIONS = [
  "atlist",
  "close",
  "closest",
  "count",
  "counter",
  "counttype",
  "dead",
  "dex",
  "diffhits",
  "diffmana",
  "diffstam",
  "diffweight",
  "find",
  "findbuff",
  "finddebuff",
  "findlayer",
  "findtype",
  "findtypelist",
  "followers",
  "gumpexists",
  "hidden",
  "hits",
  "hp",
  "hue",
  "human",
  "humanoid",
  "ingump",
  "inlist",
  "insysmessage",
  "insysmsg",
  "int",
  "invul",
  "lhandempty",
  "list",
  "listexists",
  "mana",
  "maxhits",
  "maxhp",
  "maxmana",
  "maxstam",
  "maxweight",
  "monster",
  "mounted",
  "name",
  "next",
  "noto",
  "paralyzed",
  "poisoned",
  "position",
  "prev",
  "previous",
  "queued",
  "rand",
  "random",
  "rhandempty",
  "skill",
  "stam",
  "str",
  "targetexists",
  "timer",
  "timerexists",
  "varexist",
  "warmode",
  "weight",
];

const KEYWORDS = [
  "and",
  "as",
  "break",
  "continue",
  "else",
  "elseif",
  "endfor",
  "endif",
  "endwhile",
  "for",
  "if",
  "loop",
  "not",
  "or",
  "replay",
  "stop",
  "while",
];

/**
 * `(^\{%-?\s*)\w+` (lookbehind): from 0 only (the lookbehind starts at `^`). `-?` and `\s*` give
 * back only a `-` or spaces, never a word character, so the name follows all of them.
 */
const tagName: Matcher = (text, from) => {
  if (from !== 0 || !text.startsWith("{%")) return null;
  let s = 2;
  if (at(text, s) === HYPHEN) s++;
  while (s < text.length && isSpace(text.charCodeAt(s))) s++;
  let e = s;
  while (e < text.length && isWord(text.charCodeAt(e))) e++;
  return e > s ? { index: s, length: e - s } : null;
};

/**
 * `^\{[{%]-?|-?[%}]\}$` (no `m`): `{{` or `{%` (and a `-`) at the start of the text, else `%}` or
 * `}}` at its end, from the `-` before it if there is one (the leftmost start).
 */
const delimiter: Matcher = (text, from) => {
  const n = text.length;
  if (from === 0 && text.charCodeAt(0) === OPEN_BRACE) {
    const c = at(text, 1);
    if (c === OPEN_BRACE || c === PERCENT)
      return { index: 0, length: at(text, 2) === HYPHEN ? 3 : 2 };
  }
  if (n < 2 || text.charCodeAt(n - 1) !== CLOSE_BRACE) return null;
  const c = text.charCodeAt(n - 2);
  if (c !== PERCENT && c !== CLOSE_BRACE) return null;
  if (n - 3 >= from && text.charCodeAt(n - 3) === HYPHEN) return { index: n - 3, length: 3 };
  return n - 2 >= from ? { index: n - 2, length: 2 } : null;
};

/** `[\dA-Fa-f]` */
function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
}

function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `(?:[Ee][-+]?\d+)?` at `i`: the end. */
function exponentEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c !== 0x45 && c !== 0x65) return i;
  let k = i + 1;
  const s = at(text, k);
  if (s === 0x2b || s === 0x2d) k++;
  return isDigit(at(text, k)) ? digitsEnd(text, k) : i;
}

/**
 * `\b0x[\dA-Fa-f]+|(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:[Ee][-+]?\d+)?`: a digit at a word start always
 * matches (`0x` with hex digits first: no `\b` after them, so `0x1fg` gives `0x1f`; else the
 * decimal), as does a `.` with no word character before it and a digit after. Inside a word
 * nothing does.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    const c = text.charCodeAt(p);
    if (isWord(c)) {
      if (isDigit(c) && !isWord(at(text, p - 1))) {
        if (c === 0x30 && at(text, p + 1) === 0x78 && isHex(at(text, p + 2))) {
          let e = p + 3;
          while (e < n && isHex(text.charCodeAt(e))) e++;
          return { index: p, length: e - p };
        }
        let e = digitsEnd(text, p);
        if (at(text, e) === 0x2e) e = digitsEnd(text, e + 1);
        return { index: p, length: exponentEnd(text, e) - p };
      }
      // the rest of the word: no boundary inside it
      while (p + 1 < n && isWord(text.charCodeAt(p + 1))) p++;
    } else if (c === 0x2e && !isWord(at(text, p - 1)) && isDigit(at(text, p + 1))) {
      return { index: p, length: exponentEnd(text, digitsEnd(text, p + 1)) - p };
    }
  }
  return null;
};

/** The word operators, in the pattern's order (none is a prefix of another). */
const WORD_OPERATORS = [
  "and",
  "b-and",
  "b-or",
  "b-xor",
  "ends with",
  "in",
  "is",
  "matches",
  "not",
  "or",
  "same as",
  "starts with",
];
const OPERATOR_FIRST = new Set(WORD_OPERATORS.map((w) => w.charCodeAt(0)));

/**
 * `(\s)(?:and|b-and|…|starts with)(?=\s)` (lookbehind): after a space at `from` or later, the
 * first operator (in order) with a space after it. The spaces inside `ends with` etc. are ASCII
 * spaces only.
 */
const wordOperator: Matcher = (text, from) => {
  const n = text.length;
  for (let q = from; q + 1 < n; q++) {
    if (!isSpace(text.charCodeAt(q))) continue;
    const s = q + 1;
    if (!OPERATOR_FIRST.has(text.charCodeAt(s))) continue;
    for (const w of WORD_OPERATORS) {
      if (text.startsWith(w, s) && isSpace(at(text, s + w.length)))
        return { index: s, length: w.length };
    }
  }
  return null;
};

/** `[=<>]=?|!=|\*\*?|\/\/?|\?:?|[-+~%|]` */
const symbolOperator: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    const c = text.charCodeAt(p);
    const next = at(text, p + 1);
    switch (c) {
      case 0x3d: // =
      case 0x3c: // <
      case 0x3e: // >
        return { index: p, length: next === 0x3d ? 2 : 1 };
      case 0x21: // !
        if (next === 0x3d) return { index: p, length: 2 };
        break;
      case 0x2a: // *
      case 0x2f: // /
        return { index: p, length: next === c ? 2 : 1 };
      case 0x3f: // ?
        return { index: p, length: next === 0x3a ? 2 : 1 };
      case 0x2d: // -
      case 0x2b: // +
      case 0x7e: // ~
      case 0x25: // %
      case 0x7c: // |
        return { index: p, length: 1 };
    }
  }
  return null;
};

export const uorazor: Grammar = {
  "comment-hash": { match: lineComment("#"), alias: "comment", greedy: true },
  "comment-slash": { match: lineComment("//"), alias: "comment", greedy: true },
  string: {
    match: string,
    inside: { punctuation: { match: stringPunctuation } },
    greedy: true,
  },
  "source-layers": { match: wordsIgnoringCase(SOURCE_LAYERS), alias: "function" },
  "source-commands": { match: words(SOURCE_COMMANDS), alias: "function" },
  "tag-name": { match: tagName, alias: "keyword" },
  delimiter: { match: delimiter, alias: "punctuation" },
  function: { match: words(FUNCTIONS) },
  keyword: { match: words(KEYWORDS) },
  boolean: { match: words(["false", "null", "true"]) },
  number: { match: number },
  operator: [{ match: wordOperator }, { match: symbolOperator }],
  punctuation: { match: oneOf("()[]{}:.,") },
};

export const definition: LanguageDefinition = { prism: "uorazor", grammar: uorazor };
