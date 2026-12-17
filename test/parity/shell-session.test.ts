import { describe, expect, it } from "vitest";
import { tokenizerFor } from "../../src/languages";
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

// Closed heredocs, each with its own tag: Prism's lazy scan stops at each tag, so it is linear;
// ours searches for the tag (a lookup table per distinct tag would cost the whole text each).
// `growth` repeats one unit, so the text is built here; timed like `growth` (CPU time, best of 5).
describe("shell-session: linear like Prism", () => {
  const run = tokenizerFor("shell-session")!;
  const cpu = (f: () => unknown) => {
    const s = process.cpuUsage();
    f();
    const d = process.cpuUsage(s);
    return (d.user + d.system) / 1000;
  };
  const closedHeredocs = (size: number) => {
    const parts: string[] = [];
    let length = 0;
    for (let i = 0; length < size; i++) {
      const unit = `$ cat <<T${i}\nx\nT${i}\n`;
      parts.push(unit);
      length += unit.length;
    }
    return parts.join("");
  };
  it("closed heredocs with distinct tags", () => {
    let size = 16_000;
    let small = closedHeredocs(size);
    run(small);
    while (cpu(() => run(small)) < 20 && size < 1_000_000) {
      size *= 4;
      small = closedHeredocs(size);
    }
    const large = closedHeredocs(size * 4);
    let a = Infinity;
    let b = Infinity;
    for (let i = 0; i < 5; i++) {
      a = Math.min(
        a,
        cpu(() => run(small)),
      );
      b = Math.min(
        b,
        cpu(() => run(large)),
      );
    }
    expect(b / Math.max(a, 0.5), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(10);
  }, 180_000);
});
