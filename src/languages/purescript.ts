// PureScript as Obsidian has it: prism-purescript.js, `Prism.languages.extend('haskell', …)`. No
// other component changes it, no hook. Token types in Obsidian's order: Haskell's, with
// `keyword`, `import-statement`, `builtin` and `operator` replaced in place. The operators are
// Haskell's infix (`operator[0]`, greedy) and symbol run (`operator[2]`) and a class of Unicode
// symbols; Haskell's composition (`operator[1]`) is gone. `string` and the infix are greedy.
import { at, isLineStart, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { literal, oneOf, words } from "../core/match";
import { nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { haskellMatchers as h } from "./haskell";

const KEYWORDS = [
  "ado",
  "case",
  "class",
  "data",
  "derive",
  "do",
  "else",
  "forall",
  "if",
  "in",
  "infixl",
  "infixr",
  "instance",
  "let",
  "module",
  "newtype",
  "of",
  "primitive",
  "then",
  "type",
  "where",
];

const keywordWords = words(KEYWORDS);

/**
 * `\b(?:ado|…|where)\b|∀`: the leftmost of a whole keyword and a `∀`. A `∀` is no word
 * character, so the two never start at the same place, and a keyword before it ends at a
 * boundary there too: the keywords are searched in the text before the `∀` only.
 */
const keyword: Matcher = (text, from) => {
  const q = nextOccurrence(text, "∀", from);
  if (q < 0) return keywordWords(text, from);
  return keywordWords(text.slice(0, q), from) ?? { index: q, length: 1 };
};

const isUpper = (c: number) => c >= 0x41 && c <= 0x5a;

/**
 * `import\s+Mod(?:\s+as\s+Mod)?(?:\s+hiding\b)?` at `k`, Mod being
 * `[A-Z][\w']*(?:\.[A-Z][\w']*)*`: the end, or -1. Each `\s+` is followed by a letter, so it takes
 * all the spaces; after the module name everything is optional, so the greedy choices stand.
 */
function importEnd(text: string, k: number): number {
  if (!text.startsWith("import", k) || !isSpace(at(text, k + 6))) return -1;
  const j = skipSpace(text, k + 7);
  if (!isUpper(at(text, j))) return -1;
  let e = h.moduleNameEnd(text, j);
  if (isSpace(at(text, e))) {
    const a = skipSpace(text, e + 1);
    if (text.startsWith("as", a) && isSpace(at(text, a + 2))) {
      const b = skipSpace(text, a + 3);
      if (isUpper(at(text, b))) e = h.moduleNameEnd(text, b);
    }
  }
  if (isSpace(at(text, e))) {
    const s = skipSpace(text, e + 1);
    if (text.startsWith("hiding", s) && !isWord(at(text, s + 6))) e = s + 6;
  }
  return e;
}

/** `(^[\t ]*)import…` (`m`, lookbehind): at a line start at `from` or later. */
const importStatement: Matcher = (text, from) => {
  let p = from;
  if (!isLineStart(text, p)) p = nextLineEnd(text, p) + 1;
  while (p <= text.length) {
    let k = p;
    while (k < text.length && (text.charCodeAt(k) === 0x20 || text.charCodeAt(k) === 0x09)) k++;
    const e = importEnd(text, k);
    if (e >= 0) return { index: k, length: e - k };
    if (p >= text.length) break;
    p = nextLineEnd(text, p) + 1;
  }
  return null;
};

const BUILTINS = [
  "absurd",
  "add",
  "ap",
  "append",
  "apply",
  "between",
  "bind",
  "bottom",
  "clamp",
  "compare",
  "comparing",
  "compose",
  "conj",
  "const",
  "degree",
  "discard",
  "disj",
  "div",
  "eq",
  "flap",
  "flip",
  "gcd",
  "identity",
  "ifM",
  "join",
  "lcm",
  "liftA1",
  "liftM1",
  "map",
  "max",
  "mempty",
  "min",
  "mod",
  "mul",
  "negate",
  "not",
  "notEq",
  "one",
  "otherwise",
  "recip",
  "show",
  "sub",
  "top",
  "unit",
  "unless",
  "unlessM",
  "void",
  "when",
  "whenM",
  "zero",
];

/**
 * prism-purescript.js's Unicode symbol class (math, currency, modifier and other symbols from
 * U+00A2 to U+FFFD; no `u` flag, so one UTF-16 unit each, surrogates excluded), as ranges.
 */
const SYMBOL_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0xa2, 0xa6],
  [0xa8, 0xa9],
  [0xac, 0xac],
  [0xae, 0xb1],
  [0xb4, 0xb4],
  [0xb8, 0xb8],
  [0xd7, 0xd7],
  [0xf7, 0xf7],
  [0x2c2, 0x2c5],
  [0x2d2, 0x2df],
  [0x2e5, 0x2eb],
  [0x2ed, 0x2ed],
  [0x2ef, 0x2ff],
  [0x375, 0x375],
  [0x384, 0x385],
  [0x3f6, 0x3f6],
  [0x482, 0x482],
  [0x58d, 0x58f],
  [0x606, 0x608],
  [0x60b, 0x60b],
  [0x60e, 0x60f],
  [0x6de, 0x6de],
  [0x6e9, 0x6e9],
  [0x6fd, 0x6fe],
  [0x7f6, 0x7f6],
  [0x7fe, 0x7ff],
  [0x9f2, 0x9f3],
  [0x9fa, 0x9fb],
  [0xaf1, 0xaf1],
  [0xb70, 0xb70],
  [0xbf3, 0xbfa],
  [0xc7f, 0xc7f],
  [0xd4f, 0xd4f],
  [0xd79, 0xd79],
  [0xe3f, 0xe3f],
  [0xf01, 0xf03],
  [0xf13, 0xf13],
  [0xf15, 0xf17],
  [0xf1a, 0xf1f],
  [0xf34, 0xf34],
  [0xf36, 0xf36],
  [0xf38, 0xf38],
  [0xfbe, 0xfc5],
  [0xfc7, 0xfcc],
  [0xfce, 0xfcf],
  [0xfd5, 0xfd8],
  [0x109e, 0x109f],
  [0x1390, 0x1399],
  [0x166d, 0x166d],
  [0x17db, 0x17db],
  [0x1940, 0x1940],
  [0x19de, 0x19ff],
  [0x1b61, 0x1b6a],
  [0x1b74, 0x1b7c],
  [0x1fbd, 0x1fbd],
  [0x1fbf, 0x1fc1],
  [0x1fcd, 0x1fcf],
  [0x1fdd, 0x1fdf],
  [0x1fed, 0x1fef],
  [0x1ffd, 0x1ffe],
  [0x2044, 0x2044],
  [0x2052, 0x2052],
  [0x207a, 0x207c],
  [0x208a, 0x208c],
  [0x20a0, 0x20bf],
  [0x2100, 0x2101],
  [0x2103, 0x2106],
  [0x2108, 0x2109],
  [0x2114, 0x2114],
  [0x2116, 0x2118],
  [0x211e, 0x2123],
  [0x2125, 0x2125],
  [0x2127, 0x2127],
  [0x2129, 0x2129],
  [0x212e, 0x212e],
  [0x213a, 0x213b],
  [0x2140, 0x2144],
  [0x214a, 0x214d],
  [0x214f, 0x214f],
  [0x218a, 0x218b],
  [0x2190, 0x2307],
  [0x230c, 0x2328],
  [0x232b, 0x2426],
  [0x2440, 0x244a],
  [0x249c, 0x24e9],
  [0x2500, 0x2767],
  [0x2794, 0x27c4],
  [0x27c7, 0x27e5],
  [0x27f0, 0x2982],
  [0x2999, 0x29d7],
  [0x29dc, 0x29fb],
  [0x29fe, 0x2b73],
  [0x2b76, 0x2b95],
  [0x2b97, 0x2bff],
  [0x2ce5, 0x2cea],
  [0x2e50, 0x2e51],
  [0x2e80, 0x2e99],
  [0x2e9b, 0x2ef3],
  [0x2f00, 0x2fd5],
  [0x2ff0, 0x2ffb],
  [0x3004, 0x3004],
  [0x3012, 0x3013],
  [0x3020, 0x3020],
  [0x3036, 0x3037],
  [0x303e, 0x303f],
  [0x309b, 0x309c],
  [0x3190, 0x3191],
  [0x3196, 0x319f],
  [0x31c0, 0x31e3],
  [0x3200, 0x321e],
  [0x322a, 0x3247],
  [0x3250, 0x3250],
  [0x3260, 0x327f],
  [0x328a, 0x32b0],
  [0x32c0, 0x33ff],
  [0x4dc0, 0x4dff],
  [0xa490, 0xa4c6],
  [0xa700, 0xa716],
  [0xa720, 0xa721],
  [0xa789, 0xa78a],
  [0xa828, 0xa82b],
  [0xa836, 0xa839],
  [0xaa77, 0xaa79],
  [0xab5b, 0xab5b],
  [0xab6a, 0xab6b],
  [0xfb29, 0xfb29],
  [0xfbb2, 0xfbc1],
  [0xfdfc, 0xfdfd],
  [0xfe62, 0xfe62],
  [0xfe64, 0xfe66],
  [0xfe69, 0xfe69],
  [0xff04, 0xff04],
  [0xff0b, 0xff0b],
  [0xff1c, 0xff1e],
  [0xff3e, 0xff3e],
  [0xff40, 0xff40],
  [0xff5c, 0xff5c],
  [0xff5e, 0xff5e],
  [0xffe0, 0xffe6],
  [0xffe8, 0xffee],
  [0xfffc, 0xfffd],
];

const UNICODE_SYMBOL = new Uint8Array(0x10000);
for (const [lo, hi] of SYMBOL_RANGES) UNICODE_SYMBOL.fill(1, lo, hi + 1);

/** The Unicode symbol class: one character. */
const unicodeOperator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 0xa2 && UNICODE_SYMBOL[c] === 1) return { index: i, length: 1 };
  }
  return null;
};

const dot = (): Grammar => ({ punctuation: { match: literal(".") } });

export const purescript: Grammar = {
  comment: { match: h.comment },
  char: { match: h.char, alias: "string" },
  string: { match: h.string, greedy: true },
  keyword: { match: keyword },
  "import-statement": {
    match: importStatement,
    inside: {
      keyword: { match: words(["as", "hiding", "import"]) },
      punctuation: { match: literal(".") },
    },
  },
  builtin: { match: words(BUILTINS) },
  number: { match: h.number },
  operator: [{ match: h.infix, greedy: true }, { match: h.operator }, { match: unicodeOperator }],
  hvariable: { match: h.hvariable, inside: dot() },
  constant: { match: h.constant, inside: dot() },
  punctuation: { match: oneOf("{}[];(),.:") },
};

export const definition: LanguageDefinition = { prism: "purescript", grammar: purescript };
