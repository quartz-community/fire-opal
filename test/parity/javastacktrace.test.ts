import { describe } from "vitest";
import { javastacktrace } from "../../src/languages/javastacktrace";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./javastacktrace-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "javastacktrace",
  grammar: javastacktrace,
  pieces: PIECES,
  files: corpus("javastacktrace"),
  cases: 10000,
});

// Linear by design (docs/languages/javastacktrace.md): the scans that cross lines (a thread
// name's `[^"]*`, a frame's `[^()]*`) start after their own opening `"` or `(` and stop at the
// next one, so no two overlap; lines are walked by the index's table of line ends.
describe("javastacktrace: linear on many lines", () => {
  growth("javastacktrace", {
    "unclosed thread names": 'Exception in thread "\n',
    "unclosed frames": "at a(\n",
    "frames on one line": "at a(b)",
    "lines no pattern matches": ": \n",
    "a summary per line": "a.B: c\n",
    "whole traces": "x.Y: z\n\tat a.b/c.D.<init>(D.java:1)\n\t... 1 more\n",
  });
});
