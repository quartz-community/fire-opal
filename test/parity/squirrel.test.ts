import { describe } from "vitest";
import { squirrel } from "../../src/languages/squirrel";
import { growth } from "../growth-helper";
import { PIECES } from "./squirrel-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "squirrel",
  grammar: squirrel,
  pieces: PIECES,
  files: corpus("squirrel"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (times in
// docs/languages/squirrel.md, "Growth").
describe("Squirrel: tokenizing time grows linearly", () => {
  growth("squirrel", {
    // each string swallows the line comment that starts inside it (rematch cascade)
    "strings holding //": '"//"; ',
    "strings holding #": '"#"; ',
    "verbatim strings holding #": '@"#"; ',
    "chars holding #": "'#'; ",
    "strings holding /*": '"/*"*/',
    // each comment cuts the string after it, which then swallows the next comment
    "block comments holding # before a quote": '/*#*/"',
    "line comments holding a verbatim opener": '//@"\n"',
    "line comments holding a quote before a verbatim opener": '#"\n@"',
    // unclosed: each string opener after a swallowed comment scans its body (memoized)
    "unclosed verbatim strings holding #": '@"#',
    "unclosed strings holding //": '"//',
  });
});
