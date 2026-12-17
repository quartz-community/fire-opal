import { describe } from "vitest";
import { yang } from "../../src/languages/yang";
import { growth } from "../growth-helper";
import { PIECES } from "./yang-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "yang", grammar: yang, pieces: PIECES, files: corpus("yang"), cases: 10000 });

// Inputs where Prism is quadratic (ours has to stay linear)
describe("yang growth", () => {
  growth("yang", {
    // each `"` scans to the end of the text, failing at the last backslash
    "strings ending in a backslash": '"\\',
    // a string swallows a comment, which is matched again (rematch cascades)
    "strings before an unclosed /*": '"/*',
    "strings holding //": '"a//"',
    "strings holding // and a ;": '"//"; ',
    "a bad escape before /*": '"\\\n/*',
    "unclosed /* before a '": "/*'",
    "single-quoted /*": "'/*'",
    "' and \" before /*": "'\"/*",
    // each '…' token is followed by a search whose \" scan runs over the escaped " to the end
    "single quote, backslash, double quote": "'\\\"",
    "single quote, backslash, double quote, /*": "'\\\"/*",
  });
});
