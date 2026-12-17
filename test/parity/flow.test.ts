import { describe } from "vitest";
import { flow } from "../../src/languages/flow";
import { growth } from "../growth-helper";
import { PIECES } from "./flow-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "flow", grammar: flow, pieces: PIECES, files: corpus("flow"), cases: 10000 });

// Inputs where Prism's tokenizing grows quadratically and ours has to stay linear.
describe("flow: linear growth", () => {
  growth("flow", {
    // one long name: function-variable's regex tries every start in it, scanning to its end
    "one name of $Keys$": "$Keys$",
    // each string swallows the comment that starts in it (rematch)
    "strings then an unclosed /*": '"/*',
    "strings then a line comment": "'//",
    "strings holding a line comment": '"//"; ',
    // unclosed templates and interpolations: each backtick scans to the end
    "unclosed interpolations": "`${",
    // each regex attempt scans to the end of the line
    "unclosed regex classes before a backtick": "/[`",
  });
});
