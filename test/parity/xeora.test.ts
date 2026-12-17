import { describe } from "vitest";
import { xeora } from "../../src/languages/xeora";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./xeora-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "xeora",
  grammar: xeora,
  pieces: PIECES,
  files: corpus("xeora"),
  cases: 10000,
});

// docs/languages/xeora.md has the timings, ours and Prism's
describe("xeora: tokenizing time grows linearly", () => {
  growth("xeora", {
    // every `$` after an `=`: each block function's arguments run to the end of the text (the
    // first `$` not after an `=` is memoized on the whole text)
    "block functions whose $ follow an =": "=$XF:{a?b,c",
    "block functions with = values whose $ follow an =": "=$XF:{a?b,=x",
    // markup's tags without a `>` between the directives
    "unclosed tags after block opens": "$C:a:{<p ",
  });
});
