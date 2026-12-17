import { describe } from "vitest";
import { growth } from "../growth-helper";
import { unrealscript } from "../../src/languages/unrealscript";
import { PIECES } from "./unrealscript-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "unrealscript",
  grammar: unrealscript,
  pieces: PIECES,
  files: corpus("unrealscript"),
  cases: 10000,
});

// Inputs where Prism is quadratic (rematch cascades: a greedy string, category or metadata match
// swallowing comments that start inside it, or unclosed strings whose escaped line breaks each
// rescan) and ours stays linear (clike's memoized string body, block-comment closes by lookup).
describe("unrealscript: tokenizing time grows linearly", () => {
  growth("unrealscript", {
    '"\\ repeated': '"\\',
    '"/* repeated': '"/*',
    "x<a=b>/* repeated": "x<a=b>/*",
    "var(/* repeated": "var(/*",
    "/*a<b=c> repeated": "/*a<b=c>",
  });
});
