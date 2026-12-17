import { describe } from "vitest";
import { jolie } from "../../src/languages/jolie";
import { growth } from "../growth-helper";
import { PIECES } from "./jolie-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "jolie",
  grammar: jolie,
  pieces: PIECES,
  files: corpus("jolie"),
  cases: 10000,
});

describe("jolie: tokenizing time grows linearly", () => {
  // docs/languages/jolie.md, "Growth"
  growth("jolie", {
    // one long word of numbers with an `l` suffix: a number at each fragment's start
    "numbers with a suffix in one word": "3l",
    "numbers with an upper-case suffix in one word": "4L",
    "numbers with a suffix and a digit in one word": "3l1",
    // Prism is quadratic: strings swallowing comments (rematches), one long line
    "strings holding line comments": '"//"; ',
    "strings holding unclosed block comments": '"/*"//',
    "unclosed strings": '"\\',
  });
});
