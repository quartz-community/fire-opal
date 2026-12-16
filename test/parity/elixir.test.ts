import { describe, expect, it } from "vitest";
import { tokenizerFor } from "../../src/languages";
import { elixir } from "../../src/languages/elixir";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./elixir-pieces";
import { compareLanguage, rng } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({
  prism: "elixir",
  grammar: elixir,
  pieces: PIECES,
  files: corpus("elixir"),
  cases: 10000,
});

// Long bodies: the text index (texts of 256 characters or more) and memoized scans (more than
// 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  "\n".repeat(70),
  '"' + "a".repeat(70),
  '"' + "a ".repeat(40) + '"',
  '"' + '\\"'.repeat(40),
  "'" + "\\\n".repeat(40),
  '"' + "#{a}".repeat(20) + '"',
  '"""' + "x\n".repeat(40),
  "'''" + "y".repeat(70) + "'''",
  "#" + "c".repeat(80) + "\n",
  "~r/" + "a".repeat(70),
  "~r(" + "(a".repeat(40) + ")",
  "~r[" + "\\]".repeat(40),
  '~r"""' + "\\\n".repeat(40),
  "~s{" + "#{a}".repeat(20) + "}",
  "~s{" + "#{\n".repeat(20),
  "~s<" + "y".repeat(70) + ">",
  "~s|" + "z".repeat(70),
  "~s'''" + "q\n".repeat(40) + "'''",
  "~w(" + "w ".repeat(40),
  '@doc "' + "d".repeat(70) + '"',
  '@doc "' + "d\\\n".repeat(30),
  "@moduledoc '''" + "m\n".repeat(40) + "'''",
  "@doc '''" + "m\n".repeat(40),
  "@docs" + " ".repeat(70) + '"',
  ":" + "a".repeat(70),
  "A".repeat(70),
  "1".repeat(70),
  "0x" + "e".repeat(70),
];

describe("Elixir: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x6578);
    for (let n = 0; n < 2000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, elixir, "elixir");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  });
});

// A rematch cascade makes quadratically many tokens that a later greedy match swallows. The engine
// must not keep them (with their `inside`) until the end: `"""'` repeated to 64k characters threw
// `RangeError: Map maximum size exceeded` (1.3M entries at 16k). Measured as the largest size any
// `Map` reaches while tokenizing.
describe("Elixir: swallowed tokens are not kept", () => {
  const largestMap = (text: string) => {
    const set = Map.prototype.set;
    let largest = 0;
    Map.prototype.set = function (this: Map<unknown, unknown>, key: unknown, value: unknown) {
      const result = set.call(this, key, value);
      if (this.size > largest) largest = this.size;
      return result;
    };
    try {
      tokenizerFor("elixir")!(text);
    } finally {
      Map.prototype.set = set;
    }
    return largest;
  };
  for (const unit of [`"""'`, `'''"`, `~s"""'`, `"'''`])
    it(`${unit} repeated to 16k characters`, () => {
      const text = unit.repeat(Math.ceil(16_000 / unit.length));
      expect(largestMap(text)).toBeLessThan(text.length);
    });
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/elixir.md, "Growth").
describe("Elixir: tokenizing time grows linearly", () => {
  growth("elixir", {
    // an unclosed sigil on one line: Prism's body scans to the line's end at each `~`
    "regex sigils, unclosed, one line": "~r(",
    "string sigils with braces, unclosed, one line": "~s{",
    "string sigils with parentheses, unclosed, one line": "~s(",
    "string sigils with an unclosed interpolation": "~s{#{a",
    // a string or sigil swallows the comment that starts inside it; the comment runs to the line's
    // end again at every rematch
    "strings holding a comment opener": '"#"',
    "single-quoted strings holding a comment opener": "'#'",
    "regex sigils holding a comment opener": "~r/#/",
    "brace sigils holding a comment opener": "~s{#}",
    "strings holding an interpolation opener": '"#{"}',
    "strings holding an unclosed regex sigil": '"~r("',
    "strings holding an escaped quote and a comment opener": '"\\"#',
    "unclosed regex sigils holding a comment opener": "~r(#",
    "unclosed brace sigils holding a comment opener": "~s{#",
    "triple quotes and unclosed brace sigils": "'''~s{",
    "strings holding a doc opener": '"@doc "',
    "brace sigils with an interpolation holding a quote": '~s{#{"}',
    "strings holding a brace sigil with an interpolation": '"~s{#{"}',
    // the comment's rematch leaves a long fragment: `doc` searched every `@` in it each time
    "sigils with a comment opener, then @docs": '~s{#a}h? (@docs "x"',
  });
});
