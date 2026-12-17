import { describe, expect, it } from "vitest";
import { monkey } from "../../src/languages/monkey";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { PIECES } from "./monkey-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "monkey",
  grammar: monkey,
  pieces: PIECES,
  files: corpus("monkey"),
  cases: 10000,
});

// Quadratic in Prism: ours has to give the same tokens (and stay linear, below)
const CASCADES = ['"\'"', "#Rem x\n", '"\n#Rem \n', "#Rem x\n'a\n", "\n#Rem \"a'\n"];

describe("monkey: Prism's quadratic inputs", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), monkey, "monkey");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});

describe("monkey growth", () => {
  growth("monkey", {
    // a rematch cascade in Prism: each string swallows the comment that starts inside it, and
    // the comment is matched again on the rest of the line
    "strings holding a comment opener": '"\'"',
    // unclosed `#Rem`s: each scans for a `#End` to the end of the text (Prism: every one)
    "unclosed #Rem blocks": "#Rem x\n",
    "unclosed #Rem blocks after an unclosed string": '"\n#Rem \n',
    "unclosed #Rem blocks and line comments": "#Rem x\n'a\n",
  });
});
