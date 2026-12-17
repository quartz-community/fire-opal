import { describe } from "vitest";
import { nevod } from "../../src/languages/nevod";
import { growth } from "../growth-helper";
import { PIECES } from "./nevod-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "nevod",
  grammar: nevod,
  pieces: PIECES,
  files: corpus("nevod"),
  cases: 10000,
});

// Prism's rematch cascades (quadratic there): each string swallows the comment that starts
// inside it, and the comment is matched again on the rest of the text
describe("nevod growth", () => {
  growth("nevod", {
    "strings holding a line comment": '"//" ',
    "strings holding a block comment": '"/*" ',
    "single-quoted strings holding a block comment": "'/*' ",
  });
});
