import { describe } from "vitest";
import { agda } from "../../src/languages/agda";
import { growth } from "../growth-helper";
import { PIECES } from "./agda-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "agda", grammar: agda, pieces: PIECES, files: corpus("agda"), cases: 10000 });

describe("agda growth", () => {
  growth("agda", {
    // Prism's rematch cascades (quadratic there): each string swallows the comment that starts
    // inside it, and the comment is matched again on the rest of the text
    "strings holding a line comment": '"--"',
    "strings holding a block comment opener": '"{-"',
    "strings with escaped quotes holding a line comment": '"a\\"--',
    // unclosed strings whose escapes run over every later quote (memoized body scan)
    "quotes before backslashes": '"\\',
    // `record ` repeated: the class name's search for a `data` that doesn't occur (by lookup)
    "record repeated": "record ",
  });
});
