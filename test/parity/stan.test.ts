import { describe } from "vitest";
import { stan } from "../../src/languages/stan";
import { growth } from "../growth-helper";
import { PIECES } from "./stan-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "stan", grammar: stan, pieces: PIECES, files: corpus("stan"), cases: 10000 });

// Rematch cascades where Prism is quadratic (a string swallows a comment that starts inside it,
// and the comment is matched again after it): ours stays linear.
describe("stan: linear growth", () => {
  growth("stan", {
    "strings then an unclosed /*": '"/*',
    "strings holding a #": '"#"',
    "a string holding // then /*": '"//"/*',
    "an unclosed /* then a quote": '/*"',
    "escaped quotes before //": '"\\"//',
    "strings holding // on one line": '"//"; ',
  });
});
