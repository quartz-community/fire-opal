import { describe } from "vitest";
import { haml } from "../../src/languages/haml";
import { growth } from "../growth-helper";
import { PIECES } from "./haml-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "haml", grammar: haml, pieces: PIECES, files: corpus("haml"), cases: 10000 });

// Inputs where Prism's tokenizing grows quadratically (each line's tag or interpolation scans to
// the end of the text for a `}` or `)`): ours has to stay linear.
describe("haml: linear growth", () => {
  growth("haml", {
    "tags with an unclosed {": "\n%p{",
    "tags with {…} units and no closing }": "%a{{x}\n",
    "tags with { {b} and no closing }": "\n%a{ {b} ",
    "tags with an unclosed (": "\n%a(",
    "tags with an unclosed ( and =": "\n%a(x=",
    "unclosed interpolations": "#{\n",
  });
});
