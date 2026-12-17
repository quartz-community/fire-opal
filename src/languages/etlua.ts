// Embedded Lua templating as Obsidian has it: prism-etlua.js (no other component changes it).
// Under its id the markup-templating hooks apply: each `<%…%>` becomes a placeholder, the code is
// tokenized as markup, and each tag is put back as an `etlua` token of its own (see
// markup-templating.ts) holding the tag tokenized with this grammar: its delimiters, and the code
// between them as Lua. etlua has no other name, so a fence is always tokenized with the hooks;
// the grammar alone is what a tag gets. No pattern is greedy; the code in a tag is Lua (our
// grammar object: Prism's is `Prism.languages.lua` itself).
import { at } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import type { LanguageDefinition } from "./definition";
import { lua } from "./lua";
import { tokenizeTemplating } from "./markup-templating";

const HYPHEN = 0x2d;
const EQUALS = 0x3d;

/**
 * `^<%[-=]?|-?%>$` (no `m`): `<%` (with a `-` or `=` after it, if there is one) at the start of
 * the text, else `%>` at its end, one character earlier with a `-` before it (the leftmost start
 * wins). The match has to start at `from` or later.
 */
const delimiter: Matcher = (text, from) => {
  if (from === 0 && text.startsWith("<%")) {
    const c = at(text, 2);
    return { index: 0, length: c === HYPHEN || c === EQUALS ? 3 : 2 };
  }
  const n = text.length;
  if (!text.endsWith("%>")) return null;
  if (n - 3 >= from && at(text, n - 3) === HYPHEN) return { index: n - 3, length: 3 };
  return n - 2 >= from ? { index: n - 2, length: 2 } : null;
};

/** `[\s\S]+`: from `from` to the end, if anything is left. */
const all: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

export const etlua: Grammar = {
  delimiter: { match: delimiter, alias: "punctuation" },
  "language-lua": { match: all, inside: lua },
};

/**
 * `<%[\s\S]+?%>` with the `g` flag: at the first `<%`, up to the first `%>` at least one character
 * after the `<%` (so `<%%>` is no tag, `<%%%>` is one). A `<%` with no `%>` after it means none
 * after it either. The next `%>` is kept between calls (the starts only grow), so a run of `<%`
 * without `%>` doesn't search to the end every time.
 */
export function etluaTags(): Matcher {
  let close = -2;
  return (code, from) => {
    const p = code.indexOf("<%", from);
    if (p < 0) return null;
    if (close !== -1 && close < p + 3) close = code.indexOf("%>", p + 3);
    return close < 0 ? null : { index: p, length: close + 2 - p };
  };
}

export const definition: LanguageDefinition = {
  prism: "etlua",
  grammar: etlua,
  tokenize: (text, name) => tokenizeTemplating(text, name, "etlua", etlua, etluaTags),
};
