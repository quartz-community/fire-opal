import { describe, expect, it } from "vitest";
import { mermaid } from "../../src/languages/mermaid";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { PIECES } from "./mermaid-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "mermaid",
  grammar: mermaid,
  pieces: PIECES,
  files: corpus("mermaid"),
  cases: 10000,
});

// Inputs that were superlinear here and must stay linear (docs/languages/mermaid.md, "Growth").
describe("Mermaid: tokenizing time grows linearly", () => {
  growth("mermaid", {
    // a style on every line: the rest of the text is one fragment, searched for `classDef` and
    // `linkStyle` (which it lacks) after every match
    "a style on every line": "\nstyle a bc",
    // runs of arrow characters: only a run's first can open an inter-arrow label
    "a run of =": "==",
    "a run of -": "-",
    // a text token whose body runs to the end of the text
    "a text body without brackets": "<<choice>>",
    "labels and arrows": "|a|]-- a --o",
  });
});

// Prism's own rematch cascades (docs/languages/mermaid.md, "Growth"): a label (greedy) takes a
// string's quotes into its body, the string (greedy, later) overlaps it, and the rematch moves the
// next label one unit on, to the end of the text. The engine runs Prism's algorithm, so these
// stay quadratic (Prism more so): the tokens must be Prism's. No timing test (load varies).
const CASCADES = [
  // the last unit's inter-arrow label, found again from every string's rematch (by lookup here)
  '-||-- a"b -->',
  '"x|y"',
  '"|',
  '|"',
  '|a"b|c"|',
  '-- "q|x" ---',
  '-- "a|',
  '{"|',
];

describe("Mermaid: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 120]) {
        const r = compareLanguage(unit.repeat(n), mermaid, "mermaid");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
