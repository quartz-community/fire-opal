// Opal's own PHPDoc grammar (src/textmate/grammars-src/phpdoc.tmLanguage.json): scopes of
// representative DocBlocks, the test text (fixtures/phpdoc/Repository.php.txt, written for Opal),
// linear time.
import { describe, expect, it } from "vitest";
import { coversFixture, grammarHelpers, linearTime } from "./own-grammar";

const { leaf } = grammarHelpers("phpdoc");
const S = ".phpdoc";

describe("phpdoc grammar: scopes", () => {
  it("tags with types and variables", () => {
    const code =
      "/**\n * @param int|null $id the id\n * @param ?array<int, string> $f\n * @return \\App\\User[] users\n * @throws \\RuntimeException\n */\n";
    expect(leaf(code, "param")).toBe("keyword.other.tag" + S);
    expect(leaf(code, "int")).toBe("keyword.other.type" + S);
    expect(leaf(code, "|", 0, false)).toBe("punctuation.separator.type" + S);
    expect(leaf(code, "null")).toBe("keyword.other.type" + S);
    expect(leaf(code, "$id", 0, false)).toBe("variable.parameter" + S);
    expect(leaf(code, "string")).toBe("keyword.other.type" + S);
    expect(leaf(code, "$f", 0, false)).toBe("variable.parameter" + S);
    expect(leaf(code, "App")).toBe("entity.name.namespace" + S);
    expect(leaf(code, "User")).toBe("entity.name.type.class" + S);
    expect(leaf(code, "RuntimeException")).toBe("entity.name.type.class" + S);
  });

  it("@method, @see, @template, @package, inline tags", () => {
    const code =
      "@method static self make(array $o = [])\n@see Repo::find()\n@template T of Model\n@package App\\Repo\n{@inheritDoc}\n";
    expect(leaf(code, "static")).toBe("storage.modifier.static" + S);
    expect(leaf(code, "make")).toBe("entity.name.function" + S);
    expect(leaf(code, "$o", 0, false)).toBe("variable.parameter" + S);
    expect(leaf(code, "Repo")).toBe("entity.name.type.class" + S);
    expect(leaf(code, "find")).toBe("entity.name.function" + S);
    expect(leaf(code, "T")).toBe("entity.name.type.type-parameter" + S);
    expect(leaf(code, "Model")).toBe("entity.name.type.class" + S);
    expect(leaf(code, "App")).toBe("entity.name.namespace" + S);
    expect(leaf(code, "inheritDoc")).toBe("keyword.other.tag.inline" + S);
  });

  coversFixture("phpdoc", "phpdoc/Repository.php.txt");
});

linearTime("phpdoc", {
  "tags, lines": " * @param string|int $a the a\n",
  "a long type": "@var a|b<c,d>|",
  "unclosed inline tags": "{@see a ",
});
