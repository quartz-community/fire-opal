// EJS as Obsidian has it: prism-ejs.js (no other component changes it). Under its id the
// markup-templating hooks apply: each `<%…%>` (not `<%%`) becomes a placeholder, the code is
// tokenized as markup, and each tag is put back as an `ejs` token of its own (see
// markup-templating.ts) holding the tag tokenized with this grammar. Prism also sets
// `Prism.languages.eta = Prism.languages.ejs`: under `eta` the hooks don't apply (they check
// `env.language === 'ejs'`), so the grammar runs on the whole code. No pattern is greedy; the
// code in a tag is JavaScript (our grammar object: Prism's is `Prism.languages.javascript` itself).
import { at } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import type { LanguageDefinition } from "./definition";
import { javascript } from "./javascript";
import { tokenizeTemplating } from "./markup-templating";

const HASH = 0x23;
const PERCENT = 0x25;
const HYPHEN = 0x2d;
const EQUALS = 0x3d;
const UNDERSCORE = 0x5f;

/**
 * `^<%[-_=]?|[-_]?%>$` (no `m`): `<%` (with one of `-_=`) at the start of the text, else `%>` at
 * its end, one character earlier with a `-` or `_` before it (the leftmost start wins). The match
 * has to start at `from` or later.
 */
const delimiter: Matcher = (text, from) => {
  if (from === 0 && text.startsWith("<%")) {
    const c = at(text, 2);
    return { index: 0, length: c === HYPHEN || c === UNDERSCORE || c === EQUALS ? 3 : 2 };
  }
  const n = text.length;
  if (!text.endsWith("%>")) return null;
  const c = at(text, n - 3);
  if (n - 3 >= from && (c === HYPHEN || c === UNDERSCORE)) return { index: n - 3, length: 3 };
  return n - 2 >= from ? { index: n - 2, length: 2 } : null;
};

/** `^#[\s\S]*`: a `#` at the start of the text, to its end. */
const comment: Matcher = (text, from) =>
  from === 0 && text.charCodeAt(0) === HASH ? { index: 0, length: text.length } : null;

/** `[\s\S]+` */
const all: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

export const ejs: Grammar = {
  delimiter: { match: delimiter, alias: "punctuation" },
  comment: { match: comment },
  "language-javascript": { match: all, inside: javascript },
};

/**
 * `<%(?!%)[\s\S]+?%>` with the `g` flag: at the first `<%` not followed by `%`, up to the first
 * `%>` at least one character after the `<%`. A `<%` with no `%>` after it means none after it
 * either. The next `%>` is kept between calls (the starts only grow), so a run of `<%` without
 * `%>` doesn't search to the end every time.
 */
export function ejsTags(): Matcher {
  let close = -2;
  return (code, from) => {
    for (let p = code.indexOf("<%", from); p >= 0; p = code.indexOf("<%", p + 1)) {
      if (code.charCodeAt(p + 2) === PERCENT) continue;
      if (close !== -1 && close < p + 3) close = code.indexOf("%>", p + 3);
      return close < 0 ? null : { index: p, length: close + 2 - p };
    }
    return null;
  };
}

export const definition: LanguageDefinition = {
  prism: "ejs",
  grammar: ejs,
  tokenize: (text, name) => tokenizeTemplating(text, name, "ejs", ejs, ejsTags),
};
