import { describe, expect, it } from "vitest";
import { tokenizerFor } from "../../src/languages";
import { ocaml } from "../../src/languages/ocaml";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./ocaml-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "ocaml",
  grammar: ocaml,
  pieces: PIECES,
  files: corpus("ocaml"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/ocaml.md, "Growth").
describe("OCaml: tokenizing time grows linearly", () => {
  growth("ocaml", {
    // unclosed quoted strings: Prism's lazy body scans to the end of the text from each `{a|`,
    // ours looks the `|a}` up
    "unclosed quoted strings": "{a|",
    "unclosed quoted strings and string quotes": '{a|"',
    "unclosed quoted strings and comment openers": "{a|(*",
    // strings holding a comment opener, the next one unclosed
    "comment openers and string quotes": '(*"',
    "string quotes and comment openers": '"(*',
    // one unclosed string whose quotes are all escaped: Prism's string scans to the end of the
    // text from each `"`, ours once (the scan is memoized)
    "unclosed strings with escaped quotes": '"\\',
  });

  // unclosed quoted strings, each with its own id (`{aaa|{baa|{caa|…`): a table of `|id}` per id
  // would scan the whole text for each one (quadratic); ours finds every closer in one pass
  it("unclosed quoted strings with distinct ids", () => {
    const run = tokenizerFor("ocaml")!;
    const id = (i: number) =>
      String.fromCharCode(
        97 + (i % 26),
        97 + (Math.floor(i / 26) % 26),
        97 + (Math.floor(i / 676) % 26),
      );
    const text = (n: number) => {
      const parts: string[] = [];
      for (let i = 0; parts.length * 5 < n; i++) parts.push("{" + id(i) + "|");
      return parts.join("");
    };
    const cpu = (f: () => unknown) => {
      const s = process.cpuUsage();
      f();
      const d = process.cpuUsage(s);
      return (d.user + d.system) / 1000;
    };
    const small = text(16_000);
    const large = text(64_000);
    run(small);
    let a = Infinity;
    let b = Infinity;
    for (let i = 0; i < 5; i++) {
      a = Math.min(
        a,
        cpu(() => run(small)),
      );
      b = Math.min(
        b,
        cpu(() => run(large)),
      );
    }
    expect(b / Math.max(a, 2), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(10);
  }, 180_000);
});
