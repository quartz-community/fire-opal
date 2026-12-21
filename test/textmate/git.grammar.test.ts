// Opal's own Git grammar (src/textmate/grammars-src/git.tmLanguage.json): scopes of
// representative output, the test text (fixtures/git/log.txt, written for Opal), linear time.
import { describe, expect, it } from "vitest";
import { coversFixture, grammarHelpers, linearTime } from "./own-grammar";

const { leaf, scopeOf } = grammarHelpers("git");

describe("git grammar: scopes", () => {
  it("command lines", () => {
    const code = 'me@host:~$ git commit --amend -m "Fix it" -- a.ts\n$ git log -p\n';
    expect(leaf(code, "git")).toBe("support.function.command.git");
    expect(leaf(code, "commit")).toBe("entity.name.function.subcommand.git");
    expect(leaf(code, "amend")).toBe("variable.parameter.option.git");
    expect(leaf(code, "Fix it")).toBe("string.quoted.double.git");
    expect(leaf(code, "log")).toBe("entity.name.function.subcommand.git");
    expect(scopeOf(code, "a.ts", 0, false)).toBe("meta.command.git");
  });

  it("commit headers", () => {
    const code =
      "commit 3f9c2a1b7d4e5f60718293a4b5c6d7e8f9012345 (HEAD -> main, tag: v1.0)\nAuthor: A B <a@b.org>\nDate:   Mon Dec 21 2026\n\n    Don't say 'hi'\n";
    expect(leaf(code, "commit")).toBe("keyword.other.commit.git");
    expect(leaf(code, "3f9c2a1b7d4e5f60718293a4b5c6d7e8f9012345")).toBe(
      "constant.other.hash.commit.git",
    );
    expect(leaf(code, "HEAD")).toBe("constant.language.head.git");
    expect(leaf(code, "main")).toBe("entity.name.tag.ref.git");
    expect(leaf(code, "v1.0", 0, false)).toBe("entity.name.tag.ref.git");
    expect(leaf(code, "Author")).toBe("keyword.other.header.git");
    expect(leaf(code, "a@b.org", 0, false)).toBe("string.other.email.git");
    // an apostrophe opens no string; a quoted word is one
    expect(leaf(code, "hi")).toBe("string.quoted.single.git");
    expect(scopeOf(code, "Don't say", 0, false)).toBe("");
  });

  it("diffs", () => {
    const code =
      "diff --git a/x.ts b/x.ts\nindex 1a2b3c4..5d6e7f8 100644\n--- a/x.ts\n+++ b/x.ts\n@@ -1,2 +1,2 @@ function f() {\n-old\n+new\n same\n";
    expect(leaf(code, "diff")).toBe("keyword.other.diff.git");
    expect(leaf(code, "index")).toBe("keyword.other.index.git");
    expect(leaf(code, "5d6e7f8")).toBe("constant.other.hash.git");
    expect(leaf(code, "a/x.ts", 1, false)).toBe("markup.deleted.path.git");
    expect(leaf(code, "b/x.ts", 1, false)).toBe("markup.inserted.path.git");
    expect(leaf(code, "-1,2 +1,2", 0, false)).toBe("meta.diff.range.unified.git");
    expect(leaf(code, "function f() {", 0, false)).toBe("entity.name.section.function.git");
    expect(leaf(code, "old")).toBe("markup.deleted.git");
    expect(leaf(code, "new")).toBe("markup.inserted.git");
    expect(scopeOf(code, "same")).toBe("");
  });

  it("comments and status", () => {
    const code = "# On branch main\n\tmodified:   src/a.ts\n";
    expect(leaf(code, "On branch main", 0, false)).toBe("comment.line.number-sign.git");
    expect(leaf(code, "modified")).toBe("keyword.other.status.git");
    expect(leaf(code, "src/a.ts", 0, false)).toBe("string.unquoted.path.git");
  });

  coversFixture("git", "git/log.txt");
});

linearTime("git", {
  "a long command line": '$ git add -p "a b" ',
  "unclosed quotes": "x \" y ' z ",
  "diff lines": "+a\n-b\n c\n@@ -1 +1 @@\n",
  "commit headers": "commit 0123456789abcdef0123456789abcdef01234567 (HEAD -> a, b\n",
});
