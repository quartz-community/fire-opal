import { describe } from "vitest";
import { mongodb } from "../../src/languages/mongodb";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./mongodb-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "mongodb",
  grammar: mongodb,
  pieces: PIECES,
  files: corpus("mongodb"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/mongodb.md, "Growth").
describe("MongoDB: tokenizing time grows linearly", () => {
  growth("mongodb", {
    // one long name and no `:`: Prism's property regex scans the rest of the name from each start
    "one long name": "a",
    // each quoted property swallows the line comment that starts inside it: the property search
    // runs again from every rematch (memoized here)
    "quoted properties holding a line comment": '"//": ',
    "quoted properties holding a block comment": '" /* ": ',
    "strings holding a block comment, then a colon": '"/*:',
    "strings holding a line comment, then a colon": '"//:',
  });
});
