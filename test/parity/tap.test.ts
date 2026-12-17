import { describe } from "vitest";
import { tap } from "../../src/languages/tap";
import { growth } from "../growth-helper";
import { PIECES } from "./tap-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "tap", grammar: tap, pieces: PIECES, files: corpus("tap"), cases: 10000 });

describe("tap: linear growth", () => {
  growth("tap", {
    // every `---` at a line start scans to the end for a `...` line: Prism's lazy loop from each
    "YAML blocks without a close": "\n---\r",
    // `...` lines followed by more than a line break: no close, each `---` scanned to the end
    "YAML blocks whose ... isn't alone on its line": "---\n...x\n",
    // linear in Prism too: a search for a letter's other case must not scan to the end after
    // every match (each match leaves a new fragment)
    "bail outs in upper case only": "BAIL OUT!\n",
    "versions in upper case only": "TAP VERSION 1\n",
  });
});
