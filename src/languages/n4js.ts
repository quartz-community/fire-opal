// N4JS as Obsidian has it: prism-n4js.js is `Prism.languages.extend('javascript', …)` after
// js-extras, jsdoc and js-templates have changed JavaScript, so it is JavaScript's effective
// grammar, cloned, with its own `keyword` (one pattern: N4JS's keywords, in JavaScript's place)
// and an `annotation` before `constant`. No after-tokenize hook applies (js-templates' hook is for
// javascript, typescript, jsx and tsx only), so tagged templates stay one `embedded-code` token.
//
// Prism's clone maps every reference to JavaScript inside the copy to N4JS: parameters, imports,
// exports, template interpolations and the code in doc comments (`@example`, an optional
// parameter's default) are N4JS. Here the grammars that reach JavaScript are copied the same way;
// the others are JavaScript's own objects (Prism's copies of them are alike).
import { isWord } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { words } from "../core/match";
import { javascript } from "./javascript";
import type { LanguageDefinition } from "./definition";

/** `@+\w+` */
const annotation: Matcher = (text, from) => {
  for (let s = text.indexOf("@", from); s >= 0; s = text.indexOf("@", s)) {
    let k = s + 1;
    while (k < text.length && text.charCodeAt(k) === 0x40) k++;
    // every `@` of the run reaches the same character after it
    if (k < text.length && isWord(text.charCodeAt(k))) {
      let e = k + 1;
      while (e < text.length && isWord(text.charCodeAt(e))) e++;
      return { index: s, length: e - s };
    }
    s = k;
  }
  return null;
};

const KEYWORDS = [
  "Array",
  "any",
  "boolean",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "constructor",
  "continue",
  "debugger",
  "declare",
  "default",
  "delete",
  "do",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "from",
  "function",
  "get",
  "if",
  "implements",
  "import",
  "in",
  "instanceof",
  "interface",
  "let",
  "module",
  "new",
  "null",
  "number",
  "package",
  "private",
  "protected",
  "public",
  "return",
  "set",
  "static",
  "string",
  "super",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "typeof",
  "var",
  "void",
  "while",
  "with",
  "yield",
];

type Value = Grammar[string];

/** The grammars directly inside `grammar` (its patterns' insides and its `rest`). */
function children(grammar: Grammar): Grammar[] {
  const out: Grammar[] = [];
  for (const [type, value] of Object.entries(grammar)) {
    if (!value) continue;
    if (type === "rest") out.push(value as Grammar);
    else
      for (const p of (Array.isArray(value) ? value : [value]) as Pattern[])
        if (p.inside) out.push(p.inside);
  }
  return out;
}

/**
 * `root` copied as Prism's `extend` copies it, into `target`: every grammar from which `root` can
 * be reached is copied (with `root` itself mapped to `target`); the others are kept.
 */
function extend(root: Grammar, target: Grammar): Grammar {
  // every grammar reachable from root, and which of them reach root back
  const parents = new Map<Grammar, Grammar[]>();
  const stack = [root];
  const seen = new Set<Grammar>([root]);
  while (stack.length) {
    const g = stack.pop()!;
    for (const c of children(g)) {
      if (!parents.has(c)) parents.set(c, []);
      parents.get(c)!.push(g);
      if (!seen.has(c)) {
        seen.add(c);
        stack.push(c);
      }
    }
  }
  const copies = new Map<Grammar, Grammar>([[root, target]]);
  const work = [root];
  while (work.length) {
    for (const p of parents.get(work.pop()!) ?? []) {
      if (!copies.has(p)) {
        copies.set(p, {});
        work.push(p);
      }
    }
  }
  const map = (g: Grammar): Grammar => copies.get(g) ?? g;
  const pattern = (p: Pattern): Pattern =>
    p.inside && copies.has(p.inside) ? { ...p, inside: map(p.inside) } : p;
  for (const [original, copy] of copies) {
    for (const [type, value] of Object.entries(original)) {
      let v: Value = value;
      if (value && type === "rest") v = map(value as Grammar);
      else if (Array.isArray(value)) v = value.map(pattern);
      else if (value) v = pattern(value as Pattern);
      copy[type] = v;
    }
  }
  return target;
}

export const n4js: Grammar = extend(javascript, {});
// `keyword` in JavaScript's place, `annotation` before `constant` (insertBefore rebuilds the
// grammar's keys in order)
{
  const entries = Object.entries(n4js);
  for (const [type] of entries) delete n4js[type];
  for (const [type, value] of entries) {
    if (type === "constant") n4js.annotation = { match: annotation, alias: "operator" };
    n4js[type] = type === "keyword" ? { match: words(KEYWORDS) } : value;
  }
}

export const definition: LanguageDefinition = { prism: "n4js", grammar: n4js };
