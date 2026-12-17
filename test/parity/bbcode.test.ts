import { describe } from "vitest";
import { bbcode } from "../../src/languages/bbcode";
import { growth } from "../growth-helper";
import { PIECES } from "./bbcode-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "bbcode",
  grammar: bbcode,
  pieces: PIECES,
  files: corpus("bbcode"),
  cases: 10000,
});

// Quadratic in Prism (its regex tries every `[` and scans to the end each time), linear here: a
// tag's name run is shared by every `[` in it, and the attribute loop is memoized
describe("bbcode growth", () => {
  growth("bbcode", {
    "brackets without a ]": "[",
    "names without a ]": "[a",
    "attribute lists without a ]": "[a b=c",
    "attributes holding a [ without a ]": " [x=y",
  });
});
