import { describe } from "vitest";
import { sqf } from "../../src/languages/sqf";
import { growth } from "../growth-helper";
import { PIECES } from "./sqf-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "sqf", grammar: sqf, pieces: PIECES, files: corpus("sqf"), cases: 10000 });

// Prism's rematch cascades (each string swallows the comment opened inside the one before, the
// comments are tried again): quadratic in Prism (64k characters: 0.8 s to 12 s), linear here
describe("sqf growth", () => {
  growth("sqf", {
    "strings holding an unclosed /*": '"/*',
    "apostrophe strings holding //": "'//",
    "strings holding //": '"//',
    "macros ending in an unclosed /*": "\n#a/*",
    "mixed quotes and an unclosed /*": "'\"/*",
    // `"""` closes nothing: each string scanned past the next line's macro
    "tripled quotes before a macro": '"a"""\n#b',
  });
});
