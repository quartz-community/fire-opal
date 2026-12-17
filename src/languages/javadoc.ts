// JavaDoc as a fence language of its own: prism-javadoc.js (over prism-javadoclike.js) as
// Obsidian loads it, after Java. `Prism.languages.javadoc` is the very grammar Java's doc
// comments embed (`doc-comment` → `inside: { rest: javadoc }`), so this reuses Java's `javadoc`
// grammar object (built in `java.ts`, as it contains Java and Java contains it). Token types in
// Obsidian's order (`scripts/dump-grammar.ts javadoc 3`).
import type { LanguageDefinition } from "./definition";
import { javadoc } from "./java";

export { javadoc };

export const definition: LanguageDefinition = { prism: "javadoc", grammar: javadoc };
