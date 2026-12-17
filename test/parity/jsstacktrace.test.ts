import { describe } from "vitest";
import { jsstacktrace } from "../../src/languages/jsstacktrace";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./jsstacktrace-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "jsstacktrace",
  grammar: jsstacktrace,
  pieces: PIECES,
  files: corpus("jsstacktrace"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/jsstacktrace.md, "Growth"). Each is one indented line: one stack frame.
describe("jsstacktrace: tokenizing time grows linearly", () => {
  growth("jsstacktrace", {
    // filename's `\bat\s+` before every `at`, each followed by `[^():]+` to the end of the line
    // (no `:`): looked up once here
    "a frame of `at`s": " at",
    "a frame of tab-indented `at`s": "\tat",
    "a frame of `at`s with names": " at at x",
    "a frame of `at`s with a file name and no line": " at a.js",
    // function's `new\s+` and filename's `at\s+` both before every name
    "a frame of `new at`s": "  at new at",
  });
});
