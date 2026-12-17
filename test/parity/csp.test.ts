import { describe } from "vitest";
import { csp } from "../../src/languages/csp";
import { growth } from "../growth-helper";
import { PIECES } from "./csp-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "csp", grammar: csp, pieces: PIECES, files: corpus("csp"), cases: 10000 });

describe("csp: linear growth", () => {
  growth("csp", {
    // each host cuts a new fragment: a search for a `:` or `*` that doesn't occur scanned to the
    // end of the text from every one
    "hosts without : or *": " a.b",
    "hosts with ports and paths": " x.y:8/",
    "schemes, no hosts": " a:",
    "quoted words": " 'self'",
    "directives after ;": ";default-src",
  });
});
