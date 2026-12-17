// PHPDoc as a fence language of its own (prism-phpdoc.js over prism-javadoclike.js):
// `Prism.languages.phpdoc`, which is also what PHP's doc comments have inside (`rest`). The
// grammar lives in php.ts, which embeds it; this module registers the same object under its
// own name (`scripts/dump-grammar.ts phpdoc 3`: parameter, class-name, keyword, punctuation).
import { phpdoc } from "./php";
import type { LanguageDefinition } from "./definition";

export { phpdoc };

export const definition: LanguageDefinition = { prism: "phpdoc", grammar: phpdoc };
