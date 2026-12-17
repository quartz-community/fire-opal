import { describe } from "vitest";
import { cil } from "../../src/languages/cil";
import { growth } from "../growth-helper";
import { PIECES } from "./cil-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "cil", grammar: cil, pieces: PIECES, files: corpus("cil"), cases: 10000 });

// Quadratic in Prism (each quote's string scanned to the end of the line, or a rematch cascade),
// linear here
describe("cil growth", () => {
  growth("cil", {
    // every later quote escaped: each quote's string scanned to the end of the line
    "double quotes each followed by a backslash": '"\\',
    "single quotes before escaped double quotes": "'\\\"",
    // each string swallows the comment that starts inside it, and the comment is matched again
    "directives and strings holding //": "-.a1 '//'",
  });
});
