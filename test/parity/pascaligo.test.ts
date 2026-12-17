import { describe } from "vitest";
import { pascaligo } from "../../src/languages/pascaligo";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./pascaligo-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "pascaligo",
  grammar: pascaligo,
  pieces: PIECES,
  files: corpus("pascaligo"),
  cases: 10000,
});

describe("pascaligo: linear where Prism is not", () => {
  growth("pascaligo", {
    // `(*` without a `*)`: Prism's lazy `[\s\S]+?` runs to the end from every opener (and
    // again on each fragment the strings leave); ours finds the first close once, by lookup
    "strings holding a comment opener": '"(*',
    "comment openers before quotes": '(*"',
    "comment openers without a close": "(*(*",
  });
});
