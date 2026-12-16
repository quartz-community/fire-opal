import { describe } from "vitest";
import { erlang } from "../../src/languages/erlang";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./erlang-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "erlang",
  grammar: erlang,
  pieces: PIECES,
  files: corpus("erlang"),
  cases: 10000,
});

// Prism is quadratic on these (4k -> 16k characters: ~16x, docs/languages/erlang.md): in one
// long `[\w@]` run without a `(` after it, `function`'s regex starts again after every `@` (a
// `\b` before a lowercase letter), runs to the end of the run and backtracks all of it. Ours
// checks each run once, so it has to stay linear.
describe("erlang: linear where Prism is quadratic", () => {
  growth("erlang", {
    "a@ repeated (one atom)": "a@",
    "@a repeated (one atom)": "@a",
    "A@a@ repeated (a variable)": "A@a@",
  });
});

// Prism is quadratic on these too (4k -> 16k characters: ~16x): a quote that doesn't close is
// followed by quotes inside its own escape chain, and each one scans the chain to the line end
// again. Ours memoizes where a quote body stops (`quoteClose`), so it has to stay linear.
describe("erlang: unclosed escape chains stay linear", () => {
  growth("erlang", {
    '"\\ repeated (string)': '"\\',
    "'\\ repeated (quoted atom)": "'\\",
    "'\\\" repeated (both quote kinds)": "'\\\"",
  });
});
