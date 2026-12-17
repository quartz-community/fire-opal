// UnrealScript as Obsidian has it: prism-unrealscript.js (also `uscript`, `uc`). No component
// modifies it and it has no hook; it requires no other language. Its `string` and `number`
// patterns are clike's, character for character, so clike's matchers are reused. Token types in
// Obsidian's order.
import { at, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import { clikeMatchers } from "./clike";
import type { LanguageDefinition } from "./definition";

/** Whether `text[i]` is `c` (a one-character string). */
function is(text: string, i: number, c: string): boolean {
  return i < text.length && text.charCodeAt(i) === c.charCodeAt(0);
}

/** `\w+` at `i`: its end (`i` when there is none). */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `\s*` at `i`: its end. */
function spaceEnd(text: string, i: number): number {
  while (i < text.length && isSpace(text.charCodeAt(i))) i++;
  return i;
}

// -------------------------------------------------------------------------------------- comment

/**
 * `\/\/.*|\/\*[\s\S]*?\*\/`: at each `/`, a line comment, else a block comment that has its
 * `*\/` (an unclosed one is no match there; the next `/` is tried).
 */
const comment: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "/", from); q >= 0; q = nextOccurrence(text, "/", q + 1)) {
    const c = at(text, q + 1);
    if (c === 0x2f) return { index: q, length: nextLineEnd(text, q + 2) - q };
    if (c === 0x2a) {
      const close = nextBlockClose(text, q + 2);
      if (close >= 0) return { index: q, length: close + 2 - q };
    }
  }
  return null;
};

// ------------------------------------------------------------------------------------- category

const CATEGORY_WORDS = ["autoexpandcategories", "hidecategories", "showcategories", "var"];

/**
 * `(\b(?:(?:autoexpand|hide|show)categories|var)\s*\()[^()]+(?=\))` (greedy): the text inside
 * the parentheses after one of the words, up to a `)` with no `(` before it. The words share no
 * end, so a `(` has at most one candidate: the word that ends where the spaces before it start.
 * Words before `(`s in order give matches in order. `[^()]+` takes everything up to the next
 * parenthesis (line breaks too); giving back can't reach a `)`.
 */
const category: Matcher = (text, from) => {
  for (let p = nextOccurrence(text, "(", from); p >= 0; p = nextOccurrence(text, "(", p + 1)) {
    let r = p;
    while (r > from && isSpace(text.charCodeAt(r - 1))) r--;
    let start = -1;
    for (const w of CATEGORY_WORDS) {
      const s = r - w.length;
      if (s >= from && text.startsWith(w, s) && !isWord(at(text, s - 1))) {
        start = s;
        break;
      }
    }
    if (start < 0) continue;
    const close = nextOccurrence(text, ")", p + 1);
    if (close <= p + 1) continue;
    const open = nextOccurrence(text, "(", p + 1);
    if (open >= 0 && open < close) continue;
    return { index: p + 1, length: close - p - 1 };
  }
  return null;
};

// ------------------------------------------------------------------------------------- metadata

/** `[^<>|=\r\n]+` at `i`: its end (`i` when there is none). */
function valueEnd(text: string, i: number): number {
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (c === 0x3c || c === 0x3e || c === 0x7c || c === 0x3d || c === 0x0a || c === 0x0d) break;
    i++;
  }
  return i;
}

/** `\s*\w+\s*=[^<>|=\r\n]+` at `i`: its end, or -1. Nothing in it can backtrack usefully. */
function pairEnd(text: string, i: number): number {
  const w = spaceEnd(text, i);
  const e = wordEnd(text, w);
  if (e === w) return -1;
  const q = spaceEnd(text, e);
  if (!is(text, q, "=")) return -1;
  const v = valueEnd(text, q + 1);
  return v > q + 1 ? v : -1;
}

/**
 * `(\w\s*)<\s*\w+\s*=[^<>|=\r\n]+(?:\|\s*\w+\s*=[^<>|=\r\n]+)*>` (greedy): the `<…>` after a
 * word character and spaces. A `<` has one candidate start (the word character before the spaces
 * before it), so `<`s in order give matches in order. After a pair comes `|` (another pair, or
 * no match: giving the group back leaves a `|` where `>` is needed) or `>`.
 */
