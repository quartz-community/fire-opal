import { describe } from "vitest";
import { naniscript } from "../../src/languages/naniscript";
import { growth } from "../growth-helper";
import { PIECES } from "./naniscript-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "naniscript",
  grammar: naniscript,
  pieces: PIECES,
  files: corpus("naniscript"),
  cases: 10000,
});

describe("growth", () => {
  growth("naniscript", {
    // every `"` on the line starts a quoted string whose later quotes are all escaped: Prism
    // scans each to the end of the line (64k characters: Prism 0.9 s)
    "escaped quotes in a command line": '@c \\"',
    "escaped quotes and spaces in a command line": '@c \\" ',
  });
});
