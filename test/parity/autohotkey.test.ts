import { describe } from "vitest";
import { autohotkey } from "../../src/languages/autohotkey";
import { growth } from "../growth-helper";
import { PIECES } from "./autohotkey-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "autohotkey",
  grammar: autohotkey,
  pieces: PIECES,
  files: corpus("autohotkey"),
  cases: 10000,
});

describe("autohotkey: tokenizing time grows linearly", () => {
  // docs/languages/autohotkey.md, "Growth": no input was superlinear; these are the ones nearest a
  // rematch cascade (block comments swallowing line comments, which are rematched) and scans that
  // run to the end of a line or the text, kept as insurance
  growth("autohotkey", {
    "block comments swallowing line comments": "/*\n; a\n*/\n",
    "an unclosed block comment over line comments": " ;/*\n",
    "strings opening block comments": '"/*\n',
    "labels on every line": "a:\n",
  });
});