const metadata: Matcher = (text, from) => {
  for (let p = nextOccurrence(text, "<", from); p >= 0; p = nextOccurrence(text, "<", p + 1)) {
    let r = p;
    while (r > from && isSpace(text.charCodeAt(r - 1))) r--;
    if (r - 1 < from || !isWord(text.charCodeAt(r - 1))) continue;
    let k = pairEnd(text, p + 1);
    while (k >= 0 && is(text, k, "|")) k = pairEnd(text, k + 1);
    if (k >= 0 && is(text, k, ">")) return { index: p, length: k + 1 - p };
  }
  return null;
};

/** `\b\w+(?=\s*=)`: a whole word (only its start is a `\b`) followed by spaces and `=`. */
const metadataProperty: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    const atStart = s === 0 || !isWord(text.charCodeAt(s - 1));
    const e = wordEnd(text, s);
    if (atStart && is(text, spaceEnd(text, e), "=")) return { index: s, length: e - s };
    s = e - 1;
  }
  return null;
};

// ---------------------------------------------------------------------------------------- macro

/** `` `\w+ `` */
const macro: Matcher = (text, from) => {
  for (let q = text.indexOf("`", from); q >= 0; q = text.indexOf("`", q + 1)) {
    const e = wordEnd(text, q + 1);
    if (e > q + 1) return { index: q, length: e - q };
  }
  return null;
};

// ----------------------------------------------------------------------------------- class-name

/**
 * The keyword of `\b(?:class|enum|extends|interface|state(?:\(\))?|struct|within)\s+` at the
 * word start `s`, then `\w+`: the name, or null. No two alternatives match at one start, and
 * `state()` is tried before `state` (which then needs a space where the `(` is).
 */
function classNameAt(text: string, s: number): Match | null {
  let k = -1;
  for (const w of ["class", "enum", "extends", "interface", "state", "struct", "within"]) {
    if (text.startsWith(w, s)) {
      k = s + w.length;
      if (w === "state" && text.startsWith("()", k) && isSpace(at(text, k + 2))) k += 2;
      break;
    }
  }
  if (k < 0 || !isSpace(at(text, k))) return null;
  const q = spaceEnd(text, k);
  const e = wordEnd(text, q);
  return e > q ? { index: q, length: e - q } : null;
}

/** `(\b(?:class|…|within)\s+)\w+`: from one word start to the next. */
const className: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    // c(lass), e(num|xtends), i(nterface), s(tate|truct), w(ithin)
    if (
      (s === 0 || !isWord(text.charCodeAt(s - 1))) &&
      (c === 0x63 || c === 0x65 || c === 0x69 || c === 0x73 || c === 0x77)
    ) {
      const m = classNameAt(text, s);
      if (m) return m;
    }
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

// -------------------------------------------------------------------------------------- keyword

const KEYWORDS = [
  "abstract",
  "actor",
  "array",
  "auto",
  "autoexpandcategories",
  "bool",
  "break",
  "byte",
  "case",
  "class",
  "classgroup",
  "client",
  "coerce",
  "collapsecategories",
  "config",
  "const",
  "continue",
  "default",
  "defaultproperties",
  "delegate",
  "dependson",
  "deprecated",
  "do",
  "dontcollapsecategories",
  "editconst",
  "editinlinenew",
  "else",
  "enum",
  "event",
  "exec",
  "export",
  "extends",
  "final",
  "float",
  "for",
  "forcescriptorder",
  "foreach",
  "function",
  "goto",
  "guid",
  "hidecategories",
  "hidedropdown",
  "if",
  "ignores",
  "implements",
  "inherits",
  "input",
  "int",
  "interface",
  "iterator",
  "latent",
  "local",
  "material",
  "name",
  "native",
  "nativereplication",
  "noexport",
  "nontransient",
  "noteditinlinenew",
  "notplaceable",
  "operator",
  "optional",
  "out",
  "pawn",
  "perobjectconfig",
  "perobjectlocalized",
  "placeable",
  "postoperator",
  "preoperator",
  "private",
  "protected",
  "reliable",
  "replication",
  "return",
  "server",
  "showcategories",
  "simulated",
  "singular",
  "state",
  "static",
  "string",
  "struct",
  "structdefault",
  "structdefaultproperties",
  "switch",
  "texture",
  "transient",
  "travel",
  "unreliable",
  "until",
  "var",
  "vector",
  "while",
  "within",
];

