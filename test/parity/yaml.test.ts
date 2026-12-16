import { describe } from "vitest";
import { yaml } from "../../src/languages/yaml";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./yaml-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "yaml", grammar: yaml, pieces: PIECES, files: corpus("yaml"), cases: 10000 });

// Prism is quadratic on these (16k -> 64k characters: ~15x): each `-`, `:` or `,` starts a key
// whose plain text runs to the end of the line, where the key's `(?=\s*:\s)` fails. Ours
// remembers where the loop from a position ends, and skips keys that can't reach a `:\s`.
describe("yaml: linear where Prism is quadratic", () => {
  growth("yaml", {
    "dashes in a long line": "a-",
    "colons in a long line": "a:b",
    "nested sequence indicators": "- - a",
    "numbers and dashes": "1-",
    "dates in a long line": "- 2001-01-01 ",
  });
});
