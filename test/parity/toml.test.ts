import { describe } from "vitest";
import { toml } from "../../src/languages/toml";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./toml-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "toml", grammar: toml, pieces: PIECES, files: corpus("toml"), cases: 10000 });

// Prism is quadratic on these (16k -> 64k characters: ~15x, docs/languages/toml.md): a greedy
// key or string swallows a token that ran far (a comment to the end of the line, a string), and
// the rematch runs the earlier greedy patterns again from there. Ours looks line ends and quotes
// up and remembers string bodies and key chains, so it has to stay linear.
describe("toml: linear where Prism is quadratic", () => {
  growth("toml", {
    "comments in strings": "'#'",
    "comments in quoted keys after {": '{"#"=',
    "keys in strings": '"{a="',
    "keys in literal strings": "'{a='",
    "tables in multi-line literal strings": "'''\n[a]\"",
    "comments in quoted keys at line starts": '\n"#"=',
  });
});
