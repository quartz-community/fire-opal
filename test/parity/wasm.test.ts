import { describe } from "vitest";
import { wasm } from "../../src/languages/wasm";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./wasm-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "wasm", grammar: wasm, pieces: PIECES, files: corpus("wasm"), cases: 10000 });

// Inputs where Prism's tokenizing grows quadratically; ours has to stay linear.
describe("wasm: linear growth", () => {
  growth("wasm", {
    // every quote after the first is escaped: each one's string runs to the end of the text
    "strings whose quotes are all escaped": '\\"',
    // an unclosed `(;` in every fragment: each search for `;)` runs to the end
    "unclosed block comments between strings": '(;"',
    "strings then unclosed block comments": '"(;',
    "unclosed block comments on every line": "(;\n",
    "variables then unclosed block comments": "$x(;",
  });
});
