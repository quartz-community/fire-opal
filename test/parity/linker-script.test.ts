import { describe } from "vitest";
import { linkerScript } from "../../src/languages/linker-script";
import { growth } from "../growth-helper";
import { PIECES } from "./linker-script-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "linker-script",
  grammar: linkerScript,
  pieces: PIECES,
  files: corpus("linker-script"),
  cases: 10000,
});

describe("linker-script: tokenizing time grows linearly on Prism's quadratic inputs", () => {
  // an identifier swallows the comment that starts inside it, and the comment is matched again
  // on the rest of the text (Prism's rematch cascade)
  growth("linker-script", {
    "identifier over a comment opener": '" /* "',
    "identifier over a comment opener, then ;": '" /*";',
    "identifier with a comment inside": '"a /* b" ',
  });
});
