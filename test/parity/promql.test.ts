import { describe } from "vitest";
import { promql } from "../../src/languages/promql";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./promql-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "promql",
  grammar: promql,
  pieces: PIECES,
  files: corpus("promql"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/promql.md, "Growth").
describe("PromQL: tokenizing time grows linearly", () => {
  growth("promql", {
    // vector matching without a `)`: each `(` after a keyword searched to the end for one
    "vector matching without a )": "by(",
    "on( without a )": "on(",
    "( then on, without a )": "(on",
    "ignoring ( without a )": "ignoring (",
  });
});
