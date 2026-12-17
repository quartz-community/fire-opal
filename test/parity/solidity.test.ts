import { describe, expect, it } from "vitest";
import { solidity } from "../../src/languages/solidity";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { PIECES } from "./solidity-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "solidity",
  grammar: solidity,
  pieces: PIECES,
  files: corpus("solidity"),
  cases: 10000,
});

// Prism is quadratic on these (4k -> 16k characters: 5x to 17x; docs/languages/solidity.md,
// "Growth"): an unclosed quote rescans its escape chain or line, an unclosed `/*` scans to the end
// at every opener, a string swallows a comment and the comments after it are searched again.
// Ours looks closes up and memoizes string bodies (clike's matchers).
describe("solidity: tokenizing time grows linearly", () => {
  growth("solidity", {
    '"\\ repeated': '"\\',
    "'\\ repeated": "'\\",
    "'\\\" repeated": "'\\\"",
    '"/* repeated': '"/*',
    "'/* repeated": "'/*",
    '"//"\\n repeated': '"//"\n',
    "'//'\\n repeated": "'//'\n",
    '//"\\n" repeated': '//"\n"',
    "'/*\"*/' repeated": "'/*\"*/'",
    '/*"*/" repeated': '/*"*/"',
  });
});

// Prism's own rematch cascades (docs/languages/solidity.md, "Growth"): clike's families, a block
// comment ending inside the next string or comment. The engine runs Prism's algorithm step for
// step, so these stay quadratic, as in Prism: the tokens must be Prism's. No timing test.
const CASCADES = ['"/*/"', "'/*/'", '*/*"', "*/'*/", '"*/*', '/*"*', '/*/*"', "'//*/\n"];

describe("solidity: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), solidity, "solidity");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
