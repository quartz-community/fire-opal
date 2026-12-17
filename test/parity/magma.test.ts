import { describe } from "vitest";
import { magma } from "../../src/languages/magma";
import { growth } from "../growth-helper";
import { PIECES } from "./magma-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "magma",
  grammar: magma,
  pieces: PIECES,
  files: corpus("magma"),
  cases: 10000,
});

// Prism's rematch cascades (quadratic there): a string swallows the block comment opener after
// it (or an unclosed comment is searched for again after each string), and an output is searched
// for again, to the end of the text, after each comment that swallows one
// (`"/*//` repeated on one line is quadratic in Prism and here alike: docs/languages/magma.md)
describe("magma growth", () => {
  growth("magma", {
    "strings then an unclosed /*": '"/*',
    "unclosed /* then strings": '/*"',
    "strings holding a /*": '"/*"',
    "> lines ending in an unclosed /*": "\n>/*",
    "comments swallowing outputs": "/*\n>a\n",
    "outputs then a string holding a /*": '\n>a\n"/*',
    "outputs then an unclosed /* and a quote": '\n>a\nb/*"',
    "outputs then an unclosed /*": "\n>a\n/*",
    "unclosed /* then outputs": "/*\n>a\nb",
  });
});
