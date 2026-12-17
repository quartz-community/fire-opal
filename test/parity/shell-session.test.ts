import { describe } from "vitest";
import { shellSession } from "../../src/languages/shell-session";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./shell-session-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "shell-session",
  grammar: shellSession,
  pieces: PIECES,
  files: corpus("shell-session"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/shell-session.md).
describe("shell-session: linear where Prism is quadratic", () => {
  growth("shell-session", {
    // each heredoc start in a command searches the rest of the text for its tag (a lookup per tag)
    "commands with a heredoc without its tag": "$ <<A\n",
    "commands with a heredoc and a word, without its tag": "$ <<A x\n",
    "commands with a string and a heredoc without its tag": '$ "<<A\n',
    // each string's unclosed `$(` looks for its `)` to the end of the text (a lookup)
    "commands with a string with an unclosed $(": '$ "$(\n',
    // a prompt's path runs on over U+2028 (a line start each): memoized
    "path prompts separated by U+2028": "/a ",
    "path prompts with spaces separated by U+2028": "~/a b ",
  });
});
