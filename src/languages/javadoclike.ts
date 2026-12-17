// JavaDoc-like as Obsidian has it: prism-javadoclike.js, `parameter`, `keyword` and
// `punctuation` (no other component changes it, no hook). It is the grammar inside JavaScript's,
// Java's and PHP's doc comments (`rest`), so it is TypeScript's copy of it, reused as is:
// `javadocParameter` (typescript.ts), `tagKeyword` (jsdoc.ts) and `[{}]`.
import { javadoclike } from "./typescript";
import type { LanguageDefinition } from "./definition";

export { javadoclike };

export const definition: LanguageDefinition = { prism: "javadoclike", grammar: javadoclike };
