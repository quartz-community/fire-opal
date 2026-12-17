import { describe } from "vitest";
import { cooklang } from "../../src/languages/cooklang";
import { growth } from "../growth-helper";
import { PIECES } from "./cooklang-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "cooklang",
  grammar: cooklang,
  pieces: PIECES,
  files: corpus("cooklang"),
  cases: 10000,
});

describe("cooklang: linear where Prism's regexes are quadratic", () => {
  growth("cooklang", {
    // `[-` with no `-]` after it: Prism's lazy `[\s\S]*?` scans to the end from every opener
    "unclosed block comments": "[-",
    // `>>.*:.*` with no `:`: Prism's `.*` runs to the line's end and backs off from every `>>`
    "metas without a colon": ">>",
    "metas without a colon, with names": ">>a",
    // a meta line per unit, an unclosed block comment opening on each
    "unclosed block comments after metas": ">> a:[-",
  });
});
