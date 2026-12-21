// Opal's own Java stack trace grammar (src/textmate/grammars-src/javastacktrace.tmLanguage.json):
// scopes of representative traces, the test text (fixtures/javastacktrace/trace.txt, written for
// Opal), linear time.
import { describe, expect, it } from "vitest";
import { coversFixture, grammarHelpers, linearTime } from "./own-grammar";

const { leaf } = grammarHelpers("javastacktrace");
const S = ".javastacktrace";

describe("javastacktrace grammar: scopes", () => {
  it("summary lines", () => {
    const code =
      'Exception in thread "main" java.lang.IllegalStateException: bad thing: very\nCaused by: High: LowError\n\tSuppressed: java.io.IOException\n';
    expect(leaf(code, "Exception in thread", 0, false)).toBe(
      "keyword.other.exception-in-thread" + S,
    );
    expect(leaf(code, "main")).toBe("string.quoted.double.thread-name" + S);
    expect(leaf(code, "java", 0)).toBe("entity.name.namespace" + S);
    expect(leaf(code, "IllegalStateException")).toBe("entity.name.type.class.exception" + S);
    expect(leaf(code, "bad thing: very", 0, false)).toBe("string.unquoted.message" + S);
    expect(leaf(code, "Caused by", 0, false)).toBe("keyword.other.caused-by" + S);
    expect(leaf(code, "High")).toBe("entity.name.type.class.exception" + S);
    expect(leaf(code, "LowError")).toBe("entity.name.type.class.exception" + S);
    expect(leaf(code, "Suppressed")).toBe("keyword.other.caused-by" + S);
    expect(leaf(code, "IOException")).toBe("entity.name.type.class.exception" + S);
  });

  it("frames", () => {
    const code =
      "\tat com.foo.loader/foo@9.0/com.foo.Main$Inner.<init>(Main.java:101)\n\tat java.base/java.lang.Thread.run0(Native Method)\n\tat A.b(Unknown Source)\n\t... 12 more\n";
    expect(leaf(code, "at")).toBe("keyword.other.at" + S);
    expect(leaf(code, "loader")).toBe("entity.name.namespace.module" + S);
    expect(leaf(code, "9.0", 0, false)).toBe("constant.numeric.version" + S);
    expect(leaf(code, "Main$Inner", 0, false)).toBe("entity.name.type.class" + S);
    expect(leaf(code, "<init>", 0, false)).toBe("entity.name.function.method" + S);
    expect(leaf(code, "Main.java", 0, false)).toBe("string.unquoted.file-name" + S);
    expect(leaf(code, "101")).toBe("constant.numeric.line-number" + S);
    expect(leaf(code, "base")).toBe("entity.name.namespace.module" + S);
    expect(leaf(code, "lang")).toBe("entity.name.namespace" + S);
    expect(leaf(code, "run0")).toBe("entity.name.function.method" + S);
    expect(leaf(code, "Native Method", 0, false)).toBe("keyword.other.source" + S);
    expect(leaf(code, "Unknown Source", 0, false)).toBe("keyword.other.source" + S);
    expect(leaf(code, "...", 0, false)).toBe("punctuation.definition.ellipsis" + S);
    expect(leaf(code, "12")).toBe("constant.numeric.count" + S);
    expect(leaf(code, "more")).toBe("keyword.other.more" + S);
  });

  coversFixture("javastacktrace", "javastacktrace/trace.txt");
});

linearTime("javastacktrace", {
  "a long frame": "at a.b.c.d.e.f.g.",
  "frames, lines": "\tat com.foo.Bar.baz(Bar.java:42)\n",
  "a long summary": "a.b.C: d: e: ",
  "unclosed source": "\tat a.B.c(D.java:1 (",
});
