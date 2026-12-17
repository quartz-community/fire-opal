import { describe } from "vitest";
import { peoplecode } from "../../src/languages/peoplecode";
import { growth } from "../growth-helper";
import { PIECES } from "./peoplecode-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "peoplecode",
  grammar: peoplecode,
  pieces: PIECES,
  files: corpus("peoplecode"),
  cases: 10000,
});

describe("peoplecode growth", () => {
  growth("peoplecode", {
    // nested comments whose inner `<* *>` runs over every later unit, and a short comment
    // closing on the next one: each match leaves a new fragment, so the body scan is memoized
    // on the whole text (quadratic in Prism)
    "nested comment openers with inner comments": "<*<**>",
    "nested comment openers with inner comments, spaced": "<* <* *>",
    "unclosed nested comment openers": "<*>",
    "unclosed nested comment openers between closed ones": "<*><**>",
    "a class name before nested openers": "=returns <* <* *>",
    // Prism's rematch cascades (quadratic there): each string swallows the comment that starts
    // inside it, and the comment is searched again on the rest
    "strings holding a nested comment opener": "'<*'",
    "strings holding a block comment opener": '"/*"',
    "strings holding REM": "'REM'",
    "nested comment openers before a quote": "<*'",
    "REM before a nested comment opener": "REM <*",
    // one long word: Prism's `function` tries `\w*(?=\s*\()` from each of its letters
    "one long word": "x",
  });
});
