// GameMaker Language as Obsidian has it: prism-gml.js (`gml`, alias `gamemakerlanguage`), which
// extends clike; no other component changes it, no hook. Token types in Obsidian's order
// (`scripts/dump-grammar.ts gml 3`): clike's comments (greedy), string (greedy) and `class-name`
// (with its inner punctuation), GML's `keyword`, clike's `boolean` and `function`, GML's `number`
// and `operator`, clike's `punctuation`, then GML's `constant` and `variable` (new keys, so
// `extend` appends them after clike's).
import { at, isDigit, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { words } from "../core/match";
import { clike, clikeMatchers as c } from "./clike";
import type { LanguageDefinition } from "./definition";
import { GML_CONSTANTS, GML_VARIABLES } from "./gml-words";

// ---------------------------------------------------------------------------------- whole words

/**
 * A matcher for `\b(?:…)\b` whose alternatives are word characters only: the opening `\b` before
 * a word character is only a word run's start, the closing `\b` after one only its end, so
 * whatever the regex's backtracking tries, a match is a whole word run that `accept(text, s, e)`
 * takes (a run that reaches `from` may continue before it: no `\b` there).
 */
function wholeWord(accept: (text: string, s: number, e: number) => boolean): Matcher {
  return (text, from) => {
    const n = text.length;
    let s = from;
    if (s > 0 && isWord(at(text, s - 1))) while (s < n && isWord(text.charCodeAt(s))) s++;
    while (s < n) {
      if (!isWord(text.charCodeAt(s))) {
        s++;
        continue;
      }
      let e = s + 1;
      while (e < n && isWord(text.charCodeAt(e))) e++;
      if (accept(text, s, e)) return { index: s, length: e - s };
      s = e;
    }
    return null;
  };
}

/** A set of words, with the lengths and first characters they have (to skip most words unsliced). */
function wordTable(list: readonly string[]) {
  const set = new Set(list);
  const first = new Uint8Array(128);
  let max = 0;
  for (const w of list) {
    first[w.charCodeAt(0)] = 1;
    max = Math.max(max, w.length);
  }
  /** Whether `text.slice(s, e)` (a word run, so ASCII) is in the list. */
  return (text: string, s: number, e: number): boolean =>
    e - s <= max && first[text.charCodeAt(s)] === 1 && set.has(text.slice(s, e));
}

/** Whether the word `text[s, e)` is one of `prefixes` and then one `\d` (ASCII digit). */
function prefixDigit(prefixes: readonly string[]) {
  const has = wordTable(prefixes);
  return (text: string, s: number, e: number): boolean =>
    e - s >= 2 && isDigit(text.charCodeAt(e - 1)) && has(text, s, e - 1);
}

// ------------------------------------------------------------------------------------- constant

const isFixedConstant = wordTable(GML_CONSTANTS);
/** `ev_user\d`, `vk_f\d`, `vk_numpad\d`, `gp_face\d`, `vertex_type_float\d` */
const isDigitConstant = prefixDigit([
  "ev_user",
  "vk_f",
  "vk_numpad",
  "gp_face",
  "vertex_type_float",
]);

/** `(?:obj|rm|scr|spr)\w+`: one of the prefixes and at least one more word character. */
function isAssetName(text: string, s: number, e: number): boolean {
  const ch = text.charCodeAt(s);
  if (ch === 0x6f) return e - s > 3 && text.startsWith("obj", s);
  if (ch === 0x72) return e - s > 2 && text.charCodeAt(s + 1) === 0x6d;
  if (ch === 0x73) return e - s > 3 && (text.startsWith("scr", s) || text.startsWith("spr", s));
  return false;
}

/** `constant`: a whole word out of the list, `ev_user\d` and the like, or an asset name. */
const constant = wholeWord(
  (text, s, e) =>
    isFixedConstant(text, s, e) || isAssetName(text, s, e) || isDigitConstant(text, s, e),
);

// ------------------------------------------------------------------------------------- variable

const isFixedVariable = wordTable(GML_VARIABLES);
const isArgumentN = prefixDigit(["argument"]);

/** `variable`: a whole word out of the list, or `argument\d`. */
const variable = wholeWord((text, s, e) => isFixedVariable(text, s, e) || isArgumentN(text, s, e));

// --------------------------------------------------------------------------------------- number

/** `[\da-f]` with the `i` flag (ASCII only without `u`). */
function isHex(ch: number): boolean {
  return isDigit(ch) || (ch >= 0x41 && ch <= 0x46) || (ch >= 0x61 && ch <= 0x66);
}

/** `\d*` at `i`: its end. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `(?:e[+-]?\d+)?` (`i` flag) at `i`: its end (`i` when it's absent). */
function exponentEnd(text: string, i: number): number {
  const ch = at(text, i);
  if (ch !== 0x65 && ch !== 0x45) return i;
  let k = i + 1;
  const sign = at(text, k);
  if (sign === 0x2b || sign === 0x2d) k++;
  if (!isDigit(at(text, k))) return i;
  return digitsEnd(text, k + 1);
}

/** `[ulf]{0,4}` (`i` flag) at `i`: its end. */
function suffixEnd(text: string, i: number): number {
  for (let k = 0; k < 4; k++) {
    const ch = at(text, i) | 0x20;
    if (ch !== 0x75 && ch !== 0x6c && ch !== 0x66) break;
    i++;
  }
  return i;
}

/**
 * `(?:\b0x[\da-f]+|(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:e[+-]?\d+)?)[ulf]{0,4}` (`i` flag). Unlike
 * clike's, nothing closes it with `\b`: `0x1fg` is `0x1f`, `12ab` is `12`, `1lulf2` is `1lulf`
 * (`[ulf]` takes at most four). Everything after the first part is optional, so the greedy path
 * is the one taken. The first two alternatives start at a digit that starts a word (`\b`), so a
 * word run is skipped whole otherwise; the third at a `.` with no word character before it (`\B`)
 * and a digit after it.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const ch = text.charCodeAt(i);
    if (isWord(ch)) {
      const s = i;
      // the start is checked before the run is skipped: a match ends anywhere in a run (`1u1u`),
      // and skipping the rest of the run first would scan it again for every fragment
      if (!isDigit(ch) || (s > 0 && isWord(text.charCodeAt(s - 1)))) {
        // past the word: no `\b` inside it, and its end is no `.`
        while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
        continue;
      }
      if (ch === 0x30) {
        const x = at(text, s + 1) | 0x20;
        if (x === 0x78 && isHex(at(text, s + 2))) {
          let k = s + 3;
          while (k < n && isHex(text.charCodeAt(k))) k++;
          return { index: s, length: suffixEnd(text, k) - s };
        }
      }
      let k = digitsEnd(text, s + 1);
      if (at(text, k) === 0x2e) k = digitsEnd(text, k + 1);
      k = suffixEnd(text, exponentEnd(text, k));
      return { index: s, length: k - s };
    }
    if (ch === 0x2e && isDigit(at(text, i + 1)) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      const k = suffixEnd(text, exponentEnd(text, digitsEnd(text, i + 2)));
      return { index: i, length: k - i };
    }
  }
  return null;
};

// ------------------------------------------------------------------------------------- operator

const WORD_OPERATORS = new Set(["and", "at", "not", "or", "with", "xor"]);

/**
 * `--|\+\+|[-+%/=]=?|!=|\*\*?=?|<[<=>]?|>[=>]?|&&?|\^\^?|\|\|?|~` at `i`: the length, or 0.
 * `-=` and `+=` are tried after `--` / `++` (`--=` is `--` then `=`), `===` is `==` then `=`,
 * `!` alone is none, `**=` is one, `<>` is one, `>>=` is `>>` then `=`.
 */
function symbolLength(text: string, i: number): number {
  const ch = text.charCodeAt(i);
  const d = at(text, i + 1);
  switch (ch) {
    case 0x2d: // -
    case 0x2b: // +
      return d === ch || d === 0x3d ? 2 : 1;
    case 0x25: // %
    case 0x2f: // /
    case 0x3d: // =
      return d === 0x3d ? 2 : 1;
    case 0x21: // !
      return d === 0x3d ? 2 : 0;
    case 0x2a: {
      // *
      let k = i + 1;
      if (d === 0x2a) k++;
      if (at(text, k) === 0x3d) k++;
      return k - i;
    }
    case 0x3c: // <
      return d === 0x3c || d === 0x3d || d === 0x3e ? 2 : 1;
    case 0x3e: // >
      return d === 0x3d || d === 0x3e ? 2 : 1;
    case 0x26: // &
    case 0x5e: // ^
    case 0x7c: // |
      return d === ch ? 2 : 1;
    case 0x7e: // ~
      return 1;
    default:
      return 0;
  }
}

/**
 * The operator pattern: a symbol, or `\b(?:and|at|not|or|with|xor)\b`, a whole word (a word run
 * that reaches `from` may continue before it: no `\b` there).
 */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const ch = text.charCodeAt(i);
    if (isWord(ch)) {
      const s = i;
      while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
      const length = i + 1 - s;
      if (
        length >= 2 &&
        length <= 4 &&
        (s === 0 || !isWord(text.charCodeAt(s - 1))) &&
        WORD_OPERATORS.has(text.slice(s, i + 1))
      )
        return { index: s, length };
      continue;
    }
    const length = symbolLength(text, i);
    if (length > 0) return { index: i, length };
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

const KEYWORDS = [
  "break",
  "case",
  "continue",
  "default",
  "do",
  "else",
  "enum",
  "exit",
  "for",
  "globalvar",
  "if",
  "repeat",
  "return",
  "switch",
  "until",
  "var",
  "while",
];

/** GML's own matchers. */
export const gmlMatchers = {
  keyword: words(KEYWORDS),
  number,
  operator,
  constant,
  variable,
};

const m = gmlMatchers;

export const gml: Grammar = {
  comment: [
    { match: c.blockComment, greedy: true },
    { match: c.lineComment, greedy: true },
  ],
  string: { match: c.string, greedy: true },
  "class-name": clike["class-name"],
  keyword: { match: m.keyword },
  boolean: { match: c.boolean },
  function: { match: c.function },
  number: { match: m.number },
  operator: { match: m.operator },
  punctuation: { match: c.punctuation },
  constant: { match: m.constant },
  variable: { match: m.variable },
};

export const definition: LanguageDefinition = { prism: "gml", grammar: gml };
