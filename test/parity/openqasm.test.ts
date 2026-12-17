import { describe } from "vitest";
import { openqasm } from "../../src/languages/openqasm";
import { growth } from "../growth-helper";
import { PIECES } from "./openqasm-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "openqasm",
  grammar: openqasm,
  pieces: PIECES,
  files: corpus("openqasm"),
  cases: 10000,
});

// Prism's rematch cascades (quadratic there): each string swallows the comment that starts inside
// it, and the comment is matched again on the rest; and unclosed block comments, each scanned to
// the end of the text
describe("openqasm growth", () => {
  growth("openqasm", {
    "strings holding //": '"//"',
    "strings holding //, then ;": '"//"; ',
    "strings holding /*": '"/*"',
    "a /* in a ' string before a \"": "'/*\"",
    "a /* in a \" string before a '": "\"/*'",
    "unclosed block comments before a quote": '/*"',
    "both kinds of strings holding comment openers": "'//'\"/*\"",
    "unclosed block comments after numbers": "1 /* ",
  });
});
