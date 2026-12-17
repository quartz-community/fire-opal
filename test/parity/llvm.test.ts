import { describe } from "vitest";
import { llvm } from "../../src/languages/llvm";
import { growth } from "../growth-helper";
import { PIECES } from "./llvm-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "llvm", grammar: llvm, pieces: PIECES, files: corpus("llvm"), cases: 10000 });

// Prism is quadratic on these (docs/languages/llvm.md): `label`'s regex tries every start in a
// long run of name characters without a `:`, and each try runs to the end of the run. Ours skips
// the run after its first start fails (every later start ends where it does). The last is a
// rematch cascade: each string cuts the line's comment, which Prism rescans to the line end.
describe("llvm: linear where Prism is quadratic", () => {
  growth("llvm", {
    "a run of letters": "aaa",
    "a run of names with dots": "1.1.1",
    "a run of name characters": "a-b$c",
    "names and strings with comments": '%x "; "',
  });
});
