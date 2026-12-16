import { describe, expect, it } from "vitest";
import { clojure } from "../../src/languages/clojure";
import { KEYWORDS } from "../../src/languages/clojure-keywords";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./clojure-pieces";
import { oracle } from "./oracle";
import { paritySuite } from "./suite";

paritySuite({
  prism: "clojure",
  grammar: clojure,
  pieces: PIECES,
  files: corpus("clojure"),
  cases: 10000,
});

// The keyword matcher is built from a list: the regex rebuilt from it is Obsidian's.
describe("clojure: the grammar's data is Obsidian's", () => {
  it("keyword", () => {
    const g = oracle().languages.clojure as Record<string, { pattern: RegExp }>;
    const escaped = KEYWORDS.map((k) => k.replace(/[.*/+?]/g, (c) => "\\" + c));
    expect(g.keyword!.pattern.source).toBe(`(\\()(?:${escaped.join("|")})(?=[\\s)]|$)`);
  });
});

// Inputs where Prism's tokenizing grows quadratically (or would, without the string's skip), and
// ours must stay linear (Prism's times in docs/languages/clojure.md, "Growth").
describe("Clojure: tokenizing time grows linearly", () => {
  growth("clojure", {
    // a string swallows the comment that starts inside it, and the comments are matched again
    // after each one: Prism's `.*` runs to the line's end each time (ours looks it up)
    "strings holding a comment opener": '";"',
    "strings holding an escape and a comment opener": '"\\n;"',
    "strings holding a comment opener, then a call": '";"(foo',
    // unclosed strings whose quotes are escaped: every `"` fails at the end of the text (ours
    // skips the quotes a failed scan passed)
    "unclosed strings with escaped quotes": '"\\',
    // strings broken by a `\` before a line break
    "strings broken by an escaped line break": '"a\\\n',
  });
});
