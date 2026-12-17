import { describe } from "vitest";
import { plsql } from "../../src/languages/plsql";
import { growth } from "../growth-helper";
import { PIECES } from "./plsql-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "plsql",
  grammar: plsql,
  pieces: PIECES,
  files: corpus("plsql"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically (its rematch cascades: a greedy string or
// comment swallows the next unit's opener) and ours must stay linear (Prism's times in
// docs/languages/plsql.md, "Growth").
describe("PL/SQL: tokenizing time grows linearly", () => {
  growth("plsql", {
    "strings before block comment openers": "'/*",
    "block comment openers before strings": "/*'",
    "strings before block comment openers on lines": "'/*\n",
    "identifiers before strings": "`'",
    "identifiers before block comment openers": "`/*",
  });
});
