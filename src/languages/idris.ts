// Idris as Obsidian has it: prism-idris.js, `Prism.languages.extend('haskell', …)` with `comment`
// and `keyword` replaced in place and `builtin` set to undefined (Prism skips it), then
// `import-statement` inserted before `keyword` (Haskell's is dropped). No other component
// changes it, no hook. Token types in Obsidian's order: comment, char, string, import-statement,
// keyword, number, operator, hvariable, constant, punctuation. `string` and the infix
// `operator[0]` are greedy. Everything but `comment`, `import-statement` and `keyword` is
// Haskell's (the same regexes: the patterns are reused).
import { at, isLineStart, isSpace, skipSpace } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { literal, words } from "../core/match";
import { nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { haskell, haskellMatchers as h } from "./haskell";

/**
 * `(?:(?:--|\|\|\|).*$|\{-[\s\S]*?-\})` (`m`): a `--` or `|||` and the rest of its line, or a
 * block comment closed by the first `-}` after its `{-` (`{-}` is no comment). No lookbehind:
 * `---`, `x--` and `||||` all start comments. A line comment always matches (`.*` runs to the
 * line's end, where `$` holds); an unclosed `{-` is nothing, and neither is any `{-` after it
 * (no `-}` follows those either), so the leftmost line comment is the answer then.
 */
const comment: Matcher = (text, from) => {
  const dash = nextOccurrence(text, "--", from);
  const bar = nextOccurrence(text, "|||", from);
  const line = dash < 0 ? bar : bar < 0 ? dash : Math.min(dash, bar);
  const brace = nextOccurrence(text, "{-", from);
  if (brace >= 0 && (line < 0 || brace < line)) {
    const close = nextOccurrence(text, "-}", brace + 2);
    if (close >= 0) return { index: brace, length: close + 2 - brace };
  }
  if (line < 0) return null;
  return { index: line, length: nextLineEnd(text, line) - line };
};

const isUpper = (c: number) => c >= 0x41 && c <= 0x5a;

/**
 * `(^\s*import\s+)[A-Z][\w']*(?:\.[A-Z][\w']*)*` (`m`, lookbehind): `import` after whitespace
 * only since a line start at `from` or later (`\s*` crosses line breaks: any of the line starts
 * in that whitespace will do), whitespace, and a module name. The token is the module name. No
 * `\b` before or after `import`: whitespace has to follow it, and a non-space before it fails
 * the `^\s*`. Each `\s` run is followed by a letter, so it takes all the spaces; the name's parts
 * are forced. An earlier `import` can't lie in a later one's whitespace, so the `import`s in
 * order give the matches in order.
 */
const importStatement: Matcher = (text, from) => {
  for (
    let k = nextOccurrence(text, "import", from);
    k >= 0;
    k = nextOccurrence(text, "import", k + 1)
  ) {
    let lineStart = false;
    for (let p = k; p >= from; p--) {
      if (isLineStart(text, p)) {
        lineStart = true;
        break;
      }
      if (!isSpace(text.charCodeAt(p - 1))) break;
    }
    if (!lineStart || !isSpace(at(text, k + 6))) continue;
    const j = skipSpace(text, k + 7);
    if (!isUpper(at(text, j))) continue;
    return { index: j, length: h.moduleNameEnd(text, j) - j };
  }
  return null;
};

const KEYWORDS = [
  "Type",
  "case",
  "class",
  "codata",
  "constructor",
  "corecord",
  "data",
  "do",
  "dsl",
  "else",
  "export",
  "if",
  "implementation",
  "implicit",
  "import",
  "impossible",
  "in",
  "infix",
  "infixl",
  "infixr",
  "instance",
  "interface",
  "let",
  "module",
  "mutual",
  "namespace",
  "of",
  "parameters",
  "partial",
  "postulate",
  "private",
  "proof",
  "public",
  "quoteGoal",
  "record",
  "rewrite",
  "syntax",
  "then",
  "total",
  "using",
  "where",
  "with",
];

export const idris: Grammar = {
  comment: { match: comment },
  char: haskell.char as Pattern,
  string: haskell.string as Pattern,
  "import-statement": {
    match: importStatement,
    inside: { punctuation: { match: literal(".") } },
  },
  keyword: { match: words(KEYWORDS) },
  number: haskell.number as Pattern,
  operator: haskell.operator as Pattern[],
  hvariable: haskell.hvariable as Pattern,
  constant: haskell.constant as Pattern,
  punctuation: haskell.punctuation as Pattern,
};

export const definition: LanguageDefinition = { prism: "idris", grammar: idris };
