import { describe } from "vitest";
import { pcaxis } from "../../src/languages/pcaxis";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./pcaxis-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "pcaxis",
  grammar: pcaxis,
  pieces: PIECES,
  files: corpus("pcaxis"),
  cases: 10000,
});

describe("pcaxis: tokenizing time grows linearly", () => {
  growth("pcaxis", {
    // the growth search's one report (8.9x at 6 ms: timer noise, linear at 16k-256k)
    "keywords, a sub-key list and booleans": ';A("x")=NOTE("a","b")=YES;NOYES',
    // the sub-key and tlist item lists (memoized: where a list ends doesn't depend on where it
    // started), unclosed
    "unclosed sub-key lists": ';A("x","y","z"',
    "unclosed tlist lists": 'TLIST(A, "1", "2"',
  });
});
