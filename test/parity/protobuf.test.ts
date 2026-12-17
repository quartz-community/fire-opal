import { describe, expect, it } from "vitest";
import { protobuf } from "../../src/languages/protobuf";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { PIECES } from "./protobuf-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "protobuf",
  grammar: protobuf,
  pieces: PIECES,
  files: corpus("protobuf"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/protobuf.md, "Growth").
describe("Protobuf: tokenizing time grows linearly", () => {
  growth("protobuf", {
    // a long dotted name with no field after it: Prism's `positional-class-name` retries it from
    // every part; here one failed name skips all of its parts
    "a dotted name, no field after it": "a.",
    "a dotted name of one-letter parts": "a.a",
    "a dotted name with a leading dot": ".a",
    // strings and chars swallowing comments (clike's greedy patterns, rematched by lookup)
    "strings holding a block comment opener": '"/*"',
    "chars holding a block comment opener": "'/*'",
    "strings holding a line comment": '"//"\n',
    "chars holding a line comment": "'//'",
    "line comments holding a quote": '//"\n"',
  });
});

// Prism's own rematch cascades, clike's families (docs/languages/protobuf.md, "Growth"): a greedy
// match swallows a token that ends inside the next unit, and so on to the end of the text. The
// engine runs Prism's algorithm step for step, so these stay quadratic, as in Prism: the tokens
// must be Prism's. No timing test (load varies).
const CASCADES = [
  '"/*/"',
  '*/*"',
  "'/*/'",
  '"//*/\n',
  // the same families with the other quote
  "\"/*/'",
  "'/*/\"",
  "'//*/\"\n",
  "\"//*/'\n",
  "*/*'",
];

describe("Protobuf: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), protobuf, "protobuf");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
