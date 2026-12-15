// Which of Obsidian's `--code-*` colours a token gets: Obsidian's app.css rules for Prism's
// classes (1.15.1), in their order. Rules have the same specificity, so for a token with several
// classes the last rule that names one of them wins. A token none of them names keeps its
// parent's colour.

/** Obsidian's code colours, named after their variables (`--code-<name>`). */
export type Category =
  | "comment"
  | "tag"
  | "punctuation"
  | "value"
  | "string"
  | "operator"
  | "property"
  | "function"
  | "keyword"
  | "important";

const RULES: Array<[Category, readonly string[]]> = [
  ["comment", ["comment", "prolog", "doctype", "cdata"]],
  ["tag", ["tag", "constant", "symbol", "deleted"]],
  ["punctuation", ["punctuation"]],
  ["value", ["boolean", "number"]],
  ["string", ["selector", "attr-name", "string", "char", "inserted"]],
  ["operator", ["operator"]],
  ["property", ["entity", "parameter", "property", "url", "variable"]],
  ["function", ["atrule", "attr-value", "builtin", "function", "class-name", "property-access"]],
  ["keyword", ["keyword"]],
  ["important", ["regex", "important"]],
];

/**
 * The colour of a token with these classes (its type and aliases). `inCss` is whether it is in
 * CSS, where Obsidian colours strings as properties (`.language-css .token.string`, `.style
 * .token.string`, more specific than the rules above).
 */
export function category(classes: readonly string[], inCss = false): Category | undefined {
  if (inCss && classes.includes("string")) return "property";
  let found: Category | undefined;
  for (const [name, names] of RULES) {
    if (classes.some((c) => names.includes(c))) found = name;
  }
  return found;
}
