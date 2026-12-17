import { describe } from "vitest";
import { ichigojam } from "../../src/languages/ichigojam";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./ichigojam-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "ichigojam",
  grammar: ichigojam,
  pieces: PIECES,
  files: corpus("ichigojam"),
  cases: 10000,
});

// Strings that swallow the comment running to the line's end: quadratic in Prism (its
// `[^\n\r]*` runs to the line's end again on every rest), linear here (docs/languages/ichigojam.md).
describe("IchigoJam: tokenizing time grows linearly", () => {
  growth("ichigojam", {
    "strings swallowing a ' comment to the line's end": 'x"\'"',
    "strings after numbers swallowing a ' comment": 'e1"\'"',
    "strings after labels swallowing a ' comment": '@"\'"',
    "strings swallowing a REM comment after labels": 'a@ "REM" ',
  });
});
