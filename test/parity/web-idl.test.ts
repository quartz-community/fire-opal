import { describe, expect, it } from "vitest";
import { webIdl } from "../../src/languages/web-idl";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { PIECES } from "./web-idl-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "web-idl",
  grammar: webIdl,
  pieces: PIECES,
  files: corpus("web-idl"),
  cases: 10000,
});

// Repeated mixes of the two greedy openers (comments, strings) and of IDs: where Prism's rematches
// cascade or its regexes rescan. The tokens must be Prism's.
const CASCADES = [
  '"//',
  '"/*',
  '/*"',
  '"a//"',
  '"//"/*',
  '"/*"*/',
  '/*"*/"',
  '//"\n',
  "-a",
  "a-a-",
  "A<<c>",
  "iterable<a<b",
  // quadratic in Prism and in ours (docs/languages/web-idl.md, "Growth"): Prism's own cascade
  '"/*/"',
  '/*//"',
  '"/*/*',
  '"*/*/',
];

describe("Web IDL: Prism's rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 120]) {
        const r = compareLanguage(unit.repeat(n), webIdl, "web-idl");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});

describe("Web IDL: tokenizing time grows linearly", () => {
  // Prism is quadratic on these (docs/languages/web-idl.md, "Growth"): ours has to stay linear
  growth("web-idl", {
    // every ID start inside a run of [\w-] rescans the run to its end
    "IDs in one long run of word characters and hyphens": "-a",
    "IDs after hyphens": "a-a-",
    // a string swallows a line comment's start; the rest of the line is searched again
    "strings swallowing line comments": '"a//"',
    "strings and unclosed block comments": '"/*',
    "unclosed block comments and strings": '/*"',
    "strings, line comments and unclosed block comments": '"//"/*',
  });
});

describe("Web IDL: keyword-led class names stay linear", () => {
  // ours alone was quadratic here (Prism isn't): each match leaves the rest of the text as a new
  // fragment, and a keyword of the list that doesn't occur (`callback`) was searched to its end
  growth("web-idl", {
    "interfaces, with no callback, dictionary or enum": "partial interface Window {",
    "dictionaries, with no callback, enum or interface": "dictionary ",
    "getters, with no other member keyword": "getter any item(unsigned long index);",
  });
});
