import { describe } from "vitest";
import { growth } from "../growth-helper";
import { gdscript } from "../../src/languages/gdscript";
import { PIECES } from "./gdscript-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "gdscript",
  grammar: gdscript,
  pieces: PIECES,
  files: corpus("gdscript"),
  cases: 10000,
});

// Unclosed strings whose backslashes escape the next quote, on one line: every quote opens a
// string whose body runs to the end of the line and fails. Prism is quadratic; ours memoizes the
// body scans (one memo per quote kind, one for triple quotes).
describe("gdscript: tokenizing time grows linearly", () => {
  growth("gdscript", {
    '"\\ repeated': '"\\',
    "'\\ repeated": "'\\",
    '"""\\ repeated': '"""\\',
  });
});
