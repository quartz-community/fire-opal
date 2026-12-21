// Opal's own JavaDoc grammar (src/textmate/grammars-src/javadoc.tmLanguage.json), with Java
// embedded in {@code} and <code>: scopes of representative doc comments, the test text
// (fixtures/javadoc/Cache.java.txt, written for Opal), linear time.
import { describe, expect, it } from "vitest";
import { coversFixture, grammarHelpers, linearTime } from "./own-grammar";

const { leaf, scopeOf } = grammarHelpers("javadoc");
const S = ".javadoc";

describe("javadoc grammar: scopes", () => {
  it("block tags", () => {
    const code =
      "/**\n * Text.\n * @param <T> the type\n * @param key the key\n * @throws java.io.IOException if not\n * @since 1.4\n */\n";
    expect(leaf(code, "/**", 0, false)).toBe("punctuation.definition.comment.begin" + S);
    expect(scopeOf(code, "Text.", 0, false)).toBe("comment.block.documentation" + S);
    expect(leaf(code, "*", 2, false)).toBe("punctuation.definition.comment" + S);
    expect(leaf(code, "param")).toBe("keyword.other.tag" + S);
    expect(leaf(code, "T")).toBe("entity.name.type.type-parameter" + S);
    expect(leaf(code, "key")).toBe("variable.parameter" + S);
    expect(leaf(code, "io")).toBe("entity.name.namespace" + S);
    expect(leaf(code, "IOException")).toBe("entity.name.type.class" + S);
    expect(leaf(code, "since")).toBe("keyword.other.tag" + S);
  });

  it("references in @see and {@link}", () => {
    const code =
      "@see java.util.Map#get(Object) the getter\n{@link #put(K, V[]) put} and {@linkplain Map#SIZE}\n";
    expect(leaf(code, "util")).toBe("entity.name.namespace" + S);
    expect(leaf(code, "Map")).toBe("entity.name.type.class" + S);
    expect(leaf(code, "get")).toBe("entity.name.function.member" + S);
    expect(leaf(code, "Object")).toBe("entity.name.type" + S);
    expect(scopeOf(code, "the getter", 0, false)).toBe("");
    expect(leaf(code, "link")).toBe("keyword.other.tag.inline" + S);
    expect(leaf(code, "put")).toBe("entity.name.function.member" + S);
    expect(leaf(code, "V")).toBe("entity.name.type" + S);
    expect(leaf(code, "SIZE")).toBe("variable.other.field" + S);
  });

  it("code: Java inside {@code} and <code>, leading stars kept out", () => {
    const code =
      "/**\n * {@code int n = list.size();}\n * <pre>{@code\n * if (a) {\n *   return 1;\n * }\n * }</pre>\n * <code>null</code> &amp; <b>x</b>\n */\n";
    expect(scopeOf(code, "int")).toContain("meta.embedded.inline.java");
    expect(leaf(code, "int")).toMatch(/\.java$/);
    expect(leaf(code, "size")).toMatch(/\.java$/);
    expect(leaf(code, "return")).toMatch(/^keyword\.control.*\.java$/);
    expect(leaf(code, "*", 4, false)).toBe("punctuation.definition.comment" + S);
    expect(scopeOf(code, "null")).toContain("meta.embedded.block.java");
    expect(leaf(code, "amp")).toBe("constant.character.entity" + S);
    expect(leaf(code, "b")).toBe("entity.name.tag" + S);
    expect(leaf(code, "*/", 0, false)).toBe("punctuation.definition.comment.end" + S);
  });

  coversFixture("javadoc", "javadoc/Cache.java.txt");
});

linearTime("javadoc", {
  "tags, lines": " * @param a the a {@link B#c(D)}\n",
  "an unclosed inline tag": "{@code a(b ",
  "unclosed HTML tags": "<a href=x ",
  "a long reference": "@see a.b.c.d.e.f.g.h",
});
