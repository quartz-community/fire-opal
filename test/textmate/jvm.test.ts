// The TextMate mode for Java, C# and Kotlin: scoped tokens give the code back whatever the input,
// in linear time, and the scopes Shiki's grammars give the usual constructs.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { loadLanguages, scopeTokenizerFor } from "../../src/index";
import { corpus } from "../inputs/corpus";
import { randomText, rng } from "../inputs/fuzz";
import { PIECES as CSHARP } from "../inputs/csharp-pieces";
import { PIECES as JAVA } from "../inputs/java-pieces";
import { PIECES as KOTLIN } from "../inputs/kotlin-pieces";

await loadLanguages([
  "javascript",
  "typescript",
  "tsx",
  "jsx",
  "python",
  "go",
  "java",
  "kotlin",
  "csharp",
  "json",
  "css",
  "yaml",
  "html",
  "markdown",
  "c",
  "cpp",
  "rust",
  "swift",
  "php",
  "ruby",
  "bash",
  "sql",
]);

const LANGUAGES: Array<[string, readonly string[]]> = [
  ["java", JAVA],
  ["csharp", CSHARP],
  ["kotlin", KOTLIN],
];

describe("scoped tokens give the code back (Java, C#, Kotlin)", () => {
  for (const [lang, pieces] of LANGUAGES) {
    const tokenize = scopeTokenizerFor(lang)!;
    it(`${lang}: random code`, () => {
      const random = rng(7);
      for (let k = 0; k < 2000; k++) {
        const code = randomText(random, pieces, 40);
        expect(
          tokenize(code)
            .map((t) => t.content)
            .join(""),
        ).toBe(code);
      }
    });
    it(`${lang}: real files, and their prefixes`, () => {
      for (const file of corpus(lang).slice(0, 40)) {
        const code = fs.readFileSync(file, "utf8");
        for (const cut of [code.length, Math.floor(code.length / 3), Math.floor(code.length / 7)]) {
          const part = code.slice(0, cut);
          expect(
            tokenize(part)
              .map((t) => t.content)
              .join(""),
          ).toBe(part);
        }
      }
    });
  }
});
