import { describe } from "vitest";
import { wgsl } from "../../src/languages/wgsl";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./wgsl-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "wgsl", grammar: wgsl, pieces: PIECES, files: corpus("wgsl"), cases: 10000 });

describe("wgsl: tokenizing time grows linearly", () => {
  growth("wgsl", {
    // one line of unclosed `@builtin(`: each tried up to the line's end (Prism is quadratic)
    "unclosed builtin attributes @builtin(": "@builtin(",
    // one long word of hex floats: each fragment starts inside the word
    "hex floats in one word 0xAp1f": "0xAp1f",
  });
});
