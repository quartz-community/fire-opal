// Gradle as Obsidian has it: prism-gradle.js, which extends clike (no other component changes it,
// and it has no hook). It is prism-groovy.js with another `keyword` list: every other pattern's
// regex is the same as Groovy's, so `gradle.ts` uses `groovyMatchers` (and `clikeMatchers` for
// clike's patterns). Token types in Obsidian's order (`scripts/dump-grammar.ts gradle 3`): clike's
// comments, `shebang` and `interpolation-string` (inserted before `string`), `string`, clike's
// `class-name`, Gradle's `keyword`, clike's `boolean`, `annotation` (inserted before `function`),
// clike's `function`, `number`, `operator`, `spock-block` (inserted before `punctuation`) and
// `punctuation`.
//
// The grammar objects are Gradle's own: the interpolation's `expression` is Gradle again, and
// `extend` gives Gradle its own copy of clike's `class-name` inside grammar.
import type { Grammar, Pattern } from "../core/grammar";
import { words } from "../core/match";
import { clikeMatchers } from "./clike";
import type { LanguageDefinition } from "./definition";
import { groovyMatchers } from "./groovy";

/** `\b(?:apply|def|…|val)\b`, in the regex's order (`plugin` before `plugins`). */
const KEYWORDS = [
  "apply",
  "def",
  "dependencies",
  "else",
  "if",
  "implementation",
  "import",
  "plugin",
  "plugins",
  "project",
  "repositories",
  "repository",
  "sourceSets",
  "tasks",
  "val",
];

/** Gradle's matchers: Groovy's, with Gradle's keywords. */
export const gradleMatchers = { ...groovyMatchers, keyword: words(KEYWORDS) };

const c = clikeMatchers;
const g = gradleMatchers;

/** The expression of an interpolation: Gradle again (set below, once `gradle` exists). */
const expression: Pattern = { match: g.rest };

export const gradle: Grammar = {
  comment: [
    { match: c.blockComment, greedy: true },
    { match: c.lineComment, greedy: true },
  ],
  shebang: { match: g.shebang, greedy: true, alias: "comment" },
  "interpolation-string": {
    match: g.interpolationString,
    greedy: true,
    inside: {
      interpolation: {
        match: g.interpolation,
        inside: {
          "interpolation-punctuation": { match: g.interpolationPunctuation, alias: "punctuation" },
          expression,
        },
      },
      string: { match: g.rest },
    },
  },
  string: { match: g.string, greedy: true },
  "class-name": {
    match: c.classNameAfterKeyword,
    inside: { punctuation: { match: c.classNamePunctuation } },
  },
  keyword: { match: g.keyword },
  boolean: { match: c.boolean },
  annotation: { match: g.annotation, alias: "punctuation" },
  function: { match: c.function },
  number: { match: g.number },
  operator: { match: g.operator },
  "spock-block": { match: g.spockBlock },
  punctuation: { match: g.punctuation },
};

expression.inside = gradle;

export const definition: LanguageDefinition = { prism: "gradle", grammar: gradle };