// ------------------------------------------------------------------------------------- function

/** `[a-z_]` (`i` flag, no `u`: ASCII letters only) */
const isNameStart = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;

/**
 * `\b[a-z_]\w*(?=\s*\()` (`i`): a whole word (giving back `\w*` leaves a word character before
 * the lookahead) whose first character is a letter or `_`, then spaces and `(`. From one `(` to
 * the next: the word before each (words before `(`s in order give the matches in order).
 */
const fn: Matcher = (text, from) => {
  for (let p = text.indexOf("(", from); p >= 0; p = text.indexOf("(", p + 1)) {
    let e = p;
    while (e > from && isSpace(text.charCodeAt(e - 1))) e--;
    let r = e;
    while (r > from && isWord(text.charCodeAt(r - 1))) r--;
    if (r === e) continue;
    // a word that reaches `from` may continue before it: no `\b` there
    if (r === from && r > 0 && isWord(text.charCodeAt(r - 1))) continue;
    if (!isNameStart(text.charCodeAt(r))) continue;
    return { index: r, length: e - r };
  }
  return null;
};

// ------------------------------------------------------------------------------------- operator

const WORD_OPERATORS = ["ClockwiseFrom", "Cross", "Dot"];

/**
 * `>>|<<|--|\+\+|\*\*|[-+*\/~!=<>$@]=?|&&?|\|\|?|\^\^?|[?:%]` at `i`: the length, or 0.
 */
function symbolLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  switch (c) {
    case 0x3e: // >
    case 0x3c: // <
    case 0x2d: // -
    case 0x2b: // +
    case 0x2a: // *
      if (text.charCodeAt(i + 1) === c) return 2;
      return is(text, i + 1, "=") ? 2 : 1;
    case 0x2f: // /
    case 0x7e: // ~
    case 0x21: // !
    case 0x3d: // =
    case 0x24: // $
    case 0x40: // @
      return is(text, i + 1, "=") ? 2 : 1;
    case 0x26: // &
    case 0x7c: // |
    case 0x5e: // ^
      return text.charCodeAt(i + 1) === c ? 2 : 1;
    case 0x3f: // ?
    case 0x3a: // :
    case 0x25: // %
      return 1;
    default:
      return 0;
  }
}

/** The operators, then `\b(?:ClockwiseFrom|Cross|Dot)\b` (only at a word's start). */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (isWord(c)) {
      if ((c === 0x43 || c === 0x44) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
        for (const w of WORD_OPERATORS) {
          if (text.startsWith(w, i) && !isWord(at(text, i + w.length)))
            return { index: i, length: w.length };
        }
      }
      while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
      continue;
    }
    const length = symbolLength(text, i);
    if (length > 0) return { index: i, length };
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

export const unrealscript: Grammar = {
  comment: { match: comment },
  string: { match: clikeMatchers.string, greedy: true },
  category: { match: category, greedy: true, alias: "property" },
  metadata: {
    match: metadata,
    greedy: true,
    inside: {
      property: { match: metadataProperty },
      operator: { match: oneOf("=") },
      punctuation: { match: oneOf("<>|") },
    },
  },
  macro: { match: macro, alias: "property" },
  "class-name": { match: className },
  keyword: { match: words(KEYWORDS) },
  function: { match: fn },
  boolean: { match: words(["false", "true"]) },
  number: { match: clikeMatchers.number },
  operator: { match: operator },
  punctuation: { match: oneOf("()[]{};,.") },
};

export const definition: LanguageDefinition = { prism: "unrealscript", grammar: unrealscript };
