import { describe } from "vitest";
import { eiffel } from "../../src/languages/eiffel";
import { growth } from "../growth-helper";
import { PIECES } from "./eiffel-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "eiffel",
  grammar: eiffel,
  pieces: PIECES,
  files: corpus("eiffel"),
  cases: 10000,
});

// a line string that swallows the comment its `--` starts, on one line: Prism's rematch cascade
// finds the rest of the line as a comment again after each string (quadratic in Prism)
describe("eiffel: tokenizing time grows linearly", () => {
  growth("eiffel", {
    'strings swallowing comments: "--[ a ]-"': '"--[ a ]-"',
    'strings swallowing comments: print"--[ a ]-"': 'print"--[ a ]-"',
  });
});
