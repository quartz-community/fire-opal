import { describe } from "vitest";
import { hoon } from "../../src/languages/hoon";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./hoon-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "hoon", grammar: hoon, pieces: PIECES, files: corpus("hoon"), cases: 10000 });

// Prism is quadratic on these (64k -> 256k characters: ~16x, docs/languages/hoon.md): a quote
// that doesn't close is followed by quotes inside its own escape chain, and each one scans the
// chain to the end again. Ours remembers where a chain ends (`quoteEnd`), so it has to stay
// linear.
describe("hoon: unclosed escape chains stay linear", () => {
  growth("hoon", {
    '"\\ repeated (tape)': '"\\',
    "'\\ repeated (cord)": "'\\",
    "'\\\" repeated (both quote kinds)": "'\\\"",
  });
});

// Prism is quadratic on these too (64k -> 256k characters: ~16x): on one line, each string
// swallows the comment that started inside it, and the comment found again after it runs to the
// line's end again (a rematch cascade). Ours finds line ends and quotes by lookup.
describe("hoon: strings swallowing comments stay linear", () => {
  growth("hoon", {
    "':':# repeated (cords)": "'::':#",
    '":: "?@ repeated (tapes)': '":: "?@',
  });
});
