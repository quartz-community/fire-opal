import { describe } from "vitest";
import { bash } from "../../src/languages/bash";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./bash-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "bash", grammar: bash, pieces: PIECES, files: corpus("bash"), cases: 10000 });

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times
// for 4k -> 16k characters in docs/languages/bash.md).
describe("bash: linear where Prism is quadratic", () => {
  growth("bash", {
    // each heredoc start searches the rest of the text for its tag (a lookup per tag here)
    "heredocs without their tag": "<<A\n",
    "heredocs with a command, without their tag": "<<A x\n",
    // each `$(` (in a string, or a nested `(` in a substitution) looks for its `)` to the end
    // of the text: by lookup here
    "strings with an unclosed $(": '"$(',
    "unclosed substitutions": "$(",
    // each `${` and `((` looks for its close once: none later has one either
    "unclosed brace expansions": "${",
    "unclosed arithmetic": "((",
    // a function name's lookahead is checked once per run of [\w-], not at every boundary
    "dashed names without ()": "fn-a-",
  });
});
