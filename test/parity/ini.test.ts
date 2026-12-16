import { describe } from "vitest";
import { ini } from "../../src/languages/ini";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./ini-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "ini", grammar: ini, pieces: PIECES, files: corpus("ini"), cases: 10000 });

// Prism is quadratic on these (4k -> 16k characters: ~16x, docs/languages/ini.md): `^` with the
// `m` flag holds after every U+2028, and from each of those line starts `key`'s regex runs to the
// next `\n`, `\r` or `=`. Ours skips every line start that reaches the same stop, so it has to
// stay linear.
describe("ini: linear where Prism is quadratic", () => {
  growth("ini", {
    "U+2028 line starts before a word": " a",
    "U+2028 line starts after a word": "a ",
    "U+2028 line starts alone": " ",
  });
});
