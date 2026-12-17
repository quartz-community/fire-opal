import { describe } from "vitest";
import { aql } from "../../src/languages/aql";
import { growth } from "../growth-helper";
import { PIECES } from "./aql-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "aql", grammar: aql, pieces: PIECES, files: corpus("aql"), cases: 10000 });

describe("aql growth", () => {
  growth("aql", {
    // every quote escaped: each opener's string scanned to the end of the line (memoized per quote)
    "strings whose quotes are escaped": '"\\',
    "single-quoted strings whose quotes are escaped": "'\\",
    "identifiers whose quotes are escaped": "´\\",
    "backtick identifiers whose quotes are escaped": "`\\",
    // Prism's rematch cascades (quadratic there): each string swallows the comment that starts
    // inside it, and the comment is matched again on the rest of the line
    "strings holding //": '"//"; ',
    "strings holding /*": "'/*'*/",
    "identifiers holding //": "´//´",
    "identifiers holding /*": "`/*` */",
    "properties holding //": '{"//":',
    "properties holding /*": ',"/*":',
  });
});
