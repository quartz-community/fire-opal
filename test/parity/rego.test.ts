import { describe } from "vitest";
import { rego } from "../../src/languages/rego";
import { growth } from "../growth-helper";
import { PIECES } from "./rego-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "rego", grammar: rego, pieces: PIECES, files: corpus("rego"), cases: 10000 });

describe("rego: linear where Prism is quadratic", () => {
  growth("rego", {
    // a function name is a chain of dotted names before a `(`: without one, Prism's regex scans
    // the chain again from each name in it
    "dotted names without a (": "a.b.c.",
    "dotted names with spaces": "a . ",
  });
});
